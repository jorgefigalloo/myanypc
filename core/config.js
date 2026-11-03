const fs = require('fs');
const path = require('path');
const os = require('os');
const crypto = require('crypto');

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
  const tasksDir = path.join('C:', 'Users', 'jorge.figallo', '.gemini', 'antigravity-ide', 'brain', 'aab725a5-fe65-4baa-a886-87998e0f0ed3', '.system_generated', 'tasks');
  if (fs.existsSync(tasksDir)) {
    try {
      const files = fs.readdirSync(tasksDir)
        .filter(f => f.endsWith('.log'))
        .map(f => ({ name: f, time: fs.statSync(path.join(tasksDir, f)).mtimeMs }))
        .sort((a, b) => b.time - a.time);

      for (const item of files) {
        try {
          const content = fs.readFileSync(path.join(tasksDir, item.name), 'utf8');
          const match = content.match(/https:\/\/[a-z0-9-]+\.trycloudflare\.com/i);
          if (match) return match[0];
        } catch (e) {}
      }
    } catch (e) {}
  }
  return null;
}

function loadConfig() {
  if (fs.existsSync(CONFIG_PATH)) {
    try {
      const raw = fs.readFileSync(CONFIG_PATH, 'utf8');
      const cfg = JSON.parse(raw);
      if (!cfg.deviceId) cfg.deviceId = generateDeviceId();
      if (!cfg.temporaryPin) cfg.temporaryPin = generatePin();
      if (cfg.autostart === undefined) cfg.autostart = false;
      return cfg;
    } catch (e) {
      console.error('[Config] Error reading config.json, recreating defaults:', e);
    }
  }

  const defaultSalt = crypto.randomBytes(16).toString('hex');
  const initialConfig = {
    deviceId: generateDeviceId(),
    deviceName: os.hostname(),
    temporaryPin: generatePin(),
    passwordSalt: null,
    passwordHash: null,
    temporaryPin: null,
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
