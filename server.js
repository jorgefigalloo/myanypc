const http = require('http');
const fs = require('fs');
const path = require('path');
const os = require('os');
const { WebSocketServer } = require('ws');
const { execSync, spawn } = require('child_process');
const APP_VERSION = (() => {
  try { return require('./package.json').version || '3.8.0'; } catch (e) { return '3.8.0'; }
})();

// -------------------------------------------------------------
// Core Modules
// -------------------------------------------------------------
const configModule = require('./core/config');
const security = require('./core/security');
const e2ee = require('./core/e2ee');
const autostart = require('./core/autostart');
const lanDiscovery = require('./core/lan-discovery');
const peerRegistry = require('./core/peer-registry');
const tunnelManager = require('./core/tunnel-manager');
const relayClient = require('./core/relay-client');
const fileManager = require('./core/file-manager');
const remoteTerminal = require('./core/remote-terminal');
const AgentManager = require('./core/agent-manager');
const platformClipboard = require('./core/platform/clipboard');

const PORT = process.env.PORT || 5050;
const LOCAL_CONTROL_TOKEN = security.generateLocalControlToken();
let config = configModule.loadConfig();
const allClients = new Set();

function sendJson(ws, obj) {
  if (!ws || ws.readyState !== 1) return;
  try {
    const str = typeof obj === 'string' ? obj : JSON.stringify(obj);
    if (ws.e2ee) {
      ws.send(ws.e2ee.encryptJson(str));
    } else {
      ws.send(str);
    }
  } catch (_) {}
}

function sendBinaryFrame(ws, frameBuffer) {
  if (!ws || ws.readyState !== 1) return;
  try {
    const out = ws.e2ee ? ws.e2ee.encryptBinary(frameBuffer) : frameBuffer;
    ws.send(out, { binary: true, compress: false });
  } catch (_) {}
}

// -------------------------------------------------------------
// Network Interfaces
// -------------------------------------------------------------
function getLocalIps() {
  const interfaces = os.networkInterfaces();
  const ips = [];
  for (const name of Object.keys(interfaces)) {
    for (const iface of interfaces[name]) {
      if (iface.family === 'IPv4' && !iface.internal) {
        const isVirtual = /virtual|vbox|vmware|wsl|vethernet|hyper-v|docker/i.test(name) || iface.address.startsWith('192.168.56.');
        ips.push({ name, address: iface.address, isVirtual });
      }
    }
  }
  ips.sort((a, b) => (a.isVirtual === b.isVirtual ? 0 : a.isVirtual ? 1 : -1));
  return ips.map(({ name, address }) => ({ name, address }));
}

// -------------------------------------------------------------
// Native Screen Agent Management
// -------------------------------------------------------------
let isCapturing = false;
let currentQuality = 52;
let targetFps = 35;
let captureTimer = null;
let lastHostClipboardText = '';
let lastHostClipboardSig = '';
let isReadingHostClipboard = false;

const agent = new AgentManager({
  onFrame: (wsFrame) => {
    broadcastFrame(wsFrame);
    isCapturing = false;
  },
  onCaptureError: (errMsg) => {
    isCapturing = false;
    for (const client of allClients) {
      if (client.readyState === 1 && client.isAuthenticated && !client.isHostMonitor) {
        sendJson(client, { type: 'capture_error', error: errMsg });
      }
    }
  }
});
agent.start();

function requestFrame() {
  if (!agent.isReady) return;
  let hasReadyClient = false;
  for (const c of allClients) {
    if (c.readyState === 1 && c.isAuthenticated && (!c.permissions || c.permissions.display !== false)) {
      if (c.bufferedAmount < 65536) {
        hasReadyClient = true;
        break;
      }
    }
  }
  if (!hasReadyClient) return;
  agent.requestFrame(currentQuality);
}

function startCaptureLoop() {
  if (captureTimer) clearInterval(captureTimer);
  captureTimer = setInterval(requestFrame, Math.max(15, Math.floor(1000 / targetFps)));
}
startCaptureLoop();

// Start UDP LAN Discovery on Port 5055
lanDiscovery.startLanDiscovery(config.deviceId, config.deviceName, PORT, () => agent.getScreenDim());

// Publish this PC to Cloud Peer Registry (LAN + Relay 443 + WAN Tunnel)
function syncSelfInCloudRegistry() {
  const localIps = getLocalIps().map((i) => i.address);
  const tunnelUrl = tunnelManager.getTunnelUrl() || '';
  const relaySt = relayClient.getStatus();
  peerRegistry.publishToCloud({
    deviceId: config.deviceId,
    deviceName: config.deviceName,
    ownerKey: configModule.deriveOwnerKey(config.deviceSecret),
    relayUrl: relaySt.configured ? relaySt.relayUrl : '',
    relayKey: config.relayKey || '',
    tunnelUrl,
    localUrl: localIps.length > 0 ? `http://${localIps[0]}:${PORT}` : '',
    lanIps: localIps,
    port: PORT
  });
}

function startOrRestartRelayClient() {
  relayClient.start({
    relayUrl: config.relayUrl || '',
    relayKey: config.relayKey || '',
    deviceId: config.deviceId,
    deviceName: config.deviceName,
    ownerKey: configModule.deriveOwnerKey(config.deviceSecret),
    port: PORT,
    getLanIps: () => getLocalIps().map((i) => i.address),
    onSessionSocket: (ws, remoteIp) => {
      attachClientSocket(ws, remoteIp, false, 'relay');
    }
  });
}

relayClient.onStatusChange((st) => {
  if (st.connected) syncSelfInCloudRegistry();
  broadcastToHostMonitors({ type: 'relay_status', ...st });
});

tunnelManager.onTunnelReady((url) => {
  syncSelfInCloudRegistry();
  broadcastToHostMonitors({ type: 'tunnel_ready', publicTunnelUrl: url });
});

// Refresh cloud registry every 3 minutes
setInterval(syncSelfInCloudRegistry, 180000);
setTimeout(syncSelfInCloudRegistry, 4000);

// -------------------------------------------------------------
// HTTP Router & Static Files
// -------------------------------------------------------------
const mimeTypes = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.ico': 'image/x-icon',
  '.svg': 'image/svg+xml',
  '.json': 'application/json',
  '.zip': 'application/zip'
};

// -------------------------------------------------------------
// Host-Only Guard: true only when the request is made from this
// same physical PC (loopback) and NOT relayed by Cloudflare/proxy.
// -------------------------------------------------------------
function isLocalRequest(req) {
  const ip = (req.socket.remoteAddress || '').replace('::ffff:', '');
  const isLoopback = ip === '127.0.0.1' || ip === '::1';
  const viaProxy = Boolean(req.headers['cf-connecting-ip'] || req.headers['x-forwarded-for'] || req.headers['cf-ray']);
  const originOk = security.isAllowedLocalOrigin(req.headers.origin, PORT);
  return isLoopback && !viaProxy && originOk;
}

function isAuthorizedLocalSetting(req) {
  if (!isLocalRequest(req)) return false;
  return security.verifyLocalToken(req.headers['x-anypc-token'], LOCAL_CONTROL_TOKEN);
}

