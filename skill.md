---
name: anypc-remote-desktop
description: Manual operativo, reglas de arquitectura, seguridad y desarrollo para el sistema de escritorio remoto AnyPC Enterprise.
---

# AnyPC Enterprise - Manual Operativo y Reglas de Desarrollo

## 1. Propósito y Alcance
Esta skill documenta las reglas, arquitectura y procedimientos estándar para el desarrollo, mantenimiento, seguridad y despliegue de **AnyPC Enterprise**, el sistema de escritorio remoto web y de escritorio para Windows.

---

## 2. Reglas de Arquitectura y Modularidad
1. **Separación de Responsabilidades por Carpetas:**
   - **Backend Node.js (`core/` y `api/`):**
     - `core/config.js`: Persistencia de configuración, hashing PBKDF2 y generación de claves.
     - `core/security.js`: Rate limiting, auditoría y tokens de sesión.
     - `core/autostart.js`: Registro de usuario en Windows (`HKCU\Software\Microsoft\Windows\CurrentVersion\Run` con `--silent`).
     - `core/lan-discovery.js`: Transmisión y recepción de balizas UDP en el puerto `5055` (incluyendo broadcast de subred local).
     - `core/peer-registry.js`: Directorio híbrido Local + Cloud (`myanypc.vercel.app/api/peer` + `ntfy.sh`) para resolver IDs `ANYPC-XXX-XXX` a través de Internet sin pegar URLs.
     - `core/tunnel-manager.js`: Orquestador y auto-descargador de `cloudflared.exe` para que cada PC tenga su propio túnel WAN al iniciar.
     - `core/agent-manager.js`: Spawner y monitor de `NovaDeskAgent.exe`.
     - `api/peer.js`: Función Serverless en Vercel para el directorio global de equipos.
   - **Ejecutable Nativo Standalone en C# (`launcher/` y `launcher/modules/`):**
     - `launcher/AnyPCApp.cs`: Punto de entrada, modo segundo plano (`--silent`), icono de bandeja del sistema (`NotifyIcon`) y estado compartido.
     - `launcher/modules/NativeInput.cs`: Inyección Win32 (`SendInput`) y captura GDI (`BitBlt`) a 30 FPS.
     - `launcher/modules/NativeDiscovery.cs`: Configuración local, PBKDF2, UDP 5055, publicación/consulta Cloud y túnel `cloudflared`.
     - `launcher/modules/NativeHttpServer.cs`: Servidor HTTP en puerto `5050` y entrega de recursos embebidos.
     - `launcher/modules/NativeWsServer.cs`: Servidor WebSocket RFC 6455, autenticación por clave o consentimiento y streaming binario.
     - `launcher/modules/NativeInstaller.cs`: Instalación en `%LOCALAPPDATA%\Programs\AnyPC\AnyPC.exe`, accesos directos COM (`IShellLinkW`) y registro `HKCU Run`.
   - **Frontend Web y App Móvil Dual (PWA + APK Nativo en `public/` y `android/`):**
     - `public/app.js`: Orquestador principal de conexión, WebSockets, renderizado en Canvas y barra de herramientas.
     - `public/js/password-vault.js`: Bóveda local de contraseñas recordadas por ID (`ANYPC-XXX-XXX`) con invalidación y actualización automática si el cliente remoto cambia su clave.
     - `public/js/mobile-touch.js`: Motor de gestos táctiles para celulares (movimiento con 1 dedo, tap clic izquierdo, doble tap doble clic, presión larga clic derecho, scroll con 2 dedos), barra de teclas rápidas (`#mobileRibbon`) e instalador PWA (`manifest.json` + `sw.js`).
     - `android/src/com/anypc/enterprise/MainActivity.java` y `android/build-apk.ps1`: Módulo nativo Android que compila y firma `AnyPC.apk` (V1+V2+V3 RSA-2048) con soporte simultáneo de Cloud (`wss://`) y Red Local Wi-Fi (`ws://`).
