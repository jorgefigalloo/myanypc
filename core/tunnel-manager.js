const fs = require('fs');
const path = require('path');
const https = require('https');
const { spawn, execFileSync } = require('child_process');

function getBinDir() {
  const { getAppDataDir } = require('./config');
  return path.join(getAppDataDir(), 'bin');
}

let tunnelProcess = null;
let publicTunnelUrl = null;
let lastTunnelError = null;
let isDownloading = false;
let tunnelReadyCallbacks = [];
let forceHttp2 = false;
let quicWatchdogTimer = null;
let healthCheckTimer = null;
let consecutiveHealthFailures = 0;

function getTunnelUrl() {
  return publicTunnelUrl;
}

function getTunnelError() {
  return lastTunnelError;
}

function getCloudflaredSpec() {
  const binDir = getBinDir();
  if (process.platform === 'win32') {
    const file = 'cloudflared.exe';
    const url = process.arch === 'ia32'
      ? 'https://github.com/cloudflare/cloudflared/releases/latest/download/cloudflared-windows-386.exe'
      : 'https://github.com/cloudflare/cloudflared/releases/latest/download/cloudflared-windows-amd64.exe';
    return {
      candidates: [
        path.join(__dirname, '..', 'cloudflared.exe'),
        path.join(binDir, file),
        'C:\\Program Files\\cloudflared\\cloudflared.exe',
        'C:\\Program Files (x86)\\cloudflared\\cloudflared.exe'
      ],
      destPath: path.join(binDir, file),
      downloadUrl: url,
      isTgz: false
    };
  }
  if (process.platform === 'darwin') {
    const url = process.arch === 'arm64'
      ? 'https://github.com/cloudflare/cloudflared/releases/latest/download/cloudflared-darwin-arm64.tgz'
      : 'https://github.com/cloudflare/cloudflared/releases/latest/download/cloudflared-darwin-amd64.tgz';
    return {
      candidates: [
        path.join(binDir, 'cloudflared'),
        '/opt/homebrew/bin/cloudflared',
        '/usr/local/bin/cloudflared'
      ],
      destPath: path.join(binDir, 'cloudflared'),
      downloadUrl: url,
      isTgz: true
    };
  }
  const linuxUrl = process.arch === 'arm64'
    ? 'https://github.com/cloudflare/cloudflared/releases/latest/download/cloudflared-linux-arm64'
    : (process.arch === 'arm'
      ? 'https://github.com/cloudflare/cloudflared/releases/latest/download/cloudflared-linux-arm'
      : 'https://github.com/cloudflare/cloudflared/releases/latest/download/cloudflared-linux-amd64');
  return {
    candidates: [
      path.join(binDir, 'cloudflared'),
      '/usr/local/bin/cloudflared',
      '/usr/bin/cloudflared'
    ],
    destPath: path.join(binDir, 'cloudflared'),
    downloadUrl: linuxUrl,
    isTgz: false
  };
}

function onTunnelReady(cb) {
  if (typeof cb === 'function') {
    tunnelReadyCallbacks.push(cb);
    if (publicTunnelUrl) {
      try { cb(publicTunnelUrl); } catch (e) {}
    }
  }
}

function downloadFileWithRedirects(url, destPath, callback, redirectsLeft = 5) {
  if (redirectsLeft <= 0) return callback(new Error('Too many redirects'));

  https.get(url, { headers: { 'User-Agent': 'AnyPC-Enterprise' } }, (res) => {
    if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location) {
      res.resume();
      return downloadFileWithRedirects(res.headers.location, destPath, callback, redirectsLeft - 1);
    }
    if (res.statusCode !== 200) {
      res.resume();
      return callback(new Error('HTTP status ' + res.statusCode));
    }

    const tempPath = destPath + '.tmp';
    const fileStream = fs.createWriteStream(tempPath);
    res.pipe(fileStream);

    fileStream.on('finish', () => {
      fileStream.close(() => {
        try {
          if (fs.existsSync(destPath)) fs.unlinkSync(destPath);
          fs.renameSync(tempPath, destPath);
          callback(null);
        } catch (err) {
          callback(err);
        }
      });
    });

    fileStream.on('error', (err) => {
      try { fs.unlinkSync(tempPath); } catch (e) {}
      callback(err);
    });
  }).on('error', (err) => {
    callback(err);
  });
}

