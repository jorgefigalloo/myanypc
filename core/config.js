const fs = require('fs');
const path = require('path');
const os = require('os');
const crypto = require('crypto');
const tunnelManager = require('./tunnel-manager');

const CONFIG_PATH = path.join(__dirname, '..', 'config.json');

function generateDeviceId() {
  const p1 = Math.floor(100 + Math.random() * 900);
  const p2 = Math.floor(100 + Math.random() * 900);
  return `ANYPC-${p1}-${p2}`;
}

function generatePin() {
  return Math.floor(100000 + Math.random() * 900000).toString();
}

function hashPassword(password, salt) {
  return crypto.pbkdf2Sync(password, salt, 100000, 64, 'sha512').toString('hex');
}

function getPublicTunnelUrl() {
  const liveUrl = tunnelManager.getTunnelUrl();
  if (liveUrl) return liveUrl;
  return null;
}

function loadConfig() {
  const currentHostName = os.hostname();

  if (fs.existsSync(CONFIG_PATH)) {
    try {
      const raw = fs.readFileSync(CONFIG_PATH, 'utf8');
      const cfg = JSON.parse(raw);

      // Si el archivo config.json proviene de otra PC (ej. descomprimido de un ZIP),
      // regenerar identidad única para esta computadora automáticamente.
      if (cfg.deviceName && cfg.deviceName !== currentHostName) {
        console.log(`[Config] Detectado cambio de equipo (${cfg.deviceName} -> ${currentHostName}). Generando nuevo ID único...`);
        cfg.deviceId = generateDeviceId();
        cfg.deviceName = currentHostName;
        cfg.temporaryPin = generatePin();
        cfg.passwordSalt = null;
        cfg.passwordHash = null;
        cfg.autostart = false;
        cfg.createdAt = new Date().toISOString();
        saveConfig(cfg);
        return cfg;
      }

      let updated = false;
      if (!cfg.deviceId) { cfg.deviceId = generateDeviceId(); updated = true; }
      if (!cfg.deviceName) { cfg.deviceName = currentHostName; updated = true; }
      if (!cfg.temporaryPin) { cfg.temporaryPin = generatePin(); updated = true; }
      if (cfg.autostart === undefined) { cfg.autostart = false; updated = true; }
      if (updated) saveConfig(cfg);
      return cfg;
    } catch (e) {
      console.error('[Config] Error reading config.json, recreating defaults:', e);
    }
  }

  const initialConfig = {
    deviceId: generateDeviceId(),
    deviceName: currentHostName,
    temporaryPin: generatePin(),
    passwordSalt: null,
    passwordHash: null,
    allowUnattendedAccess: false,
    requireConsentForScreen: true,
    autostart: false,
    sessionMode: 'prompt_first',
    allowedProfiles: ['full', 'view_only'],
    createdAt: new Date().toISOString()
  };

  saveConfig(initialConfig);
  return initialConfig;
}

function saveConfig(cfg) {
  try {
    fs.writeFileSync(CONFIG_PATH, JSON.stringify(cfg, null, 2), 'utf8');
    return true;
  } catch (e) {
    console.error('[Config] Failed to save config.json:', e);
    return false;
  }
}

module.exports = {
  loadConfig,
  saveConfig,
  generateDeviceId,
  generatePin,
  hashPassword,
  getPublicTunnelUrl
};
