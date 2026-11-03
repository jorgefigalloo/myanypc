const dgram = require('dgram');
const os = require('os');

const BROADCAST_PORT = 5055;
const lanPeers = new Map();
let udpSocket = null;
let broadcastTimer = null;

function normalizePeerId(raw) {
  if (!raw) return '';
  return String(raw).toUpperCase().replace(/^ANYPC[-_\s]*/i, '').replace(/[^A-Z0-9]/g, '');
}

function getBroadcastAddresses() {
  const targets = new Set(['255.255.255.255']);
  try {
    const interfaces = os.networkInterfaces();
    for (const name of Object.keys(interfaces)) {
      for (const iface of interfaces[name]) {
        if (iface.family === 'IPv4' && !iface.internal && iface.address) {
          const parts = iface.address.split('.');
          if (parts.length === 4) {
            parts[3] = '255';
            targets.add(parts.join('.'));
          }
        }
      }
    }
  } catch (e) {}
  return Array.from(targets);
}

function startLanDiscovery(deviceId, deviceName, httpPort, getScreenDim) {
  try {
    udpSocket = dgram.createSocket({ type: 'udp4', reuseAddr: true });

    udpSocket.on('error', (err) => {
      console.log('[LAN Discovery] UDP error:', err.message);
    });

    udpSocket.on('message', (msg, rinfo) => {
      try {
        const packet = JSON.parse(msg.toString('utf8'));
        if (packet.type === 'anypc_beacon' && packet.id && normalizePeerId(packet.id) !== normalizePeerId(deviceId)) {
          lanPeers.set(packet.id, {
            id: packet.id,
            name: packet.name || 'PC Remota',
            ip: rinfo.address,
            port: packet.port || httpPort,
            screen: packet.screen || '',
            lastSeen: Date.now()
          });
        }
      } catch (e) {}
    });

    udpSocket.bind(BROADCAST_PORT, () => {
      try { udpSocket.setBroadcast(true); } catch (e) {}

      const emitBeacon = () => {
        try {
          const dim = getScreenDim ? getScreenDim() : { width: 1366, height: 768 };
          const beacon = Buffer.from(JSON.stringify({
            type: 'anypc_beacon',
            id: deviceId,
            name: deviceName,
            port: httpPort,
            screen: dim.width + 'x' + dim.height
          }), 'utf8');

          for (const bcastAddr of getBroadcastAddresses()) {
            udpSocket.send(beacon, 0, beacon.length, BROADCAST_PORT, bcastAddr, () => {});
          }
        } catch (e) {}
      };

      emitBeacon();
      broadcastTimer = setInterval(emitBeacon, 3000);
    });
  } catch (e) {
    console.log('[LAN Discovery] Failed to bind UDP socket:', e.message);
  }
}

function getLanPeers() {
  const now = Date.now();
  const active = [];
  for (const [, peer] of lanPeers.entries()) {
    if (now - peer.lastSeen < 15000) {
      active.push(peer);
    }
  }
  return active;
}

function getLanPeer(id) {
  const targetClean = normalizePeerId(id);
  if (!targetClean) return null;

  const now = Date.now();
  for (const [, peer] of lanPeers.entries()) {
    if (now - peer.lastSeen < 15000) {
      if (normalizePeerId(peer.id) === targetClean || (peer.name && peer.name.toLowerCase() === String(id).trim().toLowerCase())) {
        return peer;
      }
    }
  }
  return null;
}

function stopLanDiscovery() {
  if (broadcastTimer) clearInterval(broadcastTimer);
  if (udpSocket) {
    try { udpSocket.close(); } catch (e) {}
  }
}

module.exports = {
  startLanDiscovery,
  getLanPeers,
  getLanPeer,
  stopLanDiscovery,
  normalizePeerId
};