2. **Archivos Extensos y Cero Mocking:**
   - Si un archivo crece en complejidad, debe dividirse en módulos especializados dentro de `core/`, `launcher/modules/` o `public/js/`.
   - **Prohibido usar datos simulados (mocking):** Todas las conexiones, resoluciones de IDs, contraseñas y capturas deben operar con datos reales en tiempo real.
3. **No Depender de Herramientas Externas para Compilación:**
   - Utilizar el compilador nativo de Windows:
     `C:\Windows\Microsoft.NET\Framework64\v4.0.30319\csc.exe`

---

## 3. Protocolos de Seguridad y Antivirus (False Positives)

### Regla para Distribución a Compañeros:
- Los binarios que realizan inyección de eventos de ratón (`mouse_event`) y captura de pantalla (`BitBlt`) sin firma digital comercial pueden activar falsos positivos en Google Drive o Windows Defender (`Trojan:Win32/RemoteControl` o `Riskware`).
- **Procedimiento Recomendado:**
  1. Distribuir el paquete en la red local o mediante el servidor web interno (`http://<ip-anfitrion>:5050/anypc-laptop.zip`).
  2. Proveer siempre el script `agent/compile-agent.bat` y `launcher/compile-launcher.bat` para que el equipo receptor pueda compilar el binario localmente con `csc.exe` nativo de Windows, eliminando cualquier bloqueo de seguridad.

### Niveles de Autorización en Conexión:
- **Modo Asistido (Interactivo):** Si el equipo remoto **no** tiene Contraseña Maestra configurada (`hasMasterPassword: false`), la ventana de espera (`#waitingModal`) oculta `#waitingPasswordBox` y solicita únicamente pulsar **[ ACEPTAR ]** en la pantalla anfitriona dentro de los 35 segundos. Si el equipo remoto **sí** tiene Contraseña Maestra (`hasMasterPassword: true`), muestra `#waitingPasswordBox` para ingresar o recordar la clave sin cancelar la solicitud.
- **PIN Temporal:** Válido únicamente hasta que el anfitrión lo regenere con el botón de refresco.
- **Contraseña Maestra:** Para acceso desatendido seguro y personal.
- **Kill Switch:** La sesión remota puede ser expulsada instantáneamente desde la barra superior de la pantalla anfitriona.

### Directorio Cloud Híbrido (Reglas Críticas de Publicación y Búsqueda `v3.4.1`):
- `api/peer.js` (`POST /api/peer`) debe esperar (`await`) la escritura en `ntfy.sh` antes de cerrar la Lambda de Vercel y **nunca** devolver desde RAM un registro sin `tunnelUrl` sin antes consultar/fusionar desde `ntfy.sh`.
- Tanto `launcher/modules/NativeDiscovery.cs`, `core/peer-registry.js` como `public/app.js` consultan `?poll=1&since=2h` sin filtrar por reloj local (`Math.abs(now - ts)`) y aplican deduplicación/cooldown en escrituras directas a `ntfy.sh` para respetar su cuota de 250 mensajes/24h por IP.

---

## 4. Flujo de Arranque y Comandos de Mantenimiento

### Arrancar Servidor Backend:
```powershell
node server.js
```

### Compilar Agente de Captura:
```cmd
cd agent
compile-agent.bat
```

### Compilar Aplicativo de Escritorio con Icono:
```cmd
cd launcher
compile-launcher.bat
```

### Comprobar Estado de Inicio con Windows:
```powershell
(Get-ItemProperty -Path "HKCU:\Software\Microsoft\Windows\CurrentVersion\Run" -Name "AnyPC").AnyPC
```

---

## 5. Prevención de Bucle de Pantallas (Espejo Infinito)
- Nunca permitir que un cliente se conecte al `deviceId` local o a la misma dirección IP/URL que su propio servidor.
- La función `isConnectingToSelf(input)` en `app.js` evalúa `isHostMachine`:
- Si es la máquina anfitriona (`isHostMachine === true`): bloquea conectarse a sí misma para evitar bucles infinitos.
- Si es un visitante remoto / laptop (`isHostMachine === false`): permite conectarse al anfitrión y solo previene bucles si el usuario introduce su propio ID de cliente.

