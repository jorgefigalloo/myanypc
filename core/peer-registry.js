const https = require('https');
const http = require('http');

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

function relayUrlToHttp(raw) {
  if (!raw || typeof raw !== 'string') return '';
  const trimmed = raw.trim().replace(/\/+$/, '');
  if (!trimmed) return '';
  if (/^wss:\/\//i.test(trimmed)) return trimmed.replace(/^wss:/i, 'https:');
  if (/^ws:\/\//i.test(trimmed)) return trimmed.replace(/^ws:/i, 'http:');
  if (/^https?:\/\//i.test(trimmed)) return trimmed;
  return 'https://' + trimmed;
}

function postJsonToUrl(targetUrl, payloadStr, extraHeaders = {}, timeoutMs = 6000) {
  return new Promise((resolve) => {
    try {
      const u = new URL(targetUrl);
      const client = u.protocol === 'http:' ? http : https;
      const req = client.request(u, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Content-Length': Buffer.byteLength(payloadStr),
          ...extraHeaders
        },
        timeout: timeoutMs
      }, (res) => {
        res.resume();
        resolve(res.statusCode >= 200 && res.statusCode < 300);
      });
      req.on('error', () => resolve(false));
      req.on('timeout', () => { req.destroy(); resolve(false); });
      req.write(payloadStr);
      req.end();
    } catch (e) {
      resolve(false);
    }
  });
}

function getJsonFromUrl(targetUrl, timeoutMs = 6000) {
  return new Promise((resolve) => {
    try {
      const u = new URL(targetUrl);
      const client = u.protocol === 'http:' ? http : https;
      const req = client.get(u, { timeout: timeoutMs }, (res) => {
        if (res.statusCode !== 200) {
          res.resume();
          return resolve(null);
        }
        let body = '';
        res.on('data', (c) => (body += c));
        res.on('end', () => {
          try { resolve(JSON.parse(body)); } catch (e) { resolve(null); }
        });
      });
      req.on('error', () => resolve(null));
      req.on('timeout', () => { req.destroy(); resolve(null); });
    } catch (e) {
      resolve(null);
    }
  });
}

function registerPeer(data) {
  if (!data || !data.deviceId) return false;
  const clean = normalizeId(data.deviceId);
  if (!clean) return false;

  const entry = {
    id: formatCanonicalId(data.deviceId),
    name: data.deviceName || data.name || 'PC Remota',
    relayUrl: data.relayUrl || '',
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

  const relayHttp = relayUrlToHttp(data.relayUrl);
  const fullPayload = JSON.stringify({
    id: formatCanonicalId(data.deviceId),
    name: data.deviceName || 'PC Remota',
    ownerKey: data.ownerKey || '',
    relayUrl: data.relayUrl || '',
    tunnelUrl: data.tunnelUrl || '',
    localUrl: data.localUrl || '',
    lanIps: data.lanIps || [],
    port: data.port || 5050,
    ts: Date.now()
  });

  // 1. If a corporate Relay 443 is configured, publish there FIRST
  if (relayHttp) {
    const hdrs = data.relayKey ? { 'X-AnyPC-Relay-Key': data.relayKey } : {};
    postJsonToUrl(`${relayHttp}/api/peer`, fullPayload, hdrs, 6000);
  }

  // 2. Relay to Vercel Serverless Registry with anti-spoofing ownerKey
  postJsonToUrl('https://myanypc.vercel.app/api/peer', fullPayload, {}, 6000);

  // 3. Skip public ntfy.sh completely when private Relay 443 is active (privacy + corporate firewall safety)
  if (relayHttp) return;

  // Fallback ntfy.sh without raw ownerKey (throttled)
  const sig = `${data.tunnelUrl || ''}|${(data.lanIps || []).join(',')}`;
  const prev = lastNtfyByPeer.get(clean);
  const now = Date.now();
  if (prev && prev.sig === sig && (now - prev.ts) < 1200000) {
    return;
  }
  lastNtfyByPeer.set(clean, { sig, ts: now });

  const safeNtfyPayload = JSON.stringify({
    id: formatCanonicalId(data.deviceId),
    name: data.deviceName || 'PC Remota',
    tunnelUrl: data.tunnelUrl || '',
    localUrl: data.localUrl || '',
    lanIps: data.lanIps || [],
    port: data.port || 5050,
    ts: now
  });

  const req = https.request(
    `https://ntfy.sh/${CLOUD_TOPIC_PREFIX}${clean}`,
    {
      method: 'POST',
      family: 4,
      headers: {
        'Content-Type': 'text/plain; charset=utf-8',
        'Content-Length': Buffer.byteLength(safeNtfyPayload),
        'Title': `AnyPC Peer ${data.deviceId}`
      },
      timeout: 8000
    },
    (res) => { res.resume(); }
  );
  req.on('error', () => {});
  req.on('timeout', () => { req.destroy(); });
  req.write(safeNtfyPayload);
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

async function lookupPeerAsync(id, options = {}) {
  const clean = normalizeId(id);
  if (!clean) return null;

  const cached = lookupPeer(clean);
  if (cached && (cached.relayUrl || cached.tunnelUrl) && (Date.now() - cached.lastSeen < 15000)) {
    return cached;
  }

  // 1. Check configured corporate Relay 443 first
  const relayHttp = relayUrlToHttp(options.relayUrl);
  if (relayHttp) {
    const rData = await getJsonFromUrl(`${relayHttp}/api/peer?id=${encodeURIComponent(clean)}`, 5000);
    if (rData && rData.found && rData.peer) {
      const entry = {
        id: rData.peer.id,
        name: rData.peer.name || 'PC Remota',
        relayUrl: rData.peer.relayUrl || options.relayUrl,
        relayClientUrl: rData.peer.relayClientUrl || '',
        tunnelUrl: rData.peer.tunnelUrl || '',
        lanIps: rData.peer.lanIps || [],
        port: rData.peer.port || 5050,
        lastSeen: rData.peer.ts || Date.now()
      };
      peerRegistry.set(clean, entry);
      return entry;
    }
  }

  // 2. Query Vercel Serverless Registry
  let vercelPeer = null;
  const vData = await getJsonFromUrl(`https://myanypc.vercel.app/api/peer?id=${encodeURIComponent(clean)}`, 6000);
  if (vData && vData.found && vData.peer) {
    vercelPeer = {
      id: vData.peer.id,
      name: vData.peer.name || 'PC Remota',
      relayUrl: vData.peer.relayUrl || '',
      tunnelUrl: vData.peer.tunnelUrl || '',
      recentTunnelUrls: Array.isArray(vData.peer.recentTunnelUrls) ? vData.peer.recentTunnelUrls : [],
      localUrl: vData.peer.localUrl || '',
      lanIps: vData.peer.lanIps || [],
      port: vData.peer.port || 5050,
      lastSeen: vData.peer.ts || Date.now()
    };
    if (vercelPeer.relayUrl || vercelPeer.tunnelUrl) {
      peerRegistry.set(clean, vercelPeer);
      return vercelPeer;
    }
  }

  // 3. Fallback to ntfy.sh only if not found on Relay/Vercel
  return new Promise((resolve) => {
    const url = `https://ntfy.sh/${CLOUD_TOPIC_PREFIX}${clean}/json?poll=1&since=2h`;
    const req = https.get(url, { family: 4, timeout: 7000 }, (res) => {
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
                  if (parsed.relayUrl || parsed.tunnelUrl) {
                    if (!newestWithTunnel) newestWithTunnel = parsed;
                    if (parsed.tunnelUrl && !distinctTunnels.includes(parsed.tunnelUrl)) {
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
              relayUrl: chosen.relayUrl || (vercelPeer ? vercelPeer.relayUrl : ''),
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
    req.on('timeout', () => { req.destroy(); resolve(vercelPeer || cached || null); });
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
  normalizeId,
  relayUrlToHttp
};
