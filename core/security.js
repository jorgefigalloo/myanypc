const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const configModule = require('./config');

const AUDIT_LOG_PATH = path.join(__dirname, '..', 'audit.log');
const attempts = new Map();

function hashHmac5000(password, salt) {
  let data = Buffer.from(String(password), 'utf8');
  const saltBuf = Buffer.from(String(salt), 'utf8');
  for (let i = 0; i < 5000; i++) {
    data = crypto.createHmac('sha512', saltBuf).update(data).digest();
  }
  return data.toString('hex');
}

function safeEqualHex(a, b) {
  if (!a || !b || a.length !== b.length) return false;
  return crypto.timingSafeEqual(Buffer.from(a, 'utf8'), Buffer.from(b, 'utf8'));
}

function verifyPassword(inputPassword, storedHash, storedSalt) {
  if (!inputPassword || !storedHash || !storedSalt) return false;
  try {
    const normalizedStored = String(storedHash).toLowerCase();
    const pbkdf2 = configModule.hashPassword(inputPassword, storedSalt);
    if (safeEqualHex(pbkdf2, normalizedStored)) return true;
    const hmac5000 = hashHmac5000(inputPassword, storedSalt);
    return safeEqualHex(hmac5000, normalizedStored);
  } catch (e) {
    return false;
  }
}

function checkRateLimit(clientIp) {
  const now = Date.now();
  const entry = attempts.get(clientIp);
  if (!entry) return { allowed: true };

  if (entry.count >= 5 && (now - entry.lastAttempt) < 60000) {
    const remainingSec = Math.ceil((60000 - (now - entry.lastAttempt)) / 1000);
    return { 
      allowed: false, 
      message: 'Demasiados intentos fallidos. Por seguridad, espera ' + remainingSec + ' segundos.' 
    };
  }

  if (now - entry.lastAttempt > 60000) {
    attempts.delete(clientIp);
  }
  return { allowed: true };
}

function recordAttempt(clientIp, success) {
  const now = Date.now();
  if (success) {
    attempts.delete(clientIp);
  } else {
    const current = attempts.get(clientIp) || { count: 0, lastAttempt: now };
    current.count += 1;
    current.lastAttempt = now;
    attempts.set(clientIp, current);
  }
}

function logAudit(action, ip, details = {}) {
  const record = {
    timestamp: new Date().toISOString(),
    action,
    ip,
    details
  };
  try {
    fs.appendFileSync(AUDIT_LOG_PATH, JSON.stringify(record) + '\n', 'utf8');
  } catch (e) {
    console.error('[Audit] Failed to append log:', e);
  }
}

function generateSessionToken() {
  return crypto.randomBytes(24).toString('hex');
}

module.exports = {
  verifyPassword,
  checkRateLimit,
  recordAttempt,
  logAudit,
  generateSessionToken
};
