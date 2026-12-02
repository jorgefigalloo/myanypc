const https = require('https');

const peerRegistry = new Map();
const lastNtfyByPeer = new Map();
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

  // 1. Relay to Vercel Serverless Registry (No rate limits!)
  try {
    const vReq = https.request('https://myanypc.vercel.app/api/peer', {
      method: 'POST',
      family: 4,
      headers: {
        'Content-Type': 'application/json',
        'Content-Length': Buffer.byteLength(payload)
      },
      timeout: 6000
    }, (res) => { res.resume(); });
    vReq.on('error', () => {});
    vReq.on('timeout', () => vReq.destroy());
    vReq.write(payload);
    vReq.end();
  } catch (e) {}

  // 2. Relay to ntfy.sh (throttled when signature unchanged so 250/day IP quota isn't exceeded)
  const sig = `${data.tunnelUrl || ''}|${(data.lanIps || []).join(',')}`;
  const prev = lastNtfyByPeer.get(clean);
  const now = Date.now();
  if (prev && prev.sig === sig && (now - prev.ts) < 1200000) {
    return;
  }
  lastNtfyByPeer.set(clean, { sig, ts: now });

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
    if (cached && cached.tunnelUrl && (Date.now() - cached.lastSeen < 15000)) {
      return resolve(cached);
    }

    let vercelPeer = null;

    // 1. Try Vercel Serverless Registry first
    const vReq = https.get(`https://myanypc.vercel.app/api/peer?id=${clean}`, { family: 4, timeout: 6000 }, (vRes) => {
      if (vRes.statusCode === 200) {
        let vBody = '';
        vRes.on('data', c => vBody += c);
        vRes.on('end', () => {
          try {
            const vData = JSON.parse(vBody);
            if (vData && vData.found && vData.peer) {
              const entry = {
                id: vData.peer.id,
                name: vData.peer.name || 'PC Remota',
                tunnelUrl: vData.peer.tunnelUrl || '',
                recentTunnelUrls: Array.isArray(vData.peer.recentTunnelUrls) ? vData.peer.recentTunnelUrls : [],
                localUrl: vData.peer.localUrl || '',
                lanIps: vData.peer.lanIps || [],
                port: vData.peer.port || 5050,
                lastSeen: vData.peer.ts || Date.now()
              };
              vercelPeer = entry;
              if (entry.tunnelUrl) {
                peerRegistry.set(clean, entry);
                return resolve(entry);
              }
            }
          } catch (e) {}
          fallbackToNtfy();
        });
        return;
      }
      fallbackToNtfy();
    });
    vReq.on('error', fallbackToNtfy);
    vReq.on('timeout', () => { vReq.destroy(); fallbackToNtfy(); });

    function fallbackToNtfy() {
      const url = `https://ntfy.sh/${CLOUD_TOPIC_PREFIX}${clean}/json?poll=1&since=2h`;
      const req = https.get(url, { family: 4, timeout: 8000 }, (res) => {
        if (res.statusCode !== 200) {
          res.resume();
          return resolve(vercelPeer || cached || null);
        }

        let body = '';
        res.on('data', (chunk) => (body += chunk));
        res.on('end', () => {
          try {
            const lines = body.trim().split('\n').filter(Boolean);
            let newestPeer = null;
            let newestWithTunnel = null;
            const distinctTunnels = [];

            for (let i = lines.length - 1; i >= 0; i--) {
              try {
                const evt = JSON.parse(lines[i]);
                if (evt.event === 'message' && evt.message) {
                  const parsed = JSON.parse(evt.message);
                  if (parsed && parsed.id) {
                    if (!newestPeer) newestPeer = parsed;
                    if (parsed.tunnelUrl) {
                      if (!newestWithTunnel) newestWithTunnel = parsed;
                      if (!distinctTunnels.includes(parsed.tunnelUrl)) {
                        distinctTunnels.push(parsed.tunnelUrl);
                      }
                    }
                  }
                }
              } catch (e) {}
            }

            const chosen = newestWithTunnel || newestPeer;
            if (chosen) {
              const lanSource = newestPeer || vercelPeer;
              const entry = {
                id: chosen.id,
                name: chosen.name || (vercelPeer ? vercelPeer.name : 'PC Remota'),
                tunnelUrl: chosen.tunnelUrl || (newestWithTunnel ? newestWithTunnel.tunnelUrl : ''),
                recentTunnelUrls: distinctTunnels.slice(0, 2),
                localUrl: chosen.localUrl || (lanSource ? lanSource.localUrl : ''),
                lanIps: (chosen.lanIps && chosen.lanIps.length > 0) ? chosen.lanIps : (lanSource && lanSource.lanIps ? lanSource.lanIps : []),
                port: chosen.port || 5050,
                lastSeen: chosen.ts || Date.now()
              };
              peerRegistry.set(clean, entry);
              return resolve(entry);
            }
          } catch (e) {}
          return resolve(vercelPeer || cached || null);
        });
      });

      req.on('error', () => resolve(vercelPeer || cached || null));
      req.on('timeout', () => {
        req.destroy();
        resolve(vercelPeer || cached || null);
      });
    }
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
