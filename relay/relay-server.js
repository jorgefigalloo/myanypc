const http = require('http');
const crypto = require('crypto');
const { URL } = require('url');
const { WebSocketServer } = require('ws');

const PORT = Number(process.env.PORT || 8080);
const RELAY_KEY = String(process.env.RELAY_KEY || '').trim();
const PUBLIC_RELAY_URL = String(process.env.PUBLIC_RELAY_URL || '').trim().replace(/\/+$/, '');
const MAX_PENDING_MESSAGES = 32;
const PENDING_TIMEOUT_MS = 12000;
const OWNERSHIP_TTL_MS = 24 * 60 * 60 * 1000;

const onlineHosts = new Map(); // cleanId -> { ws, id, name, ownerKeyHash, lanIps, port, connectedAt, lastPingAt }
const peerDirectory = new Map(); // cleanId -> { id, name, ownerKeyHash, lanIps, port, relayUrl, tunnelUrl, ts }
const pendingSessions = new Map(); // sessionId -> { token, clientWs, clientIp, targetId, queue: [], timer }
const activePairs = new Set();

function normalizeId(raw) {
  if (!raw) return '';
  return String(raw).toUpperCase().replace(/^ANYPC[-_\s]*/i, '').replace(/[^A-Z0-9]/g, '');
}

function sha256Hex(input) {
  return crypto.createHash('sha256').update(String(input)).digest('hex');
}

function safeEqual(a, b) {
  if (!a || !b || typeof a !== 'string' || typeof b !== 'string' || a.length !== b.length) return false;
  return crypto.timingSafeEqual(Buffer.from(a, 'utf8'), Buffer.from(b, 'utf8'));
}

function getClientIp(req) {
  const fwd = req.headers['x-forwarded-for'] || req.headers['cf-connecting-ip'];
  if (fwd) return String(fwd).split(',')[0].trim();
  return ((req.socket && req.socket.remoteAddress) || 'unknown').replace(/^::ffff:/, '');
}

function inferPublicWsUrl(req) {
  if (PUBLIC_RELAY_URL) {
    return PUBLIC_RELAY_URL.replace(/^http:/i, 'ws:').replace(/^https:/i, 'wss:');
  }
  const proto = String(req.headers['x-forwarded-proto'] || 'https').toLowerCase() === 'http' ? 'ws' : 'wss';
  const host = req.headers['x-forwarded-host'] || req.headers.host || ('localhost:' + PORT);
  return `${proto}://${host}`;
}

function readJsonBody(req, maxBytes = 65536) {
  return new Promise((resolve, reject) => {
    let total = 0;
    const chunks = [];
    req.on('data', (c) => {
      total += c.length;
      if (total > maxBytes) {
        req.destroy();
        return reject(new Error('Body too large'));
      }
      chunks.push(c);
    });
    req.on('end', () => {
      try {
        const raw = Buffer.concat(chunks).toString('utf8').trim();
        resolve(raw ? JSON.parse(raw) : {});
      } catch (e) {
        reject(e);
      }
    });
    req.on('error', reject);
  });
}

function checkOwnership(cleanId, ownerKey) {
  const incomingHash = ownerKey ? sha256Hex(ownerKey) : '';
  const existingDir = peerDirectory.get(cleanId);
  const existingHost = onlineHosts.get(cleanId);
  const refHash = (existingHost && existingHost.ownerKeyHash) ||
    (existingDir && (Date.now() - existingDir.ts < OWNERSHIP_TTL_MS) ? existingDir.ownerKeyHash : '');

  if (refHash && (!incomingHash || !safeEqual(incomingHash, refHash))) {
    return { ok: false, ownerKeyHash: incomingHash };
  }
  return { ok: true, ownerKeyHash: incomingHash || refHash };
}

