const dgram = require('dgram');

const BROADCAST_PORT = 5055;
const lanPeers = new Map();
let udpSocket = null;
let broadcastTimer = null;

function startLanDiscovery(deviceId, deviceName, httpPort, getScreenDim) {
  try {
    udpSocket = dgram.createSocket({ type: 'udp4', reuseAddr: true });

    udpSocket.on('error', (err) => {
      console.log('[LAN Discovery] UDP error:', err.message);
    });

    udpSocket.on('message', (msg, rinfo) => {
      try {
        const packet = JSON.parse(msg.toString('utf8'));
        if (packet.type === 'anypc_beacon' && packet.id && packet.id !== deviceId) {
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
      
      broadcastTimer = setInterval(() => {
        try {
          const dim = getScreenDim ? getScreenDim() : { width: 1366, height: 768 };
          const beacon = JSON.stringify({
            type: 'anypc_beacon',
            id: deviceId,
            name: deviceName,
            port: httpPort,
            screen: dim.width + 'x' + dim.height
          });
          udpSocket.send(beacon, 0, beacon.length, BROADCAST_PORT, '255.255.255.255');
        } catch (e) {}
      }, 3000);
    });
  } catch (e) {
    console.log('[LAN Discovery] Failed to bind UDP socket:', e.message);
  }
}

function getLanPeers() {
  const now = Date.now();
  const active = [];
  for (const [id, peer] of lanPeers.entries()) {
    if (now - peer.lastSeen < 12000) {
      active.push(peer);
    }
  }
  return active;
}

function getLanPeer(id) {
  const peer = lanPeers.get(id);
  if (peer && (Date.now() - peer.lastSeen < 12000)) {
    return peer;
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
  stopLanDiscovery
};
