// =========================================================================
// AnyPC Enterprise v4.0.0 — Bóveda Cifrada de Contraseñas (AES-256-GCM)
// Usa llave no-extraíble en IndexedDB (WebCrypto) + migración automática
// desde v1 en texto plano (elimina cualquier clave en claro de localStorage).
// =========================================================================
(function () {
  'use strict';

  const LEGACY_KEY = 'anypc_saved_passwords_v1';
  const ENC_STORAGE_KEY = 'anypc_saved_passwords_v2_enc';
  const SESSION_FALLBACK_KEY = 'anypc_session_vault_v2';
  const IDB_NAME = 'AnyPCSecureKeyStore';
  const IDB_STORE = 'keys';
  const IDB_KEY_ID = 'vault_aes_gcm_v2';

  let memoryCache = {};
  let cachedCryptoKey = null;
  let isSecureVaultReady = false;
  let persistChain = Promise.resolve();

  function normalizeId(raw) {
    if (!raw) return '';
    const main = String(raw).split('(')[0].trim().toUpperCase();
    return main.replace(/^ANYPC[-_\s]*/i, '').replace(/[^A-Z0-9]/g, '');
  }

  function hasWebCrypto() {
    return Boolean(window.crypto && window.crypto.subtle && window.indexedDB);
  }

  function bytesToBase64(bytes) {
    let bin = '';
    for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
    return btoa(bin);
  }

  function base64ToBytes(b64) {
    const bin = atob(String(b64 || ''));
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
  }

  function openKeyDb() {
    return new Promise((resolve, reject) => {
      try {
        const req = window.indexedDB.open(IDB_NAME, 1);
        req.onupgradeneeded = () => {
          const db = req.result;
          if (!db.objectStoreNames.contains(IDB_STORE)) {
            db.createObjectStore(IDB_STORE);
          }
        };
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error);
      } catch (e) {
        reject(e);
      }
    });
  }

  async function getOrCreateVaultKey() {
    if (cachedCryptoKey) return cachedCryptoKey;
    const db = await openKeyDb();
    const existing = await new Promise((resolve, reject) => {
      const tx = db.transaction(IDB_STORE, 'readonly');
      const req = tx.objectStore(IDB_STORE).get(IDB_KEY_ID);
      req.onsuccess = () => resolve(req.result || null);
      req.onerror = () => reject(req.error);
    });
    if (existing) {
      cachedCryptoKey = existing;
      return existing;
    }

    // Non-extractable AES-256-GCM key: cannot be read as raw bytes even via JS
    const newKey = await window.crypto.subtle.generateKey(
      { name: 'AES-GCM', length: 256 },
      false,
      ['encrypt', 'decrypt']
    );
    await new Promise((resolve, reject) => {
      const tx = db.transaction(IDB_STORE, 'readwrite');
      const req = tx.objectStore(IDB_STORE).put(newKey, IDB_KEY_ID);
      req.onsuccess = () => resolve();
      req.onerror = () => reject(req.error);
    });
    cachedCryptoKey = newKey;
    return newKey;
  }

  async function encryptAndStoreMap(map) {
    if (hasWebCrypto()) {
      const key = await getOrCreateVaultKey();
      const iv = window.crypto.getRandomValues(new Uint8Array(12));
      const plain = new TextEncoder().encode(JSON.stringify(map || {}));
      const ct = new Uint8Array(await window.crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, plain));
      const payload = JSON.stringify({
        v: 2,
        iv: bytesToBase64(iv),
        ct: bytesToBase64(ct)
      });
      localStorage.setItem(ENC_STORAGE_KEY, payload);
      try { localStorage.removeItem(LEGACY_KEY); } catch (_) {}
      return;
    }

    // Non-secure HTTP LAN context (where browser disables crypto.subtle):
    // Never write plaintext passwords to persistent localStorage; keep only in sessionStorage for current tab.
    try {
      sessionStorage.setItem(SESSION_FALLBACK_KEY, JSON.stringify(map || {}));
      localStorage.removeItem(LEGACY_KEY);
    } catch (_) {}
  }

  async function initVault() {
    let migratedLegacy = null;
    try {
      const rawLegacy = localStorage.getItem(LEGACY_KEY);
      if (rawLegacy) {
        const parsed = JSON.parse(rawLegacy);
        if (parsed && typeof parsed === 'object') migratedLegacy = parsed;
      }
    } catch (_) {}

    if (hasWebCrypto()) {
      try {
        const key = await getOrCreateVaultKey();
        const rawEnc = localStorage.getItem(ENC_STORAGE_KEY);
        if (rawEnc) {
          const parsed = JSON.parse(rawEnc);
          if (parsed && parsed.iv && parsed.ct) {
            const iv = base64ToBytes(parsed.iv);
            const ct = base64ToBytes(parsed.ct);
            const plainBuf = await window.crypto.subtle.decrypt({ name: 'AES-GCM', iv }, key, ct);
            const map = JSON.parse(new TextDecoder().decode(plainBuf));
            if (map && typeof map === 'object') {
              memoryCache = Object.assign({}, map, memoryCache);
            }
          }
        }
        if (migratedLegacy) {
          memoryCache = Object.assign({}, migratedLegacy, memoryCache);
          await encryptAndStoreMap(memoryCache);
        }
        isSecureVaultReady = true;
      } catch (e) {
        isSecureVaultReady = false;
      }
    } else {
      try {
        const sess = sessionStorage.getItem(SESSION_FALLBACK_KEY);
        if (sess) {
          const parsed = JSON.parse(sess);
          if (parsed && typeof parsed === 'object') memoryCache = Object.assign({}, parsed, memoryCache);
        }
        if (migratedLegacy) {
          memoryCache = Object.assign({}, migratedLegacy, memoryCache);
          sessionStorage.setItem(SESSION_FALLBACK_KEY, JSON.stringify(memoryCache));
          localStorage.removeItem(LEGACY_KEY);
        }
      } catch (_) {}
      isSecureVaultReady = true;
    }

    // Refresh target badge if input already has a value
    const inp = document.getElementById('remoteTargetInput');
    if (inp && inp.value) updateTargetSavedBadge(inp.value);
  }

  const readyPromise = initVault();

  function queuePersist() {
    const snapshot = Object.assign({}, memoryCache);
    persistChain = persistChain.then(() => encryptAndStoreMap(snapshot)).catch(() => {});
    return persistChain;
  }

  function getPassword(target) {
    const clean = normalizeId(target);
    if (!clean || clean.length < 4) return '';
    return memoryCache[clean] || '';
  }

  function savePassword(target, password) {
    const clean = normalizeId(target);
    if (!clean || clean.length < 4 || !password) return;
    memoryCache[clean] = String(password);
    queuePersist();
  }

  function removePassword(target) {
    const clean = normalizeId(target);
    if (!clean) return;
    if (memoryCache[clean]) {
      delete memoryCache[clean];
      queuePersist();
    }
  }

  function updateTargetSavedBadge(rawTarget) {
    const badge = document.getElementById('savedPwdBadgeRow');
    const lbl = document.getElementById('savedPwdBadgeText');
    if (!badge) return;

    const clean = normalizeId(rawTarget);
    const saved = getPassword(clean);
    if (saved) {
      if (lbl) lbl.textContent = '🔐 Contraseña cifrada guardada para este equipo (Conexión directa)';
      badge.classList.remove('hidden');
    } else {
      badge.classList.add('hidden');
    }
  }

  window.AnyPCPasswordVault = {
    ready: readyPromise,
    isEncrypted: () => hasWebCrypto() && isSecureVaultReady,
    normalizeId,
    getPassword,
    savePassword,
    removePassword,
    updateTargetSavedBadge
  };
})();
