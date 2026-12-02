const fs = require('fs');
const path = require('path');
const os = require('os');
const { execFile, execFileSync } = require('child_process');
const { toX11KeySym } = require('./vk-map');

const X11_ONLY_TOOLS = new Set(['ffmpeg', 'scrot', 'import', 'xfce4-screenshooter', 'mate-screenshot']);

function commandExists(cmd) {
  try {
    execFileSync('which', [cmd], { stdio: 'ignore' });
    return true;
  } catch (e) {
    return false;
  }
}

function isValidImageBuffer(buf) {
  if (!buf || buf.length < 256) return false;
  const isJpeg = buf[0] === 0xff && buf[1] === 0xd8;
  const isPng = buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47;
  return isJpeg || isPng;
}

function getOrderedBackends(isWaylandSession) {
  if (isWaylandSession) {
    return ['grim', 'spectacle', 'gnome-screenshot', 'gdbus-gnome', 'ffmpeg', 'scrot', 'import', 'xfce4-screenshooter', 'mate-screenshot'];
  }
  return ['ffmpeg', 'scrot', 'import', 'gnome-screenshot', 'gdbus-gnome', 'spectacle', 'xfce4-screenshooter', 'mate-screenshot'];
}

function isLikelyBlackXWaylandFrame(buf, tool, isWayland, avgLuma = null) {
  if (!isWayland || !X11_ONLY_TOOLS.has(tool)) return false;
  if (!buf || buf.length < 7500) return true;
  if (typeof avgLuma === 'number' && !Number.isNaN(avgLuma) && avgLuma <= 18.0) return true;
  return false;
}

class LinuxAgent {
  constructor(options = {}) {
    this.onFrameCallback = options.onFrame || (() => {});
    this.onCaptureErrorCallback = options.onCaptureError || (() => {});
    this.isReady = false;
    this.isCapturing = false;
    this.isProbing = false;
    this.screenWidth = 1366;
    this.screenHeight = 768;
    this.verifiedScreenSize = false;
    this.isWayland = Boolean(
      process.env.WAYLAND_DISPLAY ||
      (process.env.XDG_SESSION_TYPE || '').toLowerCase() === 'wayland'
    );
    this.display = this.detectDisplay();
    this.captureBackends = [];
    this.captureTool = null;
    this.inputTool = null;
    this.consecutiveErrors = 0;
    this.lastCaptureError = '';
    this.lastErrorEmitAt = 0;
    this.tmpCapPath = path.join(os.tmpdir(), `anypc_linux_${process.pid}.jpg`);
    this.tmpPngPath = path.join(os.tmpdir(), `anypc_linux_${process.pid}.png`);
  }

  detectDisplay() {
    if (process.env.DISPLAY) return process.env.DISPLAY;
    try {
      if (fs.existsSync('/tmp/.X11-unix/X0')) return ':0';
      if (fs.existsSync('/tmp/.X11-unix/X1')) return ':1';
    } catch (e) {}
    return ':0';
  }

  emitBinaryFrame(imageData) {
    const wsFrame = Buffer.alloc(1 + 8 + imageData.length);
    wsFrame.writeUInt8(0x01, 0);
    wsFrame.writeBigInt64LE(BigInt(Date.now()), 1);
    imageData.copy(wsFrame, 9);
    this.onFrameCallback(wsFrame);
  }

  emitCaptureError(msg) {
    const now = Date.now();
    if (now - this.lastErrorEmitAt < 4000) return;
    this.lastErrorEmitAt = now;
    this.onCaptureErrorCallback(msg);
  }

