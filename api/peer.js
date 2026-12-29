const https = require('https');
const crypto = require('crypto');

if (!global.__ANYPC_PEERS__) {
  global.__ANYPC_PEERS__ = new Map();
}
if (!global.__ANYPC_NTFY_RELAY__) {
  global.__ANYPC_NTFY_RELAY__ = new Map();
}
if (!global.__ANYPC_API_RATE__) {
  global.__ANYPC_API_RATE__ = new Map();
}
const peerStore = global.__ANYPC_PEERS__;
const ntfyRelayMap = global.__ANYPC_NTFY_RELAY__;
const apiRateMap = global.__ANYPC_API_RATE__;

const MEMORY_CACHE_TTL_MS = 15000;
const FALLBACK_CACHE_TTL_MS = 300000;
const NTFY_THROTTLE_MS = 600000;
const OWNERSHIP_TTL_MS = 24 * 60 * 60 * 1000;

function normalizeId(raw) {
  if (!raw) return '';
  return String(raw).toUpperCase().replace(/^ANYPC[-_\s]*/i, '').replace(/[^A-Z0-9]/g, '');
}

function sha256Hex(input) {
  return crypto.createHash('sha256').update(String(input)).digest('hex');
}

function sanitizeHttpsOrWssUrl(raw) {
  if (!raw || typeof raw !== 'string') return '';
  const trimmed = raw.trim();
  if (!trimmed) return '';
  try {
    const u = new URL(trimmed);
    if (u.protocol !== 'https:' && u.protocol !== 'wss:') return '';
    return u.toString().replace(/\/+$/, '');
  } catch (e) {
    return '';
  }
}

function sanitizeLanUrl(raw) {
  if (!raw || typeof raw !== 'string') return '';
  const trimmed = raw.trim();
  if (!trimmed) return '';
  try {
    const u = new URL(trimmed);
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return '';
    return u.toString().replace(/\/+$/, '');
  } catch (e) {
    return '';
  }
}

function checkApiRateLimit(ip) {
  const key = String(ip || 'unknown');
  const now = Date.now();
  let rec = apiRateMap.get(key);
  if (!rec || now - rec.windowStart > 60000) {
    rec = { count: 1, windowStart: now };
    apiRateMap.set(key, rec);
    return true;
  }
  rec.count++;
  return rec.count <= 90;
}

function stripSensitivePeerFields(peer) {
  if (!peer) return null;
  const { ownerKey, ownerKeyHash, ...safe } = peer;
  return {
    ...safe,
    verifiedOwnership: Boolean(ownerKeyHash)
  };
}

function mergePeerData(existing, incoming, now = Date.now()) {
  const incomingOwnerHash = incoming.ownerKey ? sha256Hex(incoming.ownerKey) : (incoming.ownerKeyHash || '');
  const peerData = {
    id: String(incoming.id || '').slice(0, 32),
    name: String(incoming.name || incoming.deviceName || (existing && existing.name) || 'PC Remota').slice(0, 64),
    tunnelUrl: sanitizeHttpsOrWssUrl(incoming.tunnelUrl),
    relayUrl: sanitizeHttpsOrWssUrl(incoming.relayUrl),
    localUrl: sanitizeLanUrl(incoming.localUrl),
    lanIps: Array.isArray(incoming.lanIps) ? incoming.lanIps.filter((x) => typeof x === 'string' && x.length <= 45).slice(0, 6) : [],
    port: Number(incoming.port) > 0 && Number(incoming.port) < 65536 ? Number(incoming.port) : 5050,
    ownerKeyHash: incomingOwnerHash || (existing && existing.ownerKeyHash) || '',
    ts: now
  };

  if (existing && existing.tunnelUrl && !peerData.tunnelUrl && (now - (existing.cachedAt || existing.ts || 0) < 120000)) {
    peerData.tunnelUrl = existing.tunnelUrl;
  }
  if (existing && existing.relayUrl && !peerData.relayUrl && (now - (existing.cachedAt || existing.ts || 0) < 120000)) {
    peerData.relayUrl = existing.relayUrl;
  }

  const recentSet = [];
  if (peerData.tunnelUrl) recentSet.push(peerData.tunnelUrl);
  if (existing && Array.isArray(existing.recentTunnelUrls)) {
    for (const u of existing.recentTunnelUrls) {
      if (u && !recentSet.includes(u)) recentSet.push(u);
    }
  } else if (existing && existing.tunnelUrl && !recentSet.includes(existing.tunnelUrl)) {
    recentSet.push(existing.tunnelUrl);
  }
  peerData.recentTunnelUrls = recentSet.slice(0, 2);
  return peerData;
}