---

## 6. Reglas de Barras, Desconexión y Menús Flotantes (`v3.4.3`)
- Toda desconexión desde `#btnDisconnect` o `#btnSwitchDevice` debe usar `disconnectClientSession()` (envía `{ type: 'disconnect' }`, sale de fullscreen, limpia el socket y llama a `handleClientDisconnect()` al instante sin esperar el handshake TCP/Cloudflare).
- En `NativeWsServer.cs`, el loop WebSocket siempre responde `0x88` (`SendClose()`) ante opcode `0x08`, `0x8A` (`SendPong()`) ante `0x09` e inyecta texto mediante `SendInput` + `KEYEVENTF_UNICODE` (nunca `SendKeys.SendWait`, que falla con símbolos).
- Nunca colocar `overflow-x: auto` en `.glass-toolbar` porque CSS recorta verticalmente `#specialKeysMenu` y `#settingsMenu`. Mantener sincronizados `public/app.js` + `public/style.css` hacia `landing/app/`.

---

## 7. Activación de Clave Maestra y Resiliencia HTTP (`v3.4.4`)
- `NativeHttpServer.cs` reserva un mínimo de `ThreadPool.SetMinThreads(64, 64)`, mueve sesiones WebSocket largas a hilos dedicados (`new Thread`) fuera del `ThreadPool`, aplica lectura HTTP con buffer (`ReadHttpHeadersAndLeftover`) y `ReceiveTimeout`/`SendTimeout`, responde `400 Bad Request` en JSON inválido y cierra con `SocketShutdown.Send` limpio para evitar bloqueos o cortes en peticiones `POST /api/settings/password`.
- `launcher/compile-launcher.bat` compila con `/codepage:65001` para preservar correctamente caracteres UTF-8 (`ñ`, tildes, emojis) en mensajes de API, notificaciones de bandeja y diálogos nativos.
- `POST /api/settings/password` en `NativeHttpServer.cs` y `server.js` persiste la clave primero, solo invoca `SetAutostart(true)` cuando no está ya activo (protegiendo el binario ante copias innecesarias o bloqueos AV), verifica `currentKey` obligatoriamente en `/api/settings/remove-password`, y el frontend (`public/app.js` `submitNewPassword()`) previene doble envío con estado visual `"⏳ Activando..."`, envío con `Enter`, timeout de 12 s (`AbortController`) y actualización segura aun si `hostInfo` no había terminado de cargar.

---

## 8. Soporte Multiplataforma, Compatibilidad PBKDF2/HMAC y Móvil Avanzado (`v3.5.0`)
- **Compatibilidad de Hashes:** `core/security.js` valida PBKDF2-SHA512 y HMAC-5000; `NativeDiscovery.cs` valida ambos mediante `VerifyPasswordHash` + `Pbkdf2Sha512`.
- **Resiliencia en otra PC Windows:** `NativeInstaller.cs` maneja binarios en uso renombrando a `.old` y valida accesos directos/registro; `AnyPCApp.cs` verifica `IsAnyPcServer(5050)` y usa puertos `5051..5065` si otro servicio ocupa el `5050`.
- **Host + Cliente macOS & Linux:** `core/agent-manager.js` delega a `core/platform/macos-agent.js` (`agent/macos/AnyPCMacAgent.swift`) o `core/platform/linux-agent.js` usando `core/platform/vk-map.js`. `core/tunnel-manager.js` y `core/autostart.js` resuelven `cloudflared`, `LaunchAgents` (macOS) y `~/.config/autostart` (Linux).
- **Control Táctil Móvil:** `public/js/mobile-touch.js` provee modo `Trackpad`, `Pinch-to-Zoom` (`1x–3x`), `Esc` y `Clic Der` con coordenadas reales (`lastRemoteX, lastRemoteY`), mientras `MainActivity.java` cierra modales o sesiones activas al pulsar Atrás en Android.