  detectScreenSize() {
    const env = { ...process.env, DISPLAY: this.display };
    try {
      const out = execFileSync('xrandr', ['--current'], { encoding: 'utf8', env, timeout: 2500 });
      const curMatch = out.match(/current\s+(\d+)\s*x\s*(\d+)/i);
      if (curMatch) {
        this.screenWidth = parseInt(curMatch[1], 10) || this.screenWidth;
        this.screenHeight = parseInt(curMatch[2], 10) || this.screenHeight;
        this.verifiedScreenSize = true;
        return;
      }
      const modeMatch = out.match(/(\d{3,4})x(\d{3,4})\+/);
      if (modeMatch) {
        this.screenWidth = parseInt(modeMatch[1], 10) || this.screenWidth;
        this.screenHeight = parseInt(modeMatch[2], 10) || this.screenHeight;
        this.verifiedScreenSize = true;
        return;
      }
    } catch (e) {}

    try {
      const out = execFileSync('xdpyinfo', [], { encoding: 'utf8', env, timeout: 2500 });
      const m = out.match(/dimensions:\s+(\d+)x(\d+)/i);
      if (m) {
        this.screenWidth = parseInt(m[1], 10) || this.screenWidth;
        this.screenHeight = parseInt(m[2], 10) || this.screenHeight;
        this.verifiedScreenSize = true;
        return;
      }
    } catch (e) {}

    if (commandExists('wlr-randr')) {
      try {
        const out = execFileSync('wlr-randr', [], { encoding: 'utf8', timeout: 2500 });
        const m = out.match(/(\d{3,4})x(\d{3,4})\s+px.*\(current\)/i) || out.match(/(\d{3,4})x(\d{3,4})/);
        if (m) {
          this.screenWidth = parseInt(m[1], 10) || this.screenWidth;
          this.screenHeight = parseInt(m[2], 10) || this.screenHeight;
          this.verifiedScreenSize = true;
          return;
        }
      } catch (e) {}
    }

    try {
      if (fs.existsSync('/sys/class/graphics/fb0/virtual_size')) {
        const raw = fs.readFileSync('/sys/class/graphics/fb0/virtual_size', 'utf8').trim();
        const m = raw.match(/^(\d+),(\d+)$/);
        if (m) {
          this.screenWidth = parseInt(m[1], 10) || this.screenWidth;
          this.screenHeight = parseInt(m[2], 10) || this.screenHeight;
          this.verifiedScreenSize = true;
        }
      }
    } catch (e) {}
  }

  buildNoBackendMessage() {
    if (this.isWayland) {
      return 'Esta PC Linux está en sesión Wayland (bloquea captura X11 y envía pantalla negra). En la PC Linux: cierra sesión, haz clic en el engranaje (⚙️) abajo a la derecha y elige "Ubuntu on Xorg" (X11), o instala gnome-screenshot / grim.';
    }
    return 'Esta PC Linux no tiene herramienta de captura funcional. Ejecuta en la PC Linux: sudo apt update && sudo apt install -y scrot ffmpeg xdotool xclip';
  }

  probeMeanLuma(buf, cb) {
    if (!commandExists('ffmpeg') || !buf || !buf.length) return cb(null);
    try {
      const child = execFile(
        'ffmpeg',
        ['-loglevel', 'error', '-i', 'pipe:0', '-vf', 'signalstats,metadata=mode=print:file=-', '-f', 'null', '-'],
        { encoding: 'utf8', timeout: 2500 },
        (err, stdout) => {
          if (err || !stdout) return cb(null);
          const m = stdout.match(/lavfi\.signalstats\.YAVG=([0-9.]+)/);
          cb(m ? parseFloat(m[1]) : null);
        }
      );
      if (child.stdin) child.stdin.end(buf);
    } catch (e) {
      cb(null);
    }
  }

