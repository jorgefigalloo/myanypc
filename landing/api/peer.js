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

    const cached = peerStore.get(clean);
    if (cached && (Date.now() - cached.ts < 1800000)) {
      return res.status(200).json({ found: true, source: 'cache', peer: cached });
    }

    try {
      const ntfyData = await new Promise((resolve) => {
        https.get(`https://ntfy.sh/anypc_peer_v2_${clean}/json?poll=1&since=2h`, (r) => {
          let b = '';
          r.on('data', c => b += c);
          r.on('end', () => resolve(b.trim()));
        }).on('error', () => resolve(null));
      });

      if (ntfyData) {
        const lines = ntfyData.split('\n').filter(Boolean);
        for (let i = lines.length - 1; i >= 0; i--) {
          try {
            const evt = JSON.parse(lines[i]);
            if (evt && evt.message) {
              const msg = JSON.parse(evt.message);
              if (msg && msg.id) {
                peerStore.set(clean, { ...msg, ts: msg.ts || Date.now() });
                return res.status(200).json({ found: true, source: 'ntfy', peer: msg });
              }
            }
          } catch(e) {}
        }
      }
    } catch (e) {}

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

    peerStore.set(clean, peerData);

    try {
      const payload = JSON.stringify(peerData);
      const postReq = https.request(`https://ntfy.sh/anypc_peer_v2_${clean}`, {
        method: 'POST',
        headers: {
          'Content-Type': 'text/plain; charset=utf-8',
          'Content-Length': Buffer.byteLength(payload),
          'Title': `AnyPC Peer ${body.id}`
        },
        timeout: 4000
      }, (postRes) => {
        postRes.resume();
      });
      postReq.on('error', () => {});
      postReq.write(payload);
      postReq.end();
    } catch(e) {}

    return res.status(200).json({ success: true, id: clean });
  }

  return res.status(405).json({ error: 'Method not allowed' });
};

