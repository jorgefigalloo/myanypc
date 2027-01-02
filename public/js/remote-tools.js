// =========================================================================
// AnyPC Enterprise v4.1.0 — Herramientas Profesionales estilo RustDesk
// 1. Barra de Pestañas de Sesión (Inicio <-> Escritorio Remoto sin cortar)
// 2. Gestor de Archivos Remoto por Chunks (128 KB, Drag & Drop, hasta 512 MB)
// 3. Terminal Remota Interactiva (CMD / PowerShell / Bash con historial)
// 4. Modo Privacidad Físico (WDA_EXCLUDEFROMCAPTURE en Windows 10/11)
// =========================================================================
(function () {
  'use strict';

  const UPLOAD_CHUNK_BYTES = 128 * 1024;

  let deps = {
    getWs: () => null,
    isConnected: () => false,
    getProfile: () => 'full',
    onDisconnect: () => {},
    onNewConnection: () => {},
    onMonitorChanged: () => {},
    showNotice: () => {}
  };

  let pendingAutoTool = null; // 'files' | 'terminal' | null
  let currentRemotePath = '';
  let currentParentPath = '';
  let activeDownloads = new Map(); // transferId -> { fileName, totalSize, totalChunks, chunks: [] }
  let activeUploadState = null; // { transferId, file, offset, total, resolveAck }
  let isTerminalOpen = false;
  let termHistory = [];
  let termHistoryIdx = -1;
  let privacyActive = false;
  let remoteMonitors = [];
  let currentMonitorIndex = 0;
  let isToolbarCollapsed = false;
  let wasCollapsedBeforeFs = false;

  // DOM refs (resolved on init)
  let tabsBar, tabHome, tabActiveSession, tabActiveLabel, tabActiveSec, tabCloseBtn, tabAddBtn;
  let authPortal, remoteWorkspace, btnSwitchDevice;
  let floatingToolbar, toolbarCollapsedPill, tbCollapsedHost, tbCollapsedFps;
  let btnToolbarCompact, btnToolbarCollapse, monitorSelectorGroup;
  let btnFileManager, fileManagerModal, btnCloseFileManager, fmSidebarList, fmPathInput;
  let btnFmUp, btnFmRefresh, btnFmMkdir, btnFmUpload, fmUploadInput, fmFileTableBody;
  let fmTransferBar, fmTransferText, fmTransferFill, fmStatusLine;
  let btnRemoteTerminal, terminalDrawer, btnCloseTerminal, termShellSelect, btnTermRestart, btnTermClear;
  let termOutputEl, termCmdInput, btnTermSend;
  let btnPrivacyBlackout;

  function sendJson(obj) {
    const ws = deps.getWs();
    if (ws && ws.readyState === WebSocket.OPEN) {
      ws.send(JSON.stringify(obj));
      return true;
    }
    return false;
  }

  function formatBytes(bytes) {
    const n = Number(bytes || 0);
    if (n < 1024) return n + ' B';
    if (n < 1024 * 1024) return (n / 1024).toFixed(1) + ' KB';
    if (n < 1024 * 1024 * 1024) return (n / (1024 * 1024)).toFixed(2) + ' MB';
    return (n / (1024 * 1024 * 1024)).toFixed(2) + ' GB';
  }

  function escapeHtml(s) {
    return String(s || '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  // =========================================================================
  // 1. RustDesk-style Top Session Tab Bar (Switch Home <-> Live Session)
  // =========================================================================
  function showHomeView() {
    if (authPortal) authPortal.classList.remove('hidden');
    if (remoteWorkspace) remoteWorkspace.classList.add('hidden');
    if (tabHome) tabHome.classList.add('active');
    if (tabActiveSession) tabActiveSession.classList.remove('active');
  }

  function showSessionView() {
    if (!deps.isConnected()) return;
    if (authPortal) authPortal.classList.add('hidden');
    if (remoteWorkspace) remoteWorkspace.classList.remove('hidden');
    if (tabHome) tabHome.classList.remove('active');
    if (tabActiveSession) tabActiveSession.classList.add('active');
    const canvas = document.getElementById('remoteCanvas');
    if (canvas) { try { canvas.focus(); } catch (_) {} }
  }

  function onSessionConnected(meta) {
    if (tabsBar) tabsBar.classList.remove('hidden');
    if (tabActiveSession) tabActiveSession.classList.remove('hidden');
    if (tabActiveLabel) tabActiveLabel.textContent = meta.title || 'PC Remota';
    if (tabActiveSec) {
      if (meta.e2ee) {
        tabActiveSec.textContent = '🔐 E2EE';
        tabActiveSec.className = 'stab-sec-pill e2ee';
      } else {
        tabActiveSec.textContent = meta.viaRelay ? '🔒 Relay' : 'LAN';
        tabActiveSec.className = 'stab-sec-pill';
      }
    }
    showSessionView();
    setPrivacyButtonState(false);
    if (tbCollapsedHost) tbCollapsedHost.textContent = meta.title || 'PC Remota';
    applyAutoToolbarSizing();
    setToolbarCollapsed(false);
    setMonitors(meta.monitors || [], meta.activeMonitor !== undefined ? meta.activeMonitor : 0);

    if (pendingAutoTool === 'files') {
      pendingAutoTool = null;
      setTimeout(openFileManager, 180);
    } else if (pendingAutoTool === 'terminal') {
      pendingAutoTool = null;
      setTimeout(openRemoteTerminal, 180);
    }
  }

  function onSessionDisconnected() {
    if (tabActiveSession) tabActiveSession.classList.add('hidden');
    if (tabHome) tabHome.classList.add('active');
    if (fileManagerModal) fileManagerModal.classList.add('hidden');
    if (terminalDrawer) terminalDrawer.classList.add('hidden');
    isTerminalOpen = false;
    activeDownloads.clear();
    activeUploadState = null;
    remoteMonitors = [];
    currentMonitorIndex = 0;
    if (monitorSelectorGroup) {
      monitorSelectorGroup.innerHTML = '';
      monitorSelectorGroup.classList.add('hidden');
    }
    setToolbarCollapsed(false);
    setPrivacyButtonState(false);
    hideFmTransferProgress();
  }

  // =========================================================================
  // 1B. Smart Floating Toolbar (Compact / Expand / Collapse) & Multi-Monitor
  // =========================================================================
  function setToolbarCompact(compact, persist = true) {
    if (!floatingToolbar) return;
    floatingToolbar.classList.toggle('tb-compact', Boolean(compact));
    if (btnToolbarCompact) {
      btnToolbarCompact.title = compact
        ? 'Alargar barra (mostrar nombres de botones)'
        : 'Achicar barra (modo compacto solo íconos)';
      btnToolbarCompact.classList.toggle('is-active', Boolean(compact));
    }
    if (persist) {
      try { localStorage.setItem('anypc_tb_compact', compact ? '1' : '0'); } catch (_) {}
    }
  }

  function applyAutoToolbarSizing() {
    let saved = null;
    try { saved = localStorage.getItem('anypc_tb_compact'); } catch (_) {}
    if (saved === '1') {
      setToolbarCompact(true, false);
    } else if (saved === '0') {
      setToolbarCompact(window.innerWidth < 1180, false);
    } else {
      // Auto-compact on typical laptops (<= 1520px) so Calidad/Fullscreen/Desconectar NEVER clip!
      setToolbarCompact(window.innerWidth <= 1520, false);
    }
  }

  function setToolbarCollapsed(collapsed) {
    isToolbarCollapsed = Boolean(collapsed);
    if (floatingToolbar) floatingToolbar.classList.toggle('hidden', isToolbarCollapsed);
    if (toolbarCollapsedPill) toolbarCollapsedPill.classList.toggle('hidden', !isToolbarCollapsed);
  }

  function updateCollapsedFps(fpsText) {
    if (tbCollapsedFps && fpsText) tbCollapsedFps.textContent = fpsText;
  }

  function onFullscreenChanged(isFs) {
    if (!deps.isConnected()) return;
    if (isFs) {
      wasCollapsedBeforeFs = isToolbarCollapsed;
      setToolbarCollapsed(true);
    } else {
      setToolbarCollapsed(wasCollapsedBeforeFs);
      applyAutoToolbarSizing();
    }
  }

  function setMonitors(monitors, activeIdx) {
    remoteMonitors = Array.isArray(monitors) ? monitors : [];
    currentMonitorIndex = (activeIdx !== undefined && activeIdx !== null) ? Number(activeIdx) : 0;
    if (!monitorSelectorGroup) return;

    if (remoteMonitors.length <= 1) {
      monitorSelectorGroup.innerHTML = '';
      monitorSelectorGroup.classList.add('hidden');
      return;
    }

    monitorSelectorGroup.innerHTML = '';
    monitorSelectorGroup.classList.remove('hidden');

    remoteMonitors.forEach((m, i) => {
      const idx = m.index !== undefined ? Number(m.index) : i;
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'mon-pill-btn' + (currentMonitorIndex === idx ? ' active' : '');
      btn.textContent = (i === 0 ? '🖥️ ' : '') + String(i + 1);
      btn.title = `${m.label || ('Pantalla ' + (i + 1))} (${m.width}x${m.height})${m.primary ? ' • Principal' : ''}`;
      btn.addEventListener('click', () => {
        sendJson({ type: 'select_monitor', monitorIndex: idx });
      });
      monitorSelectorGroup.appendChild(btn);
    });

    const allBtn = document.createElement('button');
    allBtn.type = 'button';
    allBtn.className = 'mon-pill-btn' + (currentMonitorIndex === -1 ? ' active' : '');
    allBtn.textContent = 'Todas';
    allBtn.title = 'Ver todas las pantallas juntas';
    allBtn.addEventListener('click', () => {
      sendJson({ type: 'select_monitor', monitorIndex: -1 });
    });
    monitorSelectorGroup.appendChild(allBtn);
  }

  function setPendingAutoTool(tool) {
    pendingAutoTool = tool || null;
  }

  // =========================================================================
  // 2. Dual-Pane Chunked Remote File Manager
  // =========================================================================
  function setFmStatus(text, isError) {
    if (!fmStatusLine) return;
    fmStatusLine.textContent = text || '';
    fmStatusLine.style.color = isError ? '#f87171' : '#94a3b8';
  }

  function showFmTransferProgress(label, pct) {
    if (!fmTransferBar) return;
    fmTransferBar.classList.remove('hidden');
    if (fmTransferText) fmTransferText.textContent = label;
    if (fmTransferFill) fmTransferFill.style.width = Math.max(0, Math.min(100, pct)) + '%';
  }

  function hideFmTransferProgress() {
    if (fmTransferBar) fmTransferBar.classList.add('hidden');
  }

  function openFileManager() {
    if (!deps.isConnected()) return;
    if (fileManagerModal) fileManagerModal.classList.remove('hidden');
    setFmStatus('Cargando sistema de archivos remoto...');
    sendJson({ type: 'fs_list', path: currentRemotePath || '' });
  }

  function requestDirectory(targetPath) {
    setFmStatus('Abriendo ' + (targetPath || 'Equipo') + '...');
    sendJson({ type: 'fs_list', path: targetPath || '' });
  }

  function renderFileManagerList(msg) {
    currentRemotePath = msg.path || '';
    currentParentPath = msg.parent || '';
    if (fmPathInput) fmPathInput.value = currentRemotePath || 'Este Equipo (Unidades y Accesos Rápidos)';

    // Render left sidebar quick locations
    if (fmSidebarList && Array.isArray(msg.shortcuts)) {
      fmSidebarList.innerHTML = '';
      const rootBtn = document.createElement('button');
      rootBtn.type = 'button';
      rootBtn.className = 'fm-side-item' + (!currentRemotePath ? ' active' : '');
      rootBtn.innerHTML = '<span>💻</span><span>Este Equipo</span>';
      rootBtn.addEventListener('click', () => requestDirectory(''));
      fmSidebarList.appendChild(rootBtn);

      msg.shortcuts.forEach((sc) => {
        const b = document.createElement('button');
        b.type = 'button';
        b.className = 'fm-side-item' + (currentRemotePath === sc.path ? ' active' : '');
        const ico = sc.isDrive ? '💽' : '📁';
        b.innerHTML = `<span>${ico}</span><span>${escapeHtml(sc.name)}</span>`;
        b.addEventListener('click', () => requestDirectory(sc.path));
        fmSidebarList.appendChild(b);
      });
    }

    if (!fmFileTableBody) return;
    fmFileTableBody.innerHTML = '';
    const entries = Array.isArray(msg.entries) ? msg.entries : [];

    if (entries.length === 0) {
      fmFileTableBody.innerHTML = '<tr><td colspan="4" class="fm-empty-row">Carpeta vacía. Arrastra archivos aquí o pulsa "📤 Subir" para transferir.</td></tr>';
      setFmStatus('Carpeta vacía');
      return;
    }

    entries.forEach((entry) => {
      const tr = document.createElement('tr');
      tr.className = entry.isDir ? 'fm-row fm-row-dir' : 'fm-row fm-row-file';
      const ico = entry.isDrive ? '💽' : (entry.isDir ? '📁' : '📄');
      const sizeText = entry.isDir ? 'Carpeta' : formatBytes(entry.size);
      const dateText = entry.mtime ? new Date(entry.mtime).toLocaleString([], { dateStyle: 'short', timeStyle: 'short' }) : '—';

      tr.innerHTML = `
        <td class="fm-col-name"><span class="fm-ico">${ico}</span><span class="fm-fname" title="${escapeHtml(entry.path)}">${escapeHtml(entry.name)}</span></td>
        <td class="fm-col-size">${sizeText}</td>
        <td class="fm-col-date">${dateText}</td>
        <td class="fm-col-actions">
          ${entry.isDir
            ? '<button type="button" class="fm-act-btn fm-open-btn">Abrir</button>'
            : '<button type="button" class="fm-act-btn fm-dl-btn">📥 Bajar</button>'}
          ${(!entry.isDrive && !entry.isSpecial && currentRemotePath)
            ? '<button type="button" class="fm-act-btn fm-del-btn" title="Eliminar">🗑️</button>'
            : ''}
        </td>
      `;

      if (entry.isDir) {
        tr.addEventListener('dblclick', () => requestDirectory(entry.path));
        const openBtn = tr.querySelector('.fm-open-btn');
        if (openBtn) openBtn.addEventListener('click', () => requestDirectory(entry.path));
      } else {
        const dlBtn = tr.querySelector('.fm-dl-btn');
        if (dlBtn) {
          dlBtn.addEventListener('click', () => startFileDownload(entry.path, entry.name));
        }
      }

      const delBtn = tr.querySelector('.fm-del-btn');
      if (delBtn) {
        delBtn.addEventListener('click', () => {
          if (confirm(`¿Eliminar "${entry.name}" en la PC remota?`)) {
            sendJson({ type: 'fs_delete', path: entry.path });
          }
        });
      }

      fmFileTableBody.appendChild(tr);
    });

    setFmStatus(`${entries.length} elementos en ${currentRemotePath || 'Este Equipo'}`);
  }

  function startFileDownload(remotePath, fileName) {
    const transferId = 'dl_' + Date.now() + '_' + Math.random().toString(36).slice(2, 6);
    activeDownloads.set(transferId, { fileName, totalSize: 0, totalChunks: 1, receivedBytes: 0, parts: [] });
    showFmTransferProgress(`Solicitando ${fileName}...`, 2);
    sendJson({ type: 'fs_download', path: remotePath, transferId });
  }

  function base64ToUint8(b64) {
    const bin = atob(b64 || '');
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
  }

  function uint8ToBase64(bytes) {
    let bin = '';
    const step = 0x8000;
    for (let i = 0; i < bytes.length; i += step) {
      bin += String.fromCharCode.apply(null, bytes.subarray(i, i + step));
    }
    return btoa(bin);
  }

  async function startFileUpload(file) {
    if (!file) return;
    if (!currentRemotePath) {
      setFmStatus('Abre primero una carpeta destino (ej. Escritorio o Descargas) antes de subir.', true);
      return;
    }
    if (activeUploadState) {
      setFmStatus('Ya hay una carga en curso. Espera a que termine.', true);
      return;
    }

    const transferId = 'up_' + Date.now() + '_' + Math.random().toString(36).slice(2, 6);
    activeUploadState = { transferId, file, offset: 0, total: file.size, resolveAck: null };
    showFmTransferProgress(`Subiendo ${file.name} (0%)...`, 1);

    const waitAck = () => new Promise((resolve) => {
      if (activeUploadState) activeUploadState.resolveAck = resolve;
    });

    sendJson({
      type: 'fs_upload_start',
      transferId,
      destDir: currentRemotePath,
      fileName: file.name,
      totalSize: file.size
    });

    const readyOk = await waitAck();
    if (!readyOk || !activeUploadState) return;

    while (activeUploadState && activeUploadState.offset < file.size) {
      const slice = file.slice(activeUploadState.offset, activeUploadState.offset + UPLOAD_CHUNK_BYTES);
      const buf = new Uint8Array(await slice.arrayBuffer());
      sendJson({
        type: 'fs_upload_chunk',
        transferId,
        data: uint8ToBase64(buf)
      });
      activeUploadState.offset += buf.length;
      const pct = file.size > 0 ? Math.round((activeUploadState.offset / file.size) * 100) : 100;
      showFmTransferProgress(`Subiendo ${file.name} (${formatBytes(activeUploadState.offset)} / ${formatBytes(file.size)}) — ${pct}%`, pct);
      const ackOk = await waitAck();
      if (!ackOk) return;
    }

    if (activeUploadState) {
      sendJson({ type: 'fs_upload_end', transferId });
    }
  }

  // =========================================================================
  // 3. Interactive Remote Terminal
  // =========================================================================
  function appendTermText(text, isErr) {
    if (!termOutputEl) return;
    const span = document.createElement('span');
    if (isErr) span.className = 'term-err-chunk';
    span.textContent = text;
    termOutputEl.appendChild(span);
    // Keep terminal DOM fast even on huge outputs
    while (termOutputEl.childNodes.length > 600) {
      termOutputEl.removeChild(termOutputEl.firstChild);
    }
    termOutputEl.scrollTop = termOutputEl.scrollHeight;
  }

  function openRemoteTerminal() {
    if (!deps.isConnected()) return;
    if (terminalDrawer) terminalDrawer.classList.remove('hidden');
    if (!isTerminalOpen) {
      const shellPref = termShellSelect ? termShellSelect.value : 'cmd';
      appendTermText(`\n[AnyPC] Abriendo terminal remota (${shellPref})...\n`, false);
      sendJson({ type: 'term_open', shell: shellPref });
    }
    if (termCmdInput) setTimeout(() => termCmdInput.focus(), 60);
  }

  function closeRemoteTerminal() {
    if (terminalDrawer) terminalDrawer.classList.add('hidden');
    if (isTerminalOpen) {
      sendJson({ type: 'term_close' });
      isTerminalOpen = false;
    }
  }

  function sendTerminalCommand(cmd) {
    const line = String(cmd || '');
    if (!isTerminalOpen) {
      openRemoteTerminal();
      return;
    }
    if (line.trim()) {
      termHistory.unshift(line);
      if (termHistory.length > 50) termHistory.pop();
      termHistoryIdx = -1;
    }
    appendTermText(`> ${line}\n`, false);
    sendJson({ type: 'term_input', data: line + '\r\n' });
  }

  // =========================================================================
  // 4. Physical Privacy Mode (Blackout Remote Monitor)
  // =========================================================================
  function setPrivacyButtonState(active) {
    privacyActive = Boolean(active);
    if (!btnPrivacyBlackout) return;
    btnPrivacyBlackout.classList.toggle('privacy-active', privacyActive);
    const lbl = btnPrivacyBlackout.querySelector('.btn-lbl');
    if (lbl) lbl.textContent = privacyActive ? 'Privacidad ON' : 'Privacidad';
    btnPrivacyBlackout.title = privacyActive
      ? 'Pantalla física de la PC remota oscurecida — Clic para restaurar'
      : 'Oscurecer pantalla física de la PC remota (Modo Privacidad estilo RustDesk)';
  }

  // =========================================================================
  // 5. Server Message Dispatcher (called from app.js)
  // =========================================================================
  function handleServerMessage(msg) {
    if (!msg || !msg.type) return false;

    if (msg.type === 'fs_list_result') {
      renderFileManagerList(msg);
      return true;
    }

    if (msg.type === 'fs_op_ok') {
      setFmStatus(msg.op === 'mkdir' ? '✅ Carpeta creada' : '✅ Elemento eliminado');
      requestDirectory(currentRemotePath);
      return true;
    }

    if (msg.type === 'fs_download_meta') {
      const rec = activeDownloads.get(msg.transferId) || { parts: [], receivedBytes: 0 };
      rec.fileName = msg.fileName || rec.fileName || 'archivo';
      rec.totalSize = Number(msg.totalSize || 0);
      rec.totalChunks = Number(msg.totalChunks || 1);
      activeDownloads.set(msg.transferId, rec);
      showFmTransferProgress(`Descargando ${rec.fileName} (0%)...`, 2);
      return true;
    }

    if (msg.type === 'fs_download_chunk') {
      const rec = activeDownloads.get(msg.transferId);
      if (!rec) return true;
      const bytes = base64ToUint8(msg.data);
      rec.parts.push(bytes);
      rec.receivedBytes += bytes.length;
      const pct = rec.totalSize > 0 ? Math.round((rec.receivedBytes / rec.totalSize) * 100) : 100;
      showFmTransferProgress(`Descargando ${rec.fileName} (${formatBytes(rec.receivedBytes)} / ${formatBytes(rec.totalSize)}) — ${pct}%`, pct);
      return true;
    }

    if (msg.type === 'fs_download_end') {
      const rec = activeDownloads.get(msg.transferId);
      activeDownloads.delete(msg.transferId);
      if (rec) {
        const blob = new Blob(rec.parts, { type: 'application/octet-stream' });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = rec.fileName || msg.fileName || 'archivo';
        document.body.appendChild(a);
        a.click();
        document.body.removeChild(a);
        setTimeout(() => URL.revokeObjectURL(url), 5000);
        setFmStatus(`✅ Descargado: ${rec.fileName} (${formatBytes(rec.receivedBytes)})`);
      }
      setTimeout(hideFmTransferProgress, 1200);
      return true;
    }

    if (msg.type === 'fs_upload_ready' || msg.type === 'fs_upload_ack') {
      if (activeUploadState && activeUploadState.transferId === msg.transferId && activeUploadState.resolveAck) {
        const fn = activeUploadState.resolveAck;
        activeUploadState.resolveAck = null;
        fn(true);
      }
      return true;
    }

    if (msg.type === 'fs_upload_done') {
      const doneName = activeUploadState && activeUploadState.file ? activeUploadState.file.name : 'archivo';
      activeUploadState = null;
      showFmTransferProgress(`✅ Subida completada: ${doneName}`, 100);
      setFmStatus(`✅ Archivo subido correctamente: ${doneName}`);
      setTimeout(hideFmTransferProgress, 1500);
      requestDirectory(currentRemotePath);
      return true;
    }

    if (msg.type === 'fs_error') {
      if (activeUploadState && (!msg.transferId || activeUploadState.transferId === msg.transferId)) {
        const fn = activeUploadState.resolveAck;
        activeUploadState = null;
        if (fn) fn(false);
      }
      if (msg.transferId) activeDownloads.delete(msg.transferId);
      hideFmTransferProgress();
      setFmStatus('⚠️ ' + (msg.error || 'Error de archivos'), true);
      return true;
    }

    if (msg.type === 'term_ready') {
      isTerminalOpen = true;
      appendTermText(`[Conectado: ${msg.shell || 'shell'} en ${msg.cwd || ''}]\n`, false);
      return true;
    }

    if (msg.type === 'term_output') {
      appendTermText(msg.data || '', msg.stream === 'stderr');
      return true;
    }

    if (msg.type === 'term_exit') {
      isTerminalOpen = false;
      appendTermText(`\n[Terminal finalizada (código ${msg.code})]\n`, true);
      return true;
    }

    if (msg.type === 'term_error') {
      isTerminalOpen = false;
      appendTermText(`\n⚠️ ${msg.error || 'Error en terminal remota'}\n`, true);
      return true;
    }

    if (msg.type === 'monitor_changed') {
      setMonitors(msg.monitors || remoteMonitors, msg.activeMonitor);
      if (typeof deps.onMonitorChanged === 'function') {
        deps.onMonitorChanged(msg);
      }
      return true;
    }

    if (msg.type === 'privacy_mode_status') {
      setPrivacyButtonState(Boolean(msg.enabled));
      if (!msg.ok && msg.error) {
        deps.showNotice('Modo Privacidad', msg.error, '🕶️');
      }
      return true;
    }

    return false;
  }

  function applyPermissions(perms) {
    const p = perms || {};
    if (btnFileManager) {
      btnFileManager.disabled = p.files === false;
      btnFileManager.classList.toggle('hidden', p.files === false);
      if (p.files === false && fileManagerModal) fileManagerModal.classList.add('hidden');
    }
    if (btnRemoteTerminal) {
      const blocked = p.terminal === false || deps.getProfile() === 'view_only';
      btnRemoteTerminal.disabled = blocked;
      btnRemoteTerminal.classList.toggle('hidden', p.terminal === false);
      if (blocked && terminalDrawer) closeRemoteTerminal();
    }
    if (btnPrivacyBlackout) {
      btnPrivacyBlackout.disabled = p.input === false || deps.getProfile() === 'view_only';
    }
  }

  function init(config) {
    deps = Object.assign(deps, config || {});

    tabsBar = document.getElementById('sessionTabsBar');
    tabHome = document.getElementById('tabHome');
    tabActiveSession = document.getElementById('tabActiveSession');
    tabActiveLabel = document.getElementById('tabActiveLabel');
    tabActiveSec = document.getElementById('tabActiveSec');
    tabCloseBtn = document.getElementById('btnCloseSessionTab');
    tabAddBtn = document.getElementById('btnAddSessionTab');
    authPortal = document.getElementById('authPortal');
    remoteWorkspace = document.getElementById('remoteWorkspace');
    btnSwitchDevice = document.getElementById('btnSwitchDevice');
    floatingToolbar = document.getElementById('floatingToolbar');
    toolbarCollapsedPill = document.getElementById('toolbarCollapsedPill');
    tbCollapsedHost = document.getElementById('tbCollapsedHost');
    tbCollapsedFps = document.getElementById('tbCollapsedFps');
    btnToolbarCompact = document.getElementById('btnToolbarCompact');
    btnToolbarCollapse = document.getElementById('btnToolbarCollapse');
    monitorSelectorGroup = document.getElementById('monitorSelectorGroup');

    if (btnToolbarCompact) {
      btnToolbarCompact.addEventListener('click', () => {
        if (!floatingToolbar) return;
        const next = !floatingToolbar.classList.contains('tb-compact');
        setToolbarCompact(next, true);
      });
    }
    if (btnToolbarCollapse) {
      btnToolbarCollapse.addEventListener('click', () => setToolbarCollapsed(true));
    }
    if (toolbarCollapsedPill) {
      toolbarCollapsedPill.addEventListener('click', () => setToolbarCollapsed(false));
    }
    window.addEventListener('resize', () => {
      if (deps.isConnected() && !isToolbarCollapsed) {
        let saved = null;
        try { saved = localStorage.getItem('anypc_tb_compact'); } catch (_) {}
        if (saved === null) applyAutoToolbarSizing();
      }
    });

    btnFileManager = document.getElementById('btnFileManager');
    fileManagerModal = document.getElementById('fileManagerModal');
    btnCloseFileManager = document.getElementById('btnCloseFileManager');
    fmSidebarList = document.getElementById('fmSidebarList');
    fmPathInput = document.getElementById('fmPathInput');
    btnFmUp = document.getElementById('btnFmUp');
    btnFmRefresh = document.getElementById('btnFmRefresh');
    btnFmMkdir = document.getElementById('btnFmMkdir');
    btnFmUpload = document.getElementById('btnFmUpload');
    fmUploadInput = document.getElementById('fmUploadInput');
    fmFileTableBody = document.getElementById('fmFileTableBody');
    fmTransferBar = document.getElementById('fmTransferBar');
    fmTransferText = document.getElementById('fmTransferText');
    fmTransferFill = document.getElementById('fmTransferFill');
    fmStatusLine = document.getElementById('fmStatusLine');

    btnRemoteTerminal = document.getElementById('btnRemoteTerminal');
    terminalDrawer = document.getElementById('remoteTerminalDrawer');
    btnCloseTerminal = document.getElementById('btnCloseTerminal');
    termShellSelect = document.getElementById('termShellSelect');
    btnTermRestart = document.getElementById('btnTermRestart');
    btnTermClear = document.getElementById('btnTermClear');
    termOutputEl = document.getElementById('termOutputEl');
    termCmdInput = document.getElementById('termCmdInput');
    btnTermSend = document.getElementById('btnTermSend');

    btnPrivacyBlackout = document.getElementById('btnPrivacyBlackout');

    // Tab bar events (switch Home <-> Session WITHOUT dropping session!)
    if (tabHome) tabHome.addEventListener('click', showHomeView);
    if (tabActiveSession) tabActiveSession.addEventListener('click', showSessionView);
    if (tabCloseBtn) {
      tabCloseBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        deps.onDisconnect();
      });
    }
    if (tabAddBtn) tabAddBtn.addEventListener('click', () => deps.onNewConnection());

    // File Manager events
    if (btnFileManager) btnFileManager.addEventListener('click', openFileManager);
    if (btnCloseFileManager && fileManagerModal) {
      btnCloseFileManager.addEventListener('click', () => fileManagerModal.classList.add('hidden'));
    }
    if (fileManagerModal) {
      fileManagerModal.addEventListener('click', (e) => {
        if (e.target === fileManagerModal) fileManagerModal.classList.add('hidden');
      });
    }
    if (btnFmUp) btnFmUp.addEventListener('click', () => requestDirectory(currentParentPath || ''));
    if (btnFmRefresh) btnFmRefresh.addEventListener('click', () => requestDirectory(currentRemotePath));
    if (fmPathInput) {
      fmPathInput.addEventListener('keydown', (e) => {
        if (e.key === 'Enter') {
          e.preventDefault();
          const v = fmPathInput.value.trim();
          requestDirectory(v.startsWith('Este Equipo') ? '' : v);
        }
      });
    }
    if (btnFmMkdir) {
      btnFmMkdir.addEventListener('click', () => {
        if (!currentRemotePath) {
          setFmStatus('Abre primero una unidad o carpeta para crear una subcarpeta.', true);
          return;
        }
        const name = prompt('Nombre de la nueva carpeta:');
        if (name && name.trim()) {
          sendJson({ type: 'fs_mkdir', path: currentRemotePath, name: name.trim() });
        }
      });
    }
    if (btnFmUpload && fmUploadInput) {
      btnFmUpload.addEventListener('click', () => fmUploadInput.click());
      fmUploadInput.addEventListener('change', () => {
        const f = fmUploadInput.files && fmUploadInput.files[0];
        fmUploadInput.value = '';
        if (f) startFileUpload(f);
      });
    }
    // Drag & Drop upload support inside File Manager
    const fmDropZone = document.getElementById('fmDropZone');
    if (fmDropZone) {
      fmDropZone.addEventListener('dragover', (e) => {
        e.preventDefault();
        fmDropZone.classList.add('drag-over');
      });
      fmDropZone.addEventListener('dragleave', () => fmDropZone.classList.remove('drag-over'));
      fmDropZone.addEventListener('drop', (e) => {
        e.preventDefault();
        fmDropZone.classList.remove('drag-over');
        const f = e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files[0];
        if (f) startFileUpload(f);
      });
    }

    // Remote Terminal events
    if (btnRemoteTerminal) {
      btnRemoteTerminal.addEventListener('click', () => {
        if (terminalDrawer && !terminalDrawer.classList.contains('hidden')) {
          terminalDrawer.classList.add('hidden');
        } else {
          openRemoteTerminal();
        }
      });
    }
    if (btnCloseTerminal) btnCloseTerminal.addEventListener('click', closeRemoteTerminal);
    if (btnTermClear && termOutputEl) btnTermClear.addEventListener('click', () => { termOutputEl.innerHTML = ''; });
    if (btnTermRestart) {
      btnTermRestart.addEventListener('click', () => {
        isTerminalOpen = false;
        openRemoteTerminal();
      });
    }
    if (termShellSelect) {
      termShellSelect.addEventListener('change', () => {
        if (isTerminalOpen) {
          isTerminalOpen = false;
          openRemoteTerminal();
        }
      });
    }
    if (btnTermSend && termCmdInput) {
      btnTermSend.addEventListener('click', () => {
        const v = termCmdInput.value;
        termCmdInput.value = '';
        sendTerminalCommand(v);
        termCmdInput.focus();
      });
    }
    if (termCmdInput) {
      termCmdInput.addEventListener('keydown', (e) => {
        e.stopPropagation();
        if (e.key === 'Enter') {
          e.preventDefault();
          const v = termCmdInput.value;
          termCmdInput.value = '';
          sendTerminalCommand(v);
        } else if (e.key === 'ArrowUp') {
          e.preventDefault();
          if (termHistory.length > 0) {
            termHistoryIdx = Math.min(termHistory.length - 1, termHistoryIdx + 1);
            termCmdInput.value = termHistory[termHistoryIdx];
          }
        } else if (e.key === 'ArrowDown') {
          e.preventDefault();
          if (termHistoryIdx > 0) {
            termHistoryIdx--;
            termCmdInput.value = termHistory[termHistoryIdx];
          } else {
            termHistoryIdx = -1;
            termCmdInput.value = '';
          }
        }
      });
    }

    document.querySelectorAll('.term-quick-cmd').forEach((btn) => {
      btn.addEventListener('click', () => {
        const cmd = btn.getAttribute('data-cmd');
        if (cmd) sendTerminalCommand(cmd);
      });
    });

    // Privacy Mode Toggle
    if (btnPrivacyBlackout) {
      btnPrivacyBlackout.addEventListener('click', () => {
        if (!deps.isConnected()) return;
        sendJson({ type: 'privacy_mode', enabled: !privacyActive });
      });
    }
  }

  window.AnyPCRemoteTools = {
    init,
    onSessionConnected,
    onSessionDisconnected,
    showHomeView,
    showSessionView,
    setPendingAutoTool,
    setMonitors,
    setToolbarCompact,
    setToolbarCollapsed,
    updateCollapsedFps,
    onFullscreenChanged,
    openFileManager,
    openRemoteTerminal,
    handleServerMessage,
    applyPermissions
  };
})();
