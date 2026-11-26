// =========================================================================
// AnyPC Enterprise — Módulo Táctil Móvil y PWA (Android / iOS)
// Archivo: public/js/mobile-touch.js
// =========================================================================
(function () {
  'use strict';

  let deferredInstallPrompt = null;

  function initPwaInstall() {
    if ('serviceWorker' in navigator) {
      navigator.serviceWorker.register('sw.js').catch(() => {});
    }

    const btnInstallPwa = document.getElementById('btnInstallMobilePwa');
    const btnDownloadApk = document.getElementById('btnDownloadAndroidApk');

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
    if (!canvas) return { resetView: () => {} };

    const btnTrackpad = document.getElementById('btnMobileTrackpad');
    const btnZoomReset = document.getElementById('btnMobileZoomReset');

    let trackpadMode = false;
    let zoom = 1;
    let panX = 0;
    let panY = 0;
    let lastRemoteX = 640;
    let lastRemoteY = 360;

    let touchStartMs = 0;
    let startClientX = 0;
    let startClientY = 0;
    let prevClientX = 0;
    let prevClientY = 0;
    let movedSignificantly = false;
    let lastTapMs = 0;
    let longPressTimer = null;

    let pinchStartDist = 0;
    let pinchStartZoom = 1;
    let lastTwoFingerMidX = null;
    let lastTwoFingerMidY = null;

    const getScreenBounds = () => {
      if (typeof opts.getScreenDim === 'function') {
        const d = opts.getScreenDim();
        if (d && d.width > 0 && d.height > 0) return d;
      }
      return { width: canvas.width || 1366, height: canvas.height || 768 };
    };

    const clampRemoteCoords = (rx, ry) => {
      const dim = getScreenBounds();
      return {
        x: Math.max(0, Math.min(dim.width - 1, Math.round(rx))),
        y: Math.max(0, Math.min(dim.height - 1, Math.round(ry)))
      };
    };

    const updateZoomUi = () => {
      if (zoom <= 1.02) {
        zoom = 1;
        panX = 0;
        panY = 0;
        canvas.style.transform = '';
        canvas.style.transformOrigin = '';
      } else {
        const maxPanX = (canvas.offsetWidth * (zoom - 1)) / 2 + 40;
        const maxPanY = (canvas.offsetHeight * (zoom - 1)) / 2 + 40;
        panX = Math.max(-maxPanX, Math.min(maxPanX, panX));
        panY = Math.max(-maxPanY, Math.min(maxPanY, panY));
        canvas.style.transformOrigin = 'center center';
        canvas.style.transform = `translate(${panX.toFixed(1)}px, ${panY.toFixed(1)}px) scale(${zoom.toFixed(2)})`;
      }
      if (btnZoomReset) {
        btnZoomReset.textContent = zoom > 1.02 ? `🔍 ${zoom.toFixed(1)}x` : '🔍 1x';
        btnZoomReset.classList.toggle('active-mode', zoom > 1.02);
      }
    };

    const resetView = () => {
      zoom = 1;
      panX = 0;
      panY = 0;
      updateZoomUi();
    };

    if (btnTrackpad) {
      btnTrackpad.addEventListener('click', (e) => {
        e.preventDefault();
        trackpadMode = !trackpadMode;
        btnTrackpad.textContent = trackpadMode ? '🖱️ Trackpad' : '👆 Directo';
        btnTrackpad.classList.toggle('active-mode', trackpadMode);
      });
    }

    if (btnZoomReset) {
      btnZoomReset.addEventListener('click', (e) => {
        e.preventDefault();
        resetView();
      });
    }

    const clearLongPress = () => {
      if (longPressTimer) {
        clearTimeout(longPressTimer);
        longPressTimer = null;
      }
    };

    const touchDistance = (t0, t1) => Math.hypot(t1.clientX - t0.clientX, t1.clientY - t0.clientY);

    canvas.addEventListener('touchstart', (e) => {
      if (!opts.isConnected() || opts.getProfile() === 'view_only') return;
      if (e.touches.length === 2) {
        e.preventDefault();
        clearLongPress();
        pinchStartDist = touchDistance(e.touches[0], e.touches[1]);
        pinchStartZoom = zoom;
        lastTwoFingerMidX = (e.touches[0].clientX + e.touches[1].clientX) / 2;
        lastTwoFingerMidY = (e.touches[0].clientY + e.touches[1].clientY) / 2;
        return;
      }
      if (e.touches.length !== 1) return;
      e.preventDefault();

      const t = e.touches[0];
      touchStartMs = Date.now();
      startClientX = t.clientX;
      startClientY = t.clientY;
      prevClientX = t.clientX;
      prevClientY = t.clientY;
      movedSignificantly = false;

      if (!trackpadMode) {
        const coords = clampRemoteCoords(...Object.values(opts.mapCoords(t.clientX, t.clientY)));
        lastRemoteX = coords.x;
        lastRemoteY = coords.y;
        opts.sendWs({ type: 'move', x: lastRemoteX, y: lastRemoteY });
      }

      clearLongPress();
      longPressTimer = setTimeout(() => {
        if (!movedSignificantly) {
          if (navigator.vibrate) try { navigator.vibrate(25); } catch (_) {}
          opts.sendWs({ type: 'mouse', action: 'down', btn: 2, x: lastRemoteX, y: lastRemoteY });
          setTimeout(() => {
            opts.sendWs({ type: 'mouse', action: 'up', btn: 2, x: lastRemoteX, y: lastRemoteY });
          }, 40);
          movedSignificantly = true;
        }
      }, 500);
    }, { passive: false });

    canvas.addEventListener('touchmove', (e) => {
      if (!opts.isConnected() || opts.getProfile() === 'view_only') return;

      if (e.touches.length === 2) {
        e.preventDefault();
        clearLongPress();
        const dist = touchDistance(e.touches[0], e.touches[1]);
        const midX = (e.touches[0].clientX + e.touches[1].clientX) / 2;
        const midY = (e.touches[0].clientY + e.touches[1].clientY) / 2;

        if (pinchStartDist > 10 && Math.abs(dist - pinchStartDist) > 14) {
          zoom = Math.max(1, Math.min(3, pinchStartZoom * (dist / pinchStartDist)));
          if (lastTwoFingerMidX !== null && zoom > 1.02) {
            panX += midX - lastTwoFingerMidX;
            panY += midY - lastTwoFingerMidY;
          }
          updateZoomUi();
        } else if (lastTwoFingerMidY !== null) {
          if (zoom > 1.05 && lastTwoFingerMidX !== null) {
            panX += midX - lastTwoFingerMidX;
            panY += midY - lastTwoFingerMidY;
            updateZoomUi();
          } else {
            const dy = lastTwoFingerMidY - midY;
            if (Math.abs(dy) > 8) {
              opts.sendWs({ type: 'wheel', deltaY: dy > 0 ? 120 : -120, x: lastRemoteX, y: lastRemoteY });
            }
          }
        }
        lastTwoFingerMidX = midX;
        lastTwoFingerMidY = midY;
        return;
      }

      if (e.touches.length !== 1) return;
      e.preventDefault();
      const t = e.touches[0];
      if (Math.hypot(t.clientX - startClientX, t.clientY - startClientY) > 7) {
        movedSignificantly = true;
        clearLongPress();
      }

      if (trackpadMode) {
        const sensitivity = 1.45 / Math.max(1, zoom);
        const dx = (t.clientX - prevClientX) * sensitivity;
        const dy = (t.clientY - prevClientY) * sensitivity;
        prevClientX = t.clientX;
        prevClientY = t.clientY;
        const next = clampRemoteCoords(lastRemoteX + dx, lastRemoteY + dy);
        lastRemoteX = next.x;
        lastRemoteY = next.y;
        opts.flushMove(lastRemoteX, lastRemoteY);
      } else {
        const coords = clampRemoteCoords(...Object.values(opts.mapCoords(t.clientX, t.clientY)));
        lastRemoteX = coords.x;
        lastRemoteY = coords.y;
        opts.flushMove(lastRemoteX, lastRemoteY);
      }
    }, { passive: false });

    canvas.addEventListener('touchend', (e) => {
      clearLongPress();
      lastTwoFingerMidX = null;
      lastTwoFingerMidY = null;
      pinchStartDist = 0;
      if (!opts.isConnected() || opts.getProfile() === 'view_only') return;

      const elapsed = Date.now() - touchStartMs;
      if (!movedSignificantly && elapsed < 450 && e.changedTouches.length === 1) {
        e.preventDefault();
        if (!trackpadMode) {
          const t = e.changedTouches[0];
          const coords = clampRemoteCoords(...Object.values(opts.mapCoords(t.clientX, t.clientY)));
          lastRemoteX = coords.x;
          lastRemoteY = coords.y;
        }
        const now = Date.now();
        if (now - lastTapMs < 320) {
          opts.sendWs({ type: 'mouse', action: 'dblclick', x: lastRemoteX, y: lastRemoteY });
          lastTapMs = 0;
        } else {
          opts.sendWs({ type: 'mouse', action: 'down', btn: 0, x: lastRemoteX, y: lastRemoteY });
          setTimeout(() => {
            opts.sendWs({ type: 'mouse', action: 'up', btn: 0, x: lastRemoteX, y: lastRemoteY });
          }, 30);
          lastTapMs = now;
        }
      }
    }, { passive: false });

    // Mobile Ribbon Virtual Buttons
    const mobileRibbon = document.getElementById('mobileRibbon');
    if (mobileRibbon) {
      mobileRibbon.querySelectorAll('.mobile-key[data-key]').forEach((btn) => {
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
          } else if (k === 'esc') {
            opts.sendWs({ type: 'key', action: 'down', vk: 27 });
            setTimeout(() => opts.sendWs({ type: 'key', action: 'up', vk: 27 }), 40);
          } else if (k === 'backspace') {
            opts.sendWs({ type: 'key', action: 'down', vk: 8 });
            setTimeout(() => opts.sendWs({ type: 'key', action: 'up', vk: 8 }), 40);
          } else if (k === 'rclick') {
            opts.sendWs({ type: 'mouse', action: 'down', btn: 2, x: lastRemoteX, y: lastRemoteY });
            setTimeout(() => opts.sendWs({ type: 'mouse', action: 'up', btn: 2, x: lastRemoteX, y: lastRemoteY }), 40);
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

    return { resetView };
  }

  window.AnyPCMobileTouch = {
    initPwaInstall,
    initCanvasTouchControls
  };
})();
