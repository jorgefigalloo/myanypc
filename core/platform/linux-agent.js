const fs = require('fs');
const path = require('path');
const os = require('os');
const { execFile, execFileSync } = require('child_process');
const { toX11KeySym } = require('./vk-map');

function commandExists(cmd) {
  try {
    execFileSync('which', [cmd], { stdio: 'ignore' });
    return true;
  } catch (e) {
    return false;
  }
}

class LinuxAgent {
  constructor(options = {}) {
    this.onFrameCallback = options.onFrame || (() => {});
    this.isReady = false;
    this.isCapturing = false;
    this.screenWidth = 1366;
    this.screenHeight = 768;
    this.display = process.env.DISPLAY || ':0';
    this.captureTool = null;
    this.inputTool = null;
    this.tmpCapPath = path.join(os.tmpdir(), `anypc_linux_${process.pid}.jpg`);
  }

  emitBinaryFrame(jpegData) {
    const wsFrame = Buffer.alloc(1 + 8 + jpegData.length);
    wsFrame.writeUInt8(0x01, 0);
    wsFrame.writeBigInt64LE(BigInt(Date.now()), 1);
    jpegData.copy(wsFrame, 9);
    this.onFrameCallback(wsFrame);
  }

  detectScreenSize() {
    try {
      const out = execFileSync('xrandr', ['--current'], { encoding: 'utf8', env: { ...process.env, DISPLAY: this.display } });
      const m = out.match(/current\s+(\d+)\s*x\s*(\d+)/i);
      if (m) {
        this.screenWidth = parseInt(m[1], 10) || this.screenWidth;
        this.screenHeight = parseInt(m[2], 10) || this.screenHeight;
      }
    } catch (e) {
      try {
        const out = execFileSync('xdpyinfo', [], { encoding: 'utf8', env: { ...process.env, DISPLAY: this.display } });
        const m = out.match(/dimensions:\s+(\d+)x(\d+)/i);
        if (m) {
          this.screenWidth = parseInt(m[1], 10) || this.screenWidth;
          this.screenHeight = parseInt(m[2], 10) || this.screenHeight;
        }
      } catch (e2) {}
    }
  }

  start() {
    this.detectScreenSize();

    if (commandExists('ffmpeg')) this.captureTool = 'ffmpeg';
    else if (commandExists('scrot')) this.captureTool = 'scrot';
    else if (commandExists('import')) this.captureTool = 'import';
    else if (commandExists('grim')) this.captureTool = 'grim';

    if (commandExists('xdotool')) this.inputTool = 'xdotool';
    else if (commandExists('ydotool')) this.inputTool = 'ydotool';

    if (!this.captureTool) {
      console.warn('[LinuxAgent] No se encontró ffmpeg, scrot, import ni grim. Instala: sudo apt install scrot xdotool');
    }
    if (!this.inputTool) {
      console.warn('[LinuxAgent] No se encontró xdotool ni ydotool para controlar ratón/teclado remoto.');
    }

    this.isReady = Boolean(this.captureTool);
    if (this.isReady) {
      console.log(`[LinuxAgent] Listo (${this.screenWidth}x${this.screenHeight}) captura=${this.captureTool} entrada=${this.inputTool || 'solo-ver'}`);
    }
    return this.isReady;
  }

  requestFrame(quality = 60) {
    if (!this.isReady || this.isCapturing || !this.captureTool) return;
    this.isCapturing = true;
    const env = { ...process.env, DISPLAY: this.display };

    if (this.captureTool === 'ffmpeg') {
      const qVal = Math.max(2, Math.min(31, Math.round(31 - (quality / 100) * 26)));
      const args = [
        '-loglevel', 'error', '-y',
        '-f', 'x11grab',
        '-video_size', `${this.screenWidth}x${this.screenHeight}`,
        '-i', this.display,
        '-vframes', '1',
        '-q:v', String(qVal),
        '-f', 'image2pipe',
        '-vcodec', 'mjpeg',
        'pipe:1'
      ];
      execFile('ffmpeg', args, { encoding: 'buffer', maxBuffer: 12 * 1024 * 1024, env }, (err, stdout) => {
        this.isCapturing = false;
        if (!err && stdout && stdout.length > 100) this.emitBinaryFrame(stdout);
      });
      return;
    }

    const doneFileCapture = (err) => {
      if (err) { this.isCapturing = false; return; }
      fs.readFile(this.tmpCapPath, (rErr, data) => {
        this.isCapturing = false;
        if (!rErr && data && data.length > 100) this.emitBinaryFrame(data);
      });
    };

    if (this.captureTool === 'scrot') {
      execFile('scrot', ['-o', '-q', String(Math.max(15, Math.min(95, quality))), this.tmpCapPath], { env }, doneFileCapture);
    } else if (this.captureTool === 'import') {
      execFile('import', ['-window', 'root', '-quality', String(quality), this.tmpCapPath], { env }, doneFileCapture);
    } else if (this.captureTool === 'grim') {
      execFile('grim', ['-t', 'jpeg', '-q', String(quality), this.tmpCapPath], { env }, doneFileCapture);
    } else {
      this.isCapturing = false;
    }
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
    }
  }

  getScreenDim() {
    return { width: this.screenWidth, height: this.screenHeight };
  }
}

module.exports = LinuxAgent;
