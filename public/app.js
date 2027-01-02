/**
 * ANYPC ENTERPRISE CLIENT ENGINE
 * Ultra-Low Latency Canvas Streaming & Bidirectional Win32 Remote Controller
 * Full AnyDesk Dual-Card Workflow + Realtime Interactive Consent System
 */

(function () {
  'use strict';

  // =============================================================
  // DOM Elements
  // =============================================================
  // Navbar & Global Status
  const globalStatusText = document.getElementById('globalStatusText');
  const globalStatusDot = document.getElementById('globalStatusDot');
  const stationLivePill = document.getElementById('stationLivePill');
  const stationLiveText = document.getElementById('stationLiveText');
  const statusConnectedChip = document.getElementById('statusConnectedChip');
  const sideActiveVisitorBox = document.getElementById('sideActiveVisitorBox');
  const avcVisitorName = document.getElementById('avcVisitorName');
  const avcVisitorMeta = document.getElementById('avcVisitorMeta');
  const avcE2eeTag = document.getElementById('avcE2eeTag');
  const btnSideOpenHostPanel = document.getElementById('btnSideOpenHostPanel');
  const btnSideKickVisitor = document.getElementById('btnSideKickVisitor');
  const btnNavKeySettings = document.getElementById('btnNavKeySettings');
  let activeHostVisitorSession = null;

  // Host Active Session Banner
  const hostActiveBanner = document.getElementById('hostActiveBanner');
  const hostActiveDesc = document.getElementById('hostActiveDesc');
  const btnHostTerminateSession = document.getElementById('btnHostTerminateSession');

  // Portal & Cards
  const authPortal = document.getElementById('authPortal');
  const hostDeviceId = document.getElementById('hostDeviceId');
  const btnCopyId = document.getElementById('btnCopyId');
  const copyIdText = document.getElementById('copyIdText');
  const btnShareLink = document.getElementById('btnShareLink');
  const hostNameVal = document.getElementById('hostNameVal');
  const hostResVal = document.getElementById('hostResVal');
  const thisDeskPinVal = document.getElementById('thisDeskPinVal');
  const btnOpenKeyModalCard = document.getElementById('btnOpenKeyModalCard');

  // Connect Form (Otro Puesto)
  const remoteTargetInput = document.getElementById('remoteTargetInput');
  const pinInput = document.getElementById('pinInput');
  const btnTogglePin = document.getElementById('btnTogglePin');
  const btnConnect = document.getElementById('btnConnect');
  const btnRequestConsent = document.getElementById('btnRequestConsent');
  const authErrorMsg = document.getElementById('authErrorMsg');
  const deviceNameInput = document.getElementById('deviceNameInput');
  const btnSaveDevice = document.getElementById('btnSaveDevice');
  const savedDevicesList = document.getElementById('savedDevicesList');

  // Incoming Modal (Host)
  const incomingModal = document.getElementById('incomingModal');
  const visitorNameVal = document.getElementById('visitorNameVal');
  const visitorIpVal = document.getElementById('visitorIpVal');
  const visitorProfileVal = document.getElementById('visitorProfileVal');
  const incomingTimerProgress = document.getElementById('incomingTimerProgress');
  const incomingSecondsLeft = document.getElementById('incomingSecondsLeft');
  const btnAcceptIncoming = document.getElementById('btnAcceptIncoming');
  const btnRejectIncoming = document.getElementById('btnRejectIncoming');

  // Waiting Modal (Requester)
  const waitingModal = document.getElementById('waitingModal');
  const btnCancelWaiting = document.getElementById('btnCancelWaiting');

  // Security Modal
  const securityModal = document.getElementById('securityModal');
  const btnCloseSecurityModal = document.getElementById('btnCloseSecurityModal');
  const secCurrentKey = document.getElementById('secCurrentKey');
  const secNewPassword = document.getElementById('secNewPassword');
  const secErrorMsg = document.getElementById('secErrorMsg');
  const secSuccessMsg = document.getElementById('secSuccessMsg');
  const btnSaveNewPassword = document.getElementById('btnSaveNewPassword');
  const tempPinDisplay = document.getElementById('tempPinDisplay');
  const btnRegeneratePin = document.getElementById('btnRegeneratePin');

  // Remote Workspace & Canvas
  const remoteWorkspace = document.getElementById('remoteWorkspace');
  const floatingToolbar = document.getElementById('floatingToolbar');
  const tbHostName = document.getElementById('tbHostName');
  const tbProfileBadge = document.getElementById('tbProfileBadge');
  const hudPing = document.getElementById('hudPing');
  const hudFps = document.getElementById('hudFps');
  const hudBitrate = document.getElementById('hudBitrate');
  const btnSwitchDevice = document.getElementById('btnSwitchDevice');
  const btnNewConnection = document.getElementById('btnNewConnection');
  const newConnectionModal = document.getElementById('newConnectionModal');
  const btnCloseNewConnModal = document.getElementById('btnCloseNewConnModal');
  const btnCancelNewConn = document.getElementById('btnCancelNewConn');
  const btnNewConnSwitch = document.getElementById('btnNewConnSwitch');
  const btnNewConnWindow = document.getElementById('btnNewConnWindow');
  const newConnTargetInput = document.getElementById('newConnTargetInput');
  const newConnQuickList = document.getElementById('newConnQuickList');
  const renameDeviceModal = document.getElementById('renameDeviceModal');
  const btnCloseRenameModal = document.getElementById('btnCloseRenameModal');
  const renameDeviceSubtitle = document.getElementById('renameDeviceSubtitle');
  const renameDeviceInput = document.getElementById('renameDeviceInput');
  const btnClearDeviceAlias = document.getElementById('btnClearDeviceAlias');
  const btnCancelRename = document.getElementById('btnCancelRename');
  const btnSaveRename = document.getElementById('btnSaveRename');
  const btnTextModal = document.getElementById('btnTextModal');
  const btnSpecialKeys = document.getElementById('btnSpecialKeys');
  const specialKeysMenu = document.getElementById('specialKeysMenu');
  const btnSettings = document.getElementById('btnSettings');
  const settingsMenu = document.getElementById('settingsMenu');
  const qualitySlider = document.getElementById('qualitySlider');
  const qualityVal = document.getElementById('qualityVal');
  const fpsSelect = document.getElementById('fpsSelect');
  const fitModeSelect = document.getElementById('fitModeSelect');
  const btnFullscreen = document.getElementById('btnFullscreen');
  const btnDisconnect = document.getElementById('btnDisconnect');
  const viewportContainer = document.getElementById('viewportContainer');
  const remoteCanvas = document.getElementById('remoteCanvas');
  const ctx = remoteCanvas.getContext('2d', { alpha: false });
  const loadingOverlay = document.getElementById('loadingOverlay');

  // Text Modal
  const textModal = document.getElementById('textModal');
  const remoteTextInput = document.getElementById('remoteTextInput');
  const btnSendText = document.getElementById('btnSendText');
  const btnCancelText = document.getElementById('btnCancelText');
  const btnModalPasteClipboard = document.getElementById('btnModalPasteClipboard');
  const btnModalPullClipboard = document.getElementById('btnModalPullClipboard');
  const hiddenPasteSink = document.getElementById('hiddenPasteSink');
  const clipboardSyncToast = document.getElementById('clipboardSyncToast');
  const clipboardSyncToastText = document.getElementById('clipboardSyncToastText');
  const btnClipboardSyncCopy = document.getElementById('btnClipboardSyncCopy');

  // Mobile keys
  const mobileRibbon = document.getElementById('mobileRibbon');
  const btnMobileKeyboard = document.getElementById('btnMobileKeyboard');

  // =============================================================
  // Internal State
  // =============================================================
  let hostWs = null; // Background host monitor socket
  let clientWs = null;
  let lanPeersCache = []; // Client remote control socket
  let isConnected = false;
  let hostScreenWidth = 1366;
  let hostScreenHeight = 768;
  let fitMode = 'contain';
  let activeProfile = 'full';
  let clientAllowClipboard = true;
  let lastLocalClipboardKnown = '';
  let lastRemoteClipboardText = '';
  let lastRemoteClipboardImage = '';
  let remoteClipboardFormat = '';
  let remoteClipboardChangedAt = 0;
  let suppressKeyUpCodes = new Set();
  let pendingPasteFallbackTimer = null;
  let clipboardToastTimer = null;
  let activeIncomingRequestId = null;
  let incomingTimerInterval = null;
  let audioCtx = null;
  let ringtoneTimer = null;

  // Stream Metrics
  let frameCount = 0;
  let totalBytesReceived = 0;
  let lastMetricTime = performance.now();
  let pingInterval = null;

  // =============================================================
  // Web Audio Ringtone (AnyDesk Chime Alert)
  // =============================================================
  function playChimeNote(freq, startTime, duration) {
    if (!audioCtx) {
      const AudioContextClass = window.AudioContext || window.webkitAudioContext;
      if (AudioContextClass) audioCtx = new AudioContextClass();
    }
    if (!audioCtx) return;

    if (audioCtx.state === 'suspended') {
      audioCtx.resume();
    }

    const osc = audioCtx.createOscillator();
    const gain = audioCtx.createGain();

    osc.type = 'sine';
    osc.frequency.setValueAtTime(freq, startTime);

    gain.gain.setValueAtTime(0.001, startTime);
    gain.gain.exponentialRampToValueAtTime(0.2, startTime + 0.04);
    gain.gain.exponentialRampToValueAtTime(0.0001, startTime + duration);

    osc.connect(gain);
    gain.connect(audioCtx.destination);

    osc.start(startTime);
    osc.stop(startTime + duration);
  }

  function startRingtone() {
    stopRingtone();
    const playTune = () => {
      try {
        const now = audioCtx ? audioCtx.currentTime : 0;
        playChimeNote(523.25, now + 0.0, 0.22); // C5
        playChimeNote(659.25, now + 0.25, 0.22); // E5
        playChimeNote(783.99, now + 0.50, 0.35); // G5
      } catch (e) {
        // Audio might require user gesture
      }
    };

    playTune();
    ringtoneTimer = setInterval(playTune, 2500);
  }

  function stopRingtone() {
    if (ringtoneTimer) {
      clearInterval(ringtoneTimer);
      ringtoneTimer = null;
    }
  }

  // =============================================================
  // 1. Initial Host Info & Unique Device Identification
  // =============================================================
  let hostInfo = null;
  let isHostMachine = false;
  let localControlToken = '';

  function localApiFetch(url, options = {}) {
    const opts = Object.assign({}, options);
    const headers = Object.assign({}, opts.headers || {});
    if (localControlToken) {
      headers['X-AnyPC-Token'] = localControlToken;
    }
    opts.headers = headers;
    return fetch(url, opts);
  }

  function relayUrlToHttpBase(raw) {
    if (!raw || typeof raw !== 'string') return '';
    const trimmed = raw.trim().replace(/\/+$/, '');
    if (!trimmed) return '';
    if (/^wss:\/\//i.test(trimmed)) return trimmed.replace(/^wss:/i, 'https:');
    if (/^ws:\/\//i.test(trimmed)) return trimmed.replace(/^ws:/i, 'http:');
    if (/^https?:\/\//i.test(trimmed)) return trimmed;
    return 'https://' + trimmed;
  }

  function relayUrlToWsBase(raw) {
    if (!raw || typeof raw !== 'string') return '';
    const trimmed = raw.trim().replace(/\/+$/, '');
    if (!trimmed) return '';
    if (/^wss?:\/\//i.test(trimmed)) return trimmed;
    if (/^https?:\/\//i.test(trimmed)) return trimmed.replace(/^http/i, 'ws');
    return 'wss://' + trimmed;
  }

  function getConfiguredRelayUrl() {
    if (hostInfo && hostInfo.relayUrl) return hostInfo.relayUrl;
    try { return localStorage.getItem('anypc_relay_url') || ''; } catch (_) { return ''; }
  }

  function getOrCreateClientDeviceId() {
    let id = localStorage.getItem('anypc_client_device_id');
    if (!id) {
      const p1 = Math.floor(100 + Math.random() * 900);
      const p2 = Math.floor(100 + Math.random() * 900);
      id = `ANYPC-${p1}-${p2}`;
      localStorage.setItem('anypc_client_device_id', id);
    }
    return id;
  }

  function detectDeviceName() {
    const ua = navigator.userAgent;
    if (/mobile|iphone|ipod|android.*mobile/i.test(ua)) return 'Celular Móvil';
    if (/ipad|tablet/i.test(ua)) return 'Tablet';
    if (/macintosh|mac os x/i.test(ua)) return 'MacBook / Mac';
    if (/windows/i.test(ua)) return 'Laptop Windows';
    if (/linux/i.test(ua)) return 'Laptop Linux';
    return 'Laptop / Navegador Remoto';
  }

  let lastBrowserNtfySig = '';
  let lastBrowserNtfyAt = 0;

  function publishSelfToCloudBrowser(info) {
    // v4.0.0: Peer registration is signed exclusively by the Host backend using ownerKey (anti-spoofing).
    // Browser tabs no longer publish unsigned peer updates to public endpoints.
    if (!info || !info.deviceId) return;
  }

  async function lookupCloudPeerFromBrowser(cleanId) {
    if (!cleanId || cleanId.length < 4) return null;

    // 0. Check configured Corporate Relay 443 first (bypasses FortiGate / avoids ntfy.sh)
    const configuredRelayHttp = relayUrlToHttpBase(getConfiguredRelayUrl());
    if (configuredRelayHttp) {
      try {
        const rCtrl = new AbortController();
        const rTimer = setTimeout(() => rCtrl.abort(), 4500);
        const rRes = await fetch(`${configuredRelayHttp}/api/peer?id=${encodeURIComponent(cleanId)}`, { signal: rCtrl.signal });
        clearTimeout(rTimer);
        if (rRes.ok) {
          const rData = await rRes.json();
          if (rData && rData.found && rData.peer) {
            return rData.peer;
          }
        }
      } catch (e) {}
    }

    let vercelPeer = null;

    // 1. Try Vercel Serverless Registry
    try {
      const vCtrl = new AbortController();
      const vTimer = setTimeout(() => vCtrl.abort(), 5000);
      const vRes = await fetch(`https://myanypc.vercel.app/api/peer?id=${cleanId}`, { signal: vCtrl.signal });
      clearTimeout(vTimer);
      if (vRes.ok) {
        const vData = await vRes.json();
        if (vData && vData.found && vData.peer) {
          vercelPeer = vData.peer;
          if (vercelPeer.relayUrl || vercelPeer.tunnelUrl) {
            return vercelPeer;
          }
        }
      }
    } catch (e) {}

    // 2. Fallback from ntfy.sh only if no Relay/Vercel endpoint found
    try {
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), 7000);
      const res = await fetch(`https://ntfy.sh/anypc_peer_v2_${cleanId}/json?poll=1&since=2h`, { signal: ctrl.signal });
      clearTimeout(timer);
      if (!res.ok) return vercelPeer;
      const text = await res.text();
      const lines = text.trim().split('\n').filter(Boolean);
      let newest = null;
      let newestWithTunnel = null;
      for (const line of lines) {
        try {
          const evt = JSON.parse(line);
          if (evt && evt.message) {
            const msg = JSON.parse(evt.message);
            if (msg && msg.id) {
              newest = msg;
              if (msg.relayUrl || msg.tunnelUrl) newestWithTunnel = msg;
            }
          }
        } catch (e) {}
      }
      const chosen = newestWithTunnel || newest || vercelPeer;
      if (chosen) {
        const fallbackSource = newest || vercelPeer;
        if ((!chosen.lanIps || chosen.lanIps.length === 0) && fallbackSource && Array.isArray(fallbackSource.lanIps)) {
          chosen.lanIps = fallbackSource.lanIps;
        }
      }
      return chosen;
    } catch (e) {
      return vercelPeer;
    }
  }

  function setupPureVisitorOrMobileView() {
    const myLaptopId = getOrCreateClientDeviceId();
    const myDeviceName = detectDeviceName();
    hostDeviceId.textContent = myLaptopId;
    hostNameVal.textContent = `${myDeviceName} (Este Dispositivo)`;
    hostResVal.textContent = `${window.screen.width} x ${window.screen.height} px`;
    if (globalStatusText) {
      globalStatusText.textContent = 'Listo (v4.4.1 • App Móvil / Web Cloud)';
    }
    if (globalStatusDot) globalStatusDot.className = 'status-indicator-dot online';
    if (stationLivePill && stationLiveText) {
      stationLivePill.className = 'anypc-station-pill state-online';
      stationLiveText.textContent = 'LISTO • WEB CLOUD';
    }
    const thisDeskHeader = document.querySelector('.this-desk-card .header-titles');
    if (thisDeskHeader) {
      thisDeskHeader.innerHTML = `
        <h2>Tu Dispositivo (${myDeviceName})</h2>
        <p>Tu código único para conectarte a cualquier PC o Laptop con AnyPC</p>
      `;
    }
    const codeLabel = document.querySelector('.this-desk-card .code-label');
    if (codeLabel) {
      codeLabel.textContent = 'TU CÓDIGO DE IDENTIFICACIÓN:';
    }
    if (btnInstallAnyPC && /mobile|iphone|ipod|ipad|android/i.test(navigator.userAgent)) {
      btnInstallAnyPC.classList.add('hidden');
    }
    if (btnNavKeySettings) {
      btnNavKeySettings.classList.add('hidden');
    }
    const cardFooter = document.querySelector('.this-desk-card .desk-card-footer');
    if (cardFooter) {
      cardFooter.classList.add('hidden');
    }
  }

  function isNewerVersion(remoteVer, localVer) {
    const parse = (v) => String(v || '0.0.0').replace(/^v/i, '').split('.').map(n => parseInt(n, 10) || 0);
    const r = parse(remoteVer);
    const l = parse(localVer);
    for (let i = 0; i < Math.max(r.length, l.length); i++) {
      const rv = r[i] || 0;
      const lv = l[i] || 0;
      if (rv > lv) return true;
      if (rv < lv) return false;
    }
    return false;
  }

  async function checkForAppUpdates(localVersion, platform) {
    const btnUpd = document.getElementById('btnUpdateAvailable');
    if (!btnUpd || !localVersion) return;
    try {
      const ctrl = typeof AbortController !== 'undefined' ? new AbortController() : null;
      const timer = ctrl ? setTimeout(() => ctrl.abort(), 5000) : null;
      const res = await fetch(`https://myanypc.vercel.app/version.json?t=${Date.now()}`, {
        cache: 'no-store',
        signal: ctrl ? ctrl.signal : undefined
      });
      if (timer) clearTimeout(timer);
      if (!res.ok) return;
      const info = await res.json();
      if (!info || !info.version || !isNewerVersion(info.version, localVersion)) return;

      btnUpd.innerHTML = `<span>⬆️ Actualizar a v${escapeHtml(info.version)}</span>`;
      btnUpd.classList.remove('hidden');
      btnUpd.onclick = async () => {
        const triggerZipFallback = (reason) => {
          const zipUrl = (info.downloads && info.downloads.windowsZip) || 'https://myanypc.vercel.app/downloads/AnyPC-Windows.zip';
          const a = document.createElement('a');
          a.href = zipUrl;
          a.download = 'AnyPC-Windows.zip';
          document.body.appendChild(a);
          a.click();
          document.body.removeChild(a);
          showNoticeModal(
            'Descargando v' + info.version + ' (.zip)',
            (reason ? reason + ' ' : '') + 'Descomprime AnyPC-Windows.zip y abre AnyPC.exe para reemplazar la versión actual conservando tu ID, contraseña y Relay 443.',
            '⬆️'
          );
        };

        const waitForServerAndReload = () => {
          let tries = 0;
          const poll = setInterval(async () => {
            tries++;
            try {
              const r = await fetch('/api/info?t=' + Date.now(), { cache: 'no-store' });
              if (r.ok) {
                const d = await r.json();
                if (d && d.version && !isNewerVersion(info.version, d.version)) {
                  clearInterval(poll);
                  window.location.href = '/index.html?v=' + encodeURIComponent(d.version) + '&t=' + Date.now();
                  return;
                }
              }
            } catch (_) {}
            if (tries >= 18) {
              clearInterval(poll);
              window.location.reload();
            }
          }, 900);
        };

        btnUpd.disabled = true;
        btnUpd.innerHTML = '<span>⏳ Actualizando...</span>';
        const plat = String(platform || '').toLowerCase();

        try {
          const uRes = await localApiFetch('/api/settings/update', { method: 'POST' });
          const uData = await uRes.json().catch(() => ({}));
          if (uRes.ok && uData.success) {
            showNoticeModal(
              'Actualizando a v' + info.version,
              uData.message || `Actualización v${info.version} verificada. Reiniciando y recargando automáticamente...`,
              '⬆️'
            );
            setTimeout(waitForServerAndReload, 1500);
            return;
          }

          if (plat === 'win32') {
            triggerZipFallback(uData.error || 'El antivirus o permisos locales impidieron el reemplazo automático.');
          } else {
            showNoticeModal('No se pudo actualizar', uData.error || 'Ejecuta el comando de actualización en Terminal.', '⚠️');
          }
        } catch (_) {
          if (plat === 'win32') {
            triggerZipFallback('No se pudo completar la auto-actualización en caliente.');
          } else {
            showNoticeModal('Error de conexión', 'No se pudo contactar al servidor local para actualizar.', '⚠️');
          }
        }
        btnUpd.disabled = false;
        btnUpd.innerHTML = `<span>⬆️ Actualizar a v${escapeHtml(info.version)}</span>`;
      };
    } catch (_) {}
  }

  async function fetchHostInfo() {
    try {
      const res = await fetch('/api/info');
      if (!res.ok) {
        setupPureVisitorOrMobileView();
        return;
      }
      if (res.ok) {
        hostInfo = await res.json();
        const verStr = hostInfo.version || '4.4.1';
        localControlToken = hostInfo.localToken || localControlToken || '';
        isHostMachine = hostInfo.isLocalHost === true || 
                        window.location.hostname === 'localhost' || 
                        window.location.hostname === '127.0.0.1';

        if (isHostMachine) {
          // You are on the Host PC
          checkForAppUpdates(verStr, hostInfo.platform);
          initHostMonitor();
          hostDeviceId.textContent = hostInfo.deviceId;
          hostNameVal.textContent = hostInfo.deviceName;
          tbHostName.textContent = hostInfo.deviceName;
          updateGlobalStatusBanner(verStr);
          if (!hostInfo.publicTunnelUrl && !hostInfo.relayConnected && !hostInfo.disableCloudflared) {
            let tunnelChecks = 0;
            const tunnelWatch = setInterval(async () => {
              tunnelChecks++;
              if (tunnelChecks > 24 || (hostInfo && (hostInfo.publicTunnelUrl || hostInfo.relayConnected))) {
                clearInterval(tunnelWatch);
                return;
              }
              try {
                const r = await fetch('/api/info');
                if (r.ok) {
                  const latest = await r.json();
                  if (latest) {
                    hostInfo = latest;
                    if (latest.localToken) localControlToken = latest.localToken;
                    updateGlobalStatusBanner(verStr);
                    if (latest.publicTunnelUrl || latest.relayConnected) {
                      clearInterval(tunnelWatch);
                    }
                  }
                }
              } catch (e) {}
            }, 5000);
          }
          if (hostInfo.screen) {
            hostScreenWidth = hostInfo.screen.width;
            hostScreenHeight = hostInfo.screen.height;
            hostResVal.textContent = `${hostScreenWidth} x ${hostScreenHeight} px`;
          }
          updateHostSecurityBadges(Boolean(hostInfo.hasMasterPassword));
          updateAutostartBadge(Boolean(hostInfo.autostart));
          if (typeof updateServiceModeBadge === 'function') updateServiceModeBadge();
          if (tempPinDisplay && hostInfo.temporaryPin) {
            tempPinDisplay.textContent = hostInfo.temporaryPin;
          }
          if (thisDeskPinVal && hostInfo.temporaryPin) {
            thisDeskPinVal.textContent = hostInfo.temporaryPin;
          }
          syncSecurityModalUI();
        } else {
          // You are visiting from ANOTHER LAPTOP or DEVICE!
          const myLaptopId = getOrCreateClientDeviceId();
          const myDeviceName = detectDeviceName();

          // Card 1: Shows THIS LAPTOP'S own unique AnyPC ID!
          hostDeviceId.textContent = myLaptopId;
          hostNameVal.textContent = `${myDeviceName} (Este Dispositivo)`;
          tbHostName.textContent = hostInfo.deviceName || 'PC Anfitriona';
          hostResVal.textContent = `${window.screen.width} x ${window.screen.height} px`;
          if (thisDeskPinVal) thisDeskPinVal.textContent = 'Cliente Remoto';

          // Adapt Card 1 Header & Label
          const thisDeskHeader = document.querySelector('.this-desk-card .header-titles');
          if (thisDeskHeader) {
            thisDeskHeader.innerHTML = `
              <h2>Tu Puesto de Trabajo (Esta Laptop)</h2>
              <p>Tu código único asignado para identificarte en la red AnyPC</p>
            `;
          }
          const codeLabel = document.querySelector('.this-desk-card .code-label');
          if (codeLabel) {
            codeLabel.textContent = 'CÓDIGO DE ESTA LAPTOP / DISPOSITIVO:';
          }

          // Adapt Card 2 Header: Focus on the remote desktop server!
          const otherDeskHeader = document.querySelector('.other-desk-card .header-titles');
          if (otherDeskHeader) {
            otherDeskHeader.innerHTML = `
              <h2>Equipo Destino a Controlar</h2>
              <p>Conectado a la PC anfitriona (${hostInfo.deviceName})</p>
            `;
          }

          // Pre-populate remoteTargetInput with the Host PC's info
          if (remoteTargetInput) {
            remoteTargetInput.value = `${hostInfo.deviceId} (${hostInfo.deviceName})`;
            remoteTargetInput.style.backgroundColor = 'rgba(59, 130, 246, 0.08)';
            remoteTargetInput.style.borderColor = 'rgba(59, 130, 246, 0.35)';
          }

          const fieldExplanation = document.querySelector('.field-explanation');
          if (fieldExplanation) {
            fieldExplanation.innerHTML = `💡 <strong>Destino:</strong> ${hostInfo.deviceName} (<code>${hostInfo.deviceId}</code>). Si no tienes la clave, pulsa <strong>"Solicitar Permiso al Anfitrión"</strong> y saldrá un aviso en la pantalla de la PC para autorizarte.`;
          }

          const fieldHint = document.querySelector('.field-hint');
          if (fieldHint) {
            fieldHint.textContent = `Servidor anfitrión conectado: ${hostInfo.deviceName} (${hostInfo.deviceId})`;
          }
        }
      }
    } catch (err) {
      setupPureVisitorOrMobileView();
    }
  }

  fetchHostInfo().finally(() => {
    try {
      const params = new URLSearchParams(window.location.search);
      const autoConnectId = (params.get('connect') || '').trim();
      if (autoConnectId && remoteTargetInput && btnConnect) {
        params.delete('connect');
        const cleanQuery = params.toString();
        const nextUrl = window.location.pathname + (cleanQuery ? '?' + cleanQuery : '') + window.location.hash;
        try { window.history.replaceState({}, '', nextUrl); } catch (_) {}
        remoteTargetInput.value = autoConnectId;
        syncSavedPwdUI();
        setTimeout(() => { btnConnect.click(); }, 300);
      }
    } catch (_) {}
  });

  // Copy ID
  btnCopyId.addEventListener('click', () => {
    navigator.clipboard.writeText(hostDeviceId.textContent.trim()).then(() => {
      copyIdText.textContent = '¡Copiado!';
      setTimeout(() => { copyIdText.textContent = 'Copiar'; }, 2000);
    });
  });

  // Share Link
  btnShareLink.addEventListener('click', () => {
    let link = (hostInfo && hostInfo.publicTunnelUrl) ? hostInfo.publicTunnelUrl : window.location.href;
    if (link.endsWith('/')) link = link.slice(0, -1);
    navigator.clipboard.writeText(link).then(() => {
      btnShareLink.querySelector('span').textContent = '¡Copiado! ' + link;
      setTimeout(() => {
        btnShareLink.querySelector('span').textContent = 'Copiar Enlace de Acceso Público';
      }, 3500);
    });
  });

  // Toggle Password Visibility
  btnTogglePin.addEventListener('click', () => {
    pinInput.type = pinInput.type === 'password' ? 'text' : 'password';
  });

  // Toggle Unattended Password Section
  const btnToggleUnattended = document.getElementById('btnToggleUnattended');
  const unattendedPwdContainer = document.getElementById('unattendedPwdContainer');
  const toggleArrow = document.getElementById('toggleArrow');
  if (btnToggleUnattended && unattendedPwdContainer) {
    if (pinInput && unattendedPwdContainer.classList.contains('hidden')) {
      pinInput.value = '';
      setTimeout(() => {
        if (unattendedPwdContainer.classList.contains('hidden') && pinInput) {
          pinInput.value = '';
        }
      }, 350);
    }
    btnToggleUnattended.addEventListener('click', () => {
      const isHidden = unattendedPwdContainer.classList.toggle('hidden');
      if (toggleArrow) toggleArrow.textContent = isHidden ? '▾' : '▴';
      if (!isHidden && pinInput) {
        pinInput.removeAttribute('readonly');
        pinInput.focus();
      } else if (isHidden && pinInput) {
        pinInput.value = '';
        pinInput.setAttribute('readonly', 'readonly');
      }
    });
  }

  function setStationStateBadge(mode, text, tooltip) {
    if (globalStatusDot) {
      globalStatusDot.className = `status-indicator-dot ${mode === 'offline' ? 'offline' : (mode === 'connecting' ? 'connecting' : 'online')}`;
    }
    if (stationLivePill && stationLiveText) {
      const pillState = activeHostVisitorSession
        ? 'state-session'
        : (mode === 'offline' ? 'state-offline' : (mode === 'connecting' ? 'state-connecting' : 'state-online'));
      stationLivePill.className = `anypc-station-pill ${pillState}`;
      stationLiveText.textContent = activeHostVisitorSession ? 'EN SESIÓN ACTIVA' : text;
      if (tooltip) stationLivePill.title = tooltip;
    }
  }

  function updateGlobalStatusBanner(verOverride) {
    if (!globalStatusText) return;
    const verStr = verOverride || (hostInfo && hostInfo.version) || '4.4.1';
    if (hostInfo && hostInfo.relayConnected) {
      globalStatusText.textContent = `Listo (v${verStr} • 🛡️ Relay 443 + E2EE Activo)`;
      globalStatusText.title = hostInfo.relayUrl || 'Relay 443 conectado';
      setStationStateBadge('online', 'LISTO • RELAY 443', hostInfo.relayUrl || 'Relay 443 conectado');
    } else if (hostInfo && hostInfo.publicTunnelUrl) {
      globalStatusText.textContent = `Listo (v${verStr} • Cloud + Wi-Fi + E2EE)`;
      globalStatusText.title = hostInfo.publicTunnelUrl;
      setStationStateBadge('online', 'LISTO • CLOUD + WI-FI', hostInfo.publicTunnelUrl);
    } else if (hostInfo && hostInfo.relayError) {
      globalStatusText.textContent = `Wi-Fi Activo (Relay 443 reconectando • v${verStr})`;
      globalStatusText.title = hostInfo.relayError;
      setStationStateBadge('connecting', 'WI-FI • RECONECTANDO RELAY', hostInfo.relayError);
    } else if (hostInfo && hostInfo.tunnelError) {
      globalStatusText.textContent = `Wi-Fi Activo (Sin túnel Internet • v${verStr})`;
      globalStatusText.title = hostInfo.tunnelError;
      setStationStateBadge('online', 'LISTO • SOLO WI-FI LAN', hostInfo.tunnelError);
    } else if (hostInfo && hostInfo.disableCloudflared && !hostInfo.relayUrl) {
      globalStatusText.textContent = `Solo Wi-Fi LAN (v${verStr} • E2EE)`;
      setStationStateBadge('online', 'LISTO • WI-FI LAN', 'Modo Red Local activo');
    } else {
      globalStatusText.textContent = `Conectando Internet... (Wi-Fi Activo • v${verStr})`;
      setStationStateBadge('connecting', 'CONECTANDO INTERNET...', 'Iniciando túnel seguro hacia la nube');
    }
  }

  // =============================================================
  // 2. Background Host Monitor Socket
  // =============================================================
  function initHostMonitor() {
    if (hostWs && (hostWs.readyState === WebSocket.OPEN || hostWs.readyState === WebSocket.CONNECTING)) {
      return;
    }
    const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    const monitorWsUrl = `${protocol}//${window.location.host}`;

    try {
      hostWs = new WebSocket(monitorWsUrl);

      hostWs.onopen = () => {
        hostWs.send(JSON.stringify({ type: 'register_host_monitor', localToken: localControlToken }));
        updateGlobalStatusBanner();
      };

      hostWs.onmessage = (event) => {
        try {
          const msg = JSON.parse(event.data);

          // Incoming Connection Request from a remote visitor
          if (msg.type === 'incoming_request') {
            showIncomingRequestModal(msg);
          } else if (msg.type === 'incoming_request_expired' || msg.type === 'incoming_request_cancelled') {
            hideIncomingRequestModal();
          } else if (msg.type === 'active_session_started' || msg.type === 'session_started') {
            showHostActiveBanner(msg);
            openAnyDeskHostSession(msg);
          } else if (msg.type === 'active_session_ended' || msg.type === 'session_ended') {
            hideHostActiveBanner();
            closeAnyDeskHostSession();
          } else if (msg.type === 'chat_message') {
            appendChatMessage(msg);
          } else if (msg.type === 'file_transfer') {
            appendFileTransfer(msg);
          } else if (msg.type === 'relay_status') {
            if (hostInfo) {
              hostInfo.relayConnected = Boolean(msg.connected);
              hostInfo.relayError = msg.lastError || null;
              if (msg.relayUrl !== undefined) hostInfo.relayUrl = msg.relayUrl;
            }
            updateGlobalStatusBanner();
            if (typeof updateRelayStatusBadge === 'function') updateRelayStatusBadge();
          } else if (msg.type === 'tunnel_ready' && msg.publicTunnelUrl) {
            if (hostInfo) {
              hostInfo.publicTunnelUrl = msg.publicTunnelUrl;
            }
            updateGlobalStatusBanner();
          }
        } catch (e) {
          // Non-JSON or binary
        }
      };

      hostWs.onclose = () => {
        globalStatusText.textContent = 'Reconectando monitor...';
        setStationStateBadge('offline', 'RECONECTANDO...', 'Reconectando con el servicio local AnyPC');
        setTimeout(initHostMonitor, 3000);
      };

      hostWs.onerror = () => {
        globalStatusText.textContent = 'Sin conexión al agente';
        setStationStateBadge('offline', 'SIN CONEXIÓN', 'No se pudo conectar al agente local');
      };
    } catch (e) {
      console.warn('Host monitor error:', e);
    }
  }

  if (isHostMachine) initHostMonitor();

  // Host Incoming Request Handlers
  function showIncomingRequestModal(req) {
    // Safety check: a browser waiting for host response should NEVER see incoming modal!
    if (!waitingModal.classList.contains('hidden')) {
      return;
    }

    activeIncomingRequestId = req.requestId;
    const rawName = req.clientName || 'Dispositivo Remoto';
    const cId = req.clientDeviceId || (rawName.match(/ANYPC-[0-9A-Z-]+/i) ? rawName.match(/ANYPC-[0-9A-Z-]+/i)[0] : '');
    const cleanName = rawName.replace(/\s*\(ANYPC-[0-9A-Z-]+\)\s*$/i, '').trim() || rawName;

    visitorNameVal.textContent = cleanName;
    const visitorIdBadge = document.getElementById('visitorIdBadge');
    if (visitorIdBadge) {
      visitorIdBadge.textContent = cId || 'ANYPC-REMOTE';
    }
    visitorIpVal.textContent = req.clientIp || 'Red Cloudflare / Externa';
    visitorProfileVal.textContent = req.profile === 'view_only' 
      ? 'Solo Ver Pantalla (Sin control de ratón ni teclado)' 
      : 'Control Total de Ratón, Teclado y Pantalla';

    // Also register this visitor into Recent Sessions & suggestion pill
    if (cId && cId.startsWith('ANYPC-')) {
      addRecentSession({
        id: cId,
        name: cleanName,
        url: req.tunnelUrl || '',
        isOnline: true
      });
      if (typeof updateSmartPeerSuggestions === 'function') updateSmartPeerSuggestions();
    }

    incomingModal.classList.remove('hidden');
    startRingtone();

    // 35-second visual countdown
    let secondsLeft = 35;
    incomingSecondsLeft.textContent = secondsLeft;
    incomingTimerProgress.style.width = '100%';

    if (incomingTimerInterval) clearInterval(incomingTimerInterval);
    incomingTimerInterval = setInterval(() => {
      secondsLeft--;
      incomingSecondsLeft.textContent = Math.max(0, secondsLeft);
      const pct = (secondsLeft / 35) * 100;
      incomingTimerProgress.style.width = `${pct}%`;

      if (secondsLeft <= 0) {
        clearInterval(incomingTimerInterval);
        hideIncomingRequestModal();
      }
    }, 1000);
  }

  function hideIncomingRequestModal() {
    stopRingtone();
    if (incomingTimerInterval) clearInterval(incomingTimerInterval);
    incomingModal.classList.add('hidden');
    activeIncomingRequestId = null;
  }

  btnAcceptIncoming.addEventListener('click', () => {
    if (!activeIncomingRequestId || !hostWs) return;
    hostWs.send(JSON.stringify({
      type: 'respond_consent',
      requestId: activeIncomingRequestId,
      action: 'accept',
      accept: true
    }));
    hideIncomingRequestModal();
  });

  btnRejectIncoming.addEventListener('click', () => {
    if (!activeIncomingRequestId || !hostWs) return;
    hostWs.send(JSON.stringify({
      type: 'respond_consent',
      requestId: activeIncomingRequestId,
      action: 'reject',
      accept: false
    }));
    hideIncomingRequestModal();
  });

  // Host Active Session Banner + Left Sidebar Live Visitor Indicator
  function showHostActiveBanner(session) {
    activeHostVisitorSession = session || { visitorName: 'Remoto' };
    const rawName = session.clientName || session.visitorName || 'Dispositivo Remoto';
    const cName = rawName.replace(/\s*\(ANYPC-[0-9A-Z-]+\)\s*$/i, '').trim() || rawName;
    const cId = session.clientDeviceId || session.visitorId || '';
    const rawIp = session.clientIp || session.visitorIp || '';
    const cleanIp = rawIp && rawIp !== '127.0.0.1' && rawIp !== '::1' ? rawIp : '';
    const modeTxt = session.profile === 'view_only' ? 'Solo Ver' : 'Control Total';
    const secTxt = session.e2ee ? '🔐 E2EE' : (session.transportMode === 'relay' ? '🔒 Relay 443' : 'LAN');

    const idPart = cId && cId !== 'ANYPC-REMOTE' ? ` (${cId})` : '';
    const ipPart = cleanIp ? ` • ${cleanIp}` : '';
    hostActiveDesc.textContent = `${cName}${idPart}${ipPart} • ${modeTxt} • ${secTxt}`;
    hostActiveBanner.classList.remove('hidden');

    if (sideActiveVisitorBox) {
      if (avcVisitorName) avcVisitorName.textContent = cName;
      if (avcVisitorMeta) {
        const metaPieces = [cId || cleanIp || 'Remoto', modeTxt];
        if (cleanIp && cId) metaPieces.push(cleanIp);
        avcVisitorMeta.textContent = metaPieces.join(' · ');
      }
      if (avcE2eeTag) {
        avcE2eeTag.textContent = session.e2ee
          ? (session.e2eeFingerprint ? `🔐 #${session.e2eeFingerprint}` : '🔐 E2EE')
          : secTxt;
      }
      sideActiveVisitorBox.classList.remove('hidden');
    }
    if (statusConnectedChip) {
      statusConnectedChip.textContent = `🔴 Conectado: ${cName}`;
      statusConnectedChip.title = `${cName}${idPart}${ipPart} (${modeTxt}) — Clic para abrir el panel`;
      statusConnectedChip.classList.remove('hidden');
    }
    updateGlobalStatusBanner();
  }

  function hideHostActiveBanner() {
    activeHostVisitorSession = null;
    hostActiveBanner.classList.add('hidden');
    if (sideActiveVisitorBox) sideActiveVisitorBox.classList.add('hidden');
    if (statusConnectedChip) statusConnectedChip.classList.add('hidden');
    updateGlobalStatusBanner();
  }

  function openOrRestoreHostControlPanel() {
    if (!anydeskHostSessionModal) return;
    anydeskHostSessionModal.classList.remove('hidden');
    anydeskHostSessionModal.classList.remove('minimized');
  }

  function terminateActiveHostSession() {
    if (hostWs && hostWs.readyState === WebSocket.OPEN) {
      hostWs.send(JSON.stringify({ type: 'terminate_sessions' }));
    }
    hideHostActiveBanner();
    if (typeof closeAnyDeskHostSession === 'function') {
      closeAnyDeskHostSession();
    }
  }

  btnHostTerminateSession.addEventListener('click', terminateActiveHostSession);
  if (btnSideKickVisitor) btnSideKickVisitor.addEventListener('click', terminateActiveHostSession);
  if (btnSideOpenHostPanel) btnSideOpenHostPanel.addEventListener('click', openOrRestoreHostControlPanel);
  if (statusConnectedChip) statusConnectedChip.addEventListener('click', openOrRestoreHostControlPanel);

  // =============================================================
  // 3. Client Connection Workflow (AnyDesk-style LAN + Internet ID)
  // =============================================================
  function normalizeAnyPcId(raw) {
    if (!raw) return '';
    // Strip parenthetical hostnames like "ANYPC-508-376 (DESKTOP-XYZ)"
    const mainPart = String(raw).split('(')[0].trim();
    return mainPart.toUpperCase().replace(/^ANYPC[-_\s]*/i, '').replace(/[^A-Z0-9]/g, '');
  }

  async function resolveTargetUrl(rawInput) {
    const input = (rawInput || '').trim();

    // 1. If visiting from a remote browser directly on a Host's tunnel (!isHostMachine && hostInfo) and targeting this host's ID or empty:
    if (!isHostMachine && hostInfo) {
      const hostClean = normalizeAnyPcId(hostInfo.deviceId);
      const inputClean = normalizeAnyPcId(input);
      if (!input || (hostClean && inputClean === hostClean) || input.includes(hostInfo.deviceId)) {
        const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
        return { url: `${proto}//${window.location.host}` };
      }
    }

    if (!input) {
      return { error: 'Por favor escribe el código AnyPC (ej: ANYPC-870-997) o enlace de la otra PC.' };
    }

    // 2. Full URL (http://, https://, ws://, wss://):
    if (/^(https?|wss?):\/\//i.test(input)) {
      try {
        const u = new URL(input);
        const proto = (u.protocol === 'https:' || u.protocol === 'wss:') ? 'wss:' : 'ws:';
        return { url: `${proto}//${u.host}` };
      } catch (e) {
        return { error: 'El enlace ingresado no tiene un formato válido.' };
      }
    }

    // 3. Domain (.trycloudflare.com) or IP:PORT (e.g. 192.168.1.55 or 192.168.1.55:5050):
    if ((input.includes('.') || input.includes(':')) && !/^ANYPC/i.test(input)) {
      const clean = input.replace(/^(https?|wss?):\/\//i, '').replace(/\/+$/, '');
      if (clean.includes('trycloudflare.com')) {
        return { url: `wss://${clean}` };
      }
      const hasPort = clean.includes(':');
      const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
      return { url: `${proto}//${hasPort ? clean : clean + ':5050'}` };
    }

    const inputClean = normalizeAnyPcId(input);
    const candidateUrls = [];
    const addCandidate = (u) => {
      if (u && !candidateUrls.includes(u)) candidateUrls.push(u);
    };

    // 4. Check LAN Peers Cache (Discovered via Wi-Fi / Ethernet UDP 5055)
    if (lanPeersCache && lanPeersCache.length > 0) {
      const lanMatch = lanPeersCache.find(p =>
        normalizeAnyPcId(p.id) === inputClean ||
        (p.name && p.name.toLowerCase() === input.toLowerCase())
      );
      if (lanMatch && lanMatch.ip) {
        addCandidate(`ws://${lanMatch.ip}:${lanMatch.port || 5050}`);
      }
    }

    // 5. Query Server Lookup API + Direct Browser Cloud Lookup (ntfy.sh)
    if (inputClean.length >= 4) {
      try {
        const res = await fetch(`/api/peers/lookup?id=${encodeURIComponent(inputClean)}`);
        if (res.ok) {
          const data = await res.json();
          if (data && data.found) {
            if (Array.isArray(data.candidateUrls)) data.candidateUrls.forEach(addCandidate);
            if (data.url) addCandidate(data.url);
          }
        }
      } catch (e) {}

      // Always check directly from browser (Relay 443 + Vercel + ntfy fallback) and merge candidates
      const cloudPeer = await lookupCloudPeerFromBrowser(inputClean);
      if (cloudPeer) {
        if (cloudPeer.relayClientUrl) {
          const idxR = candidateUrls.indexOf(cloudPeer.relayClientUrl);
          if (idxR !== -1) candidateUrls.splice(idxR, 1);
          candidateUrls.unshift(cloudPeer.relayClientUrl);
        } else if (cloudPeer.relayUrl) {
          const rWs = relayUrlToWsBase(cloudPeer.relayUrl);
          if (rWs) {
            const rClient = `${rWs}/relay?role=client&target=${encodeURIComponent(inputClean)}`;
            const idxR = candidateUrls.indexOf(rClient);
            if (idxR !== -1) candidateUrls.splice(idxR, 1);
            candidateUrls.unshift(rClient);
          }
        }
        if (cloudPeer.tunnelUrl) {
          const freshWs = cloudPeer.tunnelUrl.replace(/^http/i, 'ws');
          addCandidate(freshWs);
        }
        if (Array.isArray(cloudPeer.recentTunnelUrls)) {
          for (const rt of cloudPeer.recentTunnelUrls) {
            if (rt) addCandidate(String(rt).replace(/^http/i, 'ws'));
          }
        }
        if (Array.isArray(cloudPeer.lanIps)) {
          for (const ip of cloudPeer.lanIps) {
            const cleanIp = typeof ip === 'string' ? ip : ip.address;
            if (cleanIp && !String(cleanIp).startsWith('192.168.56.')) {
              addCandidate(`ws://${cleanIp}:${cloudPeer.port || 5050}`);
            }
          }
        }
      }
    }

    if (candidateUrls.length > 0) {
      const rankUrl = (u) => {
        if (u.includes('/relay?role=client')) return window.location.protocol === 'https:' ? 0 : 1;
        if (u.includes('trycloudflare.com')) return 2;
        return 0; // Direct LAN when on HTTP
      };
      if (window.location.protocol === 'https:') {
        const wssOnly = candidateUrls.filter(u => u.startsWith('wss://'));
        if (wssOnly.length > 0) {
          wssOnly.sort((a, b) => rankUrl(a) - rankUrl(b));
          return { url: wssOnly[0], candidateUrls: wssOnly };
        }
      } else {
        // On HTTP: Direct LAN (0) -> Relay 443 (1) -> Cloudflare Tunnel (2)
        candidateUrls.sort((a, b) => rankUrl(a) - rankUrl(b));
      }
      return { url: candidateUrls[0], candidateUrls };
    }

    // 6. Check Saved Devices in Address Book & Recent Sessions
    const saved = getSavedDevices();
    const match = saved.find(d =>
      (d.name && d.name.toLowerCase() === input.toLowerCase()) ||
      (d.id && normalizeAnyPcId(d.id) === inputClean) ||
      (d.url && d.url.includes(input))
    );
    if (match && match.url) {
      return resolveTargetUrl(match.url);
    }

    const recent = typeof getRecentSessions === 'function' ? getRecentSessions() : [];
    const recentMatch = recent.find(r =>
      (r.id && normalizeAnyPcId(r.id) === inputClean) ||
      (r.name && r.name.toLowerCase() === input.toLowerCase())
    );
    if (recentMatch && recentMatch.url && recentMatch.url.includes('.')) {
      return resolveTargetUrl(recentMatch.url);
    }

    // 7. If on remote visitor browser directly on a Host's tunnel and nothing else matched, fallback to current host
    if (!isHostMachine && hostInfo) {
      const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
      return { url: `${proto}//${window.location.host}` };
    }

    return {
      error: `No se encontró el equipo "${input}" en línea por Internet ni en red local. Verifica el código exacto que aparece en la pantalla de la otra laptop (en la tarjeta izquierda: "Este Puesto de Trabajo") y que AnyPC esté abierto en ella.`
    };
  }

  function isConnectingToSelf(rawInput) {
    const input = (rawInput || '').trim().toLowerCase();
    if (!input) return false;

    const inputClean = normalizeAnyPcId(input);

    if (isHostMachine) {
      // Sitting on Host PC: block connecting to self
      const myIdClean = (hostInfo && hostInfo.deviceId) ? normalizeAnyPcId(hostInfo.deviceId) : '';
      if (myIdClean && inputClean === myIdClean) return true;
      if (input === 'localhost' || input === '127.0.0.1' || input.startsWith('localhost:') || input.startsWith('127.0.0.1:')) return true;
      if (input.includes(window.location.host.toLowerCase())) return true;
      if (hostInfo && hostInfo.publicTunnelUrl) {
        try {
          const tHost = new URL(hostInfo.publicTunnelUrl).host.toLowerCase();
          if (input.includes(tHost)) return true;
        } catch (e) {}
      }
      return false;
    } else {
      // Remote visitor on Laptop: connecting to hostInfo is DESIRED!
      // Only block if visitor types their own client ID
      const myClientClean = normalizeAnyPcId(getOrCreateClientDeviceId());
      if (myClientClean && inputClean === myClientClean) return true;
      return false;
    }
  }

  async function startClientSession(authPayload, isConsentMode) {
    hideAuthError();

    const rawTarget = (remoteTargetInput.value || '').trim();
    if (isConnectingToSelf(rawTarget)) {
      showAuthError('⚠️ ¡Atención! Estás intentando conectarte a esta misma PC (' + (hostInfo ? hostInfo.deviceId : 'local') + '). Conectarte a ti mismo generaría una pantalla infinita. Para controlar otra PC o Laptop, escribe el código de esa otra PC o selecciónala en la lista.');
      resetClientButtons();
      waitingModal.classList.add('hidden');
      return;
    }

    if (waitingPasswordBox) {
      waitingPasswordBox.classList.add('hidden');
    }

    btnConnect.disabled = true;
    btnConnect.querySelector('.btn-text').textContent = 'Buscando PC...';

    const target = await resolveTargetUrl(rawTarget);

    if (target.error) {
      showAuthError(target.error);
      resetClientButtons();
      waitingModal.classList.add('hidden');
      return;
    }

    const candidateUrls = (Array.isArray(target.candidateUrls) && target.candidateUrls.length > 0)
      ? target.candidateUrls
      : [target.url];

    if (clientWs) {
      try { clientWs.close(); } catch (e) {}
    }

    if (isConsentMode) {
      waitingModal.classList.remove('hidden');
    } else {
      btnConnect.disabled = true;
      btnConnect.querySelector('.btn-text').textContent = 'Conectando...';
    }

    function tryConnectCandidate(index, isTunnelRetry = false) {
      if (index >= candidateUrls.length) {
        showAuthError('No se pudo establecer conexión con el equipo de destino. Verifica que AnyPC esté abierto en esa otra PC y tenga acceso a Internet o misma red Wi-Fi.');
        resetClientButtons();
        waitingModal.classList.add('hidden');
        return;
      }

      const currentUrl = candidateUrls[index];
      let opened = false;
      let fallbackTriggered = false;

      const tryNext = () => {
        if (fallbackTriggered || opened) return;
        fallbackTriggered = true;
        try { if (wsAttempt) wsAttempt.close(); } catch (e) {}
        if (!isTunnelRetry && currentUrl.includes('trycloudflare.com') && index === candidateUrls.length - 1) {
          setTimeout(() => tryConnectCandidate(index, true), 1200);
          return;
        }
        tryConnectCandidate(index + 1, false);
      };

      let wsAttempt = null;
      const isLanCandidate = !currentUrl.includes('trycloudflare.com') && !currentUrl.includes('/relay?role=client');
      const timeoutMs = (isLanCandidate && index + 1 < candidateUrls.length) ? 1500 : 8500;
      const connectTimeout = setTimeout(() => {
        if (!opened) {
          tryNext();
        }
      }, timeoutMs);

      try {
        wsAttempt = new WebSocket(currentUrl);
        wsAttempt.binaryType = 'arraybuffer';
        wsAttempt._e2ee = null;
        wsAttempt._e2eeHandshake = null;
        wsAttempt._e2eeAuthSent = false;
        wsAttempt._e2eeFallbackTimer = null;
        wsAttempt._pendingInitialPayload = authPayload;
        wsAttempt._sendQueue = Promise.resolve();
        wsAttempt._recvQueue = Promise.resolve();
        wsAttempt._transportHint = currentUrl.includes('/relay?role=client') ? 'relay' : (currentUrl.startsWith('wss://') ? 'wss' : 'lan');
        const rawSend = wsAttempt.send.bind(wsAttempt);
        wsAttempt._rawSend = rawSend;
        wsAttempt.send = function (payload) {
          if (wsAttempt._e2ee && typeof payload === 'string') {
            wsAttempt._sendQueue = wsAttempt._sendQueue.then(async () => {
              if (wsAttempt.readyState !== WebSocket.OPEN) return;
              const encEnv = await wsAttempt._e2ee.encryptTextEnvelope(payload);
              rawSend(encEnv);
            }).catch(() => {});
            return;
          }
          rawSend(payload);
        };
        clientWs = wsAttempt;

        wsAttempt.onopen = async () => {
          if (fallbackTriggered) {
            try { wsAttempt.close(); } catch (e) {}
            return;
          }
          opened = true;
          clearTimeout(connectTimeout);

          // Negotiate real End-to-End Encryption (ECDH P-256 + AES-256-CBC + HMAC-SHA256) BEFORE sending auth/password
          if (window.AnyPCE2EE && window.AnyPCE2EE.isSupported()) {
            try {
              const hs = await window.AnyPCE2EE.createClientHandshake();
              if (hs && wsAttempt.readyState === WebSocket.OPEN) {
                wsAttempt._e2eeHandshake = hs;
                wsAttempt._rawSend(JSON.stringify({
                  type: 'e2ee_hello',
                  proto: hs.proto,
                  pubKey: hs.clientPubBase64
                }));
                // Backward-compatibility fallback if connecting to an older host (< v4.0.0)
                wsAttempt._e2eeFallbackTimer = setTimeout(() => {
                  if (!wsAttempt._e2eeAuthSent && wsAttempt.readyState === WebSocket.OPEN) {
                    wsAttempt._e2eeAuthSent = true;
                    wsAttempt._rawSend(JSON.stringify(authPayload));
                  }
                }, 900);
                return;
              }
            } catch (_) {}
          }

          wsAttempt._e2eeAuthSent = true;
          wsAttempt._rawSend(JSON.stringify(authPayload));
        };

        wsAttempt.onmessage = handleClientServerMessage;

        wsAttempt.onerror = (err) => {
          clearTimeout(connectTimeout);
          if (!opened) {
            tryNext();
            return;
          }
        };

        wsAttempt.onclose = () => {
          clearTimeout(connectTimeout);
          if (!opened && !fallbackTriggered) {
            tryNext();
            return;
          }
          if (opened) {
            handleClientDisconnect();
          }
        };
      } catch (err) {
        clearTimeout(connectTimeout);
        if (index + 1 < candidateUrls.length) {
          tryNext();
        } else {
          showAuthError('Dirección o URL inválida.');
          resetClientButtons();
          waitingModal.classList.add('hidden');
        }
      }
    }

    tryConnectCandidate(0);
  }

  // Connect (AnyDesk-style: With typed or remembered password = direct access, Without password = request consent + show password box in modal)
  let pendingPasswordToSave = '';
  let pendingRememberFlag = false;
  let usedRememberedPassword = false;
  let pendingPwdChangedNotice = false;

  const rememberPwdMainChk = document.getElementById('rememberPwdMainChk');
  const btnClearSavedPwd = document.getElementById('btnClearSavedPwd');
  const waitingPasswordBox = document.getElementById('waitingPasswordBox');
  const waitingPwdInput = document.getElementById('waitingPwdInput');
  const waitingRememberPwd = document.getElementById('waitingRememberPwd');
  const waitingPwdError = document.getElementById('waitingPwdError');
  const waitingPwdTitle = document.getElementById('waitingPwdTitle');
  const btnSubmitWaitingPwd = document.getElementById('btnSubmitWaitingPwd');

  function syncSavedPwdUI() {
    if (window.AnyPCPasswordVault && remoteTargetInput) {
      window.AnyPCPasswordVault.updateTargetSavedBadge(remoteTargetInput.value);
    }
  }

  if (remoteTargetInput) {
    remoteTargetInput.addEventListener('input', syncSavedPwdUI);
    remoteTargetInput.addEventListener('change', syncSavedPwdUI);
  }

  if (btnClearSavedPwd) {
    btnClearSavedPwd.addEventListener('click', () => {
      if (window.AnyPCPasswordVault && remoteTargetInput) {
        window.AnyPCPasswordVault.removePassword(remoteTargetInput.value);
        syncSavedPwdUI();
      }
      if (unattendedPwdContainer) unattendedPwdContainer.classList.remove('hidden');
      if (pinInput) {
        pinInput.value = '';
        pinInput.focus();
      }
    });
  }

  function submitWaitingModalPassword() {
    if (!waitingPwdInput) return;
    const pwd = waitingPwdInput.value.trim();
    if (!pwd) {
      if (waitingPwdError) {
        waitingPwdError.textContent = 'Escribe la contraseña de acceso no presencial de esa PC.';
        waitingPwdError.classList.remove('hidden');
      }
      waitingPwdInput.focus();
      return;
    }
    if (waitingPwdError) waitingPwdError.classList.add('hidden');
    pendingPasswordToSave = pwd;
    pendingRememberFlag = waitingRememberPwd ? waitingRememberPwd.checked : true;
    usedRememberedPassword = false;

    const myId = getOrCreateClientDeviceId();
    const myDeviceName = detectDeviceName();
    const myTunnelUrl = (hostInfo && hostInfo.publicTunnelUrl) ? hostInfo.publicTunnelUrl : '';
    const profile = document.querySelector('input[name="permProfile"]:checked').value;

    if (clientWs && clientWs.readyState === WebSocket.OPEN) {
      clientWs.send(JSON.stringify({
        type: 'auth',
        key: pwd,
        clientName: `${myDeviceName} (${myId})`,
        clientDeviceId: myId,
        tunnelUrl: myTunnelUrl,
        profile: profile
      }));
    } else {
      startClientSession({
        type: 'auth',
        key: pwd,
        clientName: `${myDeviceName} (${myId})`,
        clientDeviceId: myId,
        tunnelUrl: myTunnelUrl,
        profile: profile
      }, false);
    }
  }

  if (btnSubmitWaitingPwd) {
    btnSubmitWaitingPwd.addEventListener('click', submitWaitingModalPassword);
  }
  if (waitingPwdInput) {
    waitingPwdInput.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        submitWaitingModalPassword();
      }
    });
  }

  btnConnect.addEventListener('click', () => {
    const rawTarget = (remoteTargetInput ? remoteTargetInput.value : '').trim();
    const isUnattendedOpen = Boolean(unattendedPwdContainer && !unattendedPwdContainer.classList.contains('hidden'));
    const typedKey = (isUnattendedOpen && pinInput) ? pinInput.value.trim() : '';
    const savedKey = (!typedKey && window.AnyPCPasswordVault)
      ? window.AnyPCPasswordVault.getPassword(rawTarget)
      : '';
    const key = typedKey || savedKey;

    const profile = document.querySelector('input[name="permProfile"]:checked').value;
    activeProfile = profile;

    const myId = getOrCreateClientDeviceId();
    const myDeviceName = detectDeviceName();
    const myTunnelUrl = (hostInfo && hostInfo.publicTunnelUrl) ? hostInfo.publicTunnelUrl : '';

    pendingPwdChangedNotice = false;
    if (waitingPwdInput) waitingPwdInput.value = '';
    if (waitingPwdError) waitingPwdError.classList.add('hidden');
    if (waitingPwdTitle) waitingPwdTitle.textContent = 'Ingresar con Clave de Acceso No Presencial';

    if (!key) {
      pendingPasswordToSave = '';
      pendingRememberFlag = false;
      usedRememberedPassword = false;
      // Flow 1 (AnyDesk Standard): Request consent on host screen; password box only appears if host has a master password configured
      startClientSession({
        type: 'request_consent',
        clientName: `${myDeviceName} (${myId})`,
        clientDeviceId: myId,
        tunnelUrl: myTunnelUrl,
        profile: profile
      }, true);
      return;
    }

    // Flow 2 (Unattended Access with typed or remembered password): Connect directly without waiting!
    pendingPasswordToSave = key;
    pendingRememberFlag = typedKey ? (rememberPwdMainChk ? rememberPwdMainChk.checked : true) : true;
    usedRememberedPassword = Boolean(!typedKey && savedKey);

    startClientSession({
      type: 'auth',
      key: key,
      clientName: `${myDeviceName} (${myId})`,
      clientDeviceId: myId,
      tunnelUrl: myTunnelUrl,
      profile: profile
    }, false);
  });

  // Enter key support for quick connection
  if (remoteTargetInput) {
    remoteTargetInput.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        btnConnect.click();
      }
    });
  }
  if (pinInput) {
    pinInput.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        btnConnect.click();
      }
    });
  }

  // Request Consent from Host without Password
  if (btnRequestConsent) btnRequestConsent.addEventListener('click', () => {
    const profile = document.querySelector('input[name="permProfile"]:checked').value;
    activeProfile = profile;

    const myId = getOrCreateClientDeviceId();
    const myDeviceName = detectDeviceName();

    const myTunnelUrl = (hostInfo && hostInfo.publicTunnelUrl) ? hostInfo.publicTunnelUrl : '';

    startClientSession({
      type: 'request_consent',
      clientName: `${myDeviceName} (${myId})`,
      clientDeviceId: myId,
      tunnelUrl: myTunnelUrl,
      profile: profile
    }, true);
  });

  // Cancel Waiting
  btnCancelWaiting.addEventListener('click', () => {
    waitingModal.classList.add('hidden');
    if (clientWs) {
      clientWs.close();
    }
    resetClientButtons();
  });

  function handleClientServerMessage(event) {
    const ws = clientWs;
    if (!ws) return;

    if (typeof event.data === 'string') {
      ws._recvQueue = (ws._recvQueue || Promise.resolve()).then(async () => {
        try {
          let msg = JSON.parse(event.data);
          if (!msg || !msg.type) return;

          if (msg.type === 'e2ee_ready' && ws._e2eeHandshake && !ws._e2ee) {
            if (ws._e2eeFallbackTimer) {
              clearTimeout(ws._e2eeFallbackTimer);
              ws._e2eeFallbackTimer = null;
            }
            const session = await ws._e2eeHandshake.complete(msg.pubKey);
            ws._e2ee = session;
            ws._e2eeHandshake = null;
            if (!ws._e2eeAuthSent && ws._pendingInitialPayload && ws.readyState === WebSocket.OPEN) {
              ws._e2eeAuthSent = true;
              ws.send(JSON.stringify(ws._pendingInitialPayload));
            }
            return;
          }

          if (msg.type === 'e2ee_error') {
            if (ws._e2eeFallbackTimer) clearTimeout(ws._e2eeFallbackTimer);
            showAuthError(msg.error || 'No se pudo establecer el cifrado E2EE.');
            resetClientButtons();
            waitingModal.classList.add('hidden');
            try { ws.close(); } catch (_) {}
            return;
          }

          if (msg.type === 'e2ee' && ws._e2ee) {
            const plainText = await ws._e2ee.decryptTextEnvelope(msg);
            msg = JSON.parse(plainText);
          }

          dispatchClientJsonMessage(msg);
        } catch (e) {
          console.error('WS/E2EE message error:', e);
        }
      });
      return;
    }

    const processBinary = (buf) => {
      if (ws._e2ee && window.AnyPCE2EE && window.AnyPCE2EE.isE2eeBinaryFrame(buf)) {
        ws._e2ee.decryptBinaryFrame(buf).then((plainBuf) => {
          handleFrameData(plainBuf);
        }).catch((err) => {
          console.error('E2EE frame decrypt error:', err);
        });
      } else {
        handleFrameData(buf);
      }
    };

    if (event.data instanceof Blob) {
      event.data.arrayBuffer().then(processBinary);
      return;
    }

    if (event.data instanceof ArrayBuffer) {
      processBinary(event.data);
      return;
    }
  }

  function dispatchClientJsonMessage(msg) {
    try {
      if (window.AnyPCRemoteTools && window.AnyPCRemoteTools.handleServerMessage(msg)) {
        return;
      }
      if (msg.type === 'auth_ok') {
          waitingModal.classList.add('hidden');
          if (pendingPasswordToSave && pendingRememberFlag && window.AnyPCPasswordVault) {
            const targetIdToSave = msg.deviceId || (remoteTargetInput ? remoteTargetInput.value : '');
            window.AnyPCPasswordVault.savePassword(targetIdToSave, pendingPasswordToSave);
            if (remoteTargetInput) window.AnyPCPasswordVault.savePassword(remoteTargetInput.value, pendingPasswordToSave);
            syncSavedPwdUI();
          }
          pendingPasswordToSave = '';
          onClientAuthSuccess(msg);
        } else if (msg.type === 'waiting_for_host') {
          // Host is being notified; only show password input if host actually has a master password
          waitingModal.classList.remove('hidden');
          const hostHasPwd = Boolean(msg.hasMasterPassword);
          if (waitingPasswordBox) {
            waitingPasswordBox.classList.toggle('hidden', !hostHasPwd);
          }
          if (hostHasPwd) {
            if (waitingPwdInput) waitingPwdInput.value = '';
            if (pendingPwdChangedNotice) {
              if (waitingPwdTitle) {
                waitingPwdTitle.textContent = '🔄 La clave de esa PC cambió. Ingresa la nueva contraseña:';
              }
              if (waitingPwdError) {
                waitingPwdError.textContent = 'La clave anterior ya no es válida porque fue modificada en la PC remota. Escribe la nueva clave:';
                waitingPwdError.classList.remove('hidden');
              }
            } else {
              if (waitingPwdTitle) {
                waitingPwdTitle.textContent = '🔑 Este equipo tiene Clave de Acceso No Presencial (Ingresa aquí):';
              }
              if (waitingPwdError) waitingPwdError.classList.add('hidden');
            }
            setTimeout(() => { if (waitingPwdInput) waitingPwdInput.focus(); }, 80);
          }
          pendingPwdChangedNotice = false;
        } else if (msg.type === 'auth_fail_inline') {
          // Wrong password entered inside waitingModal -> show inline error without closing connection!
          if (waitingPwdError) {
            waitingPwdError.textContent = msg.error || 'Contraseña incorrecta. Verifica la clave de esa PC.';
            waitingPwdError.classList.remove('hidden');
          }
          if (waitingPwdInput) waitingPwdInput.select();
        } else if (msg.type === 'auth_fail' || msg.type === 'consent_timeout') {
          if (msg.type === 'auth_fail' && usedRememberedPassword && window.AnyPCPasswordVault) {
            // Remote PC changed or disabled its password! Clear old remembered password and request consent normally
            const rawTarget = remoteTargetInput ? remoteTargetInput.value : '';
            window.AnyPCPasswordVault.removePassword(rawTarget);
            syncSavedPwdUI();
            usedRememberedPassword = false;
            pendingPasswordToSave = '';
            pendingPwdChangedNotice = true;
            if (clientWs) { try { clientWs.close(); } catch (e) {} }
            const myId = getOrCreateClientDeviceId();
            const myDeviceName = detectDeviceName();
            const myTunnelUrl = (hostInfo && hostInfo.publicTunnelUrl) ? hostInfo.publicTunnelUrl : '';
            const profile = document.querySelector('input[name="permProfile"]:checked').value;
            startClientSession({
              type: 'request_consent',
              clientName: `${myDeviceName} (${myId})`,
              clientDeviceId: myId,
              tunnelUrl: myTunnelUrl,
              profile: profile
            }, true);
            return;
          }
          waitingModal.classList.add('hidden');
          showAuthError(msg.error || 'La conexión fue rechazada.');
          resetClientButtons();
          if (clientWs) clientWs.close();
        } else if (msg.type === 'session_terminated') {
          handleClientDisconnect();
          showNoticeModal('Sesión Remota Finalizada', msg.error || 'El anfitrión ha cerrado la sesión remota.', '🔌');
        } else if (msg.type === 'permissions_updated') {
          applyClientPermissionsUpdate(msg);
        } else if (msg.type === 'chat_message') {
          appendChatMessage(msg);
        } else if (msg.type === 'file_transfer') {
          appendFileTransfer(msg);
        } else if (msg.type === 'file_transfer_blocked') {
          showNoticeModal('Transferencia Bloqueada', msg.error || 'El anfitrión ha desactivado la transferencia de archivos.', '🛡️');
        } else if (msg.type === 'clipboard_sync') {
          handleRemoteClipboardSync(msg);
        } else if (msg.type === 'capture_error') {
          const loadP = loadingOverlay ? loadingOverlay.querySelector('p') : null;
          if (loadP && msg.error) loadP.textContent = '⚠️ ' + msg.error;
        } else if (msg.type === 'pong') {
          const now = performance.now();
          const latency = Math.max(1, Math.round(now - (msg.clientTime || msg.time || now)));
          hudPing.textContent = `${latency} ms`;
        }
    } catch (e) {
      console.error('Dispatch error:', e);
    }
  }

  function onClientAuthSuccess(msg) {
    isConnected = true;
    activeProfile = msg.profile || activeProfile || 'full';
    clientAllowClipboard = activeProfile !== 'view_only';
    lastLocalClipboardKnown = '';
    lastRemoteClipboardText = '';
    lastRemoteClipboardImage = '';
    remoteClipboardFormat = '';
    remoteClipboardChangedAt = 0;
    suppressKeyUpCodes.clear();
    if (anydeskHostSessionModal) anydeskHostSessionModal.classList.add('hidden');
    authPortal.classList.add('hidden');
    remoteWorkspace.classList.remove('hidden');

    let displayTitle = msg.deviceName || 'PC Remota';
    if (msg.deviceId) {
      const existingList = typeof getRecentSessions === 'function' ? getRecentSessions() : [];
      const savedEntry = existingList.find(x => normalizeAnyPcId(x.id) === normalizeAnyPcId(msg.deviceId));
      if (savedEntry && savedEntry.alias && savedEntry.alias.trim()) {
        displayTitle = `${savedEntry.alias.trim()} (${displayTitle})`;
      }
    }
    tbHostName.textContent = displayTitle;
    const hasE2ee = Boolean(clientWs && clientWs._e2ee);
    const e2eeFp = hasE2ee ? clientWs._e2ee.fingerprint : (msg.e2eeFingerprint || '');
    const viaRelay = msg.transportMode === 'relay' || (clientWs && clientWs._transportHint === 'relay');
    const secTag = hasE2ee
      ? ` • 🔐 E2EE ${e2eeFp ? '#' + e2eeFp : ''}${viaRelay ? ' (Relay 443)' : ''}`
      : (viaRelay ? ' • Relay 443' : '');
    tbProfileBadge.textContent = (activeProfile === 'view_only' ? 'SOLO VER' : 'CONTROL') + secTag;
    tbProfileBadge.style.color = activeProfile === 'view_only' ? '#f59e0b' : (hasE2ee ? '#34d399' : '#06b6d4');
    tbProfileBadge.title = hasE2ee
      ? `Cifrado extremo a extremo verificado (ECDH P-256 + AES-256-CBC + HMAC-SHA256). Huella: ${e2eeFp}`
      : 'Conexión directa sin E2EE (navegador o host legacy)';

    if (msg.deviceId) {
      addRecentSession({
        id: msg.deviceId,
        name: msg.deviceName || 'PC Remota',
        url: remoteTargetInput ? remoteTargetInput.value.trim() : '',
        isOnline: true
      });
    }

    if (msg.screen) {
      hostScreenWidth = msg.screen.width;
      hostScreenHeight = msg.screen.height;
    }

    remoteCanvas.width = hostScreenWidth;
    remoteCanvas.height = hostScreenHeight;
    updateCanvasLayout();

    if (pingInterval) clearInterval(pingInterval);
    pingInterval = setInterval(() => {
      if (clientWs && clientWs.readyState === WebSocket.OPEN) {
        clientWs.send(JSON.stringify({ type: 'ping', clientTime: performance.now(), time: performance.now() }));
      }
    }, 2000);

    clientWs.send(JSON.stringify({ type: 'ping', clientTime: performance.now(), time: performance.now() }));
    remoteCanvas.focus();

    // Trigger initial frame capture with fast low-latency quality and sync toolbar slider
    if (qualitySlider) qualitySlider.value = 52;
    if (qualityVal) qualityVal.textContent = '52%';
    clientWs.send(JSON.stringify({ type: 'set_quality', quality: 52 }));

    if (window.AnyPCRemoteTools) {
      window.AnyPCRemoteTools.onSessionConnected({
        title: displayTitle,
        e2ee: hasE2ee,
        viaRelay: viaRelay,
        monitors: Array.isArray(msg.monitors) ? msg.monitors : [],
        activeMonitor: msg.activeMonitor !== undefined ? msg.activeMonitor : 0
      });
      window.AnyPCRemoteTools.applyPermissions({
        input: activeProfile !== 'view_only',
        files: true,
        terminal: activeProfile !== 'view_only'
      });
    }
  }

  function resetToolbarPosition() {
    if (!floatingToolbar) return;
    floatingToolbar.classList.remove('toolbar-dragged', 'is-dragging');
    floatingToolbar.style.left = '';
    floatingToolbar.style.top = '';
    floatingToolbar.style.right = '';
  }

  function closeToolbarDropdowns() {
    if (specialKeysMenu) specialKeysMenu.classList.add('hidden');
    if (settingsMenu) settingsMenu.classList.add('hidden');
    if (btnSpecialKeys) btnSpecialKeys.classList.remove('is-active');
    if (btnSettings) btnSettings.classList.remove('is-active');
  }

  function handleClientDisconnect() {
    isConnected = false;
    clientAllowClipboard = true;
    lastLocalClipboardKnown = '';
    lastRemoteClipboardText = '';
    lastRemoteClipboardImage = '';
    remoteClipboardFormat = '';
    remoteClipboardChangedAt = 0;
    suppressKeyUpCodes.clear();
    if (pendingPasteFallbackTimer) {
      clearTimeout(pendingPasteFallbackTimer);
      pendingPasteFallbackTimer = null;
    }
    if (clipboardToastTimer) {
      clearTimeout(clipboardToastTimer);
      clipboardToastTimer = null;
    }
    if (clipboardSyncToast) clipboardSyncToast.classList.add('hidden');
    if (pingInterval) clearInterval(pingInterval);
    pingInterval = null;
    loadingOverlay.classList.remove('hidden');
    const loadP = loadingOverlay ? loadingOverlay.querySelector('p') : null;
    if (loadP) loadP.textContent = 'Conectando al flujo AnyPC...';
    const privOverlay = document.getElementById('privacyPauseOverlay');
    if (privOverlay) privOverlay.classList.add('hidden');
    const cDrawer = document.getElementById('clientChatDrawer');
    if (cDrawer) cDrawer.classList.add('hidden');
    if (textModal) textModal.classList.add('hidden');
    if (newConnectionModal) newConnectionModal.classList.add('hidden');
    closeToolbarDropdowns();
    resetToolbarPosition();
    if (mobileTouchCtrl && typeof mobileTouchCtrl.resetView === 'function') mobileTouchCtrl.resetView();
    if (btnFullscreen) btnFullscreen.classList.remove('is-active');
    document.body.classList.remove('is-remote-fullscreen');
    authPortal.classList.remove('hidden');
    remoteWorkspace.classList.add('hidden');
    waitingModal.classList.add('hidden');
    if (window.AnyPCRemoteTools) window.AnyPCRemoteTools.onSessionDisconnected();
    resetClientButtons();
  }

  function disconnectClientSession() {
    const ws = clientWs;
    clientWs = null;
    if (ws) {
      ws.onopen = null;
      ws.onmessage = null;
      ws.onerror = null;
      ws.onclose = null;
      try {
        if (ws.readyState === WebSocket.OPEN) {
          ws.send(JSON.stringify({ type: 'disconnect' }));
        }
      } catch (e) {}
      try { ws.close(); } catch (e) {}
    }
    if (document.fullscreenElement || document.webkitFullscreenElement) {
      const exitFs = document.exitFullscreen || document.webkitExitFullscreen;
      if (exitFs) Promise.resolve(exitFs.call(document)).catch(() => {});
    }
    handleClientDisconnect();
  }

  function resetClientButtons() {
    btnConnect.disabled = false;
    btnConnect.querySelector('.btn-text').textContent = '🚀 Conectar';
    if (btnRequestConsent) btnRequestConsent.disabled = false;
  }

  function showAuthError(msg) {
    if (msg.includes('no está asociado a una dirección') || msg.includes('no está asociado')) {
      const hostCode = hostInfo ? hostInfo.deviceId : 'ANYPC-508-376';
      authErrorMsg.innerHTML = `
        <div>${msg}</div>
        <div style="margin-top:12px; padding-top:10px; border-top:1px solid rgba(255,255,255,0.15); text-align:center;">
          <span style="font-size:0.85rem; color:#cbd5e1; display:block; margin-bottom:6px;">¿Deseas conectarte a tu PC de escritorio anfitriona?</span>
          <button type="button" id="btnFixTargetHost" class="btn-primary" style="padding:8px 16px; font-size:0.9rem; cursor:pointer;">
            👉 Conectar a ${hostCode} (Tu PC de Escritorio)
          </button>
        </div>
      `;
      authErrorMsg.classList.remove('hidden');
      const btnFix = document.getElementById('btnFixTargetHost');
      if (btnFix) {
        btnFix.addEventListener('click', () => {
          remoteTargetInput.value = hostCode;
          authErrorMsg.classList.add('hidden');
          btnRequestConsent.click();
        });
      }
      return;
    }

    authErrorMsg.textContent = msg;
    authErrorMsg.classList.remove('hidden');
  }

  function hideAuthError() {
    authErrorMsg.classList.add('hidden');
  }

  btnDisconnect.addEventListener('click', () => {
    disconnectClientSession();
  });

  btnSwitchDevice.addEventListener('click', () => {
    if (window.AnyPCRemoteTools && isConnected) {
      window.AnyPCRemoteTools.showHomeView();
    } else {
      disconnectClientSession();
    }
  });

  // =============================================================
  // 4. Saved Devices (Address Book)
  // =============================================================
  function getSavedDevices() {
    try {
      const list = JSON.parse(localStorage.getItem('anypc_saved_devices') || '[]');
      if (!Array.isArray(list)) return [];
      const cleaned = list.filter(d => !(d && d.url && d.url.includes('chelsea-actor')));
      if (cleaned.length !== list.length) {
        localStorage.setItem('anypc_saved_devices', JSON.stringify(cleaned));
      }
      return cleaned;
    } catch {
      return [];
    }
  }

  function saveDevices(list) {
    localStorage.setItem('anypc_saved_devices', JSON.stringify(list));
    renderSavedDevices();
  }

  function renderSavedDevices() {
    const list = getSavedDevices();
    savedDevicesList.innerHTML = '';

    if (list.length === 0) {
      savedDevicesList.innerHTML = '<span class="field-hint">No hay laptops guardadas aún. Escribe arriba y pulsa Guardar.</span>';
      return;
    }

    list.forEach((dev, idx) => {
      const chip = document.createElement('div');
      chip.className = 'device-chip';
      chip.innerHTML = `
        <span class="chip-name">💻 ${dev.name}</span>
        <button type="button" class="btn-chip-del" title="Eliminar">&times;</button>
      `;

      chip.addEventListener('click', () => {
        remoteTargetInput.value = dev.url;
      });

      chip.querySelector('.btn-chip-del').addEventListener('click', (e) => {
        e.stopPropagation();
        const cur = getSavedDevices();
        cur.splice(idx, 1);
        saveDevices(cur);
      });

      savedDevicesList.appendChild(chip);
    });
  }

  btnSaveDevice.addEventListener('click', () => {
    const url = remoteTargetInput.value.trim();
    const name = deviceNameInput.value.trim() || 'Laptop / PC Remota';
    if (!url) return;

    const list = getSavedDevices();
    list.push({ name, url });
    saveDevices(list);
    deviceNameInput.value = '';
  });

  renderSavedDevices();

  // =============================================================
  // 5. Canvas Video Frame Decoding & Layout (Zero-Queue GPU Pipeline)
  // =============================================================
  let isDecodingFrame = false;
  let latestFrameBuffer = null;

  function handleFrameData(arrayBuffer) {
    const view = new DataView(arrayBuffer);
    if (view.byteLength < 10 || view.getUint8(0) !== 0x01) return;

    frameCount++;
    totalBytesReceived += arrayBuffer.byteLength;
    updateFpsAndBitrate();

    // Always keep only the newest frame; drop any stale intermediate frame if GPU decoder is busy
    latestFrameBuffer = arrayBuffer;
    if (!isDecodingFrame) {
      pumpNextFrame();
    }
  }

  function pumpNextFrame() {
    if (!latestFrameBuffer) {
      isDecodingFrame = false;
      return;
    }
    isDecodingFrame = true;
    const buf = latestFrameBuffer;
    latestFrameBuffer = null;

    const imgBytes = new Uint8Array(buf, 9);
    const isPng = imgBytes.length >= 4 && imgBytes[0] === 0x89 && imgBytes[1] === 0x50;
    const blob = new Blob([imgBytes], { type: isPng ? 'image/png' : 'image/jpeg' });

    if (typeof window.createImageBitmap === 'function') {
      createImageBitmap(blob).then((bitmap) => {
        ctx.drawImage(bitmap, 0, 0, remoteCanvas.width, remoteCanvas.height);
        bitmap.close();
        loadingOverlay.classList.add('hidden');
        pumpNextFrame();
      }).catch(() => {
        pumpNextFrame();
      });
    } else {
      const imgUrl = URL.createObjectURL(blob);
      const img = new Image();
      img.onload = () => {
        ctx.drawImage(img, 0, 0, remoteCanvas.width, remoteCanvas.height);
        URL.revokeObjectURL(imgUrl);
        loadingOverlay.classList.add('hidden');
        pumpNextFrame();
      };
      img.onerror = () => {
        URL.revokeObjectURL(imgUrl);
        pumpNextFrame();
      };
      img.src = imgUrl;
    }
  }

  function updateFpsAndBitrate() {
    const now = performance.now();
    const elapsed = now - lastMetricTime;
    if (elapsed >= 1000) {
      const fps = Math.round((frameCount * 1000) / elapsed);
      const kbps = Math.round((totalBytesReceived * 8) / (elapsed * 1024));
      hudFps.textContent = fps;
      hudBitrate.textContent = `${kbps} KB/s`;
      if (window.AnyPCRemoteTools) window.AnyPCRemoteTools.updateCollapsedFps(`${fps} FPS`);

      frameCount = 0;
      totalBytesReceived = 0;
      lastMetricTime = now;
    }
  }

  function updateCanvasLayout() {
    const containerW = viewportContainer.clientWidth;
    const containerH = viewportContainer.clientHeight;

    if (viewportContainer) {
      viewportContainer.classList.toggle('viewport-scroll', fitMode === 'original');
    }

    if (fitMode === 'contain') {
      const scale = Math.min(containerW / hostScreenWidth, containerH / hostScreenHeight);
      const w = Math.round(hostScreenWidth * scale);
      const h = Math.round(hostScreenHeight * scale);
      remoteCanvas.style.width = `${w}px`;
      remoteCanvas.style.height = `${h}px`;
    } else if (fitMode === 'fill') {
      remoteCanvas.style.width = `${containerW}px`;
      remoteCanvas.style.height = `${containerH}px`;
    } else {
      remoteCanvas.style.width = `${hostScreenWidth}px`;
      remoteCanvas.style.height = `${hostScreenHeight}px`;
    }
  }

  window.addEventListener('resize', updateCanvasLayout);

  // =============================================================
  // 6. User Inputs (Mouse, Keyboard, Wheel)
  // =============================================================
  function mapCoords(clientX, clientY) {
    const rect = remoteCanvas.getBoundingClientRect();
    const relX = (clientX - rect.left) / rect.width;
    const relY = (clientY - rect.top) / rect.height;
    return {
      x: Math.max(0, Math.min(hostScreenWidth, Math.round(relX * hostScreenWidth))),
      y: Math.max(0, Math.min(hostScreenHeight, Math.round(relY * hostScreenHeight)))
    };
  }

  let lastMoveTime = 0;
  let lastSentX = -1;
  let lastSentY = -1;
  let pendingMoveTimer = null;

  function flushMouseMove(x, y) {
    if (!isConnected || !clientWs || clientWs.readyState !== WebSocket.OPEN) return;
    if (clientWs.bufferedAmount > 32768) return;
    if (x === lastSentX && y === lastSentY) return;
    lastSentX = x;
    lastSentY = y;
    lastMoveTime = performance.now();
    clientWs.send(JSON.stringify({ type: 'move', x, y }));
  }

  remoteCanvas.addEventListener('mousemove', (e) => {
    if (!isConnected || activeProfile === 'view_only') return;
    const { x, y } = mapCoords(e.clientX, e.clientY);
    if (x === lastSentX && y === lastSentY) return;

    const now = performance.now();
    if (now - lastMoveTime >= 12) {
      if (pendingMoveTimer) {
        clearTimeout(pendingMoveTimer);
        pendingMoveTimer = null;
      }
      flushMouseMove(x, y);
    } else if (!pendingMoveTimer) {
      pendingMoveTimer = setTimeout(() => {
        pendingMoveTimer = null;
        flushMouseMove(x, y);
      }, 12);
    }
  });

  remoteCanvas.addEventListener('mousedown', (e) => {
    if (!isConnected || activeProfile === 'view_only') return;
    e.preventDefault();
    remoteCanvas.focus();
    const { x, y } = mapCoords(e.clientX, e.clientY);
    clientWs.send(JSON.stringify({ type: 'mouse', action: 'down', btn: e.button, x, y }));
  });

  remoteCanvas.addEventListener('mouseup', (e) => {
    if (!isConnected || activeProfile === 'view_only') return;
    e.preventDefault();
    const { x, y } = mapCoords(e.clientX, e.clientY);
    clientWs.send(JSON.stringify({ type: 'mouse', action: 'up', btn: e.button, x, y }));
  });

  remoteCanvas.addEventListener('dblclick', (e) => {
    if (!isConnected || activeProfile === 'view_only') return;
    e.preventDefault();
    const { x, y } = mapCoords(e.clientX, e.clientY);
    clientWs.send(JSON.stringify({ type: 'mouse', action: 'dblclick', x, y }));
  });

  remoteCanvas.addEventListener('contextmenu', (e) => {
    e.preventDefault();
  });

  remoteCanvas.addEventListener('wheel', (e) => {
    if (!isConnected || activeProfile === 'view_only') return;
    e.preventDefault();
    const { x, y } = mapCoords(e.clientX, e.clientY);
    const dy = e.deltaY > 0 ? 120 : (e.deltaY < 0 ? -120 : 0);
    if (dy !== 0) {
      clientWs.send(JSON.stringify({ type: 'wheel', deltaY: dy, x, y }));
    }
  }, { passive: false });

  // Key map for Win32 Virtual Key Codes
  const KEY_MAP = {
    Backspace: 8, Tab: 9, Enter: 13, ShiftLeft: 16, ShiftRight: 16,
    ControlLeft: 17, ControlRight: 17, AltLeft: 18, AltRight: 18,
    Escape: 27, Space: 32, PageUp: 33, PageDown: 34, End: 35, Home: 36,
    ArrowLeft: 37, ArrowUp: 38, ArrowRight: 39, ArrowDown: 40,
    Delete: 46, MetaLeft: 91, MetaRight: 92
  };

  function isTypingElement(el) {
    if (!el || el === hiddenPasteSink) return false;
    return el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || Boolean(el.isContentEditable);
  }

  function showClipboardToast(message, showCopyBtn) {
    if (!clipboardSyncToast || !clipboardSyncToastText) return;
    clipboardSyncToastText.textContent = message;
    if (btnClipboardSyncCopy) {
      btnClipboardSyncCopy.classList.toggle('hidden', !showCopyBtn);
    }
    clipboardSyncToast.classList.remove('hidden');
    if (clipboardToastTimer) clearTimeout(clipboardToastTimer);
    clipboardToastTimer = setTimeout(() => {
      clipboardSyncToast.classList.add('hidden');
      clipboardToastTimer = null;
    }, showCopyBtn ? 8000 : 2600);
  }

  async function writeLocalClipboard(text) {
    if (!text) return false;
    if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
      try {
        await navigator.clipboard.writeText(text);
        return true;
      } catch (_) {}
    }
    try {
      const ta = document.createElement('textarea');
      ta.value = text;
      ta.setAttribute('readonly', '');
      ta.style.cssText = 'position:fixed; left:-9999px; top:0; width:1px; height:1px; opacity:0;';
      document.body.appendChild(ta);
      ta.select();
      const ok = document.execCommand('copy');
      document.body.removeChild(ta);
      if (remoteCanvas && isConnected) {
        try { remoteCanvas.focus({ preventScroll: true }); } catch (_) {}
      }
      return Boolean(ok);
    } catch (_) {
      return false;
    }
  }

  async function writeLocalClipboardImage(dataUrl) {
    if (!dataUrl || !navigator.clipboard || typeof navigator.clipboard.write !== 'function' || typeof window.ClipboardItem !== 'function') {
      return false;
    }
    try {
      const res = await fetch(dataUrl);
      const blob = await res.blob();
      await navigator.clipboard.write([new window.ClipboardItem({ [blob.type || 'image/png']: blob })]);
      return true;
    } catch (_) {
      return false;
    }
  }

  function handleRemoteClipboardSync(msg) {
    if (!msg) return;
    const fmt = msg.format || (msg.dataUrl ? 'image' : 'text');

    if (fmt === 'nontext') {
      remoteClipboardFormat = 'nontext';
      remoteClipboardChangedAt = Date.now();
      lastRemoteClipboardText = '';
      lastRemoteClipboardImage = '';
      return;
    }

    if (fmt === 'image' && msg.dataUrl) {
      remoteClipboardFormat = 'image';
      remoteClipboardChangedAt = Date.now();
      lastRemoteClipboardText = '';
      if (msg.dataUrl === lastRemoteClipboardImage) return;
      lastRemoteClipboardImage = msg.dataUrl;
      writeLocalClipboardImage(msg.dataUrl).then((copied) => {
        if (copied) {
          showClipboardToast('🖼️ Imagen copiada desde la PC remota', false);
        } else {
          showClipboardToast('🖼️ Imagen lista desde la PC remota', true);
        }
      });
      return;
    }

    const clipText = typeof msg.text === 'string' ? msg.text : '';
    if (!clipText) return;
    remoteClipboardFormat = 'text';
    remoteClipboardChangedAt = Date.now();
    lastRemoteClipboardImage = '';
    if (textModal && !textModal.classList.contains('hidden') && remoteTextInput) {
      remoteTextInput.value = clipText;
    }
    if (clipText === lastRemoteClipboardText && clipText === lastLocalClipboardKnown) return;
    lastRemoteClipboardText = clipText;
    writeLocalClipboard(clipText).then((copied) => {
      if (copied) {
        // Only mark local clipboard as synced when browser write ACTUALLY succeeded!
        lastLocalClipboardKnown = clipText;
        showClipboardToast('📋 Portapapeles copiado desde la PC remota', false);
      } else {
        showClipboardToast('📋 Texto listo desde la PC remota', true);
      }
    });
  }

  if (btnClipboardSyncCopy) {
    btnClipboardSyncCopy.addEventListener('click', () => {
      if (remoteClipboardFormat === 'image' && lastRemoteClipboardImage) {
        writeLocalClipboardImage(lastRemoteClipboardImage).then((copied) => {
          if (copied) {
            showClipboardToast('✅ Imagen copiada a tu portapapeles', false);
          } else {
            showClipboardToast('Tu navegador requiere HTTPS o permiso de portapapeles para imágenes', false);
          }
        });
        return;
      }
      if (!lastRemoteClipboardText) return;
      writeLocalClipboard(lastRemoteClipboardText).then((copied) => {
        if (copied) {
          lastLocalClipboardKnown = lastRemoteClipboardText;
          showClipboardToast('✅ Texto copiado a tu portapapeles', false);
        } else if (textModal && remoteTextInput) {
          remoteTextInput.value = lastRemoteClipboardText;
          textModal.classList.remove('hidden');
          remoteTextInput.select();
        }
      });
    });
  }

  function decideRemotePasteAction(localText) {
    if (!localText) return { action: 'paste_shortcut' };
    // CRITICAL ARBITRATION: if local text equals what we already saw on local PC AND remote PC copied something newer (text/image/nontext),
    // do NOT overwrite the remote clipboard with stale local text — just trigger remote Ctrl+V!
    if (localText === lastLocalClipboardKnown && remoteClipboardChangedAt > 0) {
      return { action: 'paste_shortcut' };
    }
    if (localText === lastRemoteClipboardText && remoteClipboardFormat === 'text') {
      return { action: 'paste_shortcut' };
    }
    return { action: 'clipboard_set', text: localText };
  }

  function dispatchRemotePastePayload(text) {
    if (!clientWs || clientWs.readyState !== WebSocket.OPEN) return;
    const decision = decideRemotePasteAction(text);
    if (decision.action === 'clipboard_set') {
      lastLocalClipboardKnown = decision.text;
      remoteClipboardFormat = 'text';
      remoteClipboardChangedAt = 0;
      clientWs.send(JSON.stringify({ type: 'clipboard_set', text: decision.text, paste: true }));
    } else {
      clientWs.send(JSON.stringify({ type: 'shortcut', action: 'paste' }));
    }
  }

  window.addEventListener('keydown', (e) => {
    if (!isConnected || activeProfile === 'view_only') return;
    if (remoteWorkspace && remoteWorkspace.classList.contains('hidden')) return;
    const fmModal = document.getElementById('fileManagerModal');
    if (fmModal && !fmModal.classList.contains('hidden')) return;
    if (isTypingElement(document.activeElement)) return;

    const isMod = (e.ctrlKey || e.metaKey) && !e.altKey;
    if (clientAllowClipboard && isMod && e.code === 'KeyV') {
      suppressKeyUpCodes.add(e.code);
      if (pendingPasteFallbackTimer) clearTimeout(pendingPasteFallbackTimer);
      if (hiddenPasteSink) {
        hiddenPasteSink.value = '';
        try { hiddenPasteSink.focus({ preventScroll: true }); } catch (_) { hiddenPasteSink.focus(); }
      }
      pendingPasteFallbackTimer = setTimeout(() => {
        pendingPasteFallbackTimer = null;
        if (remoteCanvas && isConnected) {
          try { remoteCanvas.focus({ preventScroll: true }); } catch (_) {}
        }
        if (navigator.clipboard && typeof navigator.clipboard.readText === 'function') {
          navigator.clipboard.readText()
            .then((txt) => dispatchRemotePastePayload(txt))
            .catch(() => dispatchRemotePastePayload(''));
        } else {
          dispatchRemotePastePayload('');
        }
      }, 85);
      return;
    }

    if (clientAllowClipboard && isMod && (e.code === 'KeyC' || e.code === 'KeyX')) {
      // Mark immediately so fast Ctrl+C -> Ctrl+V on the remote PC never gets clobbered by stale local text
      remoteClipboardChangedAt = Date.now();
      setTimeout(() => {
        if (isConnected && clientAllowClipboard && clientWs && clientWs.readyState === WebSocket.OPEN) {
          clientWs.send(JSON.stringify({ type: 'clipboard_get' }));
        }
      }, 220);
    }

    const vk = KEY_MAP[e.code] || e.keyCode;
    if (vk) {
      e.preventDefault();
      clientWs.send(JSON.stringify({ type: 'key', action: 'down', vk }));
    }
  });

  window.addEventListener('keyup', (e) => {
    if (!isConnected || activeProfile === 'view_only') return;
    if (isTypingElement(document.activeElement)) return;

    if (suppressKeyUpCodes.has(e.code)) {
      suppressKeyUpCodes.delete(e.code);
      e.preventDefault();
      return;
    }

    const vk = KEY_MAP[e.code] || e.keyCode;
    if (vk) {
      e.preventDefault();
      clientWs.send(JSON.stringify({ type: 'key', action: 'up', vk }));
    }
  });

  window.addEventListener('paste', (e) => {
    if (!isConnected || activeProfile === 'view_only' || !clientAllowClipboard) return;
    if (isTypingElement(document.activeElement)) return;
    if (pendingPasteFallbackTimer) {
      clearTimeout(pendingPasteFallbackTimer);
      pendingPasteFallbackTimer = null;
    }
    e.preventDefault();

    const clipItems = e.clipboardData && e.clipboardData.items ? Array.from(e.clipboardData.items) : [];
    const imgItem = clipItems.find(it => it.type && it.type.startsWith('image/'));
    if (imgItem) {
      const file = imgItem.getAsFile();
      if (file && file.size <= 3 * 1024 * 1024) {
        const reader = new FileReader();
        reader.onload = () => {
          const dataUrl = typeof reader.result === 'string' ? reader.result : '';
          if (hiddenPasteSink) hiddenPasteSink.value = '';
          if (remoteCanvas) {
            try { remoteCanvas.focus({ preventScroll: true }); } catch (_) {}
          }
          if (!dataUrl || (dataUrl === lastRemoteClipboardImage && remoteClipboardChangedAt > 0)) {
            if (clientWs && clientWs.readyState === WebSocket.OPEN) {
              clientWs.send(JSON.stringify({ type: 'shortcut', action: 'paste' }));
            }
            return;
          }
          remoteClipboardFormat = 'image';
          remoteClipboardChangedAt = 0;
          lastRemoteClipboardImage = dataUrl;
          if (clientWs && clientWs.readyState === WebSocket.OPEN) {
            clientWs.send(JSON.stringify({ type: 'clipboard_set_image', dataUrl, paste: true }));
          }
        };
        reader.readAsDataURL(file);
        return;
      }
    }

    const text = e.clipboardData ? e.clipboardData.getData('text/plain') : '';
    if (hiddenPasteSink) hiddenPasteSink.value = '';
    if (remoteCanvas) {
      try { remoteCanvas.focus({ preventScroll: true }); } catch (_) {}
    }
    dispatchRemotePastePayload(text);
  });

  window.addEventListener('focus', () => {
    if (!isConnected || activeProfile === 'view_only' || !clientAllowClipboard) return;
    if (!clientWs || clientWs.readyState !== WebSocket.OPEN) return;
    if (!navigator.permissions || !navigator.clipboard || typeof navigator.clipboard.readText !== 'function') return;
    navigator.permissions.query({ name: 'clipboard-read' }).then((status) => {
      if (status && status.state === 'granted') {
        navigator.clipboard.readText().then((txt) => {
          if (txt && txt !== lastLocalClipboardKnown && txt !== lastRemoteClipboardText && isConnected && clientWs && clientWs.readyState === WebSocket.OPEN) {
            lastLocalClipboardKnown = txt;
            remoteClipboardChangedAt = 0;
            clientWs.send(JSON.stringify({ type: 'clipboard_set', text: txt, paste: false }));
          }
        }).catch(() => {});
      }
    }).catch(() => {});
  });

  // =============================================================
  // 7. Security Modal (Create/Change Password & Regenerate PIN)
  // =============================================================
  const toggleAutostart = document.getElementById('toggleAutostart');
  const autostartStatusBadge = document.getElementById('autostartStatusBadge');
  const secPasswordTitle = document.getElementById('secPasswordTitle');
  const btnRemovePassword = document.getElementById('btnRemovePassword');
  const btnInstallAnyPC = document.getElementById('btnInstallAnyPC');
  const lblInstallAnyPC = document.getElementById('lblInstallAnyPC');

  function updateHostSecurityBadges(hasPassword) {
    const accessSecurityVal = document.getElementById('accessSecurityVal');
    const unattendedAccessVal = document.getElementById('unattendedAccessVal');
    if (hasPassword) {
      if (accessSecurityVal) {
        accessSecurityVal.textContent = '🛡️ Clave o Confirm.';
        accessSecurityVal.title = 'Confirmación en pantalla o Clave Privada';
      }
      if (unattendedAccessVal) {
        unattendedAccessVal.textContent = '🟢 Clave activa';
        unattendedAccessVal.title = 'Acceso no presencial activado con Clave Privada';
        unattendedAccessVal.className = 'meta-val text-green';
      }
      if (btnOpenKeyModalCard) {
        btnOpenKeyModalCard.title = 'Cambiar o quitar clave fija de acceso no presencial';
      }
    } else {
      if (accessSecurityVal) {
        accessSecurityVal.textContent = '🛡️ Confirmación';
        accessSecurityVal.title = 'Requiere confirmación en pantalla';
      }
      if (unattendedAccessVal) {
        unattendedAccessVal.textContent = '⚪ Sin clave';
        unattendedAccessVal.title = 'Acceso no presencial desactivado';
        unattendedAccessVal.className = 'meta-val text-muted';
      }
      if (btnOpenKeyModalCard) {
        btnOpenKeyModalCard.title = 'Configurar clave fija de acceso no presencial';
      }
    }
  }

  function syncSecurityModalUI() {
    const hasPwd = Boolean(hostInfo && hostInfo.hasMasterPassword);
    const currentKeyGroup = document.getElementById('secCurrentKeyGroup') || (secCurrentKey ? secCurrentKey.closest('.form-group') : null);
    if (currentKeyGroup) {
      if (hasPwd) {
        currentKeyGroup.classList.remove('hidden');
      } else {
        currentKeyGroup.classList.add('hidden');
      }
    }
    if (secPasswordTitle) {
      secPasswordTitle.textContent = hasPwd ? 'Cambiar Contraseña de Acceso No Presencial' : 'Crear Contraseña de Acceso No Presencial';
    }
    if (btnSaveNewPassword) {
      btnSaveNewPassword.textContent = hasPwd ? 'Guardar Nueva Contraseña' : 'Activar Contraseña';
    }
    if (btnRemovePassword) {
      if (hasPwd) {
        btnRemovePassword.classList.remove('hidden');
      } else {
        btnRemovePassword.classList.add('hidden');
      }
    }
    if (tempPinDisplay && hostInfo && hostInfo.temporaryPin) {
      tempPinDisplay.textContent = hostInfo.temporaryPin;
    }
  }

  function updateAutostartBadge(enabled) {
    const platName = hostInfo && hostInfo.platform === 'darwin'
      ? 'macOS'
      : (hostInfo && hostInfo.platform === 'linux' ? 'Linux' : 'Windows');
    const platformLbl = document.getElementById('autostartPlatformLabel');
    if (platformLbl) {
      platformLbl.textContent = '2do plano';
      platformLbl.title = `Inicio automático en segundo plano (${platName})`;
    }

    const autostartCardVal = document.getElementById('autostartCardVal');
    if (autostartCardVal) {
      if (enabled) {
        autostartCardVal.textContent = '🟢 Al iniciar PC';
        autostartCardVal.title = `Activo en 2do plano al encender ${platName}`;
        autostartCardVal.className = 'meta-val text-green';
      } else {
        autostartCardVal.textContent = '⚪ Manual';
        autostartCardVal.title = 'Inicio manual (usa Menú ☰ → Instalar en 2do Plano)';
        autostartCardVal.className = 'meta-val text-muted';
      }
    }
    if (lblInstallAnyPC && isHostMachine) {
      lblInstallAnyPC.textContent = enabled ? '✅ Activo en 2do Plano' : '⚡ Instalar AnyPC';
    }
    if (toggleAutostart) {
      toggleAutostart.checked = Boolean(enabled);
    }
    if (!autostartStatusBadge) return;
    if (enabled) {
      autostartStatusBadge.textContent = `🟢 Estado: Activo (AnyPC iniciará en segundo plano al encender ${platName})`;
      autostartStatusBadge.classList.add('active');
      autostartStatusBadge.style.color = '#34d399';
    } else {
      autostartStatusBadge.textContent = '⚪ Estado: Desactivado (Inicio manual únicamente)';
      autostartStatusBadge.classList.remove('active');
      autostartStatusBadge.style.color = '#94a3b8';
    }
  }

  async function loadAutostartState() {
    try {
      const res = await localApiFetch('/api/settings/autostart');
      const data = await res.json();
      if (toggleAutostart) toggleAutostart.checked = Boolean(data.enabled);
      updateAutostartBadge(Boolean(data.enabled));
    } catch (e) {}
  }

  if (toggleAutostart) {
    toggleAutostart.addEventListener('change', async () => {
      try {
        const res = await localApiFetch('/api/settings/autostart', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ enabled: toggleAutostart.checked })
        });
        const data = await res.json();
        updateAutostartBadge(Boolean(data.enabled));
      } catch (e) {
        showNoticeModal('Aviso de Configuración', 'No se pudo actualizar el estado de inicio automático.', '⚠️');
      }
    });
  }

  // Install AnyPC Button (Desktop & Start Menu Shortcut + Autostart like AnyDesk)
  if (btnInstallAnyPC) {
    btnInstallAnyPC.addEventListener('click', async () => {
      if (!isHostMachine) {
        const useCloudExe = window.location.hostname.includes('vercel.app') || window.location.pathname.startsWith('/app');
        window.location.href = useCloudExe ? '/downloads/AnyPC.exe?v=4.0.0' : '/AnyPC.exe';
        return;
      }
      try {
        if (lblInstallAnyPC) lblInstallAnyPC.textContent = 'Instalando...';
        const res = await localApiFetch('/api/settings/install', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({})
        });
        const data = await res.json();
        if (res.ok && data.success) {
          if (hostInfo) hostInfo.autostart = true;
          updateAutostartBadge(true);
          if (lblInstallAnyPC) lblInstallAnyPC.textContent = '✅ ¡Instalado en 2do Plano!';
          setTimeout(() => {
            if (lblInstallAnyPC) lblInstallAnyPC.textContent = '✅ Activo en 2do Plano';
          }, 4000);
          if (hostInfo && !hostInfo.hasMasterPassword) {
            openSecModal();
            secSuccessMsg.textContent = '✅ ¡AnyPC quedó configurado en 2do plano al encender la PC! Ahora crea tu Contraseña de Acceso No Presencial abajo para conectarte sin necesidad de aceptar en pantalla.';
            secSuccessMsg.classList.remove('hidden');
          }
        } else {
          if (lblInstallAnyPC) lblInstallAnyPC.textContent = '⚡ Instalar AnyPC';
          showNoticeModal('Instalación', data.error || 'No se pudo completar la instalación.', '⚠️');
        }
      } catch (e) {
        if (lblInstallAnyPC) lblInstallAnyPC.textContent = '⚡ Instalar AnyPC';
      }
    });
  }

  let secAutoCloseTimer = null;

  function setSecFeedback(isError, msg) {
    if (secErrorMsg) secErrorMsg.classList.add('hidden');
    if (secSuccessMsg) secSuccessMsg.classList.add('hidden');
    const targetEl = isError ? secErrorMsg : secSuccessMsg;
    if (!targetEl) return;
    targetEl.textContent = msg;
    targetEl.classList.remove('hidden');
    try { targetEl.scrollIntoView({ block: 'nearest', behavior: 'smooth' }); } catch (_) {}
  }

  const closeSecModal = () => {
    if (secAutoCloseTimer) {
      clearTimeout(secAutoCloseTimer);
      secAutoCloseTimer = null;
    }
    if (securityModal) securityModal.classList.add('hidden');
  };

  const serviceModeBadge = document.getElementById('serviceModeBadge');
  const btnCleanupOldVersions = document.getElementById('btnCleanupOldVersions');
  const chkPurgeConfigOnUninstall = document.getElementById('chkPurgeConfigOnUninstall');
  const btnUninstallAnyPC = document.getElementById('btnUninstallAnyPC');
  const maintenanceMsg = document.getElementById('maintenanceMsg');

  // Corporate Relay 443 UI Controls
  const relayStatusBadge = document.getElementById('relayStatusBadge');
  const secRelayUrl = document.getElementById('secRelayUrl');
  const secRelayKey = document.getElementById('secRelayKey');
  const chkDisableCloudflared = document.getElementById('chkDisableCloudflared');
  const relayFeedbackMsg = document.getElementById('relayFeedbackMsg');
  const btnSaveRelayConfig = document.getElementById('btnSaveRelayConfig');

  function updateRelayStatusBadge() {
    if (!relayStatusBadge) return;
    if (hostInfo && hostInfo.relayConnected) {
      relayStatusBadge.textContent = `🟢 Conectado a Relay 443: ${hostInfo.relayUrl}`;
      relayStatusBadge.style.color = '#34d399';
    } else if (hostInfo && hostInfo.relayUrl) {
      relayStatusBadge.textContent = hostInfo.relayError
        ? `🟡 Relay configurado (${hostInfo.relayError})`
        : `🟡 Conectando a Relay 443 (${hostInfo.relayUrl})...`;
      relayStatusBadge.style.color = '#fbbf24';
    } else {
      relayStatusBadge.textContent = '⚪ Sin Relay 443 configurado (usando túnel estándar / LAN)';
      relayStatusBadge.style.color = '#94a3b8';
    }
  }

  function syncRelayModalFields() {
    updateRelayStatusBadge();
    if (secRelayUrl) secRelayUrl.value = (hostInfo && hostInfo.relayUrl) ? hostInfo.relayUrl : getConfiguredRelayUrl();
    if (secRelayKey) {
      secRelayKey.value = '';
      secRelayKey.placeholder = (hostInfo && hostInfo.relayHasKey)
        ? '•••••••• (Clave guardada — deja vacío para mantener)'
        : 'Dejar vacío si el relay no exige clave';
    }
    if (chkDisableCloudflared) chkDisableCloudflared.checked = Boolean(hostInfo && hostInfo.disableCloudflared);
    if (relayFeedbackMsg) relayFeedbackMsg.classList.add('hidden');
  }

  if (btnSaveRelayConfig) {
    btnSaveRelayConfig.addEventListener('click', async () => {
      const nextUrl = secRelayUrl ? secRelayUrl.value.trim() : '';
      const typedKey = secRelayKey ? secRelayKey.value.trim() : '';
      const disableCf = Boolean(chkDisableCloudflared && chkDisableCloudflared.checked);

      if (relayFeedbackMsg) relayFeedbackMsg.classList.add('hidden');
      btnSaveRelayConfig.disabled = true;
      btnSaveRelayConfig.textContent = '⏳ Guardando...';
      try {
        try {
          if (nextUrl) localStorage.setItem('anypc_relay_url', nextUrl);
          else localStorage.removeItem('anypc_relay_url');
        } catch (_) {}

        const res = await localApiFetch('/api/settings/network', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            relayUrl: nextUrl,
            relayKey: typedKey === '' && hostInfo && hostInfo.relayHasKey ? '__UNCHANGED__' : typedKey,
            disableCloudflared: disableCf
          })
        });
        const data = await res.json();
        if (res.ok && data.success) {
          if (hostInfo) {
            hostInfo.relayUrl = data.relayUrl || '';
            hostInfo.relayHasKey = Boolean(data.relayHasKey);
            hostInfo.relayConnected = Boolean(data.relayConnected);
            hostInfo.disableCloudflared = Boolean(data.disableCloudflared);
          }
          updateRelayStatusBadge();
          updateGlobalStatusBanner();
          if (relayFeedbackMsg) {
            relayFeedbackMsg.className = 'auth-success-msg';
            relayFeedbackMsg.textContent = '✅ ' + (data.message || 'Configuración de Relay 443 guardada.');
            relayFeedbackMsg.classList.remove('hidden');
          }
          setTimeout(fetchHostInfo, 1800);
        } else if (relayFeedbackMsg) {
          relayFeedbackMsg.className = 'auth-error-msg';
          relayFeedbackMsg.textContent = '⚠️ ' + (data.error || 'No se pudo guardar la configuración.');
          relayFeedbackMsg.classList.remove('hidden');
        }
      } catch (e) {
        if (relayFeedbackMsg) {
          relayFeedbackMsg.className = 'auth-error-msg';
          relayFeedbackMsg.textContent = 'Error de conexión con el servidor local.';
          relayFeedbackMsg.classList.remove('hidden');
        }
      } finally {
        btnSaveRelayConfig.disabled = false;
        btnSaveRelayConfig.textContent = '💾 Guardar Configuración Relay 443';
      }
    });
  }

  function updateServiceModeBadge() {
    if (!serviceModeBadge) return;
    if (hostInfo && hostInfo.serviceRunning) {
      serviceModeBadge.textContent = '🟢 Servicio Windows Activo (Pantalla de Bloqueo y Pre-Login habilitados)';
      serviceModeBadge.style.color = '#34d399';
    } else if (hostInfo && hostInfo.serviceInstalled) {
      serviceModeBadge.textContent = '🟡 Servicio Windows Instalado (Inactivo en este momento)';
      serviceModeBadge.style.color = '#fbbf24';
    } else {
      serviceModeBadge.textContent = '⚪ Modo Portable (Solo activo tras iniciar sesión)';
      serviceModeBadge.style.color = '#94a3b8';
    }
  }

  function showMaintenanceFeedback(isError, msg) {
    if (!maintenanceMsg) return;
    maintenanceMsg.className = isError ? 'auth-error-msg' : 'auth-success-msg';
    maintenanceMsg.textContent = msg;
    maintenanceMsg.classList.remove('hidden');
  }

  if (btnCleanupOldVersions) {
    btnCleanupOldVersions.addEventListener('click', async () => {
      btnCleanupOldVersions.disabled = true;
      btnCleanupOldVersions.textContent = '⏳ Limpiando versiones anteriores...';
      try {
        const res = await localApiFetch('/api/settings/cleanup-old', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' });
        const data = await res.json();
        showMaintenanceFeedback(!res.ok, (res.ok ? '✅ ' : '⚠️ ') + (data.message || data.error || 'Limpieza completada.'));
        fetchHostInfo();
      } catch {
        showMaintenanceFeedback(true, 'Error de conexión con el servidor local.');
      } finally {
        btnCleanupOldVersions.disabled = false;
        btnCleanupOldVersions.textContent = '🧹 Limpiar Versiones Anteriores';
      }
    });
  }

  if (btnUninstallAnyPC) {
    btnUninstallAnyPC.addEventListener('click', async () => {
      const purgeConfig = Boolean(chkPurgeConfigOnUninstall && chkPurgeConfigOnUninstall.checked);
      btnUninstallAnyPC.disabled = true;
      btnUninstallAnyPC.textContent = '⏳ Desinstalando...';
      try {
        const res = await localApiFetch('/api/settings/uninstall', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ purgeConfig })
        });
        const data = await res.json();
        if (res.ok) {
          if (hostInfo) hostInfo.autostart = Boolean(data.autostart);
          updateAutostartBadge(Boolean(data.autostart));
          showMaintenanceFeedback(false, '✅ ' + (data.message || 'AnyPC desinstalado limpiamente.'));
        } else {
          showMaintenanceFeedback(true, '⚠️ ' + (data.error || 'No se pudo completar la desinstalación.'));
        }
      } catch {
        showMaintenanceFeedback(true, 'Error de conexión con el servidor local.');
      } finally {
        btnUninstallAnyPC.disabled = false;
        btnUninstallAnyPC.textContent = '🗑️ Desinstalar AnyPC';
      }
    });
  }

  const openSecModal = () => {
    if (secAutoCloseTimer) {
      clearTimeout(secAutoCloseTimer);
      secAutoCloseTimer = null;
    }
    syncSecurityModalUI();
    updateServiceModeBadge();
    syncRelayModalFields();
    if (maintenanceMsg) maintenanceMsg.classList.add('hidden');
    securityModal.classList.remove('hidden');
    if (secErrorMsg) secErrorMsg.classList.add('hidden');
    if (secSuccessMsg) secSuccessMsg.classList.add('hidden');
    if (secCurrentKey) secCurrentKey.value = '';
    if (secNewPassword) secNewPassword.value = '';
    loadAutostartState();
    setTimeout(() => {
      if (hostInfo && hostInfo.hasMasterPassword) {
        if (secCurrentKey) secCurrentKey.focus();
      } else if (secNewPassword) {
        secNewPassword.focus();
      }
    }, 50);
  };

  if (btnNavKeySettings) btnNavKeySettings.addEventListener('click', openSecModal);
  if (btnOpenKeyModalCard) btnOpenKeyModalCard.addEventListener('click', openSecModal);

  if (btnCloseSecurityModal) {
    btnCloseSecurityModal.addEventListener('click', closeSecModal);
  }
  if (securityModal) {
    securityModal.addEventListener('click', (e) => {
      if (e.target === securityModal) closeSecModal();
    });
  }

  async function submitNewPassword() {
    if (!btnSaveNewPassword || btnSaveNewPassword.disabled) return;
    if (secAutoCloseTimer) {
      clearTimeout(secAutoCloseTimer);
      secAutoCloseTimer = null;
    }
    if (secErrorMsg) secErrorMsg.classList.add('hidden');
    if (secSuccessMsg) secSuccessMsg.classList.add('hidden');

    const hasExisting = Boolean(hostInfo && hostInfo.hasMasterPassword);
    const currentKey = secCurrentKey ? secCurrentKey.value.trim() : '';
    const newPassword = secNewPassword ? secNewPassword.value.trim() : '';

    if (hasExisting && !currentKey) {
      setSecFeedback(true, 'Por favor ingresa tu clave o PIN actual.');
      if (secCurrentKey) secCurrentKey.focus();
      return;
    }

    if (!newPassword || newPassword.length < 6) {
      setSecFeedback(true, 'La nueva contraseña debe tener al menos 6 caracteres.');
      if (secNewPassword) secNewPassword.focus();
      return;
    }

    const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
    const reqTimer = controller ? setTimeout(() => controller.abort(), 12000) : null;
    btnSaveNewPassword.disabled = true;
    btnSaveNewPassword.textContent = '⏳ Activando...';

    try {
      const res = await localApiFetch('/api/settings/password', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ currentKey, newPassword }),
        signal: controller ? controller.signal : undefined
      });
      const rawText = await res.text();
      let data = {};
      try {
        data = rawText ? JSON.parse(rawText) : {};
      } catch (_) {}

      if (res.ok && (data.success === undefined || data.success)) {
        hostInfo = hostInfo || {};
        hostInfo.hasMasterPassword = true;
        hostInfo.autostart = data.autostart !== undefined ? Boolean(data.autostart) : Boolean(hostInfo.autostart);
        updateHostSecurityBadges(true);
        updateAutostartBadge(hostInfo.autostart);
        syncSecurityModalUI();
        setSecFeedback(false, '✅ ' + (data.message || 'Contraseña de acceso no presencial activada correctamente.'));
        if (secCurrentKey) secCurrentKey.value = '';
        if (secNewPassword) secNewPassword.value = '';
        fetchHostInfo();
        secAutoCloseTimer = setTimeout(() => closeSecModal(), 2000);
      } else {
        syncSecurityModalUI();
        setSecFeedback(true, data.error || `Error del servidor (HTTP ${res.status}).`);
      }
    } catch (err) {
      syncSecurityModalUI();
      const isAbort = err && err.name === 'AbortError';
      setSecFeedback(true, isAbort
        ? 'Tiempo de espera agotado al guardar la contraseña. Revisa que AnyPC siga abierto.'
        : 'Error de conexión con el servidor local.');
    } finally {
      if (reqTimer) clearTimeout(reqTimer);
      btnSaveNewPassword.disabled = false;
      syncSecurityModalUI();
    }
  }

  if (btnSaveNewPassword) {
    btnSaveNewPassword.addEventListener('click', submitNewPassword);
  }
  [secCurrentKey, secNewPassword].forEach((inputEl) => {
    if (!inputEl) return;
    inputEl.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        submitNewPassword();
      } else if (e.key === 'Escape') {
        e.preventDefault();
        closeSecModal();
      }
    });
  });

  if (btnRemovePassword) {
    btnRemovePassword.addEventListener('click', async () => {
      secErrorMsg.classList.add('hidden');
      secSuccessMsg.classList.add('hidden');
      const currentKey = secCurrentKey.value.trim();

      try {
        const res = await localApiFetch('/api/settings/remove-password', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ currentKey })
        });
        const data = await res.json();
        if (res.ok) {
          if (hostInfo) hostInfo.hasMasterPassword = false;
          updateHostSecurityBadges(false);
          syncSecurityModalUI();
          secSuccessMsg.textContent = '✅ Clave desactivada. Ahora solo se permite acceso con confirmación en pantalla.';
          secSuccessMsg.classList.remove('hidden');
        } else {
          secErrorMsg.textContent = data.error || 'No se pudo quitar la contraseña.';
          secErrorMsg.classList.remove('hidden');
        }
      } catch {
        secErrorMsg.textContent = 'Error de conexión con el servidor.';
        secErrorMsg.classList.remove('hidden');
      }
    });
  }

  btnRegeneratePin.addEventListener('click', async () => {
    secErrorMsg.classList.add('hidden');
    secSuccessMsg.classList.add('hidden');
    const currentKey = secCurrentKey.value.trim();

    try {
      const res = await localApiFetch('/api/settings/regenerate-pin', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ currentKey })
      });
      const data = await res.json();
      if (res.ok) {
        if (hostInfo) hostInfo.temporaryPin = data.newPin;
        tempPinDisplay.textContent = data.newPin;
        if (thisDeskPinVal) thisDeskPinVal.textContent = data.newPin;
        secSuccessMsg.textContent = '✅ Nuevo PIN de soporte generado: ' + data.newPin;
        secSuccessMsg.classList.remove('hidden');
      } else {
        secErrorMsg.textContent = data.error || 'Error al regenerar PIN.';
        secErrorMsg.classList.remove('hidden');
      }
    } catch {
      secErrorMsg.textContent = 'Error de conexión.';
      secErrorMsg.classList.remove('hidden');
    }
  });

  // =============================================================
  // 8. Toolbar Controls & Menus
  // =============================================================
  // Draggable Floating Toolbar via "..." Handle (Double-click resets to top center)
  const toolbarDragHandle = floatingToolbar ? floatingToolbar.querySelector('.toolbar-drag-handle') : null;
  if (floatingToolbar && toolbarDragHandle) {
    let draggingToolbar = false;
    let dragOffsetX = 0;
    let dragOffsetY = 0;

    toolbarDragHandle.addEventListener('pointerdown', (e) => {
      if (e.button !== 0) return;
      e.preventDefault();
      const rect = floatingToolbar.getBoundingClientRect();
      draggingToolbar = true;
      dragOffsetX = e.clientX - rect.left;
      dragOffsetY = e.clientY - rect.top;
      floatingToolbar.style.left = `${rect.left}px`;
      floatingToolbar.style.top = `${rect.top}px`;
      floatingToolbar.classList.add('toolbar-dragged', 'is-dragging');
      if (toolbarDragHandle.setPointerCapture) {
        try { toolbarDragHandle.setPointerCapture(e.pointerId); } catch (_) {}
      }
    });

    toolbarDragHandle.addEventListener('pointermove', (e) => {
      if (!draggingToolbar) return;
      const rect = floatingToolbar.getBoundingClientRect();
      const maxX = Math.max(8, window.innerWidth - rect.width - 8);
      const maxY = Math.max(8, window.innerHeight - rect.height - 8);
      const nextX = Math.max(8, Math.min(maxX, e.clientX - dragOffsetX));
      const nextY = Math.max(8, Math.min(maxY, e.clientY - dragOffsetY));
      floatingToolbar.style.left = `${nextX}px`;
      floatingToolbar.style.top = `${nextY}px`;
    });

    const stopToolbarDrag = () => {
      if (!draggingToolbar) return;
      draggingToolbar = false;
      floatingToolbar.classList.remove('is-dragging');
    };
    toolbarDragHandle.addEventListener('pointerup', stopToolbarDrag);
    toolbarDragHandle.addEventListener('pointercancel', stopToolbarDrag);
    toolbarDragHandle.addEventListener('dblclick', () => resetToolbarPosition());
  }

  btnSpecialKeys.addEventListener('click', (e) => {
    e.stopPropagation();
    const willOpen = specialKeysMenu.classList.contains('hidden');
    closeToolbarDropdowns();
    if (willOpen) {
      specialKeysMenu.classList.remove('hidden');
      btnSpecialKeys.classList.add('is-active');
    }
  });

  specialKeysMenu.addEventListener('click', (e) => e.stopPropagation());

  specialKeysMenu.querySelectorAll('.menu-item').forEach(btn => {
    btn.addEventListener('click', () => {
      const action = btn.dataset.action;
      if (clientWs && clientWs.readyState === WebSocket.OPEN) {
        clientWs.send(JSON.stringify({ type: 'shortcut', action }));
      }
      closeToolbarDropdowns();
    });
  });

  btnSettings.addEventListener('click', (e) => {
    e.stopPropagation();
    const willOpen = settingsMenu.classList.contains('hidden');
    closeToolbarDropdowns();
    if (willOpen) {
      settingsMenu.classList.remove('hidden');
      btnSettings.classList.add('is-active');
    }
  });

  settingsMenu.addEventListener('click', (e) => e.stopPropagation());

  document.addEventListener('click', () => {
    closeToolbarDropdowns();
  });

  qualitySlider.addEventListener('input', () => {
    qualityVal.textContent = `${qualitySlider.value}%`;
    if (clientWs && clientWs.readyState === WebSocket.OPEN) {
      clientWs.send(JSON.stringify({ type: 'settings', quality: qualitySlider.value }));
    }
  });

  fpsSelect.addEventListener('change', () => {
    if (clientWs && clientWs.readyState === WebSocket.OPEN) {
      clientWs.send(JSON.stringify({ type: 'settings', fps: fpsSelect.value }));
    }
  });

  fitModeSelect.addEventListener('change', () => {
    fitMode = fitModeSelect.value;
    updateCanvasLayout();
  });

  function syncFullscreenButtonState() {
    const isFs = Boolean(document.fullscreenElement || document.webkitFullscreenElement);
    document.body.classList.toggle('is-remote-fullscreen', isFs && isConnected);
    if (btnFullscreen) {
      btnFullscreen.classList.toggle('is-active', isFs);
      btnFullscreen.title = isFs ? 'Salir de pantalla completa' : 'Pantalla completa';
    }
    if (window.AnyPCRemoteTools) {
      window.AnyPCRemoteTools.onFullscreenChanged(isFs);
    }
    setTimeout(updateCanvasLayout, 60);
  }

  btnFullscreen.addEventListener('click', () => {
    const isFs = Boolean(document.fullscreenElement || document.webkitFullscreenElement);
    if (!isFs) {
      const reqFs = document.documentElement.requestFullscreen || document.documentElement.webkitRequestFullscreen;
      if (reqFs) Promise.resolve(reqFs.call(document.documentElement)).catch(() => {});
    } else {
      const exitFs = document.exitFullscreen || document.webkitExitFullscreen;
      if (exitFs) Promise.resolve(exitFs.call(document)).catch(() => {});
    }
  });

  document.addEventListener('fullscreenchange', syncFullscreenButtonState);
  document.addEventListener('webkitfullscreenchange', syncFullscreenButtonState);

  // Text Injection Modal
  btnTextModal.addEventListener('click', () => {
    closeToolbarDropdowns();
    textModal.classList.remove('hidden');
    remoteTextInput.focus();
  });

  btnCancelText.addEventListener('click', () => {
    textModal.classList.add('hidden');
    if (remoteCanvas) remoteCanvas.focus();
  });

  if (textModal) {
    textModal.addEventListener('click', (e) => {
      if (e.target === textModal) {
        textModal.classList.add('hidden');
        if (remoteCanvas) remoteCanvas.focus();
      }
    });
  }

  remoteTextInput.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      e.preventDefault();
      textModal.classList.add('hidden');
      if (remoteCanvas) remoteCanvas.focus();
    } else if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
      e.preventDefault();
      btnSendText.click();
    }
  });

  btnSendText.addEventListener('click', () => {
    const text = remoteTextInput.value;
    if (text && clientWs && clientWs.readyState === WebSocket.OPEN) {
      clientWs.send(JSON.stringify({ type: 'text', text }));
      remoteTextInput.value = '';
      textModal.classList.add('hidden');
      if (remoteCanvas) remoteCanvas.focus();
    }
  });

  if (btnModalPasteClipboard) {
    btnModalPasteClipboard.addEventListener('click', async () => {
      let clipText = '';
      if (navigator.clipboard && typeof navigator.clipboard.readText === 'function') {
        try { clipText = await navigator.clipboard.readText(); } catch (_) {}
      }
      if (!clipText && remoteTextInput) clipText = remoteTextInput.value;
      if (clipText && clientWs && clientWs.readyState === WebSocket.OPEN) {
        lastLocalClipboardKnown = clipText;
        remoteClipboardChangedAt = 0;
        clientWs.send(JSON.stringify({ type: 'clipboard_set', text: clipText, paste: true }));
        if (remoteTextInput) remoteTextInput.value = '';
        textModal.classList.add('hidden');
        if (remoteCanvas) remoteCanvas.focus();
      } else {
        showClipboardToast('Pega el texto en el cuadro o copia algo primero', false);
      }
    });
  }

  if (btnModalPullClipboard) {
    btnModalPullClipboard.addEventListener('click', () => {
      if (clientWs && clientWs.readyState === WebSocket.OPEN) {
        clientWs.send(JSON.stringify({ type: 'clipboard_get' }));
      }
    });
  }

  // =============================================================
  // CUSTOM NOTICE MODAL, THEME SWITCHER, LIVE PERMISSIONS & CHAT/FILES
  // =============================================================
  const customNoticeModal = document.getElementById('customNoticeModal');
  const noticeModalIcon = document.getElementById('noticeModalIcon');
  const noticeModalTitle = document.getElementById('noticeModalTitle');
  const noticeModalMessage = document.getElementById('noticeModalMessage');
  const btnCloseNoticeModal = document.getElementById('btnCloseNoticeModal');

  function showNoticeModal(title, message, icon = '🔌') {
    if (!customNoticeModal) return;
    if (noticeModalIcon) noticeModalIcon.textContent = icon;
    if (noticeModalTitle) noticeModalTitle.textContent = title || 'Aviso de AnyPC';
    if (noticeModalMessage) noticeModalMessage.textContent = message || '';
    customNoticeModal.classList.remove('hidden');
  }

  if (btnCloseNoticeModal) {
    btnCloseNoticeModal.addEventListener('click', () => {
      customNoticeModal.classList.add('hidden');
    });
  }

  // Visual Style / Theme Switcher (RustDesk Claro / Aurora Oscuro / Obsidian)
  const btnThemeSwitcher = document.getElementById('btnThemeSwitcher');
  const lblThemeSwitcher = document.getElementById('lblThemeSwitcher');
  const THEMES = [
    { cls: 'theme-rustdesk', label: '☀️ Claro' },
    { cls: 'theme-aurora', label: '🌌 Aurora' },
    { cls: 'theme-dark', label: '🌑 Obsidian' }
  ];

  function applyThemeClass(cls) {
    document.body.classList.remove('theme-rustdesk', 'theme-aurora', 'theme-light', 'theme-dark');
    const normalized = cls === 'theme-light' ? 'theme-rustdesk' : cls;
    const match = THEMES.find(t => t.cls === normalized) || THEMES[0];
    document.body.classList.add(match.cls);
    if (lblThemeSwitcher) lblThemeSwitcher.textContent = match.label;
    localStorage.setItem('anypc_visual_theme_v2', match.cls);
  }

  const savedTheme = localStorage.getItem('anypc_visual_theme_v2') || 'theme-rustdesk';
  applyThemeClass(savedTheme);

  if (btnThemeSwitcher) {
    btnThemeSwitcher.addEventListener('click', () => {
      const cur = localStorage.getItem('anypc_visual_theme_v2') || 'theme-rustdesk';
      const idx = THEMES.findIndex(t => t.cls === cur);
      const next = THEMES[(idx + 1) % THEMES.length];
      applyThemeClass(next.cls);
    });
  }

  // RustDesk-style Top Menu (☰), Split Connect Menu (▾), Address Book & Footer Relay Link
  const btnTopMoreMenu = document.getElementById('btnTopMoreMenu');
  const topMoreDropdown = document.getElementById('topMoreDropdown');
  if (btnTopMoreMenu && topMoreDropdown) {
    btnTopMoreMenu.addEventListener('click', (e) => {
      e.stopPropagation();
      topMoreDropdown.classList.toggle('hidden');
    });
    document.addEventListener('click', (e) => {
      if (!topMoreDropdown.contains(e.target) && e.target !== btnTopMoreMenu) {
        topMoreDropdown.classList.add('hidden');
      }
    });
  }

  const btnQuickRegenPin = document.getElementById('btnQuickRegenPin');
  if (btnQuickRegenPin) {
    btnQuickRegenPin.addEventListener('click', () => {
      if (btnRegeneratePin) btnRegeneratePin.click();
    });
  }

  const btnConnectModeToggle = document.getElementById('btnConnectModeToggle');
  const connectModeDropdown = document.getElementById('connectModeDropdown');
  if (btnConnectModeToggle && connectModeDropdown) {
    btnConnectModeToggle.addEventListener('click', (e) => {
      e.stopPropagation();
      connectModeDropdown.classList.toggle('hidden');
    });
    document.addEventListener('click', (e) => {
      if (!connectModeDropdown.contains(e.target) && e.target !== btnConnectModeToggle) {
        connectModeDropdown.classList.add('hidden');
      }
    });
    connectModeDropdown.querySelectorAll('.rd-cm-item').forEach((btn) => {
      btn.addEventListener('click', () => {
        const mode = btn.getAttribute('data-cmode');
        connectModeDropdown.classList.add('hidden');
        const fullRadio = document.querySelector('input[name="permProfile"][value="full"]');
        const viewRadio = document.querySelector('input[name="permProfile"][value="view_only"]');
        if (mode === 'view') {
          if (viewRadio) viewRadio.checked = true;
          if (window.AnyPCRemoteTools) window.AnyPCRemoteTools.setPendingAutoTool(null);
        } else {
          if (fullRadio) fullRadio.checked = true;
          if (window.AnyPCRemoteTools) {
            window.AnyPCRemoteTools.setPendingAutoTool(mode === 'files' ? 'files' : (mode === 'terminal' ? 'terminal' : null));
          }
        }
        if (btnConnect) btnConnect.click();
      });
    });
  }

  const btnToggleAddressBook = document.getElementById('btnToggleAddressBook');
  const addressBookDrawer = document.getElementById('addressBookDrawer');
  if (btnToggleAddressBook && addressBookDrawer) {
    btnToggleAddressBook.addEventListener('click', () => {
      addressBookDrawer.classList.toggle('hidden');
      btnToggleAddressBook.classList.toggle('active', !addressBookDrawer.classList.contains('hidden'));
    });
  }

  const btnToggleGridList = document.getElementById('btnToggleGridList');
  if (btnToggleGridList) {
    btnToggleGridList.addEventListener('click', () => {
      const g = document.getElementById('recentCardsGrid');
      if (!g) return;
      const isList = g.classList.toggle('list-mode');
      btnToggleGridList.textContent = isList ? '☰' : '⊞';
    });
  }

  const btnStatusConfigureRelay = document.getElementById('btnStatusConfigureRelay');
  if (btnStatusConfigureRelay) {
    btnStatusConfigureRelay.addEventListener('click', () => {
      openSecModal();
      setTimeout(() => {
        const el = document.getElementById('secRelayUrl');
        if (el) {
          el.scrollIntoView({ behavior: 'smooth', block: 'center' });
          el.focus();
        }
      }, 120);
    });
  }

  // =============================================================
  // ANYDESK HOST SESSION PANEL (ONLY FOR HOST!) & CLIENT DRAWER
  // =============================================================
  const anydeskHostSessionModal = document.getElementById('anydeskHostSessionModal');
  const btnHostToggleSessionPanel = document.getElementById('btnHostToggleSessionPanel');
  const hswHeaderId = document.getElementById('hswHeaderId');
  const hswClientName = document.getElementById('hswClientName');
  const hswClientId = document.getElementById('hswClientId');
  const hswDurationClock = document.getElementById('hswDurationClock');
  const hswProfilePill = document.getElementById('hswProfilePill');
  const hswProfileSelect = document.getElementById('hswProfileSelect');
  const hswPermStatusHint = document.getElementById('hswPermStatusHint');
  const hswEvReqTime = document.getElementById('hswEvReqTime');
  const hswEvStartTime = document.getElementById('hswEvStartTime');
  const hswHistoryList = document.getElementById('hswHistoryList');
  const btnHswHistoryToggle = document.getElementById('btnHswHistoryToggle');
  const tabHswChat = document.getElementById('tabHswChat');
  const tabHswTransfer = document.getElementById('tabHswTransfer');
  const tabHswLog = document.getElementById('tabHswLog');
  const hswChatPane = document.getElementById('hswChatPane');
  const hswTransferPane = document.getElementById('hswTransferPane');
  const hswLogPane = document.getElementById('hswLogPane');
  const hswChatStream = document.getElementById('hswChatStream');
  const hswChatMsgInput = document.getElementById('hswChatMsgInput');
  const btnHswSendChatMsg = document.getElementById('btnHswSendChatMsg');
  const btnHswSelectFile = document.getElementById('btnHswSelectFile');
  const hswFileInput = document.getElementById('hswFileInput');
  const hswFileList = document.getElementById('hswFileList');
  const btnHswFinalizar = document.getElementById('btnHswFinalizar');
  const btnHswMinimize = document.getElementById('btnHswMinimize');

  // Permission toggle buttons on Host
  const permBtnInput = document.getElementById('permBtnInput');
  const permBtnClipboard = document.getElementById('permBtnClipboard');
  const permBtnFiles = document.getElementById('permBtnFiles');
  const permBtnTerminal = document.getElementById('permBtnTerminal');
  const permBtnShortcuts = document.getElementById('permBtnShortcuts');
  const permBtnDisplay = document.getElementById('permBtnDisplay');

  let hostPermissions = {
    input: true,
    clipboard: true,
    files: true,
    terminal: true,
    shortcuts: true,
    display: true
  };

  // Client Drawer elements (Only for Client!)
  const btnClientChatDrawer = document.getElementById('btnClientChatDrawer');
  const clientChatBadge = document.getElementById('clientChatBadge');
  const clientChatDrawer = document.getElementById('clientChatDrawer');
  const btnCloseClientChat = document.getElementById('btnCloseClientChat');
  const tabCcdChat = document.getElementById('tabCcdChat');
  const tabCcdFiles = document.getElementById('tabCcdFiles');
  const ccdChatPane = document.getElementById('ccdChatPane');
  const ccdFilesPane = document.getElementById('ccdFilesPane');
  const ccdChatStream = document.getElementById('ccdChatStream');
  const ccdChatInput = document.getElementById('ccdChatInput');
  const btnCcdSendChat = document.getElementById('btnCcdSendChat');
  const btnCcdSelectFile = document.getElementById('btnCcdSelectFile');
  const ccdFileInput = document.getElementById('ccdFileInput');
  const ccdFileList = document.getElementById('ccdFileList');
  const privacyPauseOverlay = document.getElementById('privacyPauseOverlay');
  let unreadClientMsgs = 0;

  let hswTimerInterval = null;
  let hswSessionStartMs = 0;

  function logHostSessionEvent(icon, text) {
    if (!hswHistoryList) return;
    const row = document.createElement('div');
    row.className = 'hsw-ev-entry';
    const stamp = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
    row.innerHTML = `<span class="hsw-ev-ico">${icon}</span><span class="hsw-ev-txt">${escapeHtml(text)}</span><span class="hsw-ev-stamp">${stamp}</span>`;
    hswHistoryList.appendChild(row);
  }

  function syncHostPermButtonsUI() {
    if (permBtnInput) permBtnInput.classList.toggle('active', hostPermissions.input);
    if (permBtnClipboard) permBtnClipboard.classList.toggle('active', hostPermissions.clipboard);
    if (permBtnFiles) permBtnFiles.classList.toggle('active', hostPermissions.files);
    if (permBtnTerminal) permBtnTerminal.classList.toggle('active', hostPermissions.terminal);
    if (permBtnShortcuts) permBtnShortcuts.classList.toggle('active', hostPermissions.shortcuts);
    if (permBtnDisplay) permBtnDisplay.classList.toggle('active', hostPermissions.display);

    const isViewOnly = !hostPermissions.input;
    if (hswProfileSelect) hswProfileSelect.value = isViewOnly ? 'view_only' : 'full';
    if (hswProfilePill) hswProfilePill.textContent = isViewOnly ? 'Solo Ver' : 'Control Total';

    if (hswPermStatusHint) {
      if (!hostPermissions.display) {
        hswPermStatusHint.textContent = '🔒 Pantalla en pausa por privacidad';
        hswPermStatusHint.style.color = '#f59e0b';
      } else if (isViewOnly) {
        hswPermStatusHint.textContent = '👁️ Modo Solo Lectura (Ratón/Teclado bloqueados)';
        hswPermStatusHint.style.color = '#38bdf8';
      } else {
        const activeCount = Object.values(hostPermissions).filter(Boolean).length;
        hswPermStatusHint.textContent = `✔ ${activeCount}/6 permisos habilitados`;
        hswPermStatusHint.style.color = '#34d399';
      }
    }
  }

  function pushHostPermissionsToServer(reasonText) {
    syncHostPermButtonsUI();
    if (reasonText) logHostSessionEvent('🛡️', reasonText);
    if (hostWs && hostWs.readyState === WebSocket.OPEN) {
      hostWs.send(JSON.stringify({
        type: 'update_permissions',
        profile: hostPermissions.input ? 'full' : 'view_only',
        permissions: hostPermissions
      }));
    }
  }

  if (permBtnInput) {
    permBtnInput.addEventListener('click', () => {
      hostPermissions.input = !hostPermissions.input;
      pushHostPermissionsToServer(hostPermissions.input ? 'Ratón y teclado habilitados' : 'Ratón y teclado bloqueados');
    });
  }
  if (permBtnClipboard) {
    permBtnClipboard.addEventListener('click', () => {
      hostPermissions.clipboard = !hostPermissions.clipboard;
      pushHostPermissionsToServer(hostPermissions.clipboard ? 'Portapapeles habilitado' : 'Portapapeles bloqueado');
    });
  }
  if (permBtnFiles) {
    permBtnFiles.addEventListener('click', () => {
      hostPermissions.files = !hostPermissions.files;
      pushHostPermissionsToServer(hostPermissions.files ? 'Gestor de archivos activo' : 'Gestor de archivos bloqueado');
    });
  }
  if (permBtnTerminal) {
    permBtnTerminal.addEventListener('click', () => {
      hostPermissions.terminal = !hostPermissions.terminal;
      pushHostPermissionsToServer(hostPermissions.terminal ? 'Terminal remota habilitada' : 'Terminal remota bloqueada');
    });
  }
  if (permBtnShortcuts) {
    permBtnShortcuts.addEventListener('click', () => {
      hostPermissions.shortcuts = !hostPermissions.shortcuts;
      pushHostPermissionsToServer(hostPermissions.shortcuts ? 'Atajos de Windows permitidos' : 'Atajos de Windows bloqueados');
    });
  }
  if (permBtnDisplay) {
    permBtnDisplay.addEventListener('click', () => {
      hostPermissions.display = !hostPermissions.display;
      pushHostPermissionsToServer(hostPermissions.display ? 'Transmisión de pantalla reanudada' : 'Pantalla pausada por privacidad');
    });
  }

  if (hswProfileSelect) {
    hswProfileSelect.addEventListener('change', () => {
      const full = hswProfileSelect.value === 'full';
      hostPermissions.input = full;
      hostPermissions.clipboard = full;
      hostPermissions.terminal = full;
      hostPermissions.shortcuts = full;
      pushHostPermissionsToServer(full ? 'Perfil cambiado a Control Total' : 'Perfil cambiado a Solo Ver');
    });
  }

  if (btnHswHistoryToggle && hswHistoryList) {
    btnHswHistoryToggle.addEventListener('click', () => {
      hswHistoryList.classList.toggle('hidden');
    });
  }

  // Host Segmented Tabs: Chat vs File Transfer vs Event Log
  function switchHostTab(activeTab, activePane) {
    [tabHswChat, tabHswTransfer, tabHswLog].forEach(t => {
      if (t) t.classList.toggle('active', t === activeTab);
    });
    [hswChatPane, hswTransferPane, hswLogPane].forEach(p => {
      if (p) p.classList.toggle('hidden', p !== activePane);
    });
  }
  if (tabHswChat) tabHswChat.addEventListener('click', () => switchHostTab(tabHswChat, hswChatPane));
  if (tabHswTransfer) tabHswTransfer.addEventListener('click', () => switchHostTab(tabHswTransfer, hswTransferPane));
  if (tabHswLog) tabHswLog.addEventListener('click', () => switchHostTab(tabHswLog, hswLogPane));

  // Client Drawer Tabs: Chat vs File Transfer
  if (btnClientChatDrawer && clientChatDrawer) {
    btnClientChatDrawer.addEventListener('click', () => {
      clientChatDrawer.classList.toggle('hidden');
      if (!clientChatDrawer.classList.contains('hidden')) {
        unreadClientMsgs = 0;
        if (clientChatBadge) clientChatBadge.classList.add('hidden');
      }
    });
  }
  if (btnCloseClientChat && clientChatDrawer) {
    btnCloseClientChat.addEventListener('click', () => {
      clientChatDrawer.classList.add('hidden');
    });
  }
  if (tabCcdChat && tabCcdFiles && ccdChatPane && ccdFilesPane) {
    tabCcdChat.addEventListener('click', () => {
      tabCcdChat.classList.add('active');
      tabCcdFiles.classList.remove('active');
      ccdChatPane.classList.remove('hidden');
      ccdFilesPane.classList.add('hidden');
    });
    tabCcdFiles.addEventListener('click', () => {
      tabCcdFiles.classList.add('active');
      tabCcdChat.classList.remove('active');
      ccdFilesPane.classList.remove('hidden');
      ccdChatPane.classList.add('hidden');
    });
  }

  function applyClientPermissionsUpdate(msg) {
    if (msg.profile) activeProfile = msg.profile;
    const perms = msg.permissions || {};
    clientAllowClipboard = perms.clipboard !== false;
    if (perms.input === false) activeProfile = 'view_only';
    else if (perms.input === true) activeProfile = 'full';

    if (tbProfileBadge) {
      if (perms.display === false) {
        tbProfileBadge.textContent = 'PAUSADO';
        tbProfileBadge.style.color = '#ef4444';
      } else {
        tbProfileBadge.textContent = activeProfile === 'view_only' ? 'SOLO VER' : 'CONTROL';
        tbProfileBadge.style.color = activeProfile === 'view_only' ? '#f59e0b' : '#06b6d4';
      }
    }
    if (privacyPauseOverlay) {
      if (perms.display === false) privacyPauseOverlay.classList.remove('hidden');
      else privacyPauseOverlay.classList.add('hidden');
    }
    if (btnTextModal) btnTextModal.disabled = perms.clipboard === false;
    if (btnSpecialKeys) btnSpecialKeys.disabled = perms.shortcuts === false;
    if (window.AnyPCRemoteTools) window.AnyPCRemoteTools.applyPermissions(perms);
  }

  function openAnyDeskHostSession(session) {
    // STRICT GUARD: Never open the Host Permission Panel on the Client viewer!
    if (!anydeskHostSessionModal || !isHostMachine || isConnected) return;
    const now = new Date();
    const timeStr = now.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });

    const cId = session.clientDeviceId || session.visitorId || 'ANYPC-REMOTE';
    const rawName = session.clientName || session.visitorName || 'Laptop Remota';
    const cName = rawName.replace(/\s*\(ANYPC-[0-9A-Z-]+\)\s*$/i, '').trim() || rawName;
    const cIp = session.clientIp || session.visitorIp || '';

    const isFull = session.profile !== 'view_only';
    hostPermissions = {
      input: isFull,
      clipboard: isFull,
      files: true,
      terminal: isFull,
      shortcuts: isFull,
      display: true
    };
    syncHostPermButtonsUI();

    if (hswHeaderId) hswHeaderId.textContent = cId;
    if (hswClientName) hswClientName.textContent = cName;
    if (hswClientId) hswClientId.textContent = cId;
    const hswSecBadge = document.getElementById('hswSecurityBadge');
    if (hswSecBadge) {
      if (session.e2ee) {
        const fp = session.e2eeFingerprint ? ` #${session.e2eeFingerprint}` : '';
        const via = session.transportMode === 'relay' ? ' • Relay 443' : '';
        hswSecBadge.textContent = `🔐 E2EE${fp}${via}`;
        hswSecBadge.title = 'Sesión cifrada de extremo a extremo (ECDH P-256 + AES-256-CBC + HMAC-SHA256)';
        hswSecBadge.style.color = '#34d399';
      } else {
        hswSecBadge.textContent = session.transportMode === 'relay' ? '🔒 TLS (Relay 443)' : '⚠️ Sin E2EE (LAN/Legacy)';
        hswSecBadge.title = 'Cliente sin negociación E2EE';
        hswSecBadge.style.color = '#fbbf24';
      }
    }
    if (hswEvReqTime) hswEvReqTime.textContent = timeStr;
    if (hswEvStartTime) hswEvStartTime.textContent = timeStr;

    // Start timer counter
    hswSessionStartMs = Date.now();
    if (hswTimerInterval) clearInterval(hswTimerInterval);
    hswTimerInterval = setInterval(() => {
      const elapsedSec = Math.floor((Date.now() - hswSessionStartMs) / 1000);
      const hrs = String(Math.floor(elapsedSec / 3600)).padStart(2, '0');
      const mins = String(Math.floor((elapsedSec % 3600) / 60)).padStart(2, '0');
      const secs = String(elapsedSec % 60).padStart(2, '0');
      if (hswDurationClock) hswDurationClock.textContent = `${hrs}:${mins}:${secs}`;
    }, 1000);

    anydeskHostSessionModal.classList.remove('hidden');

    // Also record into Recent Sessions as an active host session
    const visitorTunnel = session.tunnelUrl || session.publicTunnelUrl || '';
    addRecentSession({
      id: cId,
      name: cName,
      url: visitorTunnel || (cIp && cIp.includes('.') && !cIp.startsWith('127.') ? `http://${cIp}:5050` : ''),
      isOnline: true
    });
  }

  function closeAnyDeskHostSession() {
    if (hswTimerInterval) clearInterval(hswTimerInterval);
    if (anydeskHostSessionModal) anydeskHostSessionModal.classList.add('hidden');
  }

  if (btnHostToggleSessionPanel && anydeskHostSessionModal) {
    btnHostToggleSessionPanel.addEventListener('click', () => {
      if (anydeskHostSessionModal.classList.contains('hidden')) {
        anydeskHostSessionModal.classList.remove('hidden');
        anydeskHostSessionModal.classList.remove('minimized');
      } else {
        anydeskHostSessionModal.classList.toggle('minimized');
      }
    });
  }

  if (btnHswFinalizar) {
    btnHswFinalizar.addEventListener('click', () => {
      if (hostWs && hostWs.readyState === WebSocket.OPEN) {
        hostWs.send(JSON.stringify({ type: 'terminate_sessions' }));
      }
      closeAnyDeskHostSession();
      hideHostActiveBanner();
    });
  }

  if (btnHswMinimize) {
    btnHswMinimize.addEventListener('click', () => {
      if (anydeskHostSessionModal) anydeskHostSessionModal.classList.toggle('minimized');
    });
  }

  function escapeHtml(str) {
    if (!str) return '';
    return String(str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#039;');
  }

  function renderChatBubbleInto(container, msg) {
    if (!container) return;
    const emptyMsg = container.querySelector('.hsw-chat-empty');
    if (emptyMsg) emptyMsg.remove();

    const bubble = document.createElement('div');
    const isMine = msg.sender === 'Yo';
    bubble.className = `hsw-bubble ${isMine ? 'mine' : 'theirs'}`;
    bubble.innerHTML = `
      <div><strong>${escapeHtml(msg.sender)}:</strong> ${escapeHtml(msg.text)}</div>
      <span class="hsw-bubble-time">${msg.time || ''}</span>
    `;
    container.appendChild(bubble);
    container.scrollTop = container.scrollHeight;
  }

  // Real-time Chat (Separated between Host Panel and Client Drawer!)
  function appendChatMessage(msg) {
    if (isConnected) {
      // We are on the Client viewing the remote screen -> use Client Drawer ONLY!
      renderChatBubbleInto(ccdChatStream, msg);
      if (clientChatDrawer && clientChatDrawer.classList.contains('hidden') && msg.sender !== 'Yo') {
        unreadClientMsgs++;
        if (clientChatBadge) {
          clientChatBadge.textContent = String(unreadClientMsgs);
          clientChatBadge.classList.remove('hidden');
        }
      }
    } else if (isHostMachine) {
      // We are on the Host PC -> use Host Session Panel
      renderChatBubbleInto(hswChatStream, msg);
      if (anydeskHostSessionModal) {
        anydeskHostSessionModal.classList.remove('hidden');
        anydeskHostSessionModal.classList.remove('minimized');
      }
    }
  }

  function sendChatFromInput(inputEl) {
    if (!inputEl) return;
    const txt = inputEl.value.trim();
    if (!txt) return;

    const payload = {
      type: 'chat_message',
      text: txt,
      sender: isConnected ? detectDeviceName() : (hostInfo ? hostInfo.deviceName : 'Anfitrión')
    };

    if (isConnected && clientWs && clientWs.readyState === WebSocket.OPEN) {
      clientWs.send(JSON.stringify(payload));
    } else if (isHostMachine && hostWs && hostWs.readyState === WebSocket.OPEN) {
      hostWs.send(JSON.stringify(payload));
    }

    appendChatMessage({
      sender: 'Yo',
      text: txt,
      time: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
    });
    inputEl.value = '';
  }

  if (btnHswSendChatMsg) btnHswSendChatMsg.addEventListener('click', () => sendChatFromInput(hswChatMsgInput));
  if (hswChatMsgInput) {
    hswChatMsgInput.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        sendChatFromInput(hswChatMsgInput);
      }
    });
  }

  if (btnCcdSendChat) btnCcdSendChat.addEventListener('click', () => sendChatFromInput(ccdChatInput));
  if (ccdChatInput) {
    ccdChatInput.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        sendChatFromInput(ccdChatInput);
      }
    });
  }

  // Real-Time File Transfer (Host <-> Client)
  function formatFileBytes(bytes) {
    const b = Number(bytes) || 0;
    if (b < 1024) return `${b} B`;
    if (b < 1048576) return `${(b / 1024).toFixed(1)} KB`;
    return `${(b / 1048576).toFixed(2)} MB`;
  }

  function renderFileCardInto(listEl, msg) {
    if (!listEl) return;
    const empty = listEl.querySelector('.hsw-chat-empty');
    if (empty) empty.remove();

    const item = document.createElement('div');
    item.className = 'file-item-card';
    item.innerHTML = `
      <div class="file-item-meta">
        <span class="file-item-name" title="${escapeHtml(msg.fileName)}">📄 ${escapeHtml(msg.fileName)}</span>
        <span class="file-item-sub">${escapeHtml(msg.sender)} • ${formatFileBytes(msg.fileSize)} • ${msg.time || ''}</span>
      </div>
      <a class="btn-file-dl" href="${msg.dataUrl}" download="${escapeHtml(msg.fileName)}">📥 Guardar</a>
    `;
    listEl.prepend(item);
  }

  function appendFileTransfer(msg) {
    if (isConnected) {
      renderFileCardInto(ccdFileList, msg);
      if (clientChatDrawer) clientChatDrawer.classList.remove('hidden');
      if (tabCcdFiles) tabCcdFiles.click();
    } else if (isHostMachine) {
      renderFileCardInto(hswFileList, msg);
      logHostSessionEvent('📁', `Archivo: ${msg.fileName} (${formatFileBytes(msg.fileSize)})`);
      if (anydeskHostSessionModal) {
        anydeskHostSessionModal.classList.remove('hidden');
        anydeskHostSessionModal.classList.remove('minimized');
      }
      if (tabHswTransfer) tabHswTransfer.click();
    }
  }

  function handleFileSelection(fileInputEl) {
    if (!fileInputEl || !fileInputEl.files || fileInputEl.files.length === 0) return;
    const file = fileInputEl.files[0];
    if (file.size > 20 * 1024 * 1024) {
      showNoticeModal('Archivo demasiado grande', 'Por favor selecciona un archivo menor a 20 MB para transferencia directa.', '📁');
      fileInputEl.value = '';
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      const payload = {
        type: 'file_transfer',
        sender: isConnected ? detectDeviceName() : (hostInfo ? hostInfo.deviceName : 'Anfitrión'),
        fileName: file.name,
        fileSize: file.size,
        dataUrl: reader.result,
        time: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
      };
      if (isConnected && clientWs && clientWs.readyState === WebSocket.OPEN) {
        clientWs.send(JSON.stringify(payload));
      } else if (isHostMachine && hostWs && hostWs.readyState === WebSocket.OPEN) {
        hostWs.send(JSON.stringify(payload));
      }
      appendFileTransfer({ ...payload, sender: 'Yo' });
      fileInputEl.value = '';
    };
    reader.readAsDataURL(file);
  }

  if (btnHswSelectFile && hswFileInput) {
    btnHswSelectFile.addEventListener('click', () => hswFileInput.click());
    hswFileInput.addEventListener('change', () => handleFileSelection(hswFileInput));
  }
  if (btnCcdSelectFile && ccdFileInput) {
    btnCcdSelectFile.addEventListener('click', () => ccdFileInput.click());
    ccdFileInput.addEventListener('change', () => handleFileSelection(ccdFileInput));
  }

  // =============================================================
  // ANYDESK SESIONES RECIENTES GRID (FOTO 2) + DELETE OPTION
  // =============================================================
  let activeRecentTab = 'recent'; // 'recent' | 'favorites' | 'lan'
  const recentTabEls = document.querySelectorAll('.recent-tabs-nav .r-tab');
  const btnClearRecentSessions = document.getElementById('btnClearRecentSessions');
  const dismissedLanIds = new Set();

  recentTabEls.forEach((tabEl, idx) => {
    tabEl.addEventListener('click', () => {
      recentTabEls.forEach(t => t.classList.remove('active'));
      tabEl.classList.add('active');
      activeRecentTab = idx === 1 ? 'favorites' : (idx === 2 ? 'lan' : 'recent');
      renderRecentSessions();
    });
  });

  const DEMO_NAMES = new Set(['Laptop HP (Oficina)', 'PC Principal (Escritorio)', 'PC Casa (Servidor)', 'Laptop Soporte IT']);
  const DEMO_IDS = new Set(['557384111', '1487868448', '1206717715']);

  function getRecentSessions() {
    try {
      const raw = localStorage.getItem('anypc_recent_sessions_v2');
      if (raw) {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed)) {
          // Filter out legacy hardcoded demo items automatically
          return parsed.filter(item => {
            const cId = normalizeAnyPcId(item.id);
            if (DEMO_IDS.has(cId)) return false;
            if (DEMO_NAMES.has(item.name) && !item.lastSeen) return false;
            return true;
          });
        }
      }
    } catch (e) {}
    return [];
  }

  function saveRecentSessions(list) {
    try {
      localStorage.setItem('anypc_recent_sessions_v2', JSON.stringify(list));
      renderRecentSessions();
    } catch (e) {}
  }

  function removeRecentSessionById(idToRemove) {
    const targetClean = normalizeAnyPcId(idToRemove);
    dismissedLanIds.add(targetClean);
    const list = getRecentSessions().filter(item => normalizeAnyPcId(item.id) !== targetClean);
    saveRecentSessions(list);
  }

  if (btnClearRecentSessions) {
    btnClearRecentSessions.addEventListener('click', () => {
      const current = getRecentSessions();
      current.forEach(item => dismissedLanIds.add(normalizeAnyPcId(item.id)));
      saveRecentSessions([]);
    });
  }

  function getDisplayName(item) {
    if (!item) return 'PC Remota';
    if (item.alias && item.alias.trim()) return item.alias.trim();
    return item.name || 'PC Remota';
  }

  let renameTargetDeviceId = '';

  function openRenameDeviceModal(item) {
    if (!renameDeviceModal || !item) return;
    renameTargetDeviceId = item.id || '';
    if (renameDeviceSubtitle) {
      renameDeviceSubtitle.textContent = `${item.id}${item.name ? ' • Nombre real: ' + item.name : ''}`;
    }
    if (renameDeviceInput) {
      renameDeviceInput.value = item.alias || '';
      renameDeviceModal.classList.remove('hidden');
      setTimeout(() => { renameDeviceInput.focus(); renameDeviceInput.select(); }, 50);
    } else {
      renameDeviceModal.classList.remove('hidden');
    }
  }

  function closeRenameDeviceModal() {
    if (renameDeviceModal) renameDeviceModal.classList.add('hidden');
    renameTargetDeviceId = '';
  }

  function applyDeviceAlias(newAlias) {
    if (!renameTargetDeviceId) return;
    const cleanTarget = normalizeAnyPcId(renameTargetDeviceId);
    const full = getRecentSessions();
    const target = full.find(x => normalizeAnyPcId(x.id) === cleanTarget);
    if (target) {
      const trimmed = String(newAlias || '').trim().slice(0, 40);
      if (trimmed) target.alias = trimmed;
      else delete target.alias;
      saveRecentSessions(full);
    }
    closeRenameDeviceModal();
  }

  if (btnSaveRename) btnSaveRename.addEventListener('click', () => applyDeviceAlias(renameDeviceInput ? renameDeviceInput.value : ''));
  if (btnClearDeviceAlias) btnClearDeviceAlias.addEventListener('click', () => applyDeviceAlias(''));
  if (btnCancelRename) btnCancelRename.addEventListener('click', closeRenameDeviceModal);
  if (btnCloseRenameModal) btnCloseRenameModal.addEventListener('click', closeRenameDeviceModal);
  if (renameDeviceModal) {
    renameDeviceModal.addEventListener('click', (e) => {
      if (e.target === renameDeviceModal) closeRenameDeviceModal();
    });
  }
  if (renameDeviceInput) {
    renameDeviceInput.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        applyDeviceAlias(renameDeviceInput.value);
      } else if (e.key === 'Escape') {
        e.preventDefault();
        closeRenameDeviceModal();
      }
    });
  }

  function openNewConnectionModal() {
    if (!newConnectionModal) return;
    closeToolbarDropdowns();
    if (newConnTargetInput) newConnTargetInput.value = '';
    if (newConnQuickList) {
      newConnQuickList.innerHTML = '';
      const all = getRecentSessions().filter(item => {
        const myIdClean = hostInfo && hostInfo.deviceId ? normalizeAnyPcId(hostInfo.deviceId) : '';
        const cid = normalizeAnyPcId(item.id);
        return cid && cid !== myIdClean;
      });
      all.sort((a, b) => (b.isFavorite ? 1 : 0) - (a.isFavorite ? 1 : 0));
      if (all.length === 0) {
        newConnQuickList.innerHTML = '<div style="font-size:0.82rem; color:#94a3b8; padding:10px 4px; text-align:center;">Sin favoritos ni recientes guardados aún.</div>';
      } else {
        all.slice(0, 10).forEach(item => {
          const row = document.createElement('button');
          row.type = 'button';
          row.className = 'anypc-quick-row';
          const star = item.isFavorite ? '<span style="color:#fbbf24;">★</span> ' : '';
          row.innerHTML = `<span class="aqr-name">${star}${escapeHtml(getDisplayName(item))}</span><code class="aqr-id">${escapeHtml(item.id)}</code>`;
          row.addEventListener('click', () => {
            if (newConnTargetInput) newConnTargetInput.value = item.id;
            newConnQuickList.querySelectorAll('.anypc-quick-row').forEach(r => r.classList.remove('selected'));
            row.classList.add('selected');
          });
          row.addEventListener('dblclick', () => {
            if (newConnTargetInput) newConnTargetInput.value = item.id;
            if (btnNewConnWindow) btnNewConnWindow.click();
          });
          newConnQuickList.appendChild(row);
        });
      }
    }
    newConnectionModal.classList.remove('hidden');
    if (newConnTargetInput) setTimeout(() => newConnTargetInput.focus(), 50);
  }

  function closeNewConnectionModal() {
    if (newConnectionModal) newConnectionModal.classList.add('hidden');
    if (remoteCanvas && isConnected) {
      try { remoteCanvas.focus(); } catch (_) {}
    }
  }

  if (btnNewConnection) btnNewConnection.addEventListener('click', openNewConnectionModal);
  if (btnCancelNewConn) btnCancelNewConn.addEventListener('click', closeNewConnectionModal);
  if (btnCloseNewConnModal) btnCloseNewConnModal.addEventListener('click', closeNewConnectionModal);
  if (newConnectionModal) {
    newConnectionModal.addEventListener('click', (e) => {
      if (e.target === newConnectionModal) closeNewConnectionModal();
    });
  }
  if (newConnTargetInput) {
    newConnTargetInput.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        if (btnNewConnWindow) btnNewConnWindow.click();
      } else if (e.key === 'Escape') {
        e.preventDefault();
        closeNewConnectionModal();
      }
    });
  }
  if (btnNewConnWindow) {
    btnNewConnWindow.addEventListener('click', () => {
      const target = newConnTargetInput ? newConnTargetInput.value.trim() : '';
      if (!target) {
        if (newConnTargetInput) newConnTargetInput.focus();
        return;
      }
      const sep = window.location.pathname || '/';
      const launchUrl = `${window.location.origin}${sep}?connect=${encodeURIComponent(target)}`;
      window.open(launchUrl, '_blank', 'width=1220,height=800');
      closeNewConnectionModal();
    });
  }
  if (btnNewConnSwitch) {
    btnNewConnSwitch.addEventListener('click', () => {
      const target = newConnTargetInput ? newConnTargetInput.value.trim() : '';
      if (!target) {
        if (newConnTargetInput) newConnTargetInput.focus();
        return;
      }
      closeNewConnectionModal();
      disconnectClientSession();
      if (remoteTargetInput) remoteTargetInput.value = target;
      syncSavedPwdUI();
      setTimeout(() => { if (btnConnect) btnConnect.click(); }, 150);
    });
  }

  function addRecentSession(dev) {
    if (!dev || !dev.id) return;
    const list = getRecentSessions();
    const cleanId = normalizeAnyPcId(dev.id);
    dismissedLanIds.delete(cleanId);
    const idx = list.findIndex(d => normalizeAnyPcId(d.id) === cleanId);
    if (idx >= 0) {
      list[idx].isOnline = dev.isOnline !== undefined ? dev.isOnline : true;
      list[idx].lastSeen = Date.now();
      if (dev.name) list[idx].name = dev.name;
      if (dev.url) list[idx].url = dev.url;
      if (dev.isLan !== undefined) list[idx].isLan = dev.isLan;
    } else {
      list.unshift({
        id: dev.id,
        name: dev.name || 'PC Remota',
        alias: dev.alias || '',
        url: dev.url || '',
        isOnline: dev.isOnline !== undefined ? dev.isOnline : true,
        isLan: Boolean(dev.isLan),
        isFavorite: false,
        lastSeen: Date.now()
      });
    }
    saveRecentSessions(list.slice(0, 12));
  }

  async function checkLanPeersOnlineStatus() {
    try {
      const res = await fetch('/api/lan_peers');
      if (res.ok) {
        const data = await res.json();
        const activeLan = data.peers || [];
        lanPeersCache = activeLan;

        const list = getRecentSessions();
        let changed = false;

        // Add or update newly discovered Wi-Fi peers automatically (unless user deleted them)
        activeLan.forEach(peer => {
          const peerClean = normalizeAnyPcId(peer.id);
          if (dismissedLanIds.has(peerClean)) return;

          const existing = list.find(item => normalizeAnyPcId(item.id) === peerClean);
          const peerUrl = `http://${peer.ip}:${peer.port || 5050}`;
          if (existing) {
            if (!existing.isOnline || existing.url !== peerUrl || !existing.isLan) {
              existing.isOnline = true;
              existing.isLan = true;
              existing.url = peerUrl;
              if (peer.name) existing.name = peer.name;
              changed = true;
            }
          } else {
            list.unshift({
              id: peer.id,
              name: peer.name || 'PC en Red Wi-Fi',
              url: peerUrl,
              isOnline: true,
              isLan: true,
              isFavorite: false,
              lastSeen: Date.now()
            });
            changed = true;
          }
        });

        if (changed) {
          saveRecentSessions(list.slice(0, 12));
        } else if (activeRecentTab === 'lan') {
          renderRecentSessions();
        }
      }
    } catch (e) {}
  }

  const recentSearchInput = document.getElementById('recentSearchInput');
  if (recentSearchInput) {
    recentSearchInput.addEventListener('input', () => renderRecentSessions());
  }

  function renderRecentSessions() {
    const grid = document.getElementById('recentCardsGrid');
    if (!grid) return;
    grid.innerHTML = '';
    const allList = getRecentSessions();

    let list = allList;
    if (activeRecentTab === 'favorites') {
      list = allList.filter(i => i.isFavorite);
    } else if (activeRecentTab === 'lan') {
      list = allList.filter(i => i.isLan);
    }

    const filterQuery = recentSearchInput ? recentSearchInput.value.trim().toLowerCase() : '';
    if (filterQuery) {
      list = list.filter(i => {
        const hay = `${i.id || ''} ${i.name || ''} ${i.alias || ''}`.toLowerCase();
        return hay.includes(filterQuery);
      });
    }

    if (list.length === 0) {
      grid.innerHTML = `<div style="grid-column: 1 / -1; color: #94a3b8; font-size: 0.88rem; padding: 14px 4px;">${
        filterQuery
          ? 'No se encontraron equipos que coincidan con "' + escapeHtml(filterQuery) + '".'
          : (activeRecentTab === 'lan'
            ? 'Buscando otras PCs con AnyPC abierto en tu misma red Wi-Fi / Ethernet (Puerto UDP 5055)...'
            : (activeRecentTab === 'favorites' ? 'Aún no has marcado equipos como favoritos (haz clic en ☆ en una tarjeta).' : 'No hay equipos recientes guardados. Al conectarte a una PC aparecerá aquí.'))
      }</div>`;
      return;
    }

    function detectPeerPlatform(item) {
      const hay = `${item.name || ''} ${item.alias || ''}`.toLowerCase();
      if (/linux|ubuntu|debian|arch|fedora|mint/.test(hay)) {
        return {
          cls: 'os-linux',
          label: 'Linux',
          svg: '<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2"><polyline points="4 17 10 11 4 5"></polyline><line x1="12" y1="19" x2="20" y2="19"></line></svg>'
        };
      }
      if (/mac|apple|imac|darwin/.test(hay)) {
        return {
          cls: 'os-mac',
          label: 'macOS',
          svg: '<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2"><rect x="3" y="4" width="18" height="12" rx="2"></rect><path d="M2 20h20"></path></svg>'
        };
      }
      if (/android|móvil|movil|iphone|tablet|celular/.test(hay)) {
        return {
          cls: 'os-mobile',
          label: 'Móvil',
          svg: '<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2"><rect x="6" y="2" width="12" height="20" rx="2"></rect><line x1="12" y1="18" x2="12.01" y2="18"></line></svg>'
        };
      }
      return {
        cls: 'os-win',
        label: 'Windows',
        svg: '<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2"><rect x="2" y="3" width="20" height="14" rx="2"></rect><line x1="8" y1="21" x2="16" y2="21"></line><line x1="12" y1="17" x2="12" y2="21"></line></svg>'
      };
    }

    list.forEach(item => {
      const card = document.createElement('div');
      const plat = detectPeerPlatform(item);
      card.className = `recent-card anypc-peer-card ${plat.cls}`;
      const label = getDisplayName(item);
      const origHint = item.name && item.name !== label ? item.name : plat.label;
      card.title = `Clic para seleccionar ${label} (${item.id}) — Doble clic para Conectar`;

      card.innerHTML = `
        <div class="apc-top-bar">
          <div class="apc-os-badge ${plat.cls}">${plat.svg}</div>
          <div class="apc-title-col">
            <div class="apc-title-row">
              <span class="rd-dot ${item.isOnline ? 'online' : 'offline'}" title="${item.isOnline ? 'En línea' : 'Desconectado'}"></span>
              <span class="apc-name">${escapeHtml(label)}</span>
            </div>
            <div class="apc-sub">${escapeHtml(origHint)}</div>
          </div>
          <div class="apc-top-actions">
            <button type="button" class="apc-star-btn ${item.isFavorite ? 'fav' : ''}" title="Favorito">${item.isFavorite ? '★' : '☆'}</button>
            <button type="button" class="rd-kebab-btn" title="Más opciones">⋮</button>
          </div>
        </div>
        <div class="apc-mid-row">
          <code class="apc-id-pill">${escapeHtml(item.id)}</code>
          <span class="apc-net-tag ${item.isLan ? 'lan' : 'wan'}">${item.isLan ? 'Wi-Fi LAN' : 'Cloud / E2EE'}</span>
        </div>
        <div class="apc-foot-actions">
          <button type="button" class="apc-act-primary rc-qa-desk">Conectar</button>
          <button type="button" class="apc-act-ghost rc-qa-files" title="Gestor de Archivos Remoto">Archivos</button>
          <button type="button" class="apc-act-ghost rc-qa-term" title="Terminal Remota">Shell</button>
        </div>
        <div class="rd-card-menu hidden">
          <button type="button" class="rc-qa-desk">Conectar Escritorio</button>
          <button type="button" class="rc-qa-files">Gestor de Archivos</button>
          <button type="button" class="rc-qa-term">Terminal Remota</button>
          <button type="button" class="rc-edit-btn">Cambiar Nombre</button>
          <button type="button" class="rc-delete-btn danger">Eliminar</button>
        </div>
      `;

      const menuEl = card.querySelector('.rd-card-menu');
      const kebabBtn = card.querySelector('.rd-kebab-btn');
      if (kebabBtn && menuEl) {
        kebabBtn.addEventListener('click', (e) => {
          e.stopPropagation();
          document.querySelectorAll('.rd-card-menu').forEach(m => { if (m !== menuEl) m.classList.add('hidden'); });
          menuEl.classList.toggle('hidden');
        });
      }

      const launchQuickMode = (toolMode) => {
        if (menuEl) menuEl.classList.add('hidden');
        if (window.AnyPCRemoteTools) window.AnyPCRemoteTools.setPendingAutoTool(toolMode || null);
        if (remoteTargetInput) {
          remoteTargetInput.value = item.id || item.url;
          syncSavedPwdUI();
        }
        btnConnect.click();
      };

      card.querySelectorAll('.rc-qa-desk').forEach(b => b.addEventListener('click', (e) => { e.stopPropagation(); launchQuickMode(null); }));
      card.querySelectorAll('.rc-qa-files').forEach(b => b.addEventListener('click', (e) => { e.stopPropagation(); launchQuickMode('files'); }));
      card.querySelectorAll('.rc-qa-term').forEach(b => b.addEventListener('click', (e) => { e.stopPropagation(); launchQuickMode('terminal'); }));

      const starBtn = card.querySelector('.apc-star-btn');
      if (starBtn) {
        starBtn.addEventListener('click', (e) => {
          e.stopPropagation();
          const full = getRecentSessions();
          const target = full.find(x => normalizeAnyPcId(x.id) === normalizeAnyPcId(item.id));
          if (target) {
            target.isFavorite = !target.isFavorite;
            saveRecentSessions(full);
          }
        });
      }

      const editBtn = card.querySelector('.rc-edit-btn');
      if (editBtn) {
        editBtn.addEventListener('click', (e) => {
          e.stopPropagation();
          if (menuEl) menuEl.classList.add('hidden');
          openRenameDeviceModal(item);
        });
      }

      const delBtn = card.querySelector('.rc-delete-btn');
      if (delBtn) {
        delBtn.addEventListener('click', (e) => {
          e.stopPropagation();
          if (menuEl) menuEl.classList.add('hidden');
          removeRecentSessionById(item.id);
        });
      }

      card.addEventListener('click', () => {
        if (remoteTargetInput) {
          remoteTargetInput.value = item.id || item.url;
          syncSavedPwdUI();
          remoteTargetInput.focus();
        }
      });

      card.addEventListener('dblclick', () => {
        if (remoteTargetInput) {
          remoteTargetInput.value = item.id || item.url;
          syncSavedPwdUI();
          btnConnect.click();
        }
      });

      grid.appendChild(card);
    });

    updateSmartPeerSuggestions();
  }

  function updateSmartPeerSuggestions() {
    const container = document.getElementById('smartPeerSuggestions');
    if (!container) return;
    const all = getRecentSessions();
    const myIdClean = hostInfo && hostInfo.deviceId ? normalizeAnyPcId(hostInfo.deviceId) : '';
    const valid = all.filter(item => {
      const c = normalizeAnyPcId(item.id);
      return c && c !== myIdClean;
    });

    if (valid.length === 0) {
      container.classList.add('hidden');
      container.innerHTML = '';
      return;
    }

    container.classList.remove('hidden');
    container.innerHTML = `<span style="font-size:0.78rem; color:#94a3b8; font-weight:500;">💡 Sugerencia rápida:</span>`;
    valid.slice(0, 3).forEach(item => {
      const chip = document.createElement('button');
      chip.type = 'button';
      chip.className = 'btn-suggestion-chip';
      chip.style.cssText = 'background: rgba(59,130,246,0.12); border: 1px solid rgba(59,130,246,0.3); color: #60a5fa; border-radius: 999px; padding: 2px 10px; font-size: 0.78rem; font-weight: 600; cursor: pointer; display: inline-flex; align-items: center; gap: 4px;';
      chip.innerHTML = `💻 ${escapeHtml(getDisplayName(item))} <span style="font-family:monospace; color:#93c5fd;">(${escapeHtml(item.id)})</span>`;
      chip.addEventListener('click', () => {
        if (remoteTargetInput) {
          remoteTargetInput.value = item.id;
          syncSavedPwdUI();
          remoteTargetInput.focus();
        }
      });
      container.appendChild(chip);
    });
  }

  window.AnyPCShowNotice = showNoticeModal;

  if (window.AnyPCRemoteTools) {
    window.AnyPCRemoteTools.init({
      getWs: () => clientWs,
      isConnected: () => isConnected,
      getProfile: () => activeProfile,
      onDisconnect: () => disconnectClientSession(),
      onNewConnection: () => openNewConnectionModal(),
      onMonitorChanged: (msg) => {
        if (msg && msg.screen && msg.screen.width > 0 && msg.screen.height > 0) {
          hostScreenWidth = msg.screen.width;
          hostScreenHeight = msg.screen.height;
          remoteCanvas.width = hostScreenWidth;
          remoteCanvas.height = hostScreenHeight;
          updateCanvasLayout();
        }
      },
      showNotice: showNoticeModal
    });
  }

  let mobileTouchCtrl = null;
  if (window.AnyPCMobileTouch) {
    window.AnyPCMobileTouch.initPwaInstall();
    mobileTouchCtrl = window.AnyPCMobileTouch.initCanvasTouchControls({
      isConnected: () => isConnected,
      getProfile: () => activeProfile,
      getScreenDim: () => ({ width: hostScreenWidth || 1366, height: hostScreenHeight || 768 }),
      mapCoords,
      flushMove: flushMouseMove,
      sendWs: (payload) => {
        if (clientWs && clientWs.readyState === WebSocket.OPEN) {
          clientWs.send(JSON.stringify(payload));
        }
      }
    });
  }

  document.addEventListener('click', () => {
    document.querySelectorAll('.rd-card-menu').forEach(m => m.classList.add('hidden'));
  });

  renderRecentSessions();
  checkLanPeersOnlineStatus();
  setInterval(checkLanPeersOnlineStatus, 4000);

})();
