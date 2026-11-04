const fs = require('fs');
const path = require('path');
const https = require('https');
const { spawn } = require('child_process');

const CLOUDFLARED_PATH = path.join(__dirname, '..', 'cloudflared.exe');
const CLOUDFLARED_DOWNLOAD_URL = 'https://github.com/cloudflare/cloudflared/releases/latest/download/cloudflared-windows-amd64.exe';

let tunnelProcess = null;
let publicTunnelUrl = null;
let isDownloading = false;
let tunnelReadyCallbacks = [];

function getTunnelUrl() {
  return publicTunnelUrl;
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

  if (fs.existsSync(CLOUDFLARED_PATH)) {
    spawnTunnel(CLOUDFLARED_PATH, localPort);
    return;
  }

  if (isDownloading) return;
  isDownloading = true;
  console.log('[Tunnel] Descargando motor de túnel Cloudflare para acceso por Internet...');

  downloadFileWithRedirects(CLOUDFLARED_DOWNLOAD_URL, CLOUDFLARED_PATH, (err) => {
    isDownloading = false;
    if (err) {
      console.warn('[Tunnel] No se pudo descargar cloudflared automáticamente:', err.message);
      return;
    }
    console.log('[Tunnel] Motor cloudflared descargado correctamente. Iniciando túnel...');
    spawnTunnel(CLOUDFLARED_PATH, localPort);
  });
}

function spawnTunnel(binPath, localPort) {
  try {
    tunnelProcess = spawn(
      binPath,
      ['tunnel', '--url', `http://127.0.0.1:${localPort}`, '--no-autoupdate'],
      { stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true }
    );

    const handleOutput = (data) => {
      const text = data.toString('utf8');
      const match = text.match(/https:\/\/[a-z0-9-]+\.trycloudflare\.com/i);
      if (match && match[0] && match[0] !== publicTunnelUrl) {
        publicTunnelUrl = match[0];
        console.log(`🌐 [Internet / WAN] Túnel Público Activo: ${publicTunnelUrl}`);
        for (const cb of tunnelReadyCallbacks) {
          try { cb(publicTunnelUrl); } catch (e) {}
        }
      }
    };

    tunnelProcess.stdout.on('data', handleOutput);
    tunnelProcess.stderr.on('data', handleOutput);

    tunnelProcess.on('exit', (code) => {
      console.warn(`[Tunnel] cloudflared salió con código ${code}. Reiniciando túnel en 3s...`);
      tunnelProcess = null;
      publicTunnelUrl = null;
      setTimeout(() => ensureAndStartTunnel(localPort), 3000);
    });

    tunnelProcess.on('error', (err) => {
      console.warn('[Tunnel] Error al iniciar cloudflared:', err.message);
      tunnelProcess = null;
    });
  } catch (e) {
    console.warn('[Tunnel] Excepción al lanzar cloudflared:', e.message);
  }
}

module.exports = {
  ensureAndStartTunnel,
  getTunnelUrl,
  onTunnelReady
};