---

## 9. Prevención de Herencia de Sockets y Autostart Limpio (`v3.5.1`)
- Llamar siempre `DisableHandleInheritance(handle)` (`SetHandleInformation(h, 1, 0)`) tras `listener.Start()` y `udp.Client.Bind(...)` para que subprocesos como `cloudflared.exe` jamás hereden los puertos `5050`/`5055` si `AnyPC.exe` se reinicia o cierra.
- `POST /api/settings/password` nunca debe copiar `.exe` ni modificar registro/autostart: la clave maestra y el inicio automático se configuran de forma independiente.
- El autostart nativo de `NativeInstaller.cs` usa acceso directo COM en `SpecialFolder.Startup` (`--silent`) apuntando al binario actual, evitando el patrón *self-copy + HKCU\Run*.

---

## 10. Servicio Windows Pre-Login, ID Único y Limpieza de Versiones (`v3.6.0`)
- **Separación de Antivirus:** Las APIs `OpenInputDesktop`, `SetThreadDesktop`, `CreateProcessAsUser` y `SendSAS` viven **únicamente** en `service/` (`AnyPCService.exe` + `AnyPCDesktopWorker.exe`). Nunca importarlas en `launcher/` (`AnyPC.exe` portable).
- **Configuración compartida en Windows:** `C:\ProgramData\AnyPC\config.json` actúa como origen principal (migrando automáticamente desde `%LOCALAPPDATA%\AnyPC\config.json`) para garantizar un solo `deviceId` y contraseña maestra entre versiones y sesiones pre-login.
- **Limpieza y Desinstalación:** `CleanupPreviousVersions(removeCurrentShortcuts, purgeConfig)` en `NativeInstaller.cs` limpia procesos antiguos, `%LOCALAPPDATA%\Programs\AnyPC` y `HKCU\Run\AnyPC`, conservando por defecto `config.json` salvo que el usuario elija borrarlo (`purgeConfig: true` o `--purge-config`).

---

## 11. Portapapeles Bidireccional y Compatibilidad FortiGate (`v3.7.0`)
- **Win32 Clipboard Nativo (`launcher/modules/NativeClipboard.cs`):** Lee y escribe `CF_UNICODETEXT` vía `OpenClipboard`/`GetClipboardData`/`SetClipboardData` y detecta cambios mediante `GetClipboardSequenceNumber()`. En `AnyPC.exe` portable no invoca APIs de escritorio privilegiado; en `service/`, `ServiceDesktopInput.cs` implementa `PrepareDesktopForClipboard()` llamando a `EnsureInputDesktop()`.
- **Multiplataforma Node (`core/platform/clipboard.js`):** Usa PowerShell Base64 (`ANYPC_CLIP_B64`), `pbcopy`/`pbpaste` en macOS y `wl-copy`/`xclip`/`xsel` en Linux.
- **Cliente Web (`public/app.js`):** Intercepta `Ctrl+V`/`Cmd+V` mediante `#hiddenPasteSink` + evento `paste` y `navigator.clipboard.readText()` -> `clipboard_set` (`paste: true`), pide `clipboard_get` tras `Ctrl+C`/`Ctrl+X` y recibe `clipboard_sync` (con toast `#clipboardSyncToast`). Respeta siempre `AllowClipboard`.
- **FortiGate HTTP/2 Fallback (`NativeDiscovery.cs`, `core/tunnel-manager.js`):** Ante fallos QUIC o timeout de `16 s`, `cloudflared` reinicia con `--protocol http2` (TCP `7844`), requiriendo solo salida **TCP 443**, **TCP/UDP 7844** (`*.argotunnel.com`) y **TCP 5050 / UDP 5055** en LAN.


---