  runCaptureBackend(tool, quality, cb) {
    const env = { ...process.env, DISPLAY: this.display };
    const qSafe = Math.max(20, Math.min(95, quality || 60));

    if (tool === 'ffmpeg') {
      const qVal = Math.max(2, Math.min(31, Math.round(31 - (qSafe / 100) * 26)));
      const args = [
        '-loglevel', 'error', '-y',
        '-f', 'x11grab',
        ...(this.verifiedScreenSize ? ['-video_size', `${this.screenWidth}x${this.screenHeight}`] : []),
        '-i', this.display,
        '-vframes', '1',
        '-q:v', String(qVal),
        '-f', 'image2pipe',
        '-vcodec', 'mjpeg',
        'pipe:1'
      ];
      execFile('ffmpeg', args, { encoding: 'buffer', maxBuffer: 12 * 1024 * 1024, timeout: 4000, env }, (err, stdout, stderr) => {
        if (!err && isValidImageBuffer(stdout)) return cb(null, stdout);
        const msg = stderr ? stderr.toString('utf8').trim() : (err ? err.message : 'Salida inválida');
        cb(new Error(msg));
      });
      return;
    }

    const cleanupAndRun = (bin, args, outFile) => {
      try { if (fs.existsSync(outFile)) fs.unlinkSync(outFile); } catch (e) {}
      execFile(bin, args, { timeout: 4500, env }, (err, _stdout, stderr) => {
        if (err) {
          const detail = stderr ? stderr.toString('utf8').trim() : err.message;
          return cb(new Error(detail));
        }
        fs.readFile(outFile, (rErr, data) => {
          if (!rErr && isValidImageBuffer(data)) return cb(null, data);
          cb(new Error(rErr ? rErr.message : 'Archivo capturado vacío o inválido'));
        });
      });
    };

    if (tool === 'scrot') {
      cleanupAndRun('scrot', ['-q', String(qSafe), this.tmpCapPath], this.tmpCapPath);
    } else if (tool === 'import') {
      cleanupAndRun('import', ['-window', 'root', '-quality', String(qSafe), this.tmpCapPath], this.tmpCapPath);
    } else if (tool === 'grim') {
      cleanupAndRun('grim', ['-t', 'jpeg', '-q', String(qSafe), this.tmpCapPath], this.tmpCapPath);
    } else if (tool === 'spectacle') {
      cleanupAndRun('spectacle', ['-b', '-n', '-o', this.tmpPngPath], this.tmpPngPath);
    } else if (tool === 'gnome-screenshot') {
      cleanupAndRun('gnome-screenshot', ['-f', this.tmpPngPath], this.tmpPngPath);
    } else if (tool === 'gdbus-gnome') {
      cleanupAndRun(
        'gdbus',
        [
          'call', '--session',
          '--dest', 'org.gnome.Shell.Screenshot',
          '--object-path', '/org/gnome/Shell/Screenshot',
          '--method', 'org.gnome.Shell.Screenshot.Screenshot',
          'false', 'false', this.tmpPngPath
        ],
        this.tmpPngPath
      );
    } else if (tool === 'xfce4-screenshooter') {
      cleanupAndRun('xfce4-screenshooter', ['-f', '-s', this.tmpPngPath], this.tmpPngPath);
    } else if (tool === 'mate-screenshot') {
      cleanupAndRun('mate-screenshot', ['-f', this.tmpPngPath], this.tmpPngPath);
    } else {
      cb(new Error('Backend desconocido: ' + tool));
    }
  }

  probeWorkingBackend(startIdx = 0) {
    if (this.isProbing) return;
    if (!this.captureBackends.length) {
      this.captureTool = null;
      this.lastCaptureError = this.buildNoBackendMessage();
      console.warn('[LinuxAgent]', this.lastCaptureError);
      return;
    }

    this.isProbing = true;
    const tryIdx = (idx) => {
      if (idx >= this.captureBackends.length) {
        this.isProbing = false;
        this.captureTool = null;
        this.lastCaptureError = this.buildNoBackendMessage();
        console.warn('[LinuxAgent] Ningún backend pudo capturar pantalla:', this.lastCaptureError);
        return;
      }

      const candidate = this.captureBackends[idx];
      this.runCaptureBackend(candidate, 55, (err, buf) => {
        if (err || !buf) {
          console.warn(`[LinuxAgent] Backend "${candidate}" falló en prueba (${err ? err.message : 'vacío'}); probando siguiente...`);
          return tryIdx(idx + 1);
        }

        const finalize = (avgLuma) => {
          if (isLikelyBlackXWaylandFrame(buf, candidate, this.isWayland, avgLuma)) {
            console.warn(`[LinuxAgent] Backend X11 "${candidate}" en Wayland devolvió pantalla negra (bytes=${buf.length}, luma=${avgLuma}); omitiendo...`);
            return tryIdx(idx + 1);
          }
          this.isProbing = false;
          this.captureTool = candidate;
          this.consecutiveErrors = 0;
          this.lastCaptureError = '';
          console.log(`[LinuxAgent] Backend verificado: ${candidate} (${this.screenWidth}x${this.screenHeight}, wayland=${this.isWayland}, input=${this.inputTool || 'solo-ver'})`);
        };

        if (this.isWayland && X11_ONLY_TOOLS.has(candidate)) {
          if (buf.length < 7500) return finalize(0);
          this.probeMeanLuma(buf, finalize);
        } else {
          finalize(null);
        }
      });
    };

    tryIdx(startIdx);
  }

