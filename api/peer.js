const https = require('https');

if (!global.__ANYPC_PEERS__) {
  global.__ANYPC_PEERS__ = new Map();
}
const peerStore = global.__ANYPC_PEERS__;

function normalizeId(raw) {
  if (!raw) return '';
  return String(raw).toUpperCase().replace(/^ANYPC[-_\s]*/i, '').replace(/[^A-Z0-9]/g, '');
}

module.exports = async (req, res) => {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');

  if (req.method === 'OPTIONS') {
    return res.status(200).end();
  }

  // GET: Lookup Peer
  if (req.method === 'GET') {
    const rawId = req.query.id || req.query.deviceId;
    const clean = normalizeId(rawId);
    if (!clean) {
      return res.status(400).json({ found: false, error: 'Missing id query parameter' });
    }

    const now = Date.now();
    const cached = peerStore.get(clean);
    if (cached && cached.tunnelUrl && (now - (cached.cachedAt || cached.ts || 0) < 45000)) {
      return res.status(200).json({ found: true, source: 'cache', peer: cached });
    }

    try {
      const ntfyData = await new Promise((resolve) => {
        const gReq = https.get(`https://ntfy.sh/anypc_peer_v2_${clean}/json?poll=1&since=2h`, { timeout: 5500 }, (r) => {
          if (r.statusCode && r.statusCode >= 400) {
            r.resume();
            return resolve(null);
          }
          let b = '';
          r.on('data', c => b += c);
          r.on('end', () => resolve(b.trim()));
        });
        gReq.on('timeout', () => { gReq.destroy(); resolve(null); });
        gReq.on('error', () => resolve(null));
      });

      if (ntfyData) {
        const lines = ntfyData.split('\n').filter(Boolean);
        let newest = null;
        let newestWithTunnel = null;
        for (let i = 0; i < lines.length; i++) {
          try {
            const evt = JSON.parse(lines[i]);
            if (evt && evt.message) {
              const msg = JSON.parse(evt.message);
              if (msg && msg.id) {
                newest = msg;
                if (msg.tunnelUrl) newestWithTunnel = msg;
              }
            }
          } catch (e) {}
        }
        const chosen = newestWithTunnel || newest;
        if (chosen) {
          if ((!chosen.lanIps || chosen.lanIps.length === 0) && newest && Array.isArray(newest.lanIps)) {
            chosen.lanIps = newest.lanIps;
          }
          peerStore.set(clean, { ...chosen, cachedAt: Date.now() });
          return res.status(200).json({ found: true, source: 'ntfy', peer: chosen });
        }
      }
    } catch (e) {}

    if (cached && (now - (cached.cachedAt || cached.ts || 0) < 1800000)) {
      return res.status(200).json({ found: true, source: 'cache-fallback', peer: cached });
    }

    return res.status(200).json({ found: false });
  }

  // POST: Register Peer & Relay to ntfy from Vercel
  if (req.method === 'POST') {
    let body = req.body;
    if (typeof body === 'string') {
      try { body = JSON.parse(body); } catch (e) {}
    }

    if (!body || !body.id) {
      return res.status(400).json({ success: false, error: 'Missing device id in body' });
    }

    const clean = normalizeId(body.id);
    const peerData = {
      id: body.id,
      name: body.name || body.deviceName || 'PC Remota',
      tunnelUrl: body.tunnelUrl || '',
      localUrl: body.localUrl || '',
      lanIps: body.lanIps || [],
      port: body.port || 5050,
      ts: Date.now()
    };

    const existing = peerStore.get(clean);
    if (existing && existing.tunnelUrl && !peerData.tunnelUrl && (Date.now() - (existing.cachedAt || 0) < 45000)) {
      peerData.tunnelUrl = existing.tunnelUrl;
    }
    peerStore.set(clean, { ...peerData, cachedAt: Date.now() });

    let persistedNtfy = false;
    try {
      const payload = JSON.stringify(peerData);
      persistedNtfy = await new Promise((resolve) => {
        const postReq = https.request(`https://ntfy.sh/anypc_peer_v2_${clean}`, {
          method: 'POST',
          headers: {
            'Content-Type': 'text/plain; charset=utf-8',
            'Content-Length': Buffer.byteLength(payload),
            'Title': `AnyPC Peer ${body.id}`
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

    return res.status(200).json({ success: true, id: clean, persistedNtfy });
  }

  return res.status(405).json({ error: 'Method not allowed' });
};