function ensureAndStartTunnel(localPort = 5050) {
  if (tunnelProcess) return;

  const spec = getCloudflaredSpec();
  const existingBin = spec.candidates.find((p) => fs.existsSync(p));
  if (existingBin) {
    spawnTunnel(existingBin, localPort);
    return;
  }

  if (isDownloading) return;
  isDownloading = true;
  console.log('[Tunnel] Descargando motor de túnel Cloudflare para acceso por Internet...');
  try { fs.mkdirSync(path.dirname(spec.destPath), { recursive: true }); } catch (e) {}

  const downloadTarget = spec.isTgz ? spec.destPath + '.tgz' : spec.destPath;
  downloadFileWithRedirects(spec.downloadUrl, downloadTarget, (err) => {
    isDownloading = false;
    if (err) {
      lastTunnelError = 'No se pudo descargar cloudflared: ' + err.message;
      console.warn('[Tunnel] No se pudo descargar cloudflared automáticamente:', err.message);
      return;
    }
    try {
      if (spec.isTgz) {
        execFileSync('tar', ['-xzf', downloadTarget, '-C', path.dirname(spec.destPath)]);
        try { fs.unlinkSync(downloadTarget); } catch (e) {}
      }
      if (process.platform !== 'win32' && fs.existsSync(spec.destPath)) {
        fs.chmodSync(spec.destPath, 0o755);
      }
    } catch (e) {
      lastTunnelError = 'Error preparando binario cloudflared: ' + e.message;
      console.warn('[Tunnel]', lastTunnelError);
      return;
    }
    lastTunnelError = null;
    console.log('[Tunnel] Motor cloudflared descargado correctamente. Iniciando túnel...');
    spawnTunnel(spec.destPath, localPort);
  });
}

function switchToHttp2AndRestart(proc, localPort, reason) {
  if (forceHttp2 || publicTunnelUrl) return;
  forceHttp2 = true;
  if (quicWatchdogTimer) {
    clearTimeout(quicWatchdogTimer);
    quicWatchdogTimer = null;
  }
  console.warn(`[Tunnel] ${reason} Cambiando a --protocol http2 (TCP 7844) para firewall/FortiGate...`);
  try {
    if (proc && !proc.killed) proc.kill();
  } catch (e) {}
}