function readBody(req, callback) {
  let body = '';
  req.on('data', (chunk) => (body += chunk));
  req.on('end', () => {
    try {
      const data = body ? JSON.parse(body) : {};
      callback(null, data);
    } catch (e) {
      callback(e, null);
    }
  });
}

const server = http.createServer((req, res) => {
  const urlPath = req.url.split('?')[0];
  const clientIp = req.socket.remoteAddress;

  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'SAMEORIGIN');
  res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
  res.setHeader('Pragma', 'no-cache');
  res.setHeader('Expires', '0');

  // API Info
  if (urlPath === '/api/info' && req.method === 'GET') {
    const dim = agent.getScreenDim();
    const localReq = isLocalRequest(req);
    const relaySt = relayClient.getStatus();
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(
      JSON.stringify({
        version: APP_VERSION,
        deviceId: config.deviceId,
        deviceName: config.deviceName,
        platform: os.platform(),
        release: os.release(),
        screen: dim,
        isLocalHost: localReq,
        localToken: localReq ? LOCAL_CONTROL_TOKEN : null,
        e2eeSupported: true,
        temporaryPin: localReq ? config.temporaryPin : null,
        hasMasterPassword: Boolean(config.passwordHash),
        defaultPasswordDisplay: localReq ? (config.defaultPasswordDisplay || null) : null,
        autostart: autostart.isAutostartEnabled(),
        relayUrl: localReq ? (config.relayUrl || '') : (relaySt.configured ? relaySt.relayUrl : ''),
        relayHasKey: Boolean(config.relayKey),
        relayConnected: relaySt.connected,
        relayError: relaySt.lastError || null,
        disableCloudflared: Boolean(config.disableCloudflared),
        publicTunnelUrl: configModule.getPublicTunnelUrl(),
        tunnelError: tunnelManager.getTunnelError() || null,
        captureTool: agent.captureTool || null,
        captureError: agent.lastCaptureError || null,
        lanIps: getLocalIps(),
        port: PORT
      })
    );
    return;
  }

  // Host-only settings (password, PIN, autostart, network) require loopback + valid Origin + X-AnyPC-Token
  if (urlPath.startsWith('/api/settings/')) {
    const isLocalUpgradeShutdown = urlPath === '/api/settings/shutdown' &&
      isLocalRequest(req) &&
      !req.headers.origin &&
      req.headers['x-anypc-control'] === 'local-upgrade';
    if (!isLocalUpgradeShutdown && !isAuthorizedLocalSetting(req)) {
      res.writeHead(403, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'Acceso denegado: token de control local o origen inválido.' }));
      return;
    }
  }

  // API Corporate Network / Relay 443 Settings
  if (urlPath === '/api/settings/network' && req.method === 'POST') {
    readBody(req, (err, data) => {
      if (err || !data || typeof data !== 'object') {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'Solicitud JSON inválida.' }));
        return;
      }
      const nextRelayUrl = String(data.relayUrl || '').trim();
      if (nextRelayUrl && !/^(wss?|https?):\/\//i.test(nextRelayUrl)) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'La URL del Relay debe iniciar con https:// o wss:// (ej: wss://relay.tudominio.com).' }));
        return;
      }
      config.relayUrl = nextRelayUrl;
      if (data.relayKey !== undefined && data.relayKey !== '__UNCHANGED__') {
        config.relayKey = String(data.relayKey || '').trim();
      }
      if (data.disableCloudflared !== undefined) {
        config.disableCloudflared = Boolean(data.disableCloudflared);
      }
      configModule.saveConfig(config);
      security.logAudit('NETWORK_SETTINGS_UPDATED', clientIp, {
        relayConfigured: Boolean(config.relayUrl),
        disableCloudflared: config.disableCloudflared
      });

      startOrRestartRelayClient();
      if (config.disableCloudflared) {
        tunnelManager.stopTunnel();
      } else {
        tunnelManager.ensureAndStartTunnel(PORT);
      }
      syncSelfInCloudRegistry();

      const st = relayClient.getStatus();
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({
        success: true,
        relayUrl: config.relayUrl,
        relayHasKey: Boolean(config.relayKey),
        relayConnected: st.connected,
        disableCloudflared: config.disableCloudflared,
        message: config.relayUrl
          ? 'Servidor Relay 443 guardado. Conectando por HTTPS/WSS...'
          : 'Relay 443 desactivado. Usando modo estándar.'
      }));
    });
    return;
  }

  // API Change Password
  if (urlPath === '/api/settings/password' && req.method === 'POST') {
    readBody(req, (err, data) => {
      if (err || !data || typeof data !== 'object') {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'Solicitud JSON inválida.' }));
        return;
      }
      const rate = security.checkRateLimit(clientIp);
      if (!rate.allowed) {
        res.writeHead(429, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: rate.message }));
        return;
      }

      const hasExisting = Boolean(config.passwordHash);
      if (hasExisting) {
        const isMasterValid = security.verifyPassword(data.currentKey, config.passwordHash, config.passwordSalt);
        const isPinValid = Boolean(config.temporaryPin && data.currentKey === config.temporaryPin);
        if (!isMasterValid && !isPinValid) {
          security.recordAttempt(clientIp, false);
          security.logAudit('PASSWORD_CHANGE_FAILED', clientIp, { reason: 'Credencial actual inválida' });
          res.writeHead(401, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ error: 'La clave actual ingresada es incorrecta.' }));
          return;
        }
      }

      if (!data.newPassword || data.newPassword.length < 6) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'La nueva contraseña debe tener al menos 6 caracteres.' }));
        return;
      }

      const newSalt = require('crypto').randomBytes(16).toString('hex');
      config.passwordSalt = newSalt;
      config.passwordHash = configModule.hashPassword(data.newPassword, newSalt);
      delete config.defaultPasswordDisplay;
      configModule.saveConfig(config);
      const autostartActive = autostart.isAutostartEnabled();
      security.recordAttempt(clientIp, true);
      security.logAudit('PASSWORD_CHANGED', clientIp, { deviceId: config.deviceId });

      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({
        success: true,
        hasMasterPassword: true,
        autostart: autostartActive,
        message: 'Contraseña de acceso no presencial activada correctamente.'
      }));
    });
    return;
  }

  // API Remove Master Password (revert to consent-only mode)
  if (urlPath === '/api/settings/remove-password' && req.method === 'POST') {
    readBody(req, (err, data) => {
      if (err || !data || typeof data !== 'object') {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'Solicitud JSON inválida.' }));
        return;
      }
      const hasExisting = Boolean(config.passwordHash);
      if (hasExisting) {
        const currentKey = String(data.currentKey || '').trim();
        const isMasterValid = security.verifyPassword(currentKey, config.passwordHash, config.passwordSalt);
        const isPinValid = Boolean(config.temporaryPin && currentKey === config.temporaryPin);
        if (!isMasterValid && !isPinValid) {
          res.writeHead(401, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ error: 'La clave o PIN actual es incorrecto.' }));
          return;
        }
      }
      config.passwordSalt = null;
      config.passwordHash = null;
      delete config.defaultPasswordDisplay;
      configModule.saveConfig(config);
      security.logAudit('PASSWORD_REMOVED', clientIp, { deviceId: config.deviceId });

      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ success: true, message: 'Contraseña desactivada.' }));
    });
    return;
  }

  // API Regenerate Temporary PIN (Local Host allowed directly)
  if (urlPath === '/api/settings/regenerate-pin' && req.method === 'POST') {
    readBody(req, () => {
      config.temporaryPin = configModule.generatePin();
      configModule.saveConfig(config);
      security.logAudit('PIN_REGENERATED', clientIp, { newPin: config.temporaryPin });

      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ success: true, newPin: config.temporaryPin }));
    });
    return;
  }

  // API Install Shortcuts & Autostart (AnyDesk-style 1-click install)
  if (urlPath === '/api/settings/install' && req.method === 'POST') {
    const result = autostart.installAnyPC();
    res.writeHead(result.success ? 200 : 500, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify(result));
    return;
  }

  // API Autostart Settings (GET & POST)
  if (urlPath === '/api/settings/autostart' && req.method === 'GET') {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ enabled: autostart.isAutostartEnabled() }));
    return;
  }

  if (urlPath === '/api/settings/autostart' && req.method === 'POST') {
    readBody(req, (err, data) => {
      const result = autostart.setAutostart(data.enabled);
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(result));
    });
    return;
  }

  // Graceful local shutdown for seamless upgrades
  if (urlPath === '/api/settings/shutdown' && req.method === 'POST') {
    if (req.headers['x-anypc-control'] !== 'local-upgrade') {
      res.writeHead(403, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'Header de control requerido.' }));
      return;
    }
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ success: true }));
    setTimeout(() => process.exit(0), 100);
    return;
  }

  // Self-update for Linux / macOS installations (called only from local host UI)
  if (urlPath === '/api/settings/update' && req.method === 'POST') {
    if (process.platform === 'win32') {
      res.writeHead(400, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'En Windows descarga directamente el nuevo AnyPC.exe.' }));
      return;
    }
    try {
      const hasGit = fs.existsSync(path.join(__dirname, '.git'));
      if (hasGit) {
        try {
          execSync('git fetch --all --prune && git reset --hard origin/main', { cwd: __dirname, timeout: 25000, stdio: 'pipe' });
        } catch (gitErr) {
          execSync('git pull --ff-only', { cwd: __dirname, timeout: 25000, stdio: 'pipe' });
        }
      } else {
        execSync('curl -fsSL https://github.com/jorgefigalloo/myanypc/archive/refs/heads/main.tar.gz | tar -xz --strip-components=1', { cwd: __dirname, timeout: 30000, stdio: 'pipe' });
      }
      execSync('npm install --omit=dev --no-audit --no-fund', { cwd: __dirname, timeout: 30000, stdio: 'pipe' });
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ success: true, restarting: true, message: 'Actualización aplicada. Reiniciando AnyPC...' }));

      setTimeout(() => {
        try {
          const child = spawn(process.execPath, [path.join(__dirname, 'server.js')], {
            cwd: __dirname,
            detached: true,
            stdio: 'ignore'
          });
          child.unref();
        } catch (e) {}
        process.exit(0);
      }, 650);
    } catch (updErr) {
      res.writeHead(500, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'No se pudo actualizar automáticamente: ' + updErr.message }));
    }
    return;
  }

  // API LAN Peers
  if (urlPath === '/api/lan_peers' && req.method === 'GET') {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ peers: lanDiscovery.getLanPeers() }));
    return;
  }

  // API Global Peer Registry
  if (urlPath === '/api/peers/register' && req.method === 'POST') {
    readBody(req, (err, data) => {
      const success = peerRegistry.registerPeer(data);
      if (success) peerRegistry.publishToCloud(data);
      res.writeHead(success ? 200 : 400, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ success }));
    });
    return;
  }

  if (urlPath === '/api/peers/lookup' && req.method === 'GET') {
    const urlObj = new URL(req.url, 'http://localhost');
    const qId = (urlObj.searchParams.get('id') || '').trim();
    const cleanQId = peerRegistry.normalizeId(qId);

    // 1. Check LAN first (0-2ms ultra-low latency on same Wi-Fi/Ethernet)
    const lan = lanDiscovery.getLanPeer(qId);

    // 2. Also check Relay 443 + Cloud Peer Registry
    peerRegistry.lookupPeerAsync(qId, { relayUrl: config.relayUrl }).then((peer) => {
      const candidateUrls = [];
      if (lan && lan.ip) {
        candidateUrls.push(`ws://${lan.ip}:${lan.port || 5050}`);
      }
      if (peer) {
        if (peer.lanIps && Array.isArray(peer.lanIps)) {
          for (const ip of peer.lanIps) {
            if (String(ip).startsWith('192.168.56.')) continue;
            const lanUrl = `ws://${ip}:${peer.port || 5050}`;
            if (!candidateUrls.includes(lanUrl)) candidateUrls.push(lanUrl);
          }
        }
        if (peer.relayClientUrl) {
          if (!candidateUrls.includes(peer.relayClientUrl)) candidateUrls.push(peer.relayClientUrl);
        } else if (peer.relayUrl && cleanQId) {
          const rWs = peer.relayUrl.replace(/^http/i, 'ws').replace(/\/+$/, '');
          const rClientUrl = `${rWs}/relay?role=client&target=${encodeURIComponent(cleanQId)}`;
          if (!candidateUrls.includes(rClientUrl)) candidateUrls.push(rClientUrl);
        }
        if (peer.tunnelUrl) {
          const cleanTunnel = peer.tunnelUrl.replace(/^http/i, 'ws');
          if (!candidateUrls.includes(cleanTunnel)) candidateUrls.push(cleanTunnel);
        }
        if (Array.isArray(peer.recentTunnelUrls)) {
          for (const rt of peer.recentTunnelUrls) {
            if (!rt) continue;
            const cleanRt = String(rt).replace(/^http/i, 'ws');
            if (!candidateUrls.includes(cleanRt)) candidateUrls.push(cleanRt);
          }
        }
      }

      if (candidateUrls.length > 0) {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(
          JSON.stringify({
            found: true,
            type: lan ? 'lan' : (peer && peer.relayUrl ? 'relay' : (peer && peer.tunnelUrl ? 'wan' : 'lan_cloud')),
            peer: peer || lan,
            url: candidateUrls[0],
            candidateUrls
          })
        );
        return;
      }

      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ found: false }));
    });
    return;
  }

  // Direct download of AnyPC.exe or AnyPC-Windows.zip
  if ((urlPath === '/AnyPC.exe' || urlPath === '/AnyPC-Windows.zip') && req.method === 'GET') {
    const targetName = urlPath === '/AnyPC-Windows.zip' ? 'AnyPC-Windows.zip' : 'AnyPC.exe';
    const candidatePath = urlPath === '/AnyPC-Windows.zip'
      ? path.join(__dirname, 'public', 'AnyPC-Windows.zip')
      : path.join(__dirname, 'AnyPC.exe');
    fs.readFile(candidatePath, (err, content) => {
      if (err) {
        res.writeHead(404, { 'Content-Type': 'text/plain' });
        res.end('404 Not Found');
        return;
      }
      res.writeHead(200, {
        'Content-Type': urlPath.endsWith('.zip') ? 'application/zip' : 'application/octet-stream',
        'Content-Disposition': `attachment; filename="${targetName}"`
      });
      res.end(content);
    });
    return;
  }

  // Static files in ./public
  let filePath = path.join(__dirname, 'public', urlPath === '/' ? 'index.html' : urlPath);
  const ext = path.extname(filePath).toLowerCase();

  fs.readFile(filePath, (err, content) => {
    if (err) {
      res.writeHead(err.code === 'ENOENT' ? 404 : 500, { 'Content-Type': 'text/plain' });
      res.end(err.code === 'ENOENT' ? '404 Not Found' : 'Server Error');
      return;
    }
    res.writeHead(200, { 'Content-Type': mimeTypes[ext] || 'application/octet-stream' });
    res.end(content);
  });
});

