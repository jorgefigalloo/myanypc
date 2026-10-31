const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const configModule = require('./config');

const AUDIT_LOG_PATH = path.join(__dirname, '..', 'audit.log');
const attempts = new Map();

function verifyPassword(inputPassword, storedHash, storedSalt) {
  if (!inputPassword || !storedHash || !storedSalt) return false;
  try {
    const computed = configModule.hashPassword(inputPassword, storedSalt);
    return crypto.timingSafeEqual(Buffer.from(computed), Buffer.from(storedHash));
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