const server = http.createServer(async (req, res) => {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, X-AnyPC-Relay-Key');
  res.setHeader('X-Content-Type-Options', 'nosniff');

  if (req.method === 'OPTIONS') {
    res.writeHead(200);
    return res.end();
  }

  let parsedUrl;
  try {
    parsedUrl = new URL(req.url, 'http://localhost');
  } catch (e) {
    res.writeHead(400, { 'Content-Type': 'application/json' });
    return res.end(JSON.stringify({ error: 'Invalid URL' }));
  }

  const pathname = parsedUrl.pathname;

  if (pathname === '/' || pathname === '/health') {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    return res.end(JSON.stringify({
      ok: true,
      service: 'anypc-relay-443',
      version: '4.0.0',
      authRequired: Boolean(RELAY_KEY),
      onlineHosts: onlineHosts.size,
      activeSessions: activePairs.size,
      uptimeSec: Math.floor(process.uptime())
    }));
  }

  if (pathname === '/api/peer' && req.method === 'GET') {
    const clean = normalizeId(parsedUrl.searchParams.get('id') || parsedUrl.searchParams.get('deviceId'));
    if (!clean || clean.length < 4) {
      res.writeHead(400, { 'Content-Type': 'application/json' });
      return res.end(JSON.stringify({ found: false, error: 'Missing id' }));
    }

    const host = onlineHosts.get(clean);
    const dir = peerDirectory.get(clean);
    if (!host && !dir) {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      return res.end(JSON.stringify({ found: false }));
    }

    const relayWsBase = inferPublicWsUrl(req);
    const peer = {
      id: (host && host.id) || (dir && dir.id),
      name: (host && host.name) || (dir && dir.name) || 'PC Remota',
      relayUrl: relayWsBase,
      relayClientUrl: `${relayWsBase}/relay?role=client&target=${encodeURIComponent(clean)}`,
      tunnelUrl: (dir && dir.tunnelUrl) || '',
      lanIps: (host && host.lanIps) || (dir && dir.lanIps) || [],
      port: (host && host.port) || (dir && dir.port) || 5050,
      online: Boolean(host && host.ws && host.ws.readyState === 1),
      verifiedOwnership: Boolean((host && host.ownerKeyHash) || (dir && dir.ownerKeyHash)),
      ts: (host && host.lastPingAt) || (dir && dir.ts) || Date.now()
    };

    res.writeHead(200, { 'Content-Type': 'application/json' });
    return res.end(JSON.stringify({ found: true, source: 'relay', peer }));
  }

  if (pathname === '/api/peer' && req.method === 'POST') {
    try {
      const body = await readJsonBody(req);
      if (RELAY_KEY) {
        const providedKey = String(req.headers['x-anypc-relay-key'] || body.relayKey || '').trim();
        if (!safeEqual(providedKey, RELAY_KEY)) {
          res.writeHead(403, { 'Content-Type': 'application/json' });
          return res.end(JSON.stringify({ success: false, error: 'Invalid relay key' }));
        }
      }

      const clean = normalizeId(body.id || body.deviceId);
      if (!clean || clean.length < 4) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        return res.end(JSON.stringify({ success: false, error: 'Invalid device id' }));
      }

      const own = checkOwnership(clean, body.ownerKey);
      if (!own.ok) {
        res.writeHead(403, { 'Content-Type': 'application/json' });
        return res.end(JSON.stringify({ success: false, error: 'ID ownership mismatch' }));
      }

      peerDirectory.set(clean, {
        id: String(body.id || body.deviceId).slice(0, 32),
        name: String(body.name || body.deviceName || 'PC Remota').slice(0, 64),
        ownerKeyHash: own.ownerKeyHash,
        lanIps: Array.isArray(body.lanIps) ? body.lanIps.slice(0, 6) : [],
        port: Number(body.port) || 5050,
        relayUrl: inferPublicWsUrl(req),
        tunnelUrl: typeof body.tunnelUrl === 'string' && /^https:\/\//i.test(body.tunnelUrl) ? body.tunnelUrl : '',
        ts: Date.now()
      });

      res.writeHead(200, { 'Content-Type': 'application/json' });
      return res.end(JSON.stringify({ success: true, id: clean, verifiedOwnership: Boolean(own.ownerKeyHash) }));
    } catch (e) {
      res.writeHead(400, { 'Content-Type': 'application/json' });
      return res.end(JSON.stringify({ success: false, error: 'Invalid JSON body' }));
    }
  }

  res.writeHead(404, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify({ error: 'Not found' }));
});

const wss = new WebSocketServer({ server, maxPayload: 32 * 1024 * 1024 });

