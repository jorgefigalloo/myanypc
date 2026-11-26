const fs = require('fs');
const path = require('path');
const os = require('os');
const { spawn, execFile, execFileSync } = require('child_process');
const configModule = require('../config');
const { toMacKeyCode } = require('./vk-map');

function commandExists(cmd) {
  try {
    execFileSync('which', [cmd], { stdio: 'ignore' });
    return true;
  } catch (e) {
    return false;
  }
}

class MacOsAgent {
  constructor(options = {}) {
    this.onFrameCallback = options.onFrame || (() => {});
    this.isReady = false;
    this.isCapturing = false;
    this.captureWatchdog = null;
    this.screenWidth = 1440;
    this.screenHeight = 900;
    this.streamBuf = Buffer.alloc(0);
    this.agentProcess = null;
    this.useCliFallback = false;
    this.hasCliclick = commandExists('cliclick');
    this.cursorX = 720;
    this.cursorY = 450;
    this.tmpCapPath = path.join(os.tmpdir(), `anypc_mac_${process.pid}.jpg`);
  }

  emitBinaryFrame(jpegData) {
    const wsFrame = Buffer.alloc(1 + 8 + jpegData.length);
    wsFrame.writeUInt8(0x01, 0);
    wsFrame.writeBigInt64LE(BigInt(Date.now()), 1);
    jpegData.copy(wsFrame, 9);
    this.onFrameCallback(wsFrame);
  }

  start() {
    const swiftSrc = path.join(__dirname, '..', '..', 'agent', 'macos', 'AnyPCMacAgent.swift');
    const binDir = path.join(configModule.getAppDataDir(), 'bin');
    const compiledBin = path.join(binDir, 'anypc-mac-agent');

    if (fs.existsSync(swiftSrc) && (fs.existsSync(compiledBin) || commandExists('swiftc'))) {
      try {
        if (!fs.existsSync(compiledBin)) {
          fs.mkdirSync(binDir, { recursive: true });
          console.log('[MacAgent] Compilando agente nativo CoreGraphics/Swift para macOS...');
          execFileSync('swiftc', ['-O', swiftSrc, '-o', compiledBin], { stdio: 'inherit' });
          fs.chmodSync(compiledBin, 0o755);
        }
        return this.spawnNativeBinary(compiledBin);
      } catch (e) {
        console.warn('[MacAgent] No se pudo compilar el agente Swift, usando screencapture nativo:', e.message);
      }
    }

    this.useCliFallback = true;
    this.isReady = true;
    this.detectMacResolution();
    console.log(`[MacAgent] Modo nativo CLI activo (${this.screenWidth}x${this.screenHeight}). Asegúrate de permitir Grabación de Pantalla y Accesibilidad para Node/Terminal.`);
    return true;
  }

  detectMacResolution() {
    execFile('system_profiler', ['SPDisplaysDataType'], { encoding: 'utf8' }, (err, out) => {
      if (err || !out) return;
      const m = out.match(/Resolution:\s*(\d+)\s*x\s*(\d+)/i);
      if (m) {
        this.screenWidth = parseInt(m[1], 10) || this.screenWidth;
        this.screenHeight = parseInt(m[2], 10) || this.screenHeight;
      }
    });
  }

  spawnNativeBinary(binPath) {
    this.agentProcess = spawn(binPath, [], { stdio: ['pipe', 'pipe', 'pipe'] });
    this.agentProcess.stderr.on('data', (data) => {
      const text = data.toString().trim();
      if (text.startsWith('ANYPC_READY:')) {
        const dims = text.split(':')[1].split('x');
        this.screenWidth = parseInt(dims[0], 10) || this.screenWidth;
        this.screenHeight = parseInt(dims[1], 10) || this.screenHeight;
        this.isReady = true;
        console.log(`[MacAgent] Agente Swift listo (${this.screenWidth}x${this.screenHeight})`);
      }
    });

    this.agentProcess.on('exit', () => {
      this.isReady = false;
      if (this.captureWatchdog) clearTimeout(this.captureWatchdog);
      this.agentProcess = null;
    });

    this.streamBuf = Buffer.alloc(0);
    this.agentProcess.stdout.on('data', (chunk) => {
      this.streamBuf = Buffer.concat([this.streamBuf, chunk]);
      while (this.streamBuf.length >= 16) {
        const magicIdx = this.streamBuf.indexOf(Buffer.from('NOVA'));
        if (magicIdx === -1) {
          if (this.streamBuf.length > 4) this.streamBuf = this.streamBuf.subarray(this.streamBuf.length - 4);
          break;
        }
        if (magicIdx > 0) this.streamBuf = this.streamBuf.subarray(magicIdx);
        if (this.streamBuf.length < 16) break;

        const payloadLen = this.streamBuf.readUInt32LE(4);
        const totalSize = 16 + payloadLen;
        if (this.streamBuf.length < totalSize) break;

        const timestamp = this.streamBuf.readBigInt64LE(8);
        const jpegData = this.streamBuf.subarray(16, totalSize);
        const wsFrame = Buffer.alloc(1 + 8 + jpegData.length);
        wsFrame.writeUInt8(0x01, 0);
        wsFrame.writeBigInt64LE(timestamp, 1);
        jpegData.copy(wsFrame, 9);

        this.onFrameCallback(wsFrame);
        this.streamBuf = this.streamBuf.subarray(totalSize);
        if (this.captureWatchdog) clearTimeout(this.captureWatchdog);
        this.isCapturing = false;
      }
    });
    return true;
  }

