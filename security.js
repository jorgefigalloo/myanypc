const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const os = require('os');

const CONFIG_PATH = path.join(__dirname, 'config.json');
const AUDIT_PATH = path.join(__dirname, 'audit.log');

// Rate limiting state
const failedAttempts = new Map(); // IP -> { count, lastAttempt, blockedUntil }
const MAX_ATTEMPTS = 5;
const BLOCK_DURATION_MS = 10 * 60 * 1000; // 10 minutes
const WINDOW_MS = 5 * 60 * 1000; // 5 minutes

function hashPassword(password, salt) {
  return crypto.pbkdf2Sync(password, salt, 100000, 64, 'sha512').toString('hex');
}

function verifyPassword(password, storedHash, salt) {
  if (!password || !storedHash || !salt) return false;
  const hash = hashPassword(password, salt);
  return crypto.timingSafeEqual(Buffer.from(hash, 'hex'), Buffer.from(storedHash, 'hex'));
}

function generatePin() {
  return Math.floor(100000 + Math.random() * 900000).toString();
}

function generateDeviceId() {
  const n1 = Math.floor(100 + Math.random() * 900);
  const n2 = Math.floor(100 + Math.random() * 900);
  return `ANYPC-${n1}-${n2}`;
}

// Load or initialize config
function loadConfig() {
  let config = null;
  if (fs.existsSync(CONFIG_PATH)) {
    try {
      config = JSON.parse(fs.readFileSync(CONFIG_PATH, 'utf8'));
    } catch (e) {
      console.warn('[Security] Could not parse config.json, recreating...');
    }
  }

  if (!config) {
    const salt = crypto.randomBytes(16).toString('hex');
    const defaultPassword = 'admin' + Math.floor(1000 + Math.random() * 9000);
    const defaultPin = generatePin();
    
    config = {
      deviceId: generateDeviceId(),
      deviceName: os.hostname(),
      passwordSalt: salt,
      passwordHash: hashPassword(defaultPassword, salt),
      temporaryPin: defaultPin,
      defaultPasswordDisplay: defaultPassword, // Only shown once at first launch
      allowUnattendedAccess: true,
      requireConsentForScreen: false,
      defaultPermissionProfile: 'full', // 'full' or 'view_only'
      createdAt: new Date().toISOString()
    };
    saveConfig(config);
    logAudit('SYSTEM_INIT', '127.0.0.1', { deviceId: config.deviceId, note: 'First-time setup initialized' });
  }

  return config;
}

function saveConfig(config) {
  const tmpPath = CONFIG_PATH + '.tmp';
  fs.writeFileSync(tmpPath, JSON.stringify(config, null, 2), 'utf8');
  fs.renameSync(tmpPath, CONFIG_PATH);
}

// Audit logging
function logAudit(event, ip, details = {}) {
  const entry = {
    timestamp: new Date().toISOString(),
    event,
    ip: ip || 'unknown',
    details
  };
  const line = JSON.stringify(entry) + '\n';
  fs.appendFile(AUDIT_PATH, line, (err) => {
    if (err) console.error('[Audit Log Error]:', err);
  });
}

// Rate limiter
function checkRateLimit(ip) {
  const now = Date.now();
  const record = failedAttempts.get(ip);

  if (record && record.blockedUntil && now < record.blockedUntil) {
    const remainingSec = Math.ceil((record.blockedUntil - now) / 1000);
    return {
      allowed: false,
      reason: `Demasiados intentos fallidos. IP bloqueada por ${remainingSec} segundos más.`,
      lockoutSeconds: remainingSec
    };
  }

  return { allowed: true };
}

function recordAttempt(ip, success) {
  const now = Date.now();
  if (success) {
    failedAttempts.delete(ip);
    return;
  }

  let record = failedAttempts.get(ip);
  if (!record || now - record.lastAttempt > WINDOW_MS) {
    record = { count: 1, lastAttempt: now, blockedUntil: 0 };
  } else {
    record.count++;
    record.lastAttempt = now;
  }

  if (record.count >= MAX_ATTEMPTS) {
    record.blockedUntil = now + BLOCK_DURATION_MS;
    logAudit('IP_BLOCKED', ip, { reason: 'Brute force threshold reached', durationMinutes: 10 });
  }

  failedAttempts.set(ip, record);
}

module.exports = {
  loadConfig,
  saveConfig,
  hashPassword,
  verifyPassword,
  generatePin,
  logAudit,
  checkRateLimit,
  recordAttempt
};