  start() {
    this.detectScreenSize();

    this.captureBackends = getOrderedBackends(this.isWayland).filter((t) => {
      if (t === 'gdbus-gnome') return commandExists('gdbus');
      return commandExists(t);
    });

    if (commandExists('xdotool') && !this.isWayland) this.inputTool = 'xdotool';
    else if (commandExists('ydotool')) this.inputTool = 'ydotool';
    else if (commandExists('xdotool')) this.inputTool = 'xdotool';

    if (!this.inputTool) {
      console.warn('[LinuxAgent] No se encontró xdotool ni ydotool para controlar ratón/teclado remoto.');
    }

    // Set tentative backend until probe completes; if Wayland + X11-only, let probe reject black frames
    this.captureTool = this.captureBackends[0] || null;
    this.isReady = true;
    if (!this.captureTool) {
      this.lastCaptureError = this.buildNoBackendMessage();
      console.warn('[LinuxAgent]', this.lastCaptureError);
    } else {
      console.log(`[LinuxAgent] Detectado (${this.screenWidth}x${this.screenHeight}, wayland=${this.isWayland}) candidatos=[${this.captureBackends.join(',')}] entrada=${this.inputTool || 'solo-ver'}`);
      this.probeWorkingBackend(0);
    }
    return this.isReady;
  }

  requestFrame(quality = 60) {
    if (!this.isReady || this.isCapturing || this.isProbing) return;
    if (!this.captureTool) {
      this.emitCaptureError(this.lastCaptureError || this.buildNoBackendMessage());
      return;
    }

    this.isCapturing = true;
    const activeTool = this.captureTool;
    this.runCaptureBackend(activeTool, quality, (err, data) => {
      this.isCapturing = false;
      if (!err && data) {
        if (this.isWayland && X11_ONLY_TOOLS.has(activeTool) && data.length < 7500) {
          this.consecutiveErrors++;
          if (this.consecutiveErrors >= 3) {
            this.consecutiveErrors = 0;
            this.lastCaptureError = this.buildNoBackendMessage();
            this.emitCaptureError(this.lastCaptureError);
            const curIdx = this.captureBackends.indexOf(activeTool);
            if (curIdx >= 0 && curIdx + 1 < this.captureBackends.length) this.probeWorkingBackend(curIdx + 1);
            else this.captureTool = null;
          }
          return;
        }
        this.consecutiveErrors = 0;
        this.lastCaptureError = '';
        this.emitBinaryFrame(data);
        return;
      }

      this.consecutiveErrors++;
      if (this.consecutiveErrors === 1 || this.consecutiveErrors % 5 === 0) {
        console.warn(`[LinuxAgent] Error capturando con ${activeTool}:`, err ? err.message : 'desconocido');
      }
      if (this.consecutiveErrors >= 3) {
        const curIdx = this.captureBackends.indexOf(activeTool);
        this.consecutiveErrors = 0;
        if (curIdx >= 0 && curIdx + 1 < this.captureBackends.length) {
          this.probeWorkingBackend(curIdx + 1);
        } else {
          this.lastCaptureError = this.buildNoBackendMessage();
          this.emitCaptureError(this.lastCaptureError);
          this.probeWorkingBackend(0);
        }
      }
    });
  }