## 12. Linux Multi-Backend, Túneles Auto-Reparables y Actualizador (`v3.8.0`)
- **`core/platform/linux-agent.js`:** Soporta Wayland y X11 probando en vivo `grim`, `spectacle`, `gnome-screenshot`, `ffmpeg`, `scrot` (sin `-o`), `import`, `xfce4-screenshooter` y `mate-screenshot`; valida bytes JPEG/PNG (`isValidImageBuffer`), nunca fuerza `-video_size` sin resolución verificada y rota de backend ante 3 errores emitiendo `capture_error`.
- **Self-Healing + Registro (`NativeDiscovery.cs`, `core/tunnel-manager.js`, `api/peer.js`):** Health-check cada ~90 s a `<tunnelUrl>/api/info` (reinicia `cloudflared` tras 2 fallos). `api/peer.js` usa caché `15 s`, no borra `tunnelUrl` válido por `120 s`, limita `ntfy.sh` a 10 min/firma y `app.js` fusiona `recentTunnelUrls` con reintento automático.
- **Actualizador (`landing/version.json`, `POST /api/settings/update`):** Botón `#btnUpdateAvailable` que auto-actualiza y reinicia en Linux/macOS vía API local o descarga `AnyPC.exe` limpio en Windows (conservando `deviceId` y clave en `config.json`).


---

## 13. Linux Ventana App, Anti-Pantalla Negra Wayland y Portapapeles de Imágenes + Arbitraje (`v3.9.0`)
- **`core/platform/linux-agent.js`:** Añade `gdbus-gnome`, prioriza backends nativos Wayland y descarta frames negros de XWayland (`isLikelyBlackXWaylandFrame`: `< 7500` bytes o `YAVG <= 18.0`), emitiendo `capture_error` accionable para cambiar a Xorg (`Ubuntu on Xorg`).
- **Lanzador Linux (`installers/install-linux.sh`, `core/autostart.js`):** Instala `anypc-launch.sh`, `~/.local/bin/anypc`, `.desktop` en Aplicaciones + Escritorio con `app-icon.png`, y abre AnyPC en ventana independiente Chromium `--app=... --class=AnyPC --window-size=1180,780` sin volver a ejecutar el instalador.
- **Portapapeles de Imágenes + Arbitraje (`NativeClipboard.cs`, `core/platform/clipboard.js`, `public/app.js`):** Soporte bidireccional PNG (`clipboard_set_image` / `clipboard_sync` con `format: 'text' | 'image' | 'nontext'`) y regla `decideRemotePasteAction`: si la copia más reciente ocurrió en la PC remota (`remoteClipboardChangedAt > 0` y el texto local no cambió desde `lastLocalClipboardKnown`), `Ctrl+V` envía `shortcut: paste` sin sobrescribir la imagen o texto remoto.


---

## 14. Manual Linux/macOS, macOS `.app`, Botón "Nueva Conexión" y Sobrenombres (`v3.10.0`)
- **macOS `.app` nativo (`installers/install-macos.sh`, `core/autostart.js`):** Crea `~/Applications/AnyPC Enterprise.app` (+ enlace en `~/Desktop/`) para iniciar servidor en segundo plano y abrir ventana dedicada sin Terminal.
- **Manual Web (`landing/index.html`, `landing/app.js`):** Pestañas `#tabLinux` y `#tabMac` en `#how-it-works` con `copyInstallCmd()` e instrucciones de íconos ejecutables y Wayland/Xorg.
- **Sesiones múltiples y Sobrenombres (`public/index.html`, `public/app.js`):** `#btnNewConnection` + `#newConnectionModal` soporta `?connect=` auto-conectar (`window.open` paralelo o cambio en ventana actual); `.rc-edit-btn` (`✏️`) + `#renameDeviceModal` persiste `item.alias` en `anypc_recent_sessions_v2` sin ser sobrescrito por pings LAN/Cloud.


---

