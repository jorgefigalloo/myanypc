const fs = require('fs');
const path = require('path');
const os = require('os');
const { execFile, execFileSync, spawn } = require('child_process');
const { toX11KeySym, toX11KeySymCode } = require('./vk-map');

const X11_ONLY_TOOLS = new Set(['ffmpeg', 'scrot', 'import']);
const WAYLAND_AGENT_PATH = path.join(__dirname, '..', '..', 'agent', 'linux', 'anypc-wayland-agent.py');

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
    // Only silent native Wayland backends — never XWayland black-frame grabbers or noisy gnome-screenshot
    return ['wayland-portal', 'grim', 'spectacle'];
  }
  return ['ffmpeg', 'scrot', 'import', 'spectacle'];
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
    this.isSystemService = Boolean(
      process.env.ANYPC_SYSTEM_SERVICE === '1' ||
      (typeof process.getuid === 'function' && process.getuid() === 0)
    );
    this.isWayland = !this.isSystemService && Boolean(
      process.env.WAYLAND_DISPLAY ||
      (process.env.XDG_SESSION_TYPE || '').toLowerCase() === 'wayland'
    );
    this.xauthority = process.env.XAUTHORITY || '';
    this.lastX11ResolveAt = 0;
    this.display = this.detectDisplay();
    this.resolveActiveX11Env(true);
    this.captureBackends = [];
    this.captureTool = null;
    this.inputTool = null;
    this.consecutiveErrors = 0;
    this.lastCaptureError = '';
    this.lastErrorEmitAt = 0;
    this.tmpCapPath = path.join(os.tmpdir(), `anypc_linux_${process.pid}.jpg`);
    this.tmpPngPath = path.join(os.tmpdir(), `anypc_linux_${process.pid}.png`);

    // Native Wayland portal state
    this.portalProcess = null;
    this.portalReady = false;
    this.portalStreamBuf = Buffer.alloc(0);
    this.lastPortalQuality = 55;
    this.portalCooldownUntil = 0;
  }

  detectDisplay() {
    if (process.env.DISPLAY) return process.env.DISPLAY;
    try {
      if (fs.existsSync('/tmp/.X11-unix/X0')) return ':0';
      if (fs.existsSync('/tmp/.X11-unix/X1')) return ':1';
    } catch (e) {}
    return ':0';
  }

  resolveActiveX11Env(forceRefresh = false) {
    const now = Date.now();
    if (!forceRefresh && this.xauthority && fs.existsSync(this.xauthority) && (now - this.lastX11ResolveAt < 10000)) {
      return;
    }
    this.lastX11ResolveAt = now;

    // 1. Inspect running Xorg/X processes to obtain the exact active :N display and -auth cookie
    // Works across GDM3 (Ubuntu/Debian), LightDM (Mint/Xubuntu), SDDM (KDE/Arch), both before & after login!
    try {
      const psOut = execFileSync('ps', ['-eo', 'args'], { encoding: 'utf8', timeout: 2000 });
      const lines = psOut.split('\n');
      const candidates = [];
      for (const line of lines) {
        if (!/(?:^|\/)(?:Xorg|X|Xwayland)\b/.test(line)) continue;
        if (line.includes('Xwayland') && !this.isSystemService) continue;
        const dispMatch = line.match(/\s(:\d+(?:\.\d+)?)(?:\s|$)/);
        const authMatch = line.match(/(?:-auth|--auth)\s+(\S+)/);
        const disp = dispMatch ? dispMatch[1] : null;
        const auth = authMatch ? authMatch[1] : null;
        if (disp && auth && fs.existsSync(auth)) {
          // Prefer non-greeter user Xorg (:1 / /run/user/1000) when both greeter and user session exist
          const isUserSession = /\/run\/user\/[1-9]\d{3,}|\/home\//.test(auth);
          candidates.push({ disp, auth, priority: isUserSession ? 2 : 1 });
        }
      }
      if (candidates.length > 0) {
        candidates.sort((a, b) => b.priority - a.priority);
        this.display = candidates[0].disp;
        this.xauthority = candidates[0].auth;
        return;
      }
    } catch (e) {}

    // 2. Fallback: scan standard LightDM / GDM / SDDM / user Xauthority locations
    const fallbackAuths = [
      process.env.XAUTHORITY,
      '/var/run/lightdm/root/:0',
      '/var/run/lightdm/root/:1',
      '/run/lightdm/root/:0'
    ].filter(Boolean);

    try {
      if (fs.existsSync('/run/user')) {
        for (const uidDir of fs.readdirSync('/run/user')) {
          const gdmAuth = `/run/user/${uidDir}/gdm/Xauthority`;
          if (fs.existsSync(gdmAuth)) fallbackAuths.push(gdmAuth);
          const mutterAuth = `/run/user/${uidDir}/.mutter-Xwaylandauth`;
          if (fs.existsSync(mutterAuth)) fallbackAuths.push(mutterAuth);
        }
      }
    } catch (e) {}

    try {
      if (fs.existsSync('/var/run/sddm')) {
        for (const f of fs.readdirSync('/var/run/sddm')) {
          fallbackAuths.push(path.join('/var/run/sddm', f));
        }
      }
    } catch (e) {}

    for (const candidate of fallbackAuths) {
      try {
        if (candidate && fs.existsSync(candidate)) {
          this.xauthority = candidate;
          break;
        }
      } catch (e) {}
    }

    if (!this.display) this.display = this.detectDisplay();
  }

  getX11Env() {
    if (this.isSystemService) {
      this.resolveActiveX11Env(false);
    }
    const env = { ...process.env, DISPLAY: this.display };
    if (this.xauthority) env.XAUTHORITY = this.xauthority;
    return env;
  }

  emitBinaryFrame(imageData) {
    const wsFrame = Buffer.alloc(1 + 8 + imageData.length);
    wsFrame.writeUInt8(0x01, 0);
    wsFrame.writeBigInt64LE(BigInt(Date.now()), 1);
    imageData.copy(wsFrame, 9);
    this.onFrameCallback(wsFrame);
  }

  emitCaptureError(msg, bypassThrottle = false) {
    const now = Date.now();
    if (!bypassThrottle && now - this.lastErrorEmitAt < 3500) return;
    this.lastErrorEmitAt = now;
    this.onCaptureErrorCallback(msg);
  }

  detectScreenSize() {
    const env = this.getX11Env();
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
      return 'Para transmitir y controlar en Wayland ejecuta el instalador actualizado (install-linux.sh) para instalar python3-gi y gstreamer1.0-pipewire, o elige "Ubuntu on Xorg" al iniciar sesión.';
    }
    return 'Esta PC Linux no tiene herramienta de captura funcional. Ejecuta en la PC Linux: sudo apt update && sudo apt install -y scrot ffmpeg xdotool xclip';
  }

  startWaylandPortalAgent() {
    if (this.portalProcess || Date.now() < this.portalCooldownUntil) return;
    if (!fs.existsSync(WAYLAND_AGENT_PATH) || !commandExists('python3')) {
      this.captureTool = null;
      this.lastCaptureError = this.buildNoBackendMessage();
      this.emitCaptureError(this.lastCaptureError, true);
      return;
    }

    this.portalReady = false;
    this.portalStreamBuf = Buffer.alloc(0);
    try {
      const proc = spawn('python3', [WAYLAND_AGENT_PATH], {
        stdio: ['pipe', 'pipe', 'pipe'],
        env: process.env
      });
      this.portalProcess = proc;

      proc.stderr.on('data', (chunk) => {
        const lines = chunk.toString('utf8').split('\n').map((s) => s.trim()).filter(Boolean);
        for (const line of lines) {
          if (line === 'ANYPC_PORTAL_WAITING') {
            this.lastCaptureError = 'En la PC Linux apareció la ventana del sistema: pulsa [Compartir / Permitir] para habilitar video y control remoto en Wayland.';
            this.emitCaptureError(this.lastCaptureError, true);
            console.log('[LinuxAgent] Esperando confirmación en el diálogo Portal Wayland...');
          } else if (line.startsWith('ANYPC_READY:')) {
            const dims = line.split(':')[1].split('x');
            this.screenWidth = parseInt(dims[0], 10) || this.screenWidth;
            this.screenHeight = parseInt(dims[1], 10) || this.screenHeight;
            this.portalReady = true;
            this.lastCaptureError = '';
            console.log(`[LinuxAgent] Wayland Portal activo (${this.screenWidth}x${this.screenHeight}) vía PipeWire/RemoteDesktop`);
          } else if (line.startsWith('SIZE:')) {
            const dims = line.replace('SIZE:', '').split('x');
            this.screenWidth = parseInt(dims[0], 10) || this.screenWidth;
            this.screenHeight = parseInt(dims[1], 10) || this.screenHeight;
          } else if (line.startsWith('ANYPC_WAYLAND_ERROR:')) {
            const msg = line.slice('ANYPC_WAYLAND_ERROR:'.length).trim();
            this.lastCaptureError = msg;
            this.emitCaptureError(msg, true);
            console.warn('[LinuxAgent Wayland]', msg);
          }
        }
      });

      proc.stdout.on('data', (chunk) => {
        this.portalStreamBuf = Buffer.concat([this.portalStreamBuf, chunk]);
        while (this.portalStreamBuf.length >= 16) {
          const magicIdx = this.portalStreamBuf.indexOf(Buffer.from('NOVA'));
          if (magicIdx === -1) {
            if (this.portalStreamBuf.length > 4) {
              this.portalStreamBuf = this.portalStreamBuf.subarray(this.portalStreamBuf.length - 4);
            }
            break;
          }
          if (magicIdx > 0) this.portalStreamBuf = this.portalStreamBuf.subarray(magicIdx);
          if (this.portalStreamBuf.length < 16) break;

          const payloadLen = this.portalStreamBuf.readUInt32LE(4);
          const totalSize = 16 + payloadLen;
          if (this.portalStreamBuf.length < totalSize) break;

          const ts = this.portalStreamBuf.readBigInt64LE(8);
          const jpg = this.portalStreamBuf.subarray(16, totalSize);
          const wsFrame = Buffer.alloc(1 + 8 + jpg.length);
          wsFrame.writeUInt8(0x01, 0);
          wsFrame.writeBigInt64LE(ts, 1);
          jpg.copy(wsFrame, 9);

          this.portalReady = true;
          this.lastCaptureError = '';
          this.onFrameCallback(wsFrame);
          this.portalStreamBuf = this.portalStreamBuf.subarray(totalSize);
        }
      });

      proc.on('exit', (code) => {
        console.warn(`[LinuxAgent] Agente Wayland Portal finalizó (código ${code}).`);
        this.portalProcess = null;
        this.portalReady = false;
        this.portalCooldownUntil = Date.now() + (code === 2 ? 15000 : 4000);
        if (code === 2) {
          // Missing GI/PipeWire dependencies: see if grim or spectacle is available
          const alt = this.captureBackends.find((b) => b !== 'wayland-portal');
          if (alt) {
            this.captureTool = alt;
            this.probeWorkingBackend(this.captureBackends.indexOf(alt));
          }
        }
      });
    } catch (e) {
      this.portalProcess = null;
      this.lastCaptureError = 'Error iniciando agente Wayland: ' + e.message;
      this.emitCaptureError(this.lastCaptureError, true);
    }
  }

  runCaptureBackend(tool, quality, cb) {
    const env = this.getX11Env();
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
      if (candidate === 'wayland-portal') {
        this.isProbing = false;
        this.captureTool = 'wayland-portal';
        this.inputTool = 'wayland-portal';
        return;
      }

      this.runCaptureBackend(candidate, 55, (err, buf) => {
        if (err || !buf) {
          console.warn(`[LinuxAgent] Backend "${candidate}" falló en prueba (${err ? err.message : 'vacío'}); probando siguiente...`);
          return tryIdx(idx + 1);
        }
        this.isProbing = false;
        this.captureTool = candidate;
        this.consecutiveErrors = 0;
        this.lastCaptureError = '';
        console.log(`[LinuxAgent] Backend verificado: ${candidate} (${this.screenWidth}x${this.screenHeight}, wayland=${this.isWayland}, input=${this.inputTool || 'solo-ver'})`);
      });
    };

    tryIdx(startIdx);
  }

  start() {
    this.detectScreenSize();

    this.captureBackends = getOrderedBackends(this.isWayland).filter((t) => {
      if (t === 'wayland-portal') return commandExists('python3') && fs.existsSync(WAYLAND_AGENT_PATH);
      return commandExists(t);
    });

    if (this.isWayland && this.captureBackends.includes('wayland-portal')) {
      this.captureTool = 'wayland-portal';
      this.inputTool = 'wayland-portal';
    } else {
      if (commandExists('xdotool') && !this.isWayland) this.inputTool = 'xdotool';
      else if (commandExists('ydotool')) this.inputTool = 'ydotool';
      else if (commandExists('xdotool')) this.inputTool = 'xdotool';
      this.captureTool = this.captureBackends[0] || null;
    }

    if (!this.inputTool) {
      console.warn('[LinuxAgent] No se encontró herramienta de entrada para mover ratón/teclado.');
    }

    this.isReady = true;
    if (!this.captureTool) {
      this.lastCaptureError = this.buildNoBackendMessage();
      console.warn('[LinuxAgent]', this.lastCaptureError);
    } else {
      console.log(`[LinuxAgent] Detectado (${this.screenWidth}x${this.screenHeight}, wayland=${this.isWayland}) candidatos=[${this.captureBackends.join(',')}] entrada=${this.inputTool || 'solo-ver'}`);
      if (this.captureTool !== 'wayland-portal') {
        this.probeWorkingBackend(0);
      }
    }
    return this.isReady;
  }

  requestFrame(quality = 60) {
    if (!this.isReady || this.isProbing) return;
    if (this.captureTool === 'wayland-portal') {
      if (!this.portalProcess) {
        this.startWaylandPortalAgent();
        return;
      }
      if (this.portalReady && Math.abs(quality - this.lastPortalQuality) >= 5) {
        this.lastPortalQuality = quality;
        try { this.portalProcess.stdin.write(`QUALITY ${Math.round(quality)}\n`); } catch (_) {}
      } else if (!this.portalReady && this.lastCaptureError) {
        this.emitCaptureError(this.lastCaptureError);
      }
      return;
    }

    if (this.isCapturing) return;
    if (!this.captureTool) {
      this.emitCaptureError(this.lastCaptureError || this.buildNoBackendMessage());
      return;
    }

    this.isCapturing = true;
    const activeTool = this.captureTool;
    this.runCaptureBackend(activeTool, quality, (err, data) => {
      this.isCapturing = false;
      if (!err && data) {
        this.consecutiveErrors = 0;
        this.lastCaptureError = '';
        this.emitBinaryFrame(data);
        return;
      }

      this.consecutiveErrors++;
      if (this.consecutiveErrors === 1 || this.consecutiveErrors % 5 === 0) {
        console.warn(`[LinuxAgent] Error capturando con ${activeTool}:`, err ? err.message : 'desconocido');
      }
      if (this.consecutiveErrors === 2 && this.isSystemService) {
        // Re-detect active X11 DISPLAY/XAUTHORITY (handles GDM/LightDM login -> user desktop transition seamlessly)
        this.resolveActiveX11Env(true);
        this.detectScreenSize();
      }
      if (this.consecutiveErrors >= 3) {
        if (this.isSystemService) {
          this.resolveActiveX11Env(true);
          this.detectScreenSize();
        }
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
    let cmd = command;
    if (cmd.startsWith('MOUSE_MOVE ')) cmd = cmd.replace('MOUSE_MOVE ', 'MOVE ');
    else if (cmd.startsWith('MOUSE_DOWN ')) cmd = cmd.replace('MOUSE_DOWN ', 'MDOWN ');
    else if (cmd.startsWith('MOUSE_UP ')) cmd = cmd.replace('MOUSE_UP ', 'MUP ');
    else if (cmd.startsWith('MOUSE_WHEEL ')) cmd = cmd.replace('MOUSE_WHEEL ', 'WHEEL ');
    else if (cmd.startsWith('KEY_DOWN ')) cmd = cmd.replace('KEY_DOWN ', 'KDOWN ');
    else if (cmd.startsWith('KEY_UP ')) cmd = cmd.replace('KEY_UP ', 'KUP ');

    const parts = cmd.split(' ');
    const op = parts[0];

    if (this.inputTool === 'wayland-portal') {
      if (!this.portalProcess || !this.portalProcess.stdin || this.portalProcess.killed) return;
      try {
        if ((op === 'KDOWN' || op === 'KUP') && parts[1]) {
          const ks = toX11KeySymCode(parts[1]);
          if (ks !== null) {
            this.portalProcess.stdin.write(`${op} ${ks}\n`);
          }
        } else {
          this.portalProcess.stdin.write(`${cmd}\n`);
        }
      } catch (_) {}
      return;
    }

    const env = this.getX11Env();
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
