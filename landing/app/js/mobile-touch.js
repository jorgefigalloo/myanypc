// =========================================================================
// AnyPC Enterprise — Módulo Táctil Móvil y PWA (Android / iOS)
// Archivo: public/js/mobile-touch.js
// =========================================================================
(function () {
  'use strict';

  let deferredInstallPrompt = null;

  function initPwaInstall() {
    if ('serviceWorker' in navigator) {
      navigator.serviceWorker.register('/app/sw.js').catch(() => {});
    }

    const btnInstallPwa = document.getElementById('btnInstallMobilePwa');
    const btnDownloadApk = document.getElementById('btnDownloadAndroidApk');

    // Si ya se está ejecutando dentro del APK nativo instalado (file:///android_asset/), ocultar botones de descarga/instalación
    if (window.location.protocol === 'file:') {
      if (btnInstallPwa) btnInstallPwa.classList.add('hidden');
      if (btnDownloadApk) btnDownloadApk.classList.add('hidden');
      return;
    }
    window.addEventListener('beforeinstallprompt', (e) => {
      e.preventDefault();
      deferredInstallPrompt = e;
      if (btnInstallPwa) btnInstallPwa.classList.remove('hidden');
    });

    if (btnInstallPwa) {
      // Always show on mobile devices so iOS / Android users can install
      if (/mobile|iphone|ipod|ipad|android/i.test(navigator.userAgent)) {
        btnInstallPwa.classList.remove('hidden');
      }
      btnInstallPwa.addEventListener('click', async () => {
        if (deferredInstallPrompt) {
          deferredInstallPrompt.prompt();
          await deferredInstallPrompt.userChoice.catch(() => {});
          deferredInstallPrompt = null;
          return;
        }
        if (typeof window.AnyPCShowNotice === 'function') {
          window.AnyPCShowNotice(
            '📲 Instalar App en tu Celular',
            'En Android (Chrome): toca el menú (⋮) arriba a la derecha y elige "Instalar aplicación" o "Agregar a la pantalla principal". En iPhone (Safari): toca el botón Compartir y elige "Agregar a inicio".',
            '📱'
          );
        }
      });
    }
  }

  function initCanvasTouchControls(opts) {
    const canvas = document.getElementById('remoteCanvas');
    if (!canvas) return;

    let touchStartMs = 0;
    let startClientX = 0;
    let startClientY = 0;
    let movedSignificantly = false;
    let lastTapMs = 0;
    let longPressTimer = null;
    let lastTwoFingerY = null;

    const clearLongPress = () => {
      if (longPressTimer) {
        clearTimeout(longPressTimer);
        longPressTimer = null;
      }
    };

    canvas.addEventListener('touchstart', (e) => {
      if (!opts.isConnected() || opts.getProfile() === 'view_only') return;
      if (e.touches.length === 2) {
        e.preventDefault();
        clearLongPress();
        lastTwoFingerY = (e.touches[0].clientY + e.touches[1].clientY) / 2;
        return;
      }
      if (e.touches.length !== 1) return;
      e.preventDefault();

      const t = e.touches[0];
      touchStartMs = Date.now();
      startClientX = t.clientX;
      startClientY = t.clientY;
      movedSignificantly = false;

      const coords = opts.mapCoords(t.clientX, t.clientY);
      opts.sendWs({ type: 'move', x: coords.x, y: coords.y });

      clearLongPress();
      longPressTimer = setTimeout(() => {
        if (!movedSignificantly) {
          // Long-press = Right Click (Clic Derecho)
          opts.sendWs({ type: 'mouse', action: 'down', btn: 2, x: coords.x, y: coords.y });
          setTimeout(() => {
            opts.sendWs({ type: 'mouse', action: 'up', btn: 2, x: coords.x, y: coords.y });
          }, 40);
          movedSignificantly = true;
        }
      }, 520);
    }, { passive: false });

    canvas.addEventListener('touchmove', (e) => {
      if (!opts.isConnected() || opts.getProfile() === 'view_only') return;

      if (e.touches.length === 2) {
        e.preventDefault();
        clearLongPress();
        const midY = (e.touches[0].clientY + e.touches[1].clientY) / 2;
        if (lastTwoFingerY !== null) {
          const dy = lastTwoFingerY - midY;
          if (Math.abs(dy) > 8) {
            opts.sendWs({ type: 'wheel', deltaY: dy > 0 ? 120 : -120 });
            lastTwoFingerY = midY;
          }
        }
        return;
      }

      if (e.touches.length !== 1) return;
      e.preventDefault();
      const t = e.touches[0];
      if (Math.hypot(t.clientX - startClientX, t.clientY - startClientY) > 8) {
        movedSignificantly = true;
        clearLongPress();
      }
      const coords = opts.mapCoords(t.clientX, t.clientY);
      opts.flushMove(coords.x, coords.y);
    }, { passive: false });

    canvas.addEventListener('touchend', (e) => {
      clearLongPress();
      lastTwoFingerY = null;
      if (!opts.isConnected() || opts.getProfile() === 'view_only') return;

      const elapsed = Date.now() - touchStartMs;
      if (!movedSignificantly && elapsed < 450 && e.changedTouches.length === 1) {
        e.preventDefault();
        const t = e.changedTouches[0];
        const coords = opts.mapCoords(t.clientX, t.clientY);
        const now = Date.now();
        if (now - lastTapMs < 320) {
          opts.sendWs({ type: 'mouse', action: 'dblclick', x: coords.x, y: coords.y });
          lastTapMs = 0;
        } else {
          opts.sendWs({ type: 'mouse', action: 'down', btn: 0, x: coords.x, y: coords.y });
          setTimeout(() => {
            opts.sendWs({ type: 'mouse', action: 'up', btn: 0, x: coords.x, y: coords.y });
          }, 30);
          lastTapMs = now;
        }
      }
    }, { passive: false });

    // Mobile Ribbon Virtual Buttons
    const mobileRibbon = document.getElementById('mobileRibbon');
    if (mobileRibbon) {
      mobileRibbon.querySelectorAll('.mobile-key').forEach((btn) => {
        btn.addEventListener('click', (e) => {
          e.preventDefault();
          if (!opts.isConnected()) return;
          const k = btn.dataset.key;
          if (k === 'win') {
            opts.sendWs({ type: 'key', action: 'down', vk: 91 });
            setTimeout(() => opts.sendWs({ type: 'key', action: 'up', vk: 91 }), 40);
          } else if (k === 'tab') {
            opts.sendWs({ type: 'key', action: 'down', vk: 9 });
            setTimeout(() => opts.sendWs({ type: 'key', action: 'up', vk: 9 }), 40);
          } else if (k === 'enter') {
            opts.sendWs({ type: 'key', action: 'down', vk: 13 });
            setTimeout(() => opts.sendWs({ type: 'key', action: 'up', vk: 13 }), 40);
          } else if (k === 'backspace') {
            opts.sendWs({ type: 'key', action: 'down', vk: 8 });
            setTimeout(() => opts.sendWs({ type: 'key', action: 'up', vk: 8 }), 40);
          } else if (k === 'rclick') {
            opts.sendWs({ type: 'mouse', action: 'down', btn: 2 });
            setTimeout(() => opts.sendWs({ type: 'mouse', action: 'up', btn: 2 }), 40);
          }
        });
      });
    }

    const btnMobileKeyboard = document.getElementById('btnMobileKeyboard');
    const textModal = document.getElementById('textModal');
    const remoteTextInput = document.getElementById('remoteTextInput');
    if (btnMobileKeyboard && textModal && remoteTextInput) {
      btnMobileKeyboard.addEventListener('click', () => {
        textModal.classList.remove('hidden');
        setTimeout(() => remoteTextInput.focus(), 60);
      });
    }
  }

  window.AnyPCMobileTouch = {
    initPwaInstall,
    initCanvasTouchControls
  };
})();