function shouldRelayToNtfy(cleanId, peerData, now = Date.now()) {
  const sig = `${peerData.relayUrl || ''}|${peerData.tunnelUrl || ''}|${(peerData.lanIps || []).join(',')}`;
  const prev = ntfyRelayMap.get(cleanId);
  if (!prev || prev.sig !== sig || (now - prev.ts) >= NTFY_THROTTLE_MS) {
    ntfyRelayMap.set(cleanId, { sig, ts: now });
    return true;
  }
  return false;
}

async function fetchNtfyPeer(clean) {
  const ntfyData = await new Promise((resolve) => {
    const gReq = https.get(`https://ntfy.sh/anypc_peer_v2_${clean}/json?poll=1&since=2h`, { timeout: 5500 }, (r) => {
      if (r.statusCode && r.statusCode >= 400) {
        r.resume();
        return resolve(null);
      }
      let b = '';
      r.on('data', (c) => (b += c));
      r.on('end', () => resolve(b.trim()));
    });
    gReq.on('timeout', () => { gReq.destroy(); resolve(null); });
    gReq.on('error', () => resolve(null));
  });

  if (!ntfyData) return null;

  const lines = ntfyData.split('\n').filter(Boolean);
  let newest = null;
  let newestWithEndpoint = null;
  const distinctTunnels = [];
  for (let i = lines.length - 1; i >= 0; i--) {
    try {
      const evt = JSON.parse(lines[i]);
      if (evt && evt.message) {
        const msg = JSON.parse(evt.message);
        if (msg && msg.id) {
          if (!newest) newest = msg;
          if (msg.relayUrl || msg.tunnelUrl) {
            if (!newestWithEndpoint) newestWithEndpoint = msg;
            if (msg.tunnelUrl && !distinctTunnels.includes(msg.tunnelUrl)) {
              distinctTunnels.push(msg.tunnelUrl);
            }
          }
        }
      }
    } catch (e) {}
  }
  const chosen = newestWithEndpoint || newest;
  if (!chosen) return null;
  if ((!chosen.lanIps || chosen.lanIps.length === 0) && newest && Array.isArray(newest.lanIps)) {
    chosen.lanIps = newest.lanIps;
  }
  chosen.recentTunnelUrls = distinctTunnels.slice(0, 2);
  return chosen;
}

