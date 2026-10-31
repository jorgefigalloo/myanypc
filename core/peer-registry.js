const peerRegistry = new Map();

function registerPeer(data) {
  if (!data || !data.deviceId) return false;
  peerRegistry.set(data.deviceId, {
    id: data.deviceId,
    name: data.deviceName || 'PC Remota',
    tunnelUrl: data.tunnelUrl || '',
    localUrl: data.localUrl || '',
    lastSeen: Date.now()
  });
  return true;
}

function lookupPeer(id) {
  if (!id) return null;
  const peer = peerRegistry.get(id);
  if (peer && (Date.now() - peer.lastSeen < 300000)) { // 5 minutes validity
    return peer;
  }
  return null;
}

function getAllPeers() {
  const now = Date.now();
  const active = [];
  for (const [id, peer] of peerRegistry.entries()) {
    if (now - peer.lastSeen < 300000) {
      active.push(peer);
    }
  }
  return active;
}

module.exports = {
  registerPeer,
  lookupPeer,
  getAllPeers
};