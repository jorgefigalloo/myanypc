// =========================================================================
// AnyPC Enterprise — Módulo de Bóveda de Contraseñas Recordadas (Estilo AnyDesk)
// Archivo: public/js/password-vault.js
// =========================================================================
(function () {
  'use strict';

  const STORAGE_KEY = 'anypc_saved_passwords_v1';

  function normalizeId(raw) {
    if (!raw) return '';
    const main = String(raw).split('(')[0].trim().toUpperCase();
    return main.replace(/^ANYPC[-_\s]*/i, '').replace(/[^A-Z0-9]/g, '');
  }

  function loadAll() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (!raw) return {};
      const parsed = JSON.parse(raw);
      return (parsed && typeof parsed === 'object') ? parsed : {};
    } catch (e) {
      return {};
    }
  }

  function saveAll(map) {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(map || {}));
    } catch (e) {}
  }

  function getPassword(target) {
    const clean = normalizeId(target);
    if (!clean || clean.length < 4) return '';
    const map = loadAll();
    return map[clean] || '';
  }

  function savePassword(target, password) {
    const clean = normalizeId(target);
    if (!clean || clean.length < 4 || !password) return;
    const map = loadAll();
    map[clean] = String(password);
    saveAll(map);
  }

  function removePassword(target) {
    const clean = normalizeId(target);
    if (!clean) return;
    const map = loadAll();
    if (map[clean]) {
      delete map[clean];
      saveAll(map);
    }
  }

  function updateTargetSavedBadge(rawTarget) {
    const badge = document.getElementById('savedPwdBadgeRow');
    const lbl = document.getElementById('savedPwdBadgeText');
    if (!badge) return;

    const clean = normalizeId(rawTarget);
    const saved = getPassword(clean);
    if (saved) {
      if (lbl) lbl.textContent = '🔑 Contraseña guardada para este equipo (Conexión directa)';
      badge.classList.remove('hidden');
    } else {
      badge.classList.add('hidden');
    }
  }

  window.AnyPCPasswordVault = {
    normalizeId,
    getPassword,
    savePassword,
    removePassword,
    updateTargetSavedBadge
  };
})();

