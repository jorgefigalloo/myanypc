const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');
const MacOsAgent = require('./platform/macos-agent');
const LinuxAgent = require('./platform/linux-agent');

class AgentManager {
  constructor(options = {}) {
    if (process.platform === 'darwin') {
      return new MacOsAgent(options);
    }
    if (process.platform === 'linux') {
      return new LinuxAgent(options);
    }

    let p = options.agentPath || path.join(__dirname, '..', 'NovaDeskAgent.exe');
    if (!fs.existsSync(p)) {
      const alt = path.join(__dirname, '..', 'agent', 'NovaDeskAgent.exe');
      if (fs.existsSync(alt)) p = alt;
    }
    this.agentPath = p;
    this.onFrameCallback = options.onFrame || (() => {});
    this.agentProcess = null;
    this.isReady = false;
    this.isCapturing = false;
    this.captureWatchdog = null;
    this.screenWidth = 1366;
    this.screenHeight = 768;
    this.streamBuf = Buffer.alloc(0);
  }

  start() {
    if (!fs.existsSync(this.agentPath)) {
      console.error('[AgentManager] Binary not found at:', this.agentPath);
      return false;
    }

    try {
      this.agentProcess = spawn(this.agentPath, [], {
        stdio: ['pipe', 'pipe', 'pipe']
      });

      this.agentProcess.stderr.on('data', (data) => {
        const text = data.toString().trim();
        if (text.startsWith('ANYPC_READY:') || text.startsWith('NOVA_READY:')) {
          const dims = text.split(':')[1].split('x');
          this.screenWidth = parseInt(dims[0], 10) || 1366;
          this.screenHeight = parseInt(dims[1], 10) || 768;
          this.isReady = true;
          console.log('[AnyPCAgent] Ready - Display: ' + this.screenWidth + 'x' + this.screenHeight);
        } else if (text.startsWith('SIZE:')) {
          const dims = text.replace('SIZE:', '').split('x');
          this.screenWidth = parseInt(dims[0], 10) || this.screenWidth;
          this.screenHeight = parseInt(dims[1], 10) || this.screenHeight;
        }
      });

      this.agentProcess.on('exit', (code) => {
        console.warn('[AnyPCAgent] Exited with code ' + code + '. Restarting in 1s...');
        this.isReady = false;
        if (this.captureWatchdog) clearTimeout(this.captureWatchdog);
        setTimeout(() => this.start(), 1000);
      });

      this.streamBuf = Buffer.alloc(0);
      this.agentProcess.stdout.on('data', (chunk) => {
        this.streamBuf = Buffer.concat([this.streamBuf, chunk]);

        while (this.streamBuf.length >= 16) {
          const magicIndex = this.streamBuf.indexOf(Buffer.from('NOVA'));
          if (magicIndex === -1) {
            if (this.streamBuf.length > 4) {
              this.streamBuf = this.streamBuf.subarray(this.streamBuf.length - 4);
            }
            break;
          }
          if (magicIndex > 0) {
            this.streamBuf = this.streamBuf.subarray(magicIndex);
          }

          if (this.streamBuf.length < 16) break;

          const payloadLen = this.streamBuf.readUInt32LE(4);
          const totalFrameSize = 16 + payloadLen;

          if (this.streamBuf.length < totalFrameSize) break;

          const timestamp = this.streamBuf.readBigInt64LE(8);
          const jpegData = this.streamBuf.subarray(16, totalFrameSize);

          const wsFrame = Buffer.alloc(1 + 8 + jpegData.length);
          wsFrame.writeUInt8(0x01, 0);
          wsFrame.writeBigInt64LE(timestamp, 1);
          jpegData.copy(wsFrame, 9);

          this.onFrameCallback(wsFrame);
          this.streamBuf = this.streamBuf.subarray(totalFrameSize);
          if (this.captureWatchdog) clearTimeout(this.captureWatchdog);
          this.isCapturing = false;
        }
      });

      return true;
    } catch (e) {
      console.error('[AgentManager] Spawn error:', e);
      return false;
    }
  }

  requestFrame(quality = 60) {
    if (!this.isReady || !this.agentProcess || this.isCapturing) return;
    try {
      this.isCapturing = true;
      this.agentProcess.stdin.write('CAP ' + quality + '\n');
      if (this.captureWatchdog) clearTimeout(this.captureWatchdog);
      this.captureWatchdog = setTimeout(() => { this.isCapturing = false; }, 120);
    } catch (e) {
      this.isCapturing = false;
    }
  }

  sendInput(command) {
    if (!this.agentProcess || !this.isReady) return;
    try {
      let cmd = command;
      if (cmd.startsWith('MOUSE_MOVE ')) cmd = cmd.replace('MOUSE_MOVE ', 'MOVE ');
      else if (cmd.startsWith('MOUSE_DOWN ')) cmd = cmd.replace('MOUSE_DOWN ', 'MDOWN ');
      else if (cmd.startsWith('MOUSE_UP ')) cmd = cmd.replace('MOUSE_UP ', 'MUP ');
      else if (cmd.startsWith('MOUSE_WHEEL ')) cmd = cmd.replace('MOUSE_WHEEL ', 'WHEEL ');
      else if (cmd.startsWith('KEY_DOWN ')) cmd = cmd.replace('KEY_DOWN ', 'KDOWN ');
      else if (cmd.startsWith('KEY_UP ')) cmd = cmd.replace('KEY_UP ', 'KUP ');
      this.agentProcess.stdin.write(cmd + '\n');
    } catch (e) {
      console.error('[AgentManager] Input error:', e.message);
    }
  }

  getScreenDim() {
    return { width: this.screenWidth, height: this.screenHeight };
  }
}

module.exports = AgentManager;