  requestFrame(quality = 60) {
    if (!this.isReady || this.isCapturing) return;
    if (this.agentProcess) {
      try {
        this.isCapturing = true;
        this.agentProcess.stdin.write('CAP ' + quality + '\n');
        if (this.captureWatchdog) clearTimeout(this.captureWatchdog);
        this.captureWatchdog = setTimeout(() => { this.isCapturing = false; }, 180);
      } catch (e) {
        this.isCapturing = false;
      }
      return;
    }

    if (this.useCliFallback) {
      this.isCapturing = true;
      execFile('/usr/sbin/screencapture', ['-x', '-t', 'jpg', this.tmpCapPath], (err) => {
        if (!err) {
          fs.readFile(this.tmpCapPath, (rErr, data) => {
            this.isCapturing = false;
            if (!rErr && data && data.length > 100) this.emitBinaryFrame(data);
          });
        } else {
          this.isCapturing = false;
        }
      });
    }
  }

  sendInput(command) {
    if (!this.isReady) return;
    let cmd = command;
    if (cmd.startsWith('MOUSE_MOVE ')) cmd = cmd.replace('MOUSE_MOVE ', 'MOVE ');
    else if (cmd.startsWith('MOUSE_DOWN ')) cmd = cmd.replace('MOUSE_DOWN ', 'MDOWN ');
    else if (cmd.startsWith('MOUSE_UP ')) cmd = cmd.replace('MOUSE_UP ', 'MUP ');
    else if (cmd.startsWith('MOUSE_WHEEL ')) cmd = cmd.replace('MOUSE_WHEEL ', 'WHEEL ');
    else if (cmd.startsWith('KEY_DOWN ')) cmd = cmd.replace('KEY_DOWN ', 'KDOWN ');
    else if (cmd.startsWith('KEY_UP ')) cmd = cmd.replace('KEY_UP ', 'KUP ');

    if (this.agentProcess) {
      try { this.agentProcess.stdin.write(cmd + '\n'); } catch (e) {}
      return;
    }

    const parts = cmd.split(' ');
    const op = parts[0];
    if (op === 'MOVE' && parts.length >= 3) {
      this.cursorX = Math.round(Number(parts[1]) || this.cursorX);
      this.cursorY = Math.round(Number(parts[2]) || this.cursorY);
      if (this.hasCliclick) execFile('cliclick', [`m:${this.cursorX},${this.cursorY}`], () => {});
    } else if (op === 'MDOWN' && this.hasCliclick) {
      const btn = Number(parts[1]) || 0;
      if (btn === 0) execFile('cliclick', [`dd:${this.cursorX},${this.cursorY}`], () => {});
      else if (btn === 2) execFile('cliclick', [`rc:${this.cursorX},${this.cursorY}`], () => {});
    } else if (op === 'MUP' && this.hasCliclick) {
      if ((Number(parts[1]) || 0) === 0) execFile('cliclick', [`du:${this.cursorX},${this.cursorY}`], () => {});
    } else if (op === 'DBLCLICK' && this.hasCliclick) {
      execFile('cliclick', [`dc:${this.cursorX},${this.cursorY}`], () => {});
    } else if (op === 'KDOWN' && parts[1]) {
      const macKey = toMacKeyCode(parts[1]);
      if (macKey !== null) {
        execFile('osascript', ['-e', `tell application "System Events" to key code ${macKey}`], () => {});
      }
    } else if (op === 'TEXT' && parts[1]) {
      const text = Buffer.from(parts[1], 'base64').toString('utf8');
      const escaped = text.replace(/\\/g, '\\\\').replace(/"/g, '\\"');
      execFile('osascript', ['-e', `tell application "System Events" to keystroke "${escaped}"`], () => {});
    }
  }

  getScreenDim() {
    return { width: this.screenWidth, height: this.screenHeight };
  }
}

module.exports = MacOsAgent;
