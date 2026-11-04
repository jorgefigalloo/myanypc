const https = require('https');

const peerRegistry = new Map();
const CLOUD_TOPIC_PREFIX = 'anypc_peer_v2_';

function normalizeId(raw) {
  if (!raw) return '';
  return String(raw).toUpperCase().replace(/^ANYPC[-_\s]*/i, '').replace(/[^A-Z0-9]/g, '');
}

function formatCanonicalId(raw) {
  const clean = normalizeId(raw);
  if (clean.length === 6) {
    return `ANYPC-${clean.slice(0, 3)}-${clean.slice(3, 6)}`;
  }
  return String(raw).toUpperCase().trim();
}

function registerPeer(data) {
  if (!data || !data.deviceId) return false;
  const clean = normalizeId(data.deviceId);
  if (!clean) return false;

  const entry = {
    id: formatCanonicalId(data.deviceId),
    name: data.deviceName || data.name || 'PC Remota',
    tunnelUrl: data.tunnelUrl || '',
    localUrl: data.localUrl || '',
    lanIps: data.lanIps || [],
    port: data.port || 5050,
    lastSeen: Date.now()
  };

  peerRegistry.set(clean, entry);
  return true;
}

function publishToCloud(data) {
  if (!data || !data.deviceId) return;
  registerPeer(data);

  const clean = normalizeId(data.deviceId);
  if (!clean) return;

  const payload = JSON.stringify({
    id: formatCanonicalId(data.deviceId),
    name: data.deviceName || 'PC Remota',
    tunnelUrl: data.tunnelUrl || '',
    localUrl: data.localUrl || '',
    lanIps: data.lanIps || [],
    port: data.port || 5050,
    ts: Date.now()
  });

  const req = https.request(
    `https://ntfy.sh/${CLOUD_TOPIC_PREFIX}${clean}`,
    {
      method: 'POST',
      family: 4,
      headers: {
        'Content-Type': 'text/plain; charset=utf-8',
        'Content-Length': Buffer.byteLength(payload),
        'Title': `AnyPC Peer ${data.deviceId}`
      },
      timeout: 8000
    },
    (res) => {
      res.resume();
    }
  );

  req.on('error', () => {});
  req.on('timeout', () => { req.destroy(); });
  req.write(payload);
  req.end();
}

function lookupPeer(id) {
  const clean = normalizeId(id);
  if (!clean) return null;
  const peer = peerRegistry.get(clean);
  if (peer && (Date.now() - peer.lastSeen < 600000)) {
    return peer;
  }
  return null;
}

function lookupPeerAsync(id) {
  return new Promise((resolve) => {
    const clean = normalizeId(id);
    if (!clean) return resolve(null);

    const cached = lookupPeer(clean);
    if (cached && cached.tunnelUrl && (Date.now() - cached.lastSeen < 45000)) {
      return resolve(cached);
    }

    const url = `https://ntfy.sh/${CLOUD_TOPIC_PREFIX}${clean}/json?poll=1&since=30m`;
    const req = https.get(url, { family: 4, timeout: 8000 }, (res) => {
      if (res.statusCode !== 200) {
        res.resume();
        return resolve(cached || null);
      }

      let body = '';
      res.on('data', (chunk) => (body += chunk));
      res.on('end', () => {
        try {
          const lines = body.trim().split('\n').filter(Boolean);
          let newestPeer = null;
          let newestWithTunnel = null;

          const nowMs = Date.now();
          for (const line of lines) {
            try {
              const evt = JSON.parse(line);
              if (evt.event === 'message' && evt.message) {
                const parsed = JSON.parse(evt.message);
                if (parsed && parsed.id) {
                  const msgTime = parsed.ts || (evt.time * 1000);
                  if (Math.abs(nowMs - msgTime) < 900000) {
                    newestPeer = parsed;
                    if (parsed.tunnelUrl) newestWithTunnel = parsed;
                  }
                }
              }
            } catch (e) {}
          }

          const chosen = newestWithTunnel || newestPeer;
          if (chosen) {
            const entry = {
              id: chosen.id,
              name: chosen.name || 'PC Remota',
              tunnelUrl: chosen.tunnelUrl || (newestWithTunnel ? newestWithTunnel.tunnelUrl : ''),
              localUrl: chosen.localUrl || (newestPeer ? newestPeer.localUrl : ''),
              lanIps: (chosen.lanIps && chosen.lanIps.length > 0) ? chosen.lanIps : (newestPeer && newestPeer.lanIps ? newestPeer.lanIps : []),
              port: chosen.port || 5050,
              lastSeen: chosen.ts || Date.now()
            };
            peerRegistry.set(clean, entry);
            return resolve(entry);
          }
        } catch (e) {}
        return resolve(cached || null);
      });
    });

    req.on('error', () => resolve(cached || null));
    req.on('timeout', () => {
      req.destroy();
      resolve(cached || null);
    });
  });
}

function getAllPeers() {
  const now = Date.now();
  const active = [];
  for (const [, peer] of peerRegistry.entries()) {
    if (now - peer.lastSeen < 600000) {
      active.push(peer);
    }
  }
  return active;
}

module.exports = {
  registerPeer,
  publishToCloud,
  lookupPeer,
  lookupPeerAsync,
  getAllPeers,
  normalizeId
};