// -------------------------------------------------------------
// WebSocket Realtime Stream & Control Server
// -------------------------------------------------------------
const wss = new WebSocketServer({ server, perMessageDeflate: false });

function broadcastFrame(frameBuffer) {
  for (const client of allClients) {
    if (client.readyState === 1 && client.isAuthenticated) {
      if (client.permissions && client.permissions.display === false) continue;
      if (client.bufferedAmount < 65536) {
        sendBinaryFrame(client, frameBuffer);
      }
    }
  }
}

function broadcastToHostMonitors(messageObj, excludeWs = null) {
  for (const client of allClients) {
    if (client.readyState === 1 && client.isHostMonitor && client !== excludeWs) {
      sendJson(client, messageObj);
    }
  }
}

const pendingConsentRequests = new Map();

wss.on('connection', (ws, req) => {
  if (req && req.socket && typeof req.socket.setNoDelay === 'function') {
    req.socket.setNoDelay(true);
  }
  const clientIp = (req.headers['cf-connecting-ip'] || req.headers['x-forwarded-for'] || req.socket.remoteAddress || '').replace('::ffff:', '');
  attachClientSocket(ws, clientIp, isLocalRequest(req), 'direct');
});

function attachClientSocket(ws, clientIp, isLocal, transportMode) {
  allClients.add(ws);
  ws.isAuthenticated = false;
  ws.permissionProfile = 'full';
  ws.permissions = { input: true, clipboard: true, files: true, terminal: true, shortcuts: true, display: true, cursor: true };
  ws.isHostMonitor = false;
  ws.isLocal = Boolean(isLocal);
  ws.clientIp = clientIp || '';
  ws.transportMode = transportMode || 'direct';
  ws.e2ee = null;
  ws.uploads = fileManager.createUploadTracker();
  ws.terminal = null;

  ws.on('message', (message, isBinary) => {
    if (isBinary) return;

    try {
      let data = JSON.parse(message.toString('utf8'));
      if (!data || !data.type) return;

      // 0. End-to-End Encryption (E2EE) Handshake (ECDH P-256 + AES-256-CBC + HMAC-SHA256)
      if (data.type === 'e2ee_hello' && !ws.e2ee && !ws.isHostMonitor) {
        try {
          const session = e2ee.createHostE2eeSession(data.pubKey);
          ws.send(JSON.stringify({
            type: 'e2ee_ready',
            proto: session.proto,
            pubKey: session.hostPubBase64,
            fingerprint: session.fingerprint
          }));
          ws.e2ee = session;
        } catch (e2Err) {
          ws.send(JSON.stringify({ type: 'e2ee_error', error: 'Error negociando cifrado E2EE.' }));
          ws.close();
        }
        return;
      }

      if (data.type === 'e2ee' && ws.e2ee) {
        const decryptedText = ws.e2ee.decryptEnvelope(data);
        data = JSON.parse(decryptedText);
      } else if (ws.e2ee && data.type !== 'ping') {
        // Reject unencrypted control messages once E2EE is established
        return;
      }

      // 1. Host Monitor Registration (requires loopback + valid Origin + localToken)
      if (data.type === 'register_host_monitor') {
        if (!ws.isLocal || !security.verifyLocalToken(data.localToken, LOCAL_CONTROL_TOKEN)) {
          security.logAudit('HOST_MONITOR_DENIED', clientIp, { reason: 'Invalid local origin or control token' });
          sendJson(ws, { type: 'host_monitor_denied' });
          return;
        }
        ws.isHostMonitor = true;
        sendJson(ws, { type: 'host_monitor_registered' });

        // Replay any active pending consent requests to the newly opened host UI
        const nowMs = Date.now();
        for (const [reqId, item] of pendingConsentRequests.entries()) {
          const elapsedSec = Math.max(0, Math.floor((nowMs - (item.createdAt || nowMs)) / 1000));
          const remSec = Math.max(5, 35 - elapsedSec);
          sendJson(ws, {
            type: 'incoming_request',
            requestId: reqId,
            clientName: item.clientName,
            clientDeviceId: item.clientDeviceId,
            clientIp: item.clientIp,
            profile: item.profile,
            timeoutSec: remSec
          });
        }

        // Replay active session state if a remote client is currently connected
        for (const c of allClients) {
          if (c.readyState === 1 && c.isAuthenticated && !c.isHostMonitor) {
            sendJson(ws, {
              type: 'active_session_started',
              clientName: c.clientName || 'Cliente Remoto',
              visitorName: c.clientName || 'Cliente Remoto',
              clientDeviceId: c.clientDeviceId || 'ANYPC-REMOTE',
              visitorId: c.clientDeviceId || 'ANYPC-REMOTE',
              clientIp: c.clientIp || '',
              visitorIp: c.clientIp || '',
              tunnelUrl: c.tunnelUrl || '',
              e2ee: Boolean(c.e2ee),
              e2eeFingerprint: c.e2ee ? c.e2ee.fingerprint : null,
              transportMode: c.transportMode || 'direct',
              profile: c.permissionProfile || 'full'
            });
            break;
          }
        }
        return;
      }

      // 2. Direct Auth with Master Password or PIN
      if (data.type === 'auth') {
        const rate = security.checkRateLimit(clientIp);
        if (!rate.allowed) {
          sendJson(ws, { type: 'auth_fail', error: rate.message });
          ws.close();
          return;
        }

        const isMasterValid = security.verifyPassword(data.key, config.passwordHash, config.passwordSalt);
        const isPinValid = Boolean(config.temporaryPin && data.key === config.temporaryPin);

        if (isMasterValid || isPinValid) {
          if (ws.requestId && pendingConsentRequests.has(ws.requestId)) {
            const pReq = pendingConsentRequests.get(ws.requestId);
            if (pReq && pReq.timer) clearTimeout(pReq.timer);
            pendingConsentRequests.delete(ws.requestId);
            broadcastToHostMonitors({ type: 'incoming_request_cancelled', requestId: ws.requestId });
          }
          security.recordAttempt(clientIp, true);
          ws.isAuthenticated = true;
          ws.permissionProfile = data.profile || 'full';
          const isFull = ws.permissionProfile !== 'view_only';
          ws.permissions = { input: isFull, clipboard: isFull, files: true, terminal: isFull, shortcuts: isFull, display: true, cursor: true };
          ws.clientName = data.clientName || 'Cliente Remoto';
          ws.clientDeviceId = data.clientDeviceId || 'ANYPC-REMOTE';
          ws.tunnelUrl = data.tunnelUrl || '';

          security.logAudit('AUTH_SUCCESS_DIRECT', clientIp, {
            method: isMasterValid ? 'MASTER_PASSWORD' : 'SUPPORT_PIN',
            profile: ws.permissionProfile,
            clientName: ws.clientName,
            e2ee: Boolean(ws.e2ee),
            transport: ws.transportMode
          });

          const dim = agent.getScreenDim();
          sendJson(ws, {
            type: 'auth_ok',
            deviceId: config.deviceId,
            deviceName: config.deviceName,
            screen: dim,
            monitors: [{ index: 0, label: 'Pantalla 1', width: dim.width, height: dim.height, x: 0, y: 0, primary: true }],
            activeMonitor: 0,
            profile: ws.permissionProfile,
            e2ee: Boolean(ws.e2ee),
            e2eeFingerprint: ws.e2ee ? ws.e2ee.fingerprint : null,
            transportMode: ws.transportMode,
            token: security.generateSessionToken()
          });

          broadcastToHostMonitors({
            type: 'active_session_started',
            clientName: ws.clientName,
            visitorName: ws.clientName,
            clientDeviceId: ws.clientDeviceId,
            visitorId: ws.clientDeviceId,
            clientIp,
            visitorIp: clientIp,
            tunnelUrl: ws.tunnelUrl,
            e2ee: Boolean(ws.e2ee),
            e2eeFingerprint: ws.e2ee ? ws.e2ee.fingerprint : null,
            transportMode: ws.transportMode,
            profile: ws.permissionProfile
          });

          agent.requestFrame(currentQuality);
        } else {
          security.recordAttempt(clientIp, false);
          security.logAudit('AUTH_FAILED', clientIp, { attemptedKey: 'REDACTED' });
          if (ws.requestId && pendingConsentRequests.has(ws.requestId)) {
            sendJson(ws, { type: 'auth_fail_inline', error: 'Contraseña o PIN incorrecto.' });
          } else {
            sendJson(ws, { type: 'auth_fail', error: 'Contraseña o PIN incorrecto.' });
            ws.close();
          }
        }
        return;
      }

      // 3. Consent Request
      if (data.type === 'request_consent') {
        const requestId = 'req_' + Math.random().toString(36).substring(2, 9);
        ws.requestId = requestId;
        ws.clientName = data.clientName || 'Laptop Remota';
        ws.clientDeviceId = data.clientDeviceId || 'ANYPC-REMOTE';
        ws.tunnelUrl = data.tunnelUrl || '';
        ws.requestedProfile = data.profile || 'full';

        pendingConsentRequests.set(requestId, {
          ws,
          clientName: ws.clientName,
          clientDeviceId: ws.clientDeviceId,
          clientIp,
          tunnelUrl: ws.tunnelUrl,
          profile: ws.requestedProfile,
          createdAt: Date.now(),
          timer: setTimeout(() => {
            if (pendingConsentRequests.has(requestId)) {
              pendingConsentRequests.delete(requestId);
              sendJson(ws, { type: 'consent_timeout', error: 'El anfitrión no respondió a la solicitud.' });
              ws.close();
              broadcastToHostMonitors({ type: 'incoming_request_expired', requestId });
            }
          }, 35000)
        });

        console.log(`\n🔔 [SOLICITUD ENTRANTE] ${ws.clientName} (${clientIp}) solicita conectarse. Esperando que el anfitrión acepte...`);

        broadcastToHostMonitors({
          type: 'incoming_request',
          requestId,
          clientName: ws.clientName,
          clientDeviceId: ws.clientDeviceId,
          clientIp,
          profile: ws.requestedProfile,
          timeoutSec: 35
        }, ws);

        sendJson(ws, {
          type: 'waiting_for_host',
          requestId,
          hasMasterPassword: Boolean(config.passwordHash),
          deviceId: config.deviceId,
          deviceName: config.deviceName
        });
        return;
      }

      // 4. Host Response to Consent
      if (data.type === 'respond_consent') {
        if (!ws.isLocal || !ws.isHostMonitor) {
          security.logAudit('CONSENT_RESPONSE_BLOCKED', clientIp, { reason: 'Remote socket tried to accept' });
          return;
        }
        const reqItem = pendingConsentRequests.get(data.requestId);
        if (!reqItem) return;

        clearTimeout(reqItem.timer);
        pendingConsentRequests.delete(data.requestId);

        const isAccepted = data.action === 'accept' || data.accept === true;
        if (isAccepted) {
          const clientSocket = reqItem.ws;
          clientSocket.isAuthenticated = true;
          clientSocket.permissionProfile = data.profile || reqItem.profile || 'full';
          const isFull = clientSocket.permissionProfile !== 'view_only';
          clientSocket.permissions = { input: isFull, clipboard: isFull, files: true, terminal: isFull, shortcuts: isFull, display: true, cursor: true };

          console.log(`✅ [CONEXIÓN ACEPTADA] El anfitrión aprobó la sesión de ${reqItem.clientIp}`);
          security.logAudit('CONSENT_ACCEPTED', reqItem.clientIp, {
            clientName: reqItem.clientName,
            profile: clientSocket.permissionProfile,
            e2ee: Boolean(clientSocket.e2ee),
            transport: clientSocket.transportMode
          });

          const dim = agent.getScreenDim();
          sendJson(clientSocket, {
            type: 'auth_ok',
            deviceId: config.deviceId,
            deviceName: config.deviceName,
            screen: dim,
            monitors: [{ index: 0, label: 'Pantalla 1', width: dim.width, height: dim.height, x: 0, y: 0, primary: true }],
            activeMonitor: 0,
            profile: clientSocket.permissionProfile,
            e2ee: Boolean(clientSocket.e2ee),
            e2eeFingerprint: clientSocket.e2ee ? clientSocket.e2ee.fingerprint : null,
            transportMode: clientSocket.transportMode,
            token: security.generateSessionToken()
          });

          broadcastToHostMonitors({
            type: 'active_session_started',
            clientName: reqItem.clientName,
            visitorName: reqItem.clientName,
            clientDeviceId: reqItem.clientDeviceId,
            visitorId: reqItem.clientDeviceId,
            clientIp: reqItem.clientIp,
            visitorIp: reqItem.clientIp,
            tunnelUrl: reqItem.tunnelUrl || '',
            e2ee: Boolean(clientSocket.e2ee),
            e2eeFingerprint: clientSocket.e2ee ? clientSocket.e2ee.fingerprint : null,
            transportMode: clientSocket.transportMode,
            profile: clientSocket.permissionProfile
          });

          agent.requestFrame(currentQuality);
        } else {
          console.log(`❌ [CONEXIÓN RECHAZADA] El anfitrión rechazó la conexión de ${reqItem.clientIp}`);
          security.logAudit('CONSENT_REJECTED', reqItem.clientIp, { clientName: reqItem.clientName });
          sendJson(reqItem.ws, { type: 'auth_fail', error: 'El anfitrión rechazó tu solicitud de conexión.' });
          reqItem.ws.close();
        }
        return;
      }

      // 5. Host Terminate Sessions
      if (data.type === 'terminate_sessions') {
        if (!ws.isLocal || !ws.isHostMonitor) return;
        console.log(`🛑 [ANFITRIÓN] Sesiones remotas terminadas por el dueño de la PC.`);
        security.logAudit('SESSIONS_TERMINATED_BY_HOST', clientIp);
        for (const c of allClients) {
          if (c !== ws && c.isAuthenticated) {
            sendJson(c, { type: 'session_terminated', error: 'El anfitrión ha cerrado la sesión remota.' });
            c.close();
          }
        }
        return;
      }

      // 5.1 Chat messages (strictly requires authenticated session or local host monitor)
      if (data.type === 'chat_message') {
        if (!ws.isHostMonitor && !ws.isAuthenticated) return;
        const text = String(data.text || '').slice(0, 4000);
        if (!text.trim()) return;
        const payload = {
          type: 'chat_message',
          sender: String(data.sender || (ws.isHostMonitor ? 'Anfitrión' : (ws.clientName || 'Cliente Remoto'))).slice(0, 64),
          text,
          time: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
        };
        for (const c of allClients) {
          if (c.readyState === 1 && c !== ws && (c.isHostMonitor || c.isAuthenticated)) {
            sendJson(c, payload);
          }
        }
        return;
      }

      // 5.2 Host live permission updates (AnyDesk-style permission toggles)
      if (data.type === 'update_permissions') {
        if (!ws.isLocal || !ws.isHostMonitor) return;
        const newPerms = data.permissions || {};
        const newProfile = data.profile || (newPerms.input === false ? 'view_only' : 'full');
        for (const c of allClients) {
          if (c.readyState === 1 && c.isAuthenticated && !c.isHostMonitor) {
            c.permissionProfile = newProfile;
            c.permissions = {
              input: newPerms.input !== undefined ? Boolean(newPerms.input) : true,
              clipboard: newPerms.clipboard !== undefined ? Boolean(newPerms.clipboard) : true,
              files: newPerms.files !== undefined ? Boolean(newPerms.files) : true,
              terminal: newPerms.terminal !== undefined ? Boolean(newPerms.terminal) : true,
              shortcuts: newPerms.shortcuts !== undefined ? Boolean(newPerms.shortcuts) : true,
              display: newPerms.display !== undefined ? Boolean(newPerms.display) : true,
              cursor: newPerms.cursor !== undefined ? Boolean(newPerms.cursor) : true
            };
            if (!c.permissions.terminal && c.terminal) {
              c.terminal.close();
              c.terminal = null;
            }
            sendJson(c, {
              type: 'permissions_updated',
              profile: c.permissionProfile,
              permissions: c.permissions
            });
          }
        }
        return;
      }

      // 5.3 File transfer between host and remote client
      if (data.type === 'file_transfer') {
        if (!ws.isHostMonitor && (!ws.isAuthenticated || (ws.permissions && ws.permissions.files === false))) {
          sendJson(ws, { type: 'file_transfer_blocked', error: 'El anfitrión ha desactivado la transferencia de archivos.' });
          return;
        }
        const payload = {
          type: 'file_transfer',
          sender: String(data.sender || (ws.isHostMonitor ? 'Anfitrión' : (ws.clientName || 'Cliente Remoto'))).slice(0, 64),
          fileName: String(data.fileName || 'archivo').slice(0, 255),
          fileSize: data.fileSize || 0,
          dataUrl: data.dataUrl || '',
          time: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
        };
        for (const c of allClients) {
          if (c.readyState === 1 && c !== ws && (c.isHostMonitor || c.isAuthenticated)) {
            sendJson(c, payload);
          }
        }
        return;
      }

      // 6. Ping / Latency
      if (data.type === 'ping') {
        sendJson(ws, { type: 'pong', clientTime: data.clientTime, serverTime: Date.now() });
        return;
      }

      if (data.type === 'disconnect') {
        ws.isAuthenticated = false;
        try { ws.close(); } catch (_) {}
        return;
      }

      // 7. Remote Input & Enterprise Tools Handling
      if (!ws.isAuthenticated) return;
      const perms = ws.permissions || { input: ws.permissionProfile !== 'view_only', clipboard: true, files: true, terminal: true, shortcuts: true };

      if (data.type === 'select_monitor') {
        const dim = agent.getScreenDim();
        sendJson(ws, {
          type: 'monitor_changed',
          activeMonitor: 0,
          monitors: [{ index: 0, label: 'Pantalla 1', width: dim.width, height: dim.height, x: 0, y: 0, primary: true }],
          screen: dim
        });
        return;
      }

      // 7.1 Dual-Pane File Manager (Chunked 128 KB)
      if (data.type === 'fs_list' || data.type === 'fs_mkdir' || data.type === 'fs_delete' ||
          data.type === 'fs_download' || data.type === 'fs_upload_start' || data.type === 'fs_upload_chunk' || data.type === 'fs_upload_end') {
        if (!perms.files) {
          sendJson(ws, { type: 'fs_error', transferId: data.transferId || '', error: 'El anfitrión ha desactivado el acceso a archivos.' });
          return;
        }
        try {
          if (data.type === 'fs_list') {
            const res = fileManager.listDirectory(data.path || '');
            sendJson(ws, { type: 'fs_list_result', ...res });
          } else if (data.type === 'fs_mkdir') {
            if (ws.permissionProfile === 'view_only') throw new Error('Modo Solo Ver no permite crear carpetas.');
            const created = fileManager.makeDirectory(data.path, data.name);
            sendJson(ws, { type: 'fs_op_ok', op: 'mkdir', path: created });
          } else if (data.type === 'fs_delete') {
            if (ws.permissionProfile === 'view_only') throw new Error('Modo Solo Ver no permite eliminar archivos.');
            const removed = fileManager.deleteEntry(data.path);
            sendJson(ws, { type: 'fs_op_ok', op: 'delete', path: removed });
          } else if (data.type === 'fs_download') {
            fileManager.streamFileDownload(data.path, data.transferId || ('dl_' + Date.now()), (msgObj) => sendJson(ws, msgObj));
          } else if (data.type === 'fs_upload_start') {
            if (ws.permissionProfile === 'view_only') throw new Error('Modo Solo Ver no permite subir archivos.');
            ws.uploads.start(data.transferId, data.destDir, data.fileName, Number(data.totalSize || 0));
            sendJson(ws, { type: 'fs_upload_ready', transferId: data.transferId });
          } else if (data.type === 'fs_upload_chunk') {
            const received = ws.uploads.writeChunk(data.transferId, data.data);
            sendJson(ws, { type: 'fs_upload_ack', transferId: data.transferId, received });
          } else if (data.type === 'fs_upload_end') {
            ws.uploads.finish(data.transferId)
              .then((info) => sendJson(ws, { type: 'fs_upload_done', transferId: data.transferId, path: info.path, size: info.size }))
              .catch((err) => sendJson(ws, { type: 'fs_error', transferId: data.transferId, error: err.message }));
          }
        } catch (fsErr) {
          sendJson(ws, { type: 'fs_error', transferId: data.transferId || '', error: fsErr.message });
        }
        return;
      }

      // 7.2 Interactive Remote Terminal
      if (data.type === 'term_open' || data.type === 'term_input' || data.type === 'term_close') {
        if (!perms.terminal || ws.permissionProfile === 'view_only') {
          sendJson(ws, { type: 'term_error', error: 'El anfitrión ha desactivado la Terminal Remota o estás en modo Solo Ver.' });
          return;
        }
        if (data.type === 'term_open') {
          if (ws.terminal) ws.terminal.close();
          ws.terminal = remoteTerminal.createRemoteTerminal(
            (chunk, stream) => sendJson(ws, { type: 'term_output', stream, data: chunk }),
            (code) => sendJson(ws, { type: 'term_exit', code })
          );
          const info = ws.terminal.open(data.shell);
          sendJson(ws, { type: 'term_ready', ...info });
        } else if (data.type === 'term_input') {
          if (ws.terminal) ws.terminal.write(data.data || '');
        } else if (data.type === 'term_close') {
          if (ws.terminal) { ws.terminal.close(); ws.terminal = null; }
        }
        return;
      }

      // 7.3 Physical Privacy Mode status (native blackout supported in AnyPC.exe Windows 10 2004+)
      if (data.type === 'privacy_mode') {
        sendJson(ws, {
          type: 'privacy_mode_status',
          enabled: false,
          ok: false,
          error: 'El oscurecimiento físico de pantalla requiere ejecutar AnyPC.exe nativo en Windows 10 (2004+) o Windows 11.'
        });
        return;
      }

      // Text / Clipboard injection
      if (data.type === 'text') {
        if (!perms.clipboard) return;
        const b64 = Buffer.from(data.text || '', 'utf8').toString('base64');
        agent.sendInput(`TEXT ${b64}`);
        return;
      }

      if (data.type === 'clipboard_set') {
        if (!perms.clipboard) return;
        const clipText = String(data.text || '').slice(0, 262144);
        lastHostClipboardText = clipText;
        lastHostClipboardSig = 'text:' + clipText;
        platformClipboard.writeClipboardText(clipText).then((ok) => {
          if (ok && data.paste && ws.permissionProfile !== 'view_only' && perms.input) {
            const modVk = process.platform === 'darwin' ? 91 : 17;
            setTimeout(() => {
              agent.sendInput(`KDOWN ${modVk}`);
              agent.sendInput('KDOWN 86');
              setTimeout(() => {
                agent.sendInput('KUP 86');
                agent.sendInput(`KUP ${modVk}`);
                setTimeout(requestFrame, 20);
              }, 25);
            }, 35);
          }
        });
        return;
      }

      if (data.type === 'clipboard_set_image') {
        if (!perms.clipboard) return;
        const imgUrl = String(data.dataUrl || '');
        lastHostClipboardText = '';
        lastHostClipboardSig = 'image:' + imgUrl.length + ':' + imgUrl.slice(-24);
        platformClipboard.writeClipboardImage(imgUrl).then((ok) => {
          if (ok && data.paste && ws.permissionProfile !== 'view_only' && perms.input) {
            const modVk = process.platform === 'darwin' ? 91 : 17;
            setTimeout(() => {
              agent.sendInput(`KDOWN ${modVk}`);
              agent.sendInput('KDOWN 86');
              setTimeout(() => {
                agent.sendInput('KUP 86');
                agent.sendInput(`KUP ${modVk}`);
                setTimeout(requestFrame, 20);
              }, 25);
            }, 45);
          }
        });
        return;
      }

      if (data.type === 'clipboard_get') {
        if (!perms.clipboard) return;
        platformClipboard.readClipboardState().then((state) => {
          if (!state) return;
          if (state.format === 'text' && state.text) {
            lastHostClipboardText = state.text;
            lastHostClipboardSig = 'text:' + state.text;
            sendJson(ws, { type: 'clipboard_sync', format: 'text', text: state.text });
          } else if (state.format === 'image' && state.dataUrl) {
            lastHostClipboardText = '';
            lastHostClipboardSig = 'image:' + state.dataUrl.length + ':' + state.dataUrl.slice(-24);
            sendJson(ws, { type: 'clipboard_sync', format: 'image', dataUrl: state.dataUrl });
          } else {
            lastHostClipboardText = '';
            lastHostClipboardSig = 'nontext';
            sendJson(ws, { type: 'clipboard_sync', format: 'nontext', text: '' });
          }
        });
        return;
      }

      // System Shortcut
      if (data.type === 'shortcut') {
        if (!perms.shortcuts) return;
        const scName = (data.name || data.action || '').toUpperCase();
        if (scName === 'PASTE' && perms.input && ws.permissionProfile !== 'view_only') {
          const modVk = process.platform === 'darwin' ? 91 : 17;
          agent.sendInput(`KDOWN ${modVk}`);
          agent.sendInput('KDOWN 86');
          setTimeout(() => {
            agent.sendInput('KUP 86');
            agent.sendInput(`KUP ${modVk}`);
          }, 25);
          return;
        }
        if (scName === 'COPY' && perms.input && ws.permissionProfile !== 'view_only') {
          const modVk = process.platform === 'darwin' ? 91 : 17;
          agent.sendInput(`KDOWN ${modVk}`);
          agent.sendInput('KDOWN 67');
          setTimeout(() => {
            agent.sendInput('KUP 67');
            agent.sendInput(`KUP ${modVk}`);
          }, 25);
          return;
        }
        if (scName) agent.sendInput(`SHORTCUT ${scName}`);
        return;
      }

      // Stream Quality & FPS Settings
      if (data.type === 'set_quality') {
        currentQuality = Math.max(10, Math.min(100, parseInt(data.quality, 10) || 60));
        return;
      } else if (data.type === 'set_fps') {
        targetFps = Math.max(5, Math.min(60, parseInt(data.fps, 10) || 30));
        startCaptureLoop();
        return;
      } else if (data.type === 'settings') {
        if (data.quality !== undefined) {
          currentQuality = Math.max(10, Math.min(100, parseInt(data.quality, 10) || 60));
        }
        if (data.fps !== undefined) {
          targetFps = Math.max(5, Math.min(60, parseInt(data.fps, 10) || 30));
          startCaptureLoop();
        }
        return;
      }

      if (ws.permissionProfile === 'view_only' || !perms.input) return;

      // Mouse Move
      if (data.type === 'move' || data.type === 'mouse_move') {
        agent.sendInput(`MOVE ${data.x} ${data.y}`);
      }
      // Mouse Click / Press
      else if (data.type === 'mouse') {
        if (data.x !== undefined && data.y !== undefined) {
          agent.sendInput(`MOVE ${data.x} ${data.y}`);
        }
        if (data.action === 'down') {
          agent.sendInput(`MDOWN ${data.btn || 0}`);
        } else if (data.action === 'up') {
          agent.sendInput(`MUP ${data.btn || 0}`);
        } else if (data.action === 'click') {
          agent.sendInput(`CLICK ${data.btn || 0} ${data.x || 0} ${data.y || 0}`);
        } else if (data.action === 'dblclick') {
          agent.sendInput(`DBLCLICK ${data.x || 0} ${data.y || 0}`);
        }
        setTimeout(requestFrame, 12);
      } else if (data.type === 'mouse_down') {
        if (data.x !== undefined && data.y !== undefined) agent.sendInput(`MOVE ${data.x} ${data.y}`);
        agent.sendInput(`MDOWN ${data.btn || 0}`);
        setTimeout(requestFrame, 12);
      } else if (data.type === 'mouse_up') {
        if (data.x !== undefined && data.y !== undefined) agent.sendInput(`MOVE ${data.x} ${data.y}`);
        agent.sendInput(`MUP ${data.btn || 0}`);
        setTimeout(requestFrame, 12);
      }
      // Mouse Wheel
      else if (data.type === 'wheel') {
        if (data.x !== undefined && data.y !== undefined) {
          agent.sendInput(`MOVE ${data.x} ${data.y}`);
        }
        const rawDelta = data.delta !== undefined ? data.delta : (data.deltaY || 0);
        const winDelta = rawDelta > 0 ? -120 : (rawDelta < 0 ? 120 : 0);
        if (winDelta !== 0) agent.sendInput(`WHEEL ${winDelta}`);
        setTimeout(requestFrame, 12);
      }
      // Keyboard
      else if (data.type === 'key') {
        if (data.action === 'down') {
          agent.sendInput(`KDOWN ${data.vk}`);
        } else if (data.action === 'up') {
          agent.sendInput(`KUP ${data.vk}`);
        }
        setTimeout(requestFrame, 12);
      } else if (data.type === 'key_down') {
        agent.sendInput(`KDOWN ${data.vk}`);
        setTimeout(requestFrame, 12);
      } else if (data.type === 'key_up') {
        agent.sendInput(`KUP ${data.vk}`);
        setTimeout(requestFrame, 12);
      }
      // Text
      else if (data.type === 'text') {
        const b64 = Buffer.from(data.text || '', 'utf8').toString('base64');
        agent.sendInput(`TEXT ${b64}`);
      }
      // Shortcut
      else if (data.type === 'shortcut') {
        const scName = (data.name || data.action || '').toUpperCase();
        if (scName) agent.sendInput(`SHORTCUT ${scName}`);
      }
      // Stream Quality & FPS Settings
      else if (data.type === 'set_quality') {
        currentQuality = Math.max(10, Math.min(100, parseInt(data.quality, 10) || 60));
      } else if (data.type === 'set_fps') {
        targetFps = Math.max(5, Math.min(60, parseInt(data.fps, 10) || 30));
        startCaptureLoop();
      } else if (data.type === 'settings') {
        if (data.quality !== undefined) {
          currentQuality = Math.max(10, Math.min(100, parseInt(data.quality, 10) || 60));
        }
        if (data.fps !== undefined) {
          targetFps = Math.max(5, Math.min(60, parseInt(data.fps, 10) || 30));
          startCaptureLoop();
        }
      }
    } catch (e) {
      console.error('[WS Error]', e);
    }
  });

  ws.on('close', () => {
    allClients.delete(ws);
    try { if (ws.uploads) ws.uploads.abortAll(); } catch (_) {}
    try { if (ws.terminal) { ws.terminal.close(); ws.terminal = null; } } catch (_) {}
    if (ws.isAuthenticated) {
      console.log(`[AnyPC] Sesión remota finalizada: ${clientIp}`);
      broadcastToHostMonitors({ type: 'active_session_ended', clientName: ws.clientName });
    }
    if (ws.requestId && pendingConsentRequests.has(ws.requestId)) {
      clearTimeout(pendingConsentRequests.get(ws.requestId).timer);
      pendingConsentRequests.delete(ws.requestId);
      broadcastToHostMonitors({ type: 'incoming_request_cancelled', requestId: ws.requestId });
    }
  });
}

