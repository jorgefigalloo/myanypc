'use strict';

const { execFile, spawn } = require('child_process');

const MAX_CLIPBOARD_CHARS = 262144;
const CLIPBOARD_TIMEOUT_MS = 4000;

function truncateClip(text) {
  if (typeof text !== 'string') return '';
  return text.length > MAX_CLIPBOARD_CHARS ? text.slice(0, MAX_CLIPBOARD_CHARS) : text;
}

function execRead(cmd, args, envExtra) {
  return new Promise((resolve) => {
    execFile(
      cmd,
      args,
      {
        encoding: 'utf8',
        timeout: CLIPBOARD_TIMEOUT_MS,
        maxBuffer: MAX_CLIPBOARD_CHARS * 4,
        windowsHide: true,
        env: envExtra ? { ...process.env, ...envExtra } : process.env
      },
      (err, stdout) => {
        if (err || typeof stdout !== 'string') return resolve('');
        resolve(truncateClip(stdout));
      }
    );
  });
}

function spawnWrite(cmd, args, text, envExtra) {
  return new Promise((resolve) => {
    let settled = false;
    const finish = (ok) => {
      if (settled) return;
      settled = true;
      resolve(Boolean(ok));
    };

    try {
      const child = spawn(cmd, args, {
        stdio: ['pipe', 'ignore', 'ignore'],
        windowsHide: true,
        env: envExtra ? { ...process.env, ...envExtra } : process.env
      });
      const timer = setTimeout(() => {
        try { child.kill(); } catch (_) {}
        finish(false);
      }, CLIPBOARD_TIMEOUT_MS);

      child.on('error', () => {
        clearTimeout(timer);
        finish(false);
      });
      child.on('exit', (code) => {
        clearTimeout(timer);
        finish(code === 0);
      });
      if (text !== null && text !== undefined && child.stdin) {
        child.stdin.end(String(text), 'utf8');
      }
    } catch (_) {
      finish(false);
    }
  });
}

async function readClipboardText() {
  if (process.platform === 'win32') {
    const psScript =
      '[Console]::OutputEncoding=[System.Text.Encoding]::UTF8; ' +
      '$v=Get-Clipboard -Raw; ' +
      'if ($null -ne $v) { [Console]::Out.Write($v) }';
    return execRead('powershell.exe', ['-NoProfile', '-NonInteractive', '-STA', '-Command', psScript]);
  }

  if (process.platform === 'darwin') {
    return execRead('pbpaste', [], { LANG: 'en_US.UTF-8', LC_CTYPE: 'en_US.UTF-8' });
  }

  if (process.env.WAYLAND_DISPLAY) {
    const wl = await execRead('wl-paste', ['--no-newline']);
    if (wl) return wl;
  }
  const xc = await execRead('xclip', ['-o', '-selection', 'clipboard']);
  if (xc) return xc;
  return execRead('xsel', ['-ob']);
}

async function writeClipboardText(text) {
  const normalized = truncateClip(text == null ? '' : String(text));

  if (process.platform === 'win32') {
    const b64 = Buffer.from(normalized, 'utf8').toString('base64');
    const psScript =
      '$b=$env:ANYPC_CLIP_B64; ' +
      '$t=if([string]::IsNullOrEmpty($b)){\'\'}else{[System.Text.Encoding]::UTF8.GetString([System.Convert]::FromBase64String($b))}; ' +
      'Set-Clipboard -Value $t';
    return new Promise((resolve) => {
      execFile(
        'powershell.exe',
        ['-NoProfile', '-NonInteractive', '-STA', '-Command', psScript],
        {
          timeout: CLIPBOARD_TIMEOUT_MS,
          windowsHide: true,
          env: { ...process.env, ANYPC_CLIP_B64: b64 }
        },
        (err) => resolve(!err)
      );
    });
  }

  if (process.platform === 'darwin') {
    return spawnWrite('pbcopy', [], normalized, { LANG: 'en_US.UTF-8', LC_CTYPE: 'en_US.UTF-8' });
  }

  if (process.env.WAYLAND_DISPLAY) {
    const okWl = await spawnWrite('wl-copy', [], normalized);
    if (okWl) return true;
  }
  const okXclip = await spawnWrite('xclip', ['-i', '-selection', 'clipboard'], normalized);
  if (okXclip) return true;
  return spawnWrite('xsel', ['-ib'], normalized);
}

module.exports = {
  readClipboardText,
  writeClipboardText
};