function spawnTunnel(binPath, localPort) {
  try {
    const args = ['tunnel', '--url', `http://127.0.0.1:${localPort}`];
    if (forceHttp2) args.push('--protocol', 'http2');
    args.push('--no-autoupdate');

    const proc = spawn(
      binPath,
      args,
      { stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true }
    );
    tunnelProcess = proc;

    if (quicWatchdogTimer) {
      clearTimeout(quicWatchdogTimer);
      quicWatchdogTimer = null;
    }
    if (!forceHttp2) {
      quicWatchdogTimer = setTimeout(() => {
        if (tunnelProcess === proc && !publicTunnelUrl && !forceHttp2) {
          switchToHttp2AndRestart(proc, localPort, 'Tiempo agotado esperando QUIC (UDP 7844).');
        }
      }, 16000);
    }

    const handleOutput = (data) => {
      const text = data.toString('utf8');
      const match = text.match(/https:\/\/[a-z0-9-]+\.trycloudflare\.com/i);
      if (match && match[0] && match[0] !== publicTunnelUrl) {
        if (quicWatchdogTimer) {
          clearTimeout(quicWatchdogTimer);
          quicWatchdogTimer = null;
        }
        publicTunnelUrl = match[0];
        lastTunnelError = null;
        consecutiveHealthFailures = 0;
        console.log(`🌐 [Internet / WAN] Túnel Público Activo${forceHttp2 ? ' (HTTP/2)' : ''}: ${publicTunnelUrl}`);
        if (!healthCheckTimer) {
          healthCheckTimer = setInterval(() => {
            if (!publicTunnelUrl || !tunnelProcess) return;
            const req = https.get(`${publicTunnelUrl.replace(/\/+$/, '')}/api/info`, { timeout: 6000 }, (res) => {
              let b = '';
              res.on('data', (c) => (b += c));
              res.on('end', () => {
                if (res.statusCode === 200 && b.includes('"deviceId"')) {
                  consecutiveHealthFailures = 0;
                } else {
                  handleUnhealthy();
                }
              });
            });
            const handleUnhealthy = () => {
              consecutiveHealthFailures++;
              if (consecutiveHealthFailures >= 2) {
                consecutiveHealthFailures = 0;
                console.warn(`[Tunnel] Túnel público (${publicTunnelUrl}) dejó de responder; reiniciando cloudflared...`);
                const dying = tunnelProcess;
                publicTunnelUrl = null;
                try { if (dying && !dying.killed) dying.kill(); } catch (e) {}
              }
            };
            req.on('timeout', () => { req.destroy(); handleUnhealthy(); });
            req.on('error', handleUnhealthy);
          }, 90000);
        }
        for (const cb of tunnelReadyCallbacks) {
          try { cb(publicTunnelUrl); } catch (e) {}
        }
        return;
      }

      if (!forceHttp2 && !publicTunnelUrl) {
        const lower = text.toLowerCase();
        if (
          lower.includes('failed to dial to edge with quic') ||
          lower.includes('timeout: no recent network activity') ||
          lower.includes('quic: no recent network activity')
        ) {
          switchToHttp2AndRestart(proc, localPort, 'QUIC (UDP 7844) bloqueado o sin respuesta.');
        }
      }
    };

    proc.stdout.on('data', handleOutput);
    proc.stderr.on('data', handleOutput);

    proc.on('exit', (code) => {
      if (quicWatchdogTimer) {
        clearTimeout(quicWatchdogTimer);
        quicWatchdogTimer = null;
      }
      console.warn(`[Tunnel] cloudflared salió con código ${code}. Reiniciando túnel en ${forceHttp2 ? 500 : 3000}ms...`);
      if (tunnelProcess === proc) tunnelProcess = null;
      publicTunnelUrl = null;
      setTimeout(() => ensureAndStartTunnel(localPort), forceHttp2 ? 500 : 3000);
    });

    proc.on('error', (err) => {
      if (quicWatchdogTimer) {
        clearTimeout(quicWatchdogTimer);
        quicWatchdogTimer = null;
      }
      lastTunnelError = 'Error al iniciar cloudflared: ' + err.message;
      console.warn('[Tunnel] Error al iniciar cloudflared:', err.message);
      if (tunnelProcess === proc) tunnelProcess = null;
    });
  } catch (e) {
    lastTunnelError = 'Excepción al lanzar cloudflared: ' + e.message;
    console.warn('[Tunnel] Excepción al lanzar cloudflared:', e.message);
  }
}

function stopTunnel() {
  if (quicWatchdogTimer) { clearTimeout(quicWatchdogTimer); quicWatchdogTimer = null; }
  if (healthCheckTimer) { clearInterval(healthCheckTimer); healthCheckTimer = null; }
  const proc = tunnelProcess;
  tunnelProcess = null;
  publicTunnelUrl = null;
  if (proc && !proc.killed) {
    try { proc.kill(); } catch (e) {}
  }
}

module.exports = {
  ensureAndStartTunnel,
  stopTunnel,
  getTunnelUrl,
  getTunnelError,
  onTunnelReady
};

