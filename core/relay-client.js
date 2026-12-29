const WebSocket = require('ws');

let controlWs = null;
let reconnectTimer = null;
let pingTimer = null;
let isStopped = false;
let currentOpts = null;
let relayConnected = false;
let lastRelayError = null;
let reconnectDelayMs = 2000;
const statusListeners = [];

function normalizeRelayWsBase(rawUrl) {
  if (!rawUrl || typeof rawUrl !== 'string') return '';
  const trimmed = rawUrl.trim().replace(/\/+$/, '');
  if (!trimmed) return '';
  if (/^wss?:\/\//i.test(trimmed)) return trimmed;
  if (/^https?:\/\//i.test(trimmed)) return trimmed.replace(/^http/i, 'ws');
  return 'wss://' + trimmed;
}

function notifyStatus() {
  const status = getStatus();
  for (const cb of statusListeners) {
    try { cb(status); } catch (_) {}
  }
}

function onStatusChange(cb) {
  if (typeof cb === 'function') statusListeners.push(cb);
}

function getStatus() {
  return {
    configured: Boolean(currentOpts && normalizeRelayWsBase(currentOpts.relayUrl)),
    connected: relayConnected,
    relayUrl: currentOpts ? normalizeRelayWsBase(currentOpts.relayUrl) : '',
    lastError: lastRelayError
  };
}

function clearTimers() {
  if (reconnectTimer) { clearTimeout(reconnectTimer); reconnectTimer = null; }
  if (pingTimer) { clearInterval(pingTimer); pingTimer = null; }
}

function stop() {
  isStopped = true;
  clearTimers();
  relayConnected = false;
  if (controlWs) {
    try { controlWs.close(); } catch (_) {}
    controlWs = null;
  }
  notifyStatus();
}

function openHostSessionSocket(wsBase, sessionId, sessionToken, clientIp) {
  if (!currentOpts || typeof currentOpts.onSessionSocket !== 'function') return;
  const sessionUrl = `${wsBase}/relay?role=host_session&sessionId=${encodeURIComponent(sessionId)}&token=${encodeURIComponent(sessionToken)}`;
  try {
    const sWs = new WebSocket(sessionUrl, { handshakeTimeout: 10000 });
    sWs.on('open', () => {
      currentOpts.onSessionSocket(sWs, clientIp || 'relay');
    });
    sWs.on('error', (err) => {
      console.warn('[Relay] Error abriendo canal de sesión:', err.message);
    });
  } catch (e) {
    console.warn('[Relay] Excepción abriendo canal de sesión:', e.message);
  }
}

function connectControl() {
  if (isStopped || !currentOpts) return;
  const wsBase = normalizeRelayWsBase(currentOpts.relayUrl);
  if (!wsBase) return;

  clearTimers();
  const controlUrl = `${wsBase}/relay?role=host`;
  try {
    const ws = new WebSocket(controlUrl, { handshakeTimeout: 10000 });
    controlWs = ws;

    ws.on('open', () => {
      reconnectDelayMs = 2000;
      const lanIps = typeof currentOpts.getLanIps === 'function' ? currentOpts.getLanIps() : [];
      ws.send(JSON.stringify({
        type: 'relay_register_host',
        deviceId: currentOpts.deviceId,
        deviceName: currentOpts.deviceName,
        ownerKey: currentOpts.ownerKey || '',
        relayKey: currentOpts.relayKey || '',
        lanIps,
        port: currentOpts.port || 5050
      }));

      pingTimer = setInterval(() => {
        if (ws.readyState === 1) {
          try { ws.send(JSON.stringify({ type: 'relay_ping', ts: Date.now() })); } catch (_) {}
        }
      }, 25000);
    });

    ws.on('message', (raw) => {
      let msg;
      try { msg = JSON.parse(raw.toString('utf8')); } catch (_) { return; }
      if (!msg || !msg.type) return;

      if (msg.type === 'relay_registered') {
        relayConnected = true;
        lastRelayError = null;
        console.log(`🛡️ [Relay 443] Conectado y registrado en ${wsBase} como ${msg.id}`);
        notifyStatus();
        return;
      }

      if (msg.type === 'relay_error') {
        relayConnected = false;
        lastRelayError = msg.error || 'Error de autenticación en Relay';
        console.warn('[Relay 443] Rechazado por el servidor:', lastRelayError);
        notifyStatus();
        return;
      }

      if (msg.type === 'relay_session_open' && msg.sessionId && msg.sessionToken) {
        openHostSessionSocket(wsBase, msg.sessionId, msg.sessionToken, msg.clientIp);
      }
    });

    ws.on('error', (err) => {
      lastRelayError = 'No se pudo conectar al Relay 443: ' + err.message;
      relayConnected = false;
      notifyStatus();
    });

    ws.on('close', () => {
      clearTimers();
      if (controlWs === ws) controlWs = null;
      const wasConnected = relayConnected;
      relayConnected = false;
      if (wasConnected) notifyStatus();
      if (!isStopped) {
        reconnectTimer = setTimeout(connectControl, reconnectDelayMs);
        reconnectDelayMs = Math.min(30000, Math.floor(reconnectDelayMs * 1.6));
      }
    });
  } catch (e) {
    lastRelayError = 'URL de Relay inválida: ' + e.message;
    relayConnected = false;
    notifyStatus();
  }
}

function start(opts) {
  stop();
  currentOpts = opts || null;
  isStopped = false;
  reconnectDelayMs = 2000;
  lastRelayError = null;
  if (currentOpts && normalizeRelayWsBase(currentOpts.relayUrl)) {
    connectControl();
  } else {
    notifyStatus();
  }
}

module.exports = {
  start,
  stop,
  getStatus,
  onStatusChange,
  normalizeRelayWsBase
};