## 15. Linux Wayland Portal Nativo (`v3.11.0`)
- **`agent/linux/anypc-wayland-agent.py` + `core/platform/linux-agent.js`:** Sustituye capturas ruidosas (`gnome-screenshot`/`gdbus-gnome` eliminados) por sesión combinada `org.freedesktop.portal.RemoteDesktop` + `ScreenCast` y flujo `pipewiresrc ! jpegenc ! appsink` emitiendo frames `NOVA` + control remoto completo (`NotifyPointer*`, `NotifyKeyboardKeysym` con `toX11KeySymCode` en `core/platform/vk-map.js`).
- **Instalador (`installers/install-linux.sh`):** Instala `python3-gi`, `gir1.2-gstreamer-1.0`, `gstreamer1.0-pipewire` y `gstreamer1.0-plugins-good` en sesiones Wayland automáticamente.
- **Hotfix PyGObject (`v3.11.1`):** Usa `out_fd_list.get(fd_index)` en lugar de `.steal(fd_index)` en `Gio.UnixFDList` (cerrando `self.pw_fd` en `shutdown()`), verifica `src.find_property("keepalive-time")` y elimina `videorate` del pipeline `pipewiresrc` usando limitación de tasa en `on_new_sample` (~30 FPS).


---

## 16. Seguridad Integral, E2EE Real y Relay Corporativo WSS 443 (`v4.0.0`)
- **Control Local Anti-CSWSH (`core/security.js`, `launcher/modules/NativeSecurity.cs`):** Todo endpoint `/api/settings/*` y `register_host_monitor` valida `Origin` (`127.0.0.1`/`localhost`) y el header/campo `X-AnyPC-Token` (`localControlToken` efímero de 256 bits).
- **Cifrado E2EE Nativo (`core/e2ee.js`, `NativeSecurity.cs`, `public/js/e2ee-client.js`):** Negociación `e2ee_hello` -> `e2ee_ready` (ECDH P-256 + SHA-256 KDF + AES-256-CBC + HMAC-SHA256) antes de enviar `auth`. Compilar C# siempre con `/r:System.Core.dll` incluyendo `NativeSecurity.cs` y `NativeRelayClient.cs`.
- **Anti-Spoofing de Peers (`api/peer.js`, `relay/relay-server.js`):** Vinculación de propiedad mediante `ownerKey` -> `ownerKeyHash` (nunca exponer `ownerKey` en `GET /api/peer` ni en `ntfy.sh`).
- **Relay WSS 443 Anti-FortiGate (`relay/`, `core/relay-client.js`, `NativeRelayClient.cs`):** Canal saliente puro sobre TCP 443 (`wss://<relay>/relay`) con `relayKey` opcional y opción `disableCloudflared` en `POST /api/settings/network`. Cuando el Relay 443 está configurado, se omite `ntfy.sh` automáticamente.
- **Bóveda Cifrada (`public/js/password-vault.js`):** Cifrado `AES-256-GCM` con `CryptoKey` no extraíble en `IndexedDB`, purgando automáticamente la clave legada `anypc_saved_passwords_v1`.


---

