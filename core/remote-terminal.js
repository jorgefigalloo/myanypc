const { spawn } = require('child_process');
const os = require('os');

function createRemoteTerminal(onOutput, onExit) {
  let proc = null;

  function open(shellPref) {
    close();
    const isWin = process.platform === 'win32';
    let cmd;
    let args;

    if (isWin) {
      const usePs = String(shellPref || '').toLowerCase() === 'powershell';
      if (usePs) {
        cmd = 'powershell.exe';
        args = ['-NoLogo', '-NoExit', '-Command', '[Console]::OutputEncoding=[System.Text.Encoding]::UTF8; [Console]::InputEncoding=[System.Text.Encoding]::UTF8'];
      } else {
        cmd = 'cmd.exe';
        args = ['/Q', '/K', 'chcp 65001 >nul'];
      }
    } else {
      cmd = process.env.SHELL || '/bin/bash';
      args = ['-i'];
    }

    proc = spawn(cmd, args, {
      cwd: os.homedir(),
      env: Object.assign({}, process.env, { TERM: 'xterm-256color' }),
      stdio: ['pipe', 'pipe', 'pipe'],
      windowsHide: true
    });

    const emit = (chunk, stream) => {
      if (typeof onOutput === 'function') {
        onOutput(chunk.toString('utf8'), stream);
      }
    };

    proc.stdout.on('data', (d) => emit(d, 'stdout'));
    proc.stderr.on('data', (d) => emit(d, 'stderr'));

    proc.on('exit', (code) => {
      proc = null;
      if (typeof onExit === 'function') onExit(code);
    });

    proc.on('error', (err) => {
      proc = null;
      if (typeof onOutput === 'function') {
        onOutput('\r\n[Error iniciando shell: ' + err.message + ']\r\n', 'stderr');
      }
      if (typeof onExit === 'function') onExit(-1);
    });

    return {
      shell: cmd,
      cwd: os.homedir(),
      platform: process.platform
    };
  }

  function write(text) {
    if (!proc || !proc.stdin || proc.stdin.destroyed) return false;
    try {
      proc.stdin.write(String(text || ''), 'utf8');
      return true;
    } catch (_) {
      return false;
    }
  }

  function close() {
    if (!proc) return;
    const p = proc;
    proc = null;
    try { p.kill(); } catch (_) {}
  }

  function isOpen() {
    return Boolean(proc && !proc.killed);
  }

  return { open, write, close, isOpen };
}

module.exports = { createRemoteTerminal };