  sendInput(command) {
    if (!this.inputTool) return;
    const env = { ...process.env, DISPLAY: this.display };
    let cmd = command;
    if (cmd.startsWith('MOUSE_MOVE ')) cmd = cmd.replace('MOUSE_MOVE ', 'MOVE ');
    else if (cmd.startsWith('MOUSE_DOWN ')) cmd = cmd.replace('MOUSE_DOWN ', 'MDOWN ');
    else if (cmd.startsWith('MOUSE_UP ')) cmd = cmd.replace('MOUSE_UP ', 'MUP ');
    else if (cmd.startsWith('MOUSE_WHEEL ')) cmd = cmd.replace('MOUSE_WHEEL ', 'WHEEL ');
    else if (cmd.startsWith('KEY_DOWN ')) cmd = cmd.replace('KEY_DOWN ', 'KDOWN ');
    else if (cmd.startsWith('KEY_UP ')) cmd = cmd.replace('KEY_UP ', 'KUP ');

    const parts = cmd.split(' ');
    const op = parts[0];

    if (this.inputTool === 'xdotool') {
      const btnMap = (b) => (Number(b) === 2 ? '3' : (Number(b) === 1 ? '2' : '1'));
      if (op === 'MOVE' && parts.length >= 3) {
        execFile('xdotool', ['mousemove', '--sync', String(Math.round(Number(parts[1]) || 0)), String(Math.round(Number(parts[2]) || 0))], { env }, () => {});
      } else if (op === 'MDOWN') {
        execFile('xdotool', ['mousedown', btnMap(parts[1])], { env }, () => {});
      } else if (op === 'MUP') {
        execFile('xdotool', ['mouseup', btnMap(parts[1])], { env }, () => {});
      } else if (op === 'CLICK') {
        const args = parts.length >= 4
          ? ['mousemove', String(Math.round(Number(parts[2]) || 0)), String(Math.round(Number(parts[3]) || 0)), 'click', btnMap(parts[1])]
          : ['click', btnMap(parts[1])];
        execFile('xdotool', args, { env }, () => {});
      } else if (op === 'DBLCLICK') {
        const args = parts.length >= 3
          ? ['mousemove', String(Math.round(Number(parts[1]) || 0)), String(Math.round(Number(parts[2]) || 0)), 'click', '--repeat', '2', '1']
          : ['click', '--repeat', '2', '1'];
        execFile('xdotool', args, { env }, () => {});
      } else if (op === 'WHEEL' && parts[1]) {
        const delta = Number(parts[1]) || 0;
        if (delta !== 0) {
          execFile('xdotool', ['click', delta > 0 ? '4' : '5'], { env }, () => {});
        }
      } else if ((op === 'KDOWN' || op === 'KUP') && parts[1]) {
        const sym = toX11KeySym(parts[1]);
        if (sym) execFile('xdotool', [op === 'KDOWN' ? 'keydown' : 'keyup', sym], { env }, () => {});
      } else if (op === 'TEXT' && parts[1]) {
        const text = Buffer.from(parts[1], 'base64').toString('utf8');
        if (text) execFile('xdotool', ['type', '--clearmodifiers', '--delay', '4', text], { env }, () => {});
      } else if (op === 'SHORTCUT' && parts[1]) {
        const sc = parts[1].toUpperCase();
        if (sc === 'ESC') execFile('xdotool', ['key', 'Escape'], { env }, () => {});
        else if (sc === 'ALTTAB') execFile('xdotool', ['key', 'alt+Tab'], { env }, () => {});
        else if (sc === 'DESKTOP') execFile('xdotool', ['key', 'Super_L+d'], { env }, () => {});
        else if (sc === 'LOCK') execFile('loginctl', ['lock-session'], { env }, () => {});
        else if (sc === 'TASKMGR') execFile('xdotool', ['key', 'ctrl+shift+Escape'], { env }, () => {});
      }
      return;
    }

    if (this.inputTool === 'ydotool') {
      if (op === 'MOVE' && parts.length >= 3) {
        execFile('ydotool', ['mousemove', '--absolute', '-x', String(Math.round(Number(parts[1]) || 0)), '-y', String(Math.round(Number(parts[2]) || 0))], () => {});
      } else if (op === 'MDOWN' || op === 'MUP') {
        const b = Number(parts[1]) === 2 ? 0xC1 : (Number(parts[1]) === 1 ? 0xC2 : 0xC0);
        execFile('ydotool', ['click', '0x' + b.toString(16)], () => {});
      } else if (op === 'TEXT' && parts[1]) {
        const text = Buffer.from(parts[1], 'base64').toString('utf8');
        if (text) execFile('ydotool', ['type', text], () => {});
      }
    }
  }

  getScreenDim() {
    return { width: this.screenWidth, height: this.screenHeight };
  }
}

LinuxAgent.isValidImageBuffer = isValidImageBuffer;
LinuxAgent.getOrderedBackends = getOrderedBackends;
LinuxAgent.isLikelyBlackXWaylandFrame = isLikelyBlackXWaylandFrame;
module.exports = LinuxAgent;