// -------------------------------------------------------------
// Clipboard Bidirectional Watcher (Host -> Connected Clients)
// -------------------------------------------------------------
setInterval(() => {
  if (isReadingHostClipboard) return;
  let hasClipClient = false;
  for (const c of allClients) {
    if (c.readyState === 1 && c.isAuthenticated && !c.isHostMonitor && (!c.permissions || c.permissions.clipboard !== false)) {
      hasClipClient = true;
      break;
    }
  }
  if (!hasClipClient) return;

  isReadingHostClipboard = true;
  platformClipboard.readClipboardState()
    .then((state) => {
      if (!state) return;
      let sig = '';
      let payloadObj = null;
      if (state.format === 'text' && state.text) {
        sig = 'text:' + state.text;
        payloadObj = { type: 'clipboard_sync', format: 'text', text: state.text };
      } else if (state.format === 'image' && state.dataUrl) {
        sig = 'image:' + state.dataUrl.length + ':' + state.dataUrl.slice(-24);
        payloadObj = { type: 'clipboard_sync', format: 'image', dataUrl: state.dataUrl };
      } else {
        sig = 'nontext';
        payloadObj = { type: 'clipboard_sync', format: 'nontext', text: '' };
      }

      if (sig && sig !== lastHostClipboardSig && (sig !== 'nontext' || lastHostClipboardSig !== '')) {
        lastHostClipboardSig = sig;
        lastHostClipboardText = state.format === 'text' ? state.text : '';
        for (const c of allClients) {
          if (c.readyState === 1 && c.isAuthenticated && !c.isHostMonitor && (!c.permissions || c.permissions.clipboard !== false)) {
            sendJson(c, payloadObj);
          }
        }
      }
    })
    .finally(() => {
      isReadingHostClipboard = false;
    });
}, 1000);

