const fs = require('fs');
const path = require('path');
const os = require('os');
const crypto = require('crypto');
const tunnelManager = require('./tunnel-manager');

function getAppDataDir() {
  if (process.platform === 'win32') {
    const localAppData = process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local');
    return path.join(localAppData, 'AnyPC');
  }
  if (process.platform === 'darwin') {
    return path.join(os.homedir(), 'Library', 'Application Support', 'AnyPC');
  }
  const xdgConfig = process.env.XDG_CONFIG_HOME || path.join(os.homedir(), '.config');
  return path.join(xdgConfig, 'anypc');
}

function getMachineConfigPath() {
  if (process.platform === 'win32') {
    const programData = process.env.ProgramData || 'C:\\ProgramData';
    return path.join(programData, 'AnyPC', 'config.json');
  }
  if (process.platform === 'linux') {
    return '/etc/anypc/config.json';
  }
  return null;
}

function getGlobalConfigPath() {
  const dir = getAppDataDir();
  const userPath = dir ? path.join(dir, 'config.json') : path.join(__dirname, '..', 'config.json');
  const machinePath = getMachineConfigPath();

  if (machinePath && fs.existsSync(machinePath)) {
    try {
      fs.accessSync(machinePath, fs.constants.R_OK);
      return machinePath;
    } catch (e) {}
  }

  if (dir) {
    try { if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true }); } catch (e) {}
    const localWorkspacePath = path.join(__dirname, '..', 'config.json');
    if (!fs.existsSync(userPath) && fs.existsSync(localWorkspacePath)) {
      try { fs.copyFileSync(localWorkspacePath, userPath); } catch (e) {}
    }
    return userPath;
  }
  return path.join(__dirname, '..', 'config.json');
}

const CONFIG_PATH = getGlobalConfigPath();

function generateDeviceId() {
  const p1 = Math.floor(100 + Math.random() * 900);
  const p2 = Math.floor(100 + Math.random() * 900);
  return `ANYPC-${p1}-${p2}`;
}

function generatePin() {
  return crypto.randomInt ? String(crypto.randomInt(100000, 1000000)) : Math.floor(100000 + Math.random() * 900000).toString();
}

function generateDeviceSecret() {
  return crypto.randomBytes(32).toString('hex');
}

function deriveOwnerKey(deviceSecret) {
  if (!deviceSecret) return '';
  return crypto.createHash('sha256').update('anypc-owner-v1:' + String(deviceSecret)).digest('hex');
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
        cfg.deviceSecret = generateDeviceSecret();
        cfg.temporaryPin = generatePin();
        cfg.passwordSalt = null;
        cfg.passwordHash = null;
        cfg.autostart = false;
        cfg.relayUrl = process.env.ANYPC_RELAY_URL || cfg.relayUrl || '';
        cfg.relayKey = process.env.ANYPC_RELAY_KEY || cfg.relayKey || '';
        cfg.disableCloudflared = Boolean(cfg.disableCloudflared);
        cfg.createdAt = new Date().toISOString();
        saveConfig(cfg);
        return cfg;
      }

      let updated = false;
      if (!cfg.deviceId) { cfg.deviceId = generateDeviceId(); updated = true; }
      if (!cfg.deviceName) { cfg.deviceName = currentHostName; updated = true; }
      if (!cfg.deviceSecret) { cfg.deviceSecret = generateDeviceSecret(); updated = true; }
      if (!cfg.temporaryPin) { cfg.temporaryPin = generatePin(); updated = true; }
      if (cfg.autostart === undefined) { cfg.autostart = false; updated = true; }
      if (cfg.relayUrl === undefined) { cfg.relayUrl = process.env.ANYPC_RELAY_URL || ''; updated = true; }
      if (cfg.relayKey === undefined) { cfg.relayKey = process.env.ANYPC_RELAY_KEY || ''; updated = true; }
      if (cfg.disableCloudflared === undefined) { cfg.disableCloudflared = false; updated = true; }
      if (updated) saveConfig(cfg);
      return cfg;
    } catch (e) {
      console.error('[Config] Error reading config.json, recreating defaults:', e);
    }
  }

  const initialConfig = {
    deviceId: generateDeviceId(),
    deviceName: currentHostName,
    deviceSecret: generateDeviceSecret(),
    temporaryPin: generatePin(),
    passwordSalt: null,
    passwordHash: null,
    allowUnattendedAccess: false,
    requireConsentForScreen: true,
    autostart: false,
    relayUrl: process.env.ANYPC_RELAY_URL || '',
    relayKey: process.env.ANYPC_RELAY_KEY || '',
    disableCloudflared: false,
    sessionMode: 'prompt_first',
    allowedProfiles: ['full', 'view_only'],
    createdAt: new Date().toISOString()
  };

  saveConfig(initialConfig);
  return initialConfig;
}

function saveConfig(cfg) {
  let saved = false;
  const serialized = JSON.stringify(cfg, null, 2);
  try {
    fs.mkdirSync(path.dirname(CONFIG_PATH), { recursive: true });
    fs.writeFileSync(CONFIG_PATH, serialized, 'utf8');
    saved = true;
  } catch (e) {
    console.error('[Config] Failed to save config.json:', e);
  }
  const machinePath = getMachineConfigPath();
  if (machinePath && machinePath !== CONFIG_PATH) {
    try {
      fs.mkdirSync(path.dirname(machinePath), { recursive: true });
      fs.writeFileSync(machinePath, serialized, 'utf8');
    } catch (e) {}
  }
  const userDir = getAppDataDir();
  if (userDir && !userDir.toLowerCase().includes('systemprofile')) {
    const userPath = path.join(userDir, 'config.json');
    if (userPath !== CONFIG_PATH) {
      try {
        fs.mkdirSync(path.dirname(userPath), { recursive: true });
        fs.writeFileSync(userPath, serialized, 'utf8');
      } catch (e) {}
    }
  }
  return saved;
}

module.exports = {
  getAppDataDir,
  getGlobalConfigPath,
  loadConfig,
  saveConfig,
  generateDeviceId,
  generateDeviceSecret,
  deriveOwnerKey,
  generatePin,
  hashPassword,
  getPublicTunnelUrl
};