const handler = async (req, res) => {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
  res.setHeader('X-Content-Type-Options', 'nosniff');

  if (req.method === 'OPTIONS') {
    return res.status(200).end();
  }

  const clientIp = (req.headers['x-forwarded-for'] || (req.socket && req.socket.remoteAddress) || 'unknown').split(',')[0].trim();
  if (!checkApiRateLimit(clientIp)) {
    return res.status(429).json({ found: false, success: false, error: 'Too many requests' });
  }

  // GET: Lookup Peer
  if (req.method === 'GET') {
    const rawId = req.query.id || req.query.deviceId;
    const clean = normalizeId(rawId);
    if (!clean || clean.length < 4) {
      return res.status(400).json({ found: false, error: 'Missing or invalid id query parameter' });
    }

    const now = Date.now();
    const cached = peerStore.get(clean);
    if (cached && (cached.relayUrl || cached.tunnelUrl) && (now - (cached.cachedAt || cached.ts || 0) < MEMORY_CACHE_TTL_MS)) {
      return res.status(200).json({ found: true, source: 'cache', peer: stripSensitivePeerFields(cached) });
    }

    try {
      const chosen = await fetchNtfyPeer(clean);
      if (chosen) {
        // Respect existing verified owner in memory over untrusted ntfy spoofs
        if (cached && cached.ownerKeyHash && chosen.ownerKeyHash && cached.ownerKeyHash !== chosen.ownerKeyHash) {
          return res.status(200).json({ found: true, source: 'cache-verified', peer: stripSensitivePeerFields(cached) });
        }
        peerStore.set(clean, { ...chosen, cachedAt: Date.now() });
        return res.status(200).json({ found: true, source: 'ntfy', peer: stripSensitivePeerFields(chosen) });
      }
    } catch (e) {}

    if (cached && (now - (cached.cachedAt || cached.ts || 0) < FALLBACK_CACHE_TTL_MS)) {
      return res.status(200).json({ found: true, source: 'cache-fallback', peer: stripSensitivePeerFields(cached) });
    }

    return res.status(200).json({ found: false });
  }

  // POST: Register Peer with Anti-Spoofing Ownership Binding
  if (req.method === 'POST') {
    let body = req.body;
    if (typeof body === 'string') {
      try { body = JSON.parse(body); } catch (e) {}
    }

    if (!body || !body.id) {
      return res.status(400).json({ success: false, error: 'Missing device id in body' });
    }

    const clean = normalizeId(body.id);
    if (!clean || clean.length < 4) {
      return res.status(400).json({ success: false, error: 'Invalid device id' });
    }

    const now = Date.now();
    let existing = peerStore.get(clean);
    if (!existing) {
      try { existing = await fetchNtfyPeer(clean); } catch (e) {}
    }

    const incomingOwnerHash = body.ownerKey ? sha256Hex(body.ownerKey) : '';
    if (existing && existing.ownerKeyHash && (now - (existing.ts || 0) < OWNERSHIP_TTL_MS)) {
      if (!incomingOwnerHash || incomingOwnerHash !== existing.ownerKeyHash) {
        return res.status(403).json({
          success: false,
          error: 'No autorizado: este ID pertenece a otro equipo (protección anti-spoofing).'
        });
      }
    }

    const peerData = mergePeerData(existing, body, now);
    peerStore.set(clean, { ...peerData, cachedAt: now });

    // Never publish raw ownerKey to ntfy — only one-way ownerKeyHash
    let persistedNtfy = false;
    if (shouldRelayToNtfy(clean, peerData, now)) {
      try {
        const payload = JSON.stringify(peerData);
        persistedNtfy = await new Promise((resolve) => {
          const postReq = https.request(`https://ntfy.sh/anypc_peer_v2_${clean}`, {
            method: 'POST',
            headers: {
              'Content-Type': 'text/plain; charset=utf-8',
              'Content-Length': Buffer.byteLength(payload),
              'Title': `AnyPC Peer ${peerData.id}`
            },
            timeout: 3500
          }, (postRes) => {
            const ok = postRes.statusCode >= 200 && postRes.statusCode < 300;
            postRes.resume();
            resolve(ok);
          });
          postReq.on('timeout', () => { postReq.destroy(); resolve(false); });
          postReq.on('error', () => resolve(false));
          postReq.write(payload);
          postReq.end();
        });
      } catch (e) {}
    }

    return res.status(200).json({ success: true, id: clean, verifiedOwnership: Boolean(peerData.ownerKeyHash), persistedNtfy });
  }

  return res.status(405).json({ error: 'Method not allowed' });
};

handler._internals = { normalizeId, mergePeerData, shouldRelayToNtfy, sha256Hex };
module.exports = handler;