// -------------------------------------------------------------
// Server Boot & Console Display
// -------------------------------------------------------------
server.listen(PORT, '0.0.0.0', () => {
  const localIps = getLocalIps();
  console.log('=============================================================');
  console.log('       ANYPC - Enterprise Web Remote Desktop v' + APP_VERSION);
  console.log('=============================================================');
  console.log(` ID de Dispositivo:  ${config.deviceId} (${config.deviceName})`);
  console.log(` PIN Temporal:       ${config.temporaryPin}`);
  console.log(` Contraseña Maestra: ${config.passwordHash ? 'Protegida (PBKDF2)' : 'No configurada (Modo Confirmación)'}`);
  console.log(` Relay 443 Corp.:    ${config.relayUrl ? config.relayUrl : 'No configurado (Modo Túnel/LAN)'}`);
  console.log(` Inicio automático:  ${autostart.isAutostartEnabled() ? 'ACTIVO' : 'DESACTIVADO'} (${os.platform()})`);
  console.log('-------------------------------------------------------------');
  console.log(` Acceso Local:       http://localhost:${PORT}`);
  localIps.forEach((ip) => {
    console.log(` Acceso en Red:      http://${ip.address}:${PORT} (${ip.name})`);
  });
  console.log('=============================================================\n');

  // Register on LAN/Cloud, connect Relay 443 if configured & optionally launch cloudflared
  syncSelfInCloudRegistry();
  startOrRestartRelayClient();
  if (!config.disableCloudflared) {
    tunnelManager.ensureAndStartTunnel(PORT);
  }
});