## 17. Interfaz y Herramientas estilo RustDesk (`v4.1.0`)
- **Módulos Backend:** `core/file-manager.js` + `core/remote-terminal.js` (Node.js) y `launcher/modules/NativeFileManager.cs` + `NativeTerminal.cs` + `NativePrivacy.cs` (C# `.NET 4.0`, 100% Kaspersky-clean).
- **Módulo Frontend:** `public/js/remote-tools.js` (embebido como recurso en `AnyPC.exe` y `AnyPCDesktopWorker.exe` y sincronizado en `landing/app/js/`).
- **Permisos Granulares (6/6):** Incluye `terminal` (`#permBtnTerminal`) en el Centro de Control del anfitrión; al revocar `files` o `terminal`, los botones se ocultan/bloquean en tiempo real y se cierra cualquier terminal activa.
- **Modo Privacidad Físico (`NativePrivacy.cs`):** Verifica el retorno booleano de `SetWindowDisplayAffinity(..., 0x11)` (`WDA_EXCLUDEFROMCAPTURE`) para no bloquear nunca la captura GDI en versiones de Windows sin soporte, y se desactiva automáticamente al desconectar todos los clientes o al detener el servidor.

- **Servicio Pre-Login Linux (`installers/install-linux-service.sh`, `core/platform/linux-agent.js`, `core/config.js`):** Config compartida en `/etc/anypc/config.json`, unidad `systemd` (`/etc/systemd/system/anypc.service` con `ANYPC_SYSTEM_SERVICE=1`), detección dinámica de `DISPLAY` y `XAUTHORITY` (GDM3/LightDM/SDDM) con transición automática login -> escritorio y opción `--enable-xorg-login`. Guardar siempre los `.sh` en formato LF (UTF-8 sin BOM).


---

## 18. Auto-Actualizador Windows 1-Clic con SHA-256 (`v4.3.0`)
- **`launcher/modules/NativeUpdater.cs`:** Expuesto en `POST /api/settings/update` (requiere `X-AnyPC-Token` + loopback). Verifica dominio `https://myanypc.vercel.app`, cabecera PE `MZ` y `sha256.windowsExe` / `sha256.windowsWorkerExe` en `landing/version.json`.
- **Reemplazo Seguro:** Renombra binario activo a `.old`, mueve `.new` al destino (rollback inmediato si falla), relanza con `--silent` (o sale para que `AnyPCService.exe` relance el worker) y `app.js` sondea `/api/info` hasta recargar la nueva versión. Si falla, hace fallback automático a `AnyPC-Windows.zip`.


---

## 19. Soporte Multi-Monitor, Barra Plegable/Compactable y Pantalla Completa Real (`v4.4.0`)
- **Captura e Input Multi-Monitor (`NativeInput.cs`, `ServiceDesktopInput.cs`, `NativeWsServer.cs`):** `activeMonitorIndex` (`0..N-1` o `-1` para `VirtualScreen`), `GetOrderedScreens()`, `GetActiveMonitorBounds()`, `GetMonitorList()` y `MoveCursorOnActiveMonitor(relX, relY)` aplicando offset `(bounds.X, bounds.Y)` a `SetCursorPos`. Protocolo `select_monitor` → `monitor_changed`.
- **Barra Flotante Adaptativa (`public/js/remote-tools.js`, `public/style.css`):** `#btnToolbarCompact` (`tb-compact`, auto-activo en `<= 1520 px`), `#btnToolbarCollapse` + `#toolbarCollapsedPill` (lengüeta superior con FPS en vivo) y `#monitorSelectorGroup` (`🖥️ 1 | 2 | Todas`).
- **Pantalla Completa Real (`public/app.js`):** `body.is-remote-fullscreen` oculta `#sessionTabsBar` y pliega la barra a la mini-lengüeta; `updateCanvasLayout()` soporta `contain`, `fill` y `original` (con `.viewport-scroll`).


---

## 20. Interfaz Fija `100vh`, Estado en Vivo y Visibilidad de Visitante Activo (`v4.4.1`)
- **Shell Fijo de Escritorio (`public/style.css`):** En `>= 821 px`, `html, body { height: 100dvh; overflow: hidden; }` con `.rd-shell { flex: 1; min-height: 0; overflow: hidden; }` para mantener fijos `#sessionTabsBar`, `.rd-sidebar` y `.rd-statusbar`, dejando el scroll exclusivamente en `.rd-main-scroll`.
- **Estado Vivo y Visitante Conectado (`public/index.html`, `public/app.js`, `NativeWsServer.cs`, `server.js`):** `#stationLivePill` + `#globalStatusDot` muestran el estado real de conexión al instante; `#sideActiveVisitorBox`, `#hostActiveBanner` y `#statusConnectedChip` muestran nombre, ID, IP y huella E2EE de quien está conectado a esta PC (incluso tras recargar el navegador, gracias al replay completo en `register_host_monitor`).
