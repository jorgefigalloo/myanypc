'use strict';

const { execFile, spawn } = require('child_process');

const MAX_CLIPBOARD_CHARS = 262144;
const MAX_IMAGE_BYTES = 3 * 1024 * 1024;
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

function execReadBinary(cmd, args, envExtra) {
  return new Promise((resolve) => {
    execFile(
      cmd,
      args,
      {
        encoding: 'buffer',
        timeout: CLIPBOARD_TIMEOUT_MS,
        maxBuffer: MAX_IMAGE_BYTES + 65536,
        windowsHide: true,
        env: envExtra ? { ...process.env, ...envExtra } : process.env
      },
      (err, stdout) => {
        if (err || !stdout || !Buffer.isBuffer(stdout) || stdout.length < 16 || stdout.length > MAX_IMAGE_BYTES) {
          return resolve(null);
        }
        resolve(stdout);
      }
    );
  });
}

function spawnWrite(cmd, args, payload, envExtra) {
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
      if (payload !== null && payload !== undefined && child.stdin) {
        if (Buffer.isBuffer(payload)) child.stdin.end(payload);
        else child.stdin.end(String(payload), 'utf8');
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

async function readClipboardImageDataUrl() {
  if (process.platform === 'win32') {
    const psScript =
      'Add-Type -AssemblyName System.Windows.Forms,System.Drawing; ' +
      'if ([System.Windows.Forms.Clipboard]::ContainsImage()) { ' +
      '$img=[System.Windows.Forms.Clipboard]::GetImage(); ' +
      '$ms=New-Object System.IO.MemoryStream; ' +
      '$img.Save($ms,[System.Drawing.Imaging.ImageFormat]::Png); ' +
      'if ($ms.Length -le 3145728) { [Console]::Out.Write([System.Convert]::ToBase64String($ms.ToArray())) }; ' +
      '$ms.Dispose(); $img.Dispose() }';
    const b64 = await execRead('powershell.exe', ['-NoProfile', '-NonInteractive', '-STA', '-Command', psScript]);
    return b64 && b64.length > 24 ? `data:image/png;base64,${b64.trim()}` : '';
  }

  if (process.platform === 'darwin') {
    const osascriptCmd =
      'set tmpFile to "/tmp/anypc_clip_" & (do shell script "date +%s") & ".png"\n' +
      'try\n' +
      '  set imgData to the clipboard as «class PNGf»\n' +
      '  set f to open for access (POSIX file tmpFile) with write permission\n' +
      '  write imgData to f\n' +
      '  close access f\n' +
      '  do shell script "base64 < " & quoted form of tmpFile & "; rm -f " & quoted form of tmpFile\n' +
      'on error\n' +
      '  return ""\n' +
      'end try';
    const b64 = await execRead('osascript', ['-e', osascriptCmd]);
    const clean = (b64 || '').replace(/\s+/g, '');
    return clean.length > 24 ? `data:image/png;base64,${clean}` : '';
  }

  let pngBuf = null;
  if (process.env.WAYLAND_DISPLAY) {
    pngBuf = await execReadBinary('wl-paste', ['--type', 'image/png']);
  }
  if (!pngBuf) {
    pngBuf = await execReadBinary('xclip', ['-selection', 'clipboard', '-t', 'image/png', '-o']);
  }
  return pngBuf ? `data:image/png;base64,${pngBuf.toString('base64')}` : '';
}

async function readClipboardState() {
  const text = await readClipboardText();
  if (text) return { format: 'text', text, dataUrl: '' };
  const dataUrl = await readClipboardImageDataUrl();
  if (dataUrl) return { format: 'image', text: '', dataUrl };
  return { format: 'nontext', text: '', dataUrl: '' };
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

async function writeClipboardImage(dataUrl) {
  if (!dataUrl || typeof dataUrl !== 'string') return false;
  const idx = dataUrl.indexOf('base64,');
  const rawB64 = (idx >= 0 ? dataUrl.slice(idx + 7) : dataUrl).trim();
  if (!rawB64 || rawB64.length > 5 * 1024 * 1024) return false;
  const buf = Buffer.from(rawB64, 'base64');
  if (!buf || buf.length < 16 || buf.length > 4 * 1024 * 1024) return false;

  if (process.platform === 'win32') {
    const psScript =
      'Add-Type -AssemblyName System.Windows.Forms,System.Drawing; ' +
      '$bytes=[System.Convert]::FromBase64String($env:ANYPC_CLIP_IMG_B64); ' +
      '$ms=New-Object System.IO.MemoryStream(,$bytes); ' +
      '$img=[System.Drawing.Image]::FromStream($ms); ' +
      '[System.Windows.Forms.Clipboard]::SetImage($img); ' +
      '$img.Dispose(); $ms.Dispose()';
    return new Promise((resolve) => {
      execFile(
        'powershell.exe',
        ['-NoProfile', '-NonInteractive', '-STA', '-Command', psScript],
        {
          timeout: CLIPBOARD_TIMEOUT_MS,
          windowsHide: true,
          env: { ...process.env, ANYPC_CLIP_IMG_B64: buf.toString('base64') }
        },
        (err) => resolve(!err)
      );
    });
  }

  if (process.platform === 'darwin') {
    return spawnWrite('osascript', [
      '-e',
      'set tmpFile to "/tmp/anypc_clip_in.png"\n' +
      'do shell script "base64 -d > " & quoted form of tmpFile\n' +
      'set the clipboard to (read (POSIX file tmpFile) as «class PNGf»)'
    ], buf.toString('base64'));
  }

  if (process.env.WAYLAND_DISPLAY) {
    const okWl = await spawnWrite('wl-copy', ['--type', 'image/png'], buf);
    if (okWl) return true;
  }
  return spawnWrite('xclip', ['-selection', 'clipboard', '-t', 'image/png', '-i'], buf);
}

module.exports = {
  readClipboardText,
  readClipboardImageDataUrl,
  readClipboardState,
  writeClipboardText,
  writeClipboardImage
};