wss.on('connection', (ws, req) => {
  let parsedUrl;
  try {
    parsedUrl = new URL(req.url, 'http://localhost');
  } catch (e) {
    ws.close(1008, 'Invalid URL');
    return;
  }

  const role = (parsedUrl.searchParams.get('role') || 'host').toLowerCase();
  const clientIp = getClientIp(req);

  // -----------------------------------------------------------------
  // ROLE 1: Host Session Socket (1-to-1 opaque pipe with client)
  // -----------------------------------------------------------------
  if (role === 'host_session') {
    const sessionId = parsedUrl.searchParams.get('sessionId') || '';
    const token = parsedUrl.searchParams.get('token') || '';
    const pending = pendingSessions.get(sessionId);
    if (!pending || !safeEqual(token, pending.token)) {
      ws.close(1008, 'Invalid session token');
      return;
    }

    clearTimeout(pending.timer);
    pendingSessions.delete(sessionId);

    const clientWs = pending.clientWs;
    if (!clientWs || clientWs.readyState !== 1) {
      ws.close(1000, 'Client disconnected');
      return;
    }

    const pair = { sessionId, clientWs, hostWs: ws, startedAt: Date.now() };
    activePairs.add(pair);

    // Flush any early client messages (e.g. e2ee_hello / auth / request_consent)
    for (const item of pending.queue) {
      if (ws.readyState === 1) {
        ws.send(item.data, { binary: item.isBinary });
      }
    }
    pending.queue.length = 0;

    // Pipe Client -> Host
    clientWs.removeAllListeners('message');
    clientWs.on('message', (data, isBinary) => {
      if (ws.readyState === 1) {
        ws.send(data, { binary: isBinary });
      }
    });

    // Pipe Host -> Client (with backpressure protection for binary frames)
    ws.on('message', (data, isBinary) => {
      if (clientWs.readyState === 1) {
        if (isBinary && clientWs.bufferedAmount > 512 * 1024) return;
        clientWs.send(data, { binary: isBinary });
      }
    });

    const cleanupPair = () => {
      activePairs.delete(pair);
      try { if (clientWs.readyState === 1) clientWs.close(); } catch (_) {}
      try { if (ws.readyState === 1) ws.close(); } catch (_) {}
    };

    clientWs.on('close', cleanupPair);
    clientWs.on('error', cleanupPair);
    ws.on('close', cleanupPair);
    ws.on('error', cleanupPair);
    return;
  }

  // -----------------------------------------------------------------
  // ROLE 2: Remote Client connecting to a Target Host ID via Relay 443
  // -----------------------------------------------------------------
  if (role === 'client') {
    const targetClean = normalizeId(parsedUrl.searchParams.get('target') || parsedUrl.searchParams.get('id'));
    const hostEntry = onlineHosts.get(targetClean);
    if (!hostEntry || !hostEntry.ws || hostEntry.ws.readyState !== 1) {
      try {
        ws.send(JSON.stringify({
          type: 'auth_fail',
          error: 'El equipo destino no está conectado al servidor Relay 443 en este momento.'
        }));
      } catch (_) {}
      ws.close(1000, 'Host offline');
      return;
    }

    const sessionId = crypto.randomBytes(16).toString('hex');
    const token = crypto.randomBytes(24).toString('hex');
    const pending = {
      token,
      clientWs: ws,
      clientIp,
      targetId: targetClean,
      queue: [],
      timer: setTimeout(() => {
        if (pendingSessions.has(sessionId)) {
          pendingSessions.delete(sessionId);
          try {
            ws.send(JSON.stringify({
              type: 'auth_fail',
              error: 'El equipo destino no respondió al canal Relay a tiempo.'
            }));
          } catch (_) {}
          try { ws.close(); } catch (_) {}
        }
      }, PENDING_TIMEOUT_MS)
    };
    pendingSessions.set(sessionId, pending);

    // Queue early client messages until host_session attaches
    ws.on('message', (data, isBinary) => {
      if (pendingSessions.has(sessionId)) {
        if (pending.queue.length < MAX_PENDING_MESSAGES) {
          pending.queue.push({ data, isBinary });
        }
      }
    });

    ws.on('close', () => {
      if (pendingSessions.has(sessionId)) {
        clearTimeout(pending.timer);
        pendingSessions.delete(sessionId);
      }
    });

    try {
      hostEntry.ws.send(JSON.stringify({
        type: 'relay_session_open',
        sessionId,
        sessionToken: token,
        clientIp
      }));
    } catch (e) {
      clearTimeout(pending.timer);
      pendingSessions.delete(sessionId);
      ws.close(1011, 'Host signaling failed');
    }
    return;
  }

  // -----------------------------------------------------------------
  // ROLE 3: Host Control Socket (persistent outbound WSS 443 from PC)
  // -----------------------------------------------------------------
  let registeredCleanId = null;

  ws.on('message', (raw) => {
    let msg;
    try {
      msg = JSON.parse(raw.toString('utf8'));
    } catch (e) {
      return;
    }
    if (!msg || !msg.type) return;

    if (msg.type === 'relay_register_host') {
      if (RELAY_KEY && !safeEqual(String(msg.relayKey || '').trim(), RELAY_KEY)) {
        ws.send(JSON.stringify({ type: 'relay_error', error: 'Clave de servidor Relay incorrecta.' }));
        ws.close(1008, 'Invalid relayKey');
        return;
      }

      const clean = normalizeId(msg.deviceId || msg.id);
      if (!clean || clean.length < 4) {
        ws.send(JSON.stringify({ type: 'relay_error', error: 'deviceId inválido.' }));
        ws.close(1008, 'Invalid deviceId');
        return;
      }

      const own = checkOwnership(clean, msg.ownerKey);
      if (!own.ok) {
        ws.send(JSON.stringify({ type: 'relay_error', error: 'Conflicto de propiedad de ID (anti-spoofing).' }));
        ws.close(1008, 'Ownership mismatch');
        return;
      }

      const prev = onlineHosts.get(clean);
      if (prev && prev.ws && prev.ws !== ws) {
        try { prev.ws.close(1000, 'Replaced by newer host connection'); } catch (_) {}
      }

      registeredCleanId = clean;
      const entry = {
        ws,
        id: String(msg.deviceId || msg.id).slice(0, 32),
        name: String(msg.deviceName || msg.name || 'PC Remota').slice(0, 64),
        ownerKeyHash: own.ownerKeyHash,
        lanIps: Array.isArray(msg.lanIps) ? msg.lanIps.slice(0, 6) : [],
        port: Number(msg.port) || 5050,
        connectedAt: Date.now(),
        lastPingAt: Date.now()
      };
      onlineHosts.set(clean, entry);
      peerDirectory.set(clean, {
        id: entry.id,
        name: entry.name,
        ownerKeyHash: entry.ownerKeyHash,
        lanIps: entry.lanIps,
        port: entry.port,
        relayUrl: inferPublicWsUrl(req),
        tunnelUrl: '',
        ts: Date.now()
      });

      ws.send(JSON.stringify({
        type: 'relay_registered',
        id: entry.id,
        verifiedOwnership: Boolean(entry.ownerKeyHash),
        serverVersion: '4.0.0'
      }));
      console.log(`[Relay] Host registrado: ${entry.id} (${entry.name}) desde ${clientIp}`);
      return;
    }

    if (msg.type === 'relay_ping') {
      if (registeredCleanId && onlineHosts.has(registeredCleanId)) {
        onlineHosts.get(registeredCleanId).lastPingAt = Date.now();
      }
      ws.send(JSON.stringify({ type: 'relay_pong', ts: Date.now() }));
    }
  });

  ws.on('close', () => {
    if (registeredCleanId) {
      const current = onlineHosts.get(registeredCleanId);
      if (current && current.ws === ws) {
        onlineHosts.delete(registeredCleanId);
        console.log(`[Relay] Host desconectado: ${current.id}`);
      }
    }
  });
});

// Keepalive sweep to prevent FortiGate / proxy idle TCP drops
setInterval(() => {
  const now = Date.now();
  for (const [cleanId, host] of onlineHosts.entries()) {
    if (!host.ws || host.ws.readyState !== 1 || (now - host.lastPingAt > 90000)) {
      try { if (host.ws) host.ws.terminate(); } catch (_) {}
      onlineHosts.delete(cleanId);
    } else {
      try { host.ws.ping(); } catch (_) {}
    }
  }
}, 25000);

server.listen(PORT, '0.0.0.0', () => {
  console.log(`🛡️ AnyPC Relay Server v4.0.0 escuchando en puerto ${PORT} (Auth Key: ${RELAY_KEY ? 'ACTIVA' : 'Abierta'})`);
});
