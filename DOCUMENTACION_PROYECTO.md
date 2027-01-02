# DOCUMENTACIÓN TÉCNICA Y DE ARQUITECTURA - AnyPC Enterprise

## 1. Visión General del Proyecto
**AnyPC Enterprise** es una solución de escritorio remoto ultraligera y de baja latencia inspirada en el flujo de trabajo de AnyDesk y RustDesk. Permite la visualización de pantalla en tiempo real (hasta 30-60 FPS), inyección de eventos de ratón, teclado, atajos del sistema operativo y control desatendido o asistido mediante autorización interactiva.

---

## 2. Estructura Modular del Proyecto
Siguiendo las mejores prácticas de ingeniería de software, el código monolítico ha sido refactorizado en módulos desacoplados y mantenibles:

```
anypc/
├── api/                         # API Serverless en Vercel (Cloud Directory)
│   └── peer.js                  # Directorio global en tiempo real (GET/POST por ID)
│
├── core/                        # Módulos del servidor backend (Node.js)
│   ├── config.js                # Gestión y persistencia de configuración del dispositivo
│   ├── security.js              # Criptografía PBKDF2, tokens y control de fuerza bruta
│   ├── autostart.js             # Gestión segura de inicio con Windows (HKCU Run --silent)
│   ├── lan-discovery.js         # Descubrimiento UDP en red local (Wi-Fi / Ethernet)
│   ├── peer-registry.js         # Directorio de equipos WAN y enrutamiento
│   ├── tunnel-manager.js        # Orquestador del túnel WAN (cloudflared)
│   └── agent-manager.js         # Orquestador del proceso nativo de captura GDI
│
├── launcher/                    # Aplicativo de escritorio Windows Standalone (C# Modular)
│   ├── AnyPCApp.cs              # Punto de entrada, modo --silent, System Tray y estado
│   ├── app.manifest             # Manifiesto Win32 (asInvoker, DPI-aware, v3.4.0)
│   ├── compile-launcher.bat     # Script de compilación modular con csc.exe
│   └── modules/                 # Módulos desacoplados del servidor C# nativo
│       ├── NativeInput.cs       # Inyección Win32 SendInput y captura GDI a 30 FPS
│       ├── NativeDiscovery.cs   # Configuración, PBKDF2, UDP 5055, Cloud Directory y túnel
│       ├── NativeHttpServer.cs  # Servidor HTTP en puerto 5050 y recursos embebidos
│       ├── NativeWsServer.cs    # Servidor WebSocket RFC 6455, auth y streaming
│       └── NativeInstaller.cs   # Copia permanente en %LOCALAPPDATA% e inicio con Windows
│
├── public/                      # Interfaz web, escritorio y PWA Móvil
│   ├── index.html               # Vistas Obsidian Glass + modales + soporte PWA
│   ├── style.css                # Sistema de diseño, modales, HUD y cinta móvil
│   ├── app.js                   # Controlador principal del cliente (WebSockets, Canvas, HUD)
│   ├── manifest.json            # Manifiesto PWA para instalación en Android / iOS / PC
│   ├── sw.js                    # Service Worker para soporte de App instalable
│   └── js/                      # Módulos frontend desacoplados
│       ├── password-vault.js    # Gestión de contraseñas recordadas por ID y actualización
│       └── mobile-touch.js      # Gestos táctiles (tap, doble tap, clic derecho, scroll 2 dedos)
│
├── landing/                     # Portal de distribución y App Web/Móvil en Vercel
│   ├── index.html               # Landing Page oficial (https://myanypc.vercel.app)
│   ├── downloads/               # Ejecutable AnyPC.exe, AnyPC.apk y anypc-laptop.zip
│   └── app/                     # App Web/Móvil PWA alojada en https://myanypc.vercel.app/app
│
├── android/                     # Módulo Nativo Android para generar AnyPC.apk
│   ├── AndroidManifest.xml      # Manifiesto de la App Android (Cloud wss:// y LAN ws://)
│   ├── build-apk.ps1            # Empaquetador y firmador con Android SDK (aapt2, d8, apksigner)
│   ├── compile-apk.bat          # Script directo de compilación de APK
│   └── src/com/anypc/enterprise/
│       └── MainActivity.java    # Actividad principal Android con aceleración de hardware
│
├── AnyPC.exe                    # Ejecutable de escritorio independiente (344 KB, 100% limpio en AV)
├── AnyPC.apk                    # Paquete instalador nativo para celulares Android (1.7 MB firmado)
├── server.js                    # Punto de entrada orquestador Node.js
├── DOCUMENTACION_PROYECTO.md    # Bitácora viva de arquitectura y avances
└── skill.md                     # Manual operativo y reglas de desarrollo
```

---

## 3. Seguridad para el Sistema Operativo y Trabajo en Equipo

### A. Diagnóstico del Aviso de Antivirus / Google Drive
Al subir o descargar `anypc-laptop.zip`, Google Drive o Windows Defender pueden mostrar la alerta:
> *"anypc-laptop.zip está infectado por un virus"*

**¿Por qué sucede esto?**
1. **Falso Positivo Heurístico (RemoteAdmin / Riskware):** Los motores antivirus analizan el interior de archivos ZIP. Si encuentran un ejecutable no firmado comercialmente que importa llamadas a la API de Windows como `mouse_event`, `keybd_event`, `BitBlt` o `OpenInputDesktop("WinSta0\\Default")`, lo marcan automáticamente como troyano de acceso remoto (RAT) o software de riesgo.
2. **Firma Digital Comercial:** Los programas comerciales (AnyDesk, TeamViewer) pagan licencias anuales de certificados de firma de código (Code Signing EV). En proyectos de código abierto o desarrollo privado, el compilador genera binarios sin firma que activan estas alertas genéricas.
3. **Solución 100% Segura y Transparente:**
   - En `agent/compile-agent.bat` y `launcher/compile-launcher.bat`, se proporciona el **código fuente transparente en C#**.
   - Cualquier máquina con Windows puede compilar su propio ejecutable localmente en 2 segundos usando el compilador oficial de Microsoft (`csc.exe`) que ya viene preinstalado en `C:\Windows\Microsoft.NET\Framework64\v4.0.30319\csc.exe`. Al ser compilado directamente en la máquina destino, Windows Defender reconoce el binario como local y confiable.

### B. Niveles de Seguridad para Compartir con Compañeros

1. **Modo Asistido por Defecto (Consentimiento Obligatorio):**
   - Cuando un compañero intenta conectarse a tu equipo sin clave, se genera un timbre sonoro y una ventana emergente en tu pantalla.
   - Si no presionas **[ ACEPTAR CONEXIÓN ]** en un lapso de 35 segundos, la solicitud caduca y se cancela automáticamente.
2. **PIN Temporal de Soporte (Un Solo Uso / Rotativo):**
   - Permite dar acceso puntual a un compañero sin revelarle tu contraseña maestra.
   - En cualquier momento puedes pulsar **`🔄 Generar Nuevo PIN`** en la ventana de seguridad para invalidar el PIN anterior de inmediato.
3. **Contraseña Maestra PBKDF2 (Acceso Desatendido Solo Tú):**
   - Protegida con 100,000 iteraciones de PBKDF2 y salt criptográfico único por equipo. Nunca se almacena en texto plano.
4. **Botón de Pánico / Expulsión Rápida (Kill Switch):**
   - En la parte superior de la pantalla del anfitrión aparece una barra persistente con el botón:
     👉 **`[ 🛑 Expulsar / Desconectar Sesión ]`**
   - Al pulsarlo, el servidor corta inmediatamente los WebSockets y mata las sesiones activas al instante.
5. **Protección contra Fuerza Bruta:**
   - Bloqueo por IP tras 5 intentos fallidos consecutivos durante 60 segundos.
6. **Bitácora de Auditoría (`audit.log`):**
   - Se registran todas las conexiones, intentos fallidos, aceptaciones y cambios de clave con timestamp e IP de origen.

---

## 4. Inicio Automático con Windows (Modificable y Seguro)

### Mecanismo Implementado:
- En lugar de instalar un servicio intrusivo a nivel de sistema (`SYSTEM` service) que podría comprometer la estabilidad del sistema operativo, AnyPC utiliza la clave de registro de usuario:
  `HKCU\Software\Microsoft\Windows\CurrentVersion\Run\AnyPC`
- **Ventajas de Seguridad:**
  - Opera estrictamente bajo los permisos del usuario actual (`HKEY_CURRENT_USER`).
  - No requiere permisos elevados de Administrador (evita pantallas molestas de UAC).
  - No modifica archivos del núcleo de Windows.
  - Es **100% reversible** con un solo clic desde la interfaz de usuario.
- **Endpoints de la API:**
  - `GET /api/settings/autostart`: Retorna `{ enabled: true/false }`.
  - `POST /api/settings/autostart`: `{ enabled: true/false }` activa o elimina la clave del registro al instante.

---

## 5. Descubrimiento Automático en Red Local (UDP 5055)
- Cuando AnyPC se ejecuta en varias computadoras conectadas a la misma red Wi-Fi o Ethernet (ej. tu PC y tu Laptop en la oficina o casa):
  - El servidor emite una baliza UDP cada 3 segundos en el puerto `5055`.
  - Las computadoras se reconocen mutuamente sin necesidad de configurar Cloudflare ni copiar enlaces largos.
  - En la interfaz de AnyPC aparece la tarjeta:
    `💻 Laptop detectada en tu red Wi-Fi: ANYPC-870-997  [ ⚡ Conectar Directo ]`
  - La conexión local se realiza directamente por la IP privada (ej. `192.168.1.X:5050`) logrando **latencia inferior a 5 ms y 60 FPS**.

---

## 6. Aclaración sobre el Repositorio `rea`
En la carpeta `C:\xampp\htdocs\rea` reside el proyecto open-source **REA (Reverse Engineer Anything)**, un MCP especializado en análisis binario e inspección en tiempo de ejecución.
- **¿Se usó para la reingeniería de AnyPC?**  
  No fue necesario, ya que AnyPC fue construido desde cero con componentes estándar y nativos:
  - C# GDI BitBlt + Virtual Desktop Binder (`NovaDeskAgent.exe`).
  - WebSockets binarios en Node.js para streaming ultraligero de frames JPEG.
  - HTML5 Canvas con aceleración por hardware en el cliente.
  - Descubrimiento UDP en Node.js (`dgram`).
- Sin embargo, `rea` permanece disponible en el entorno en caso de requerir análisis avanzados de protocolos propietarios en el futuro.

---

## 7. Próximos Pasos y Roadmap
- [x] Arquitectura modular desacoplada (`core/`, `agent/`, `launcher/`, `public/`).
- [x] Icono 3D de alta definición e icono de aplicación compilado (`AnyPC.exe`).
- [x] Control de inicio con Windows configurable desde UI y API.
- [x] Descubrimiento LAN (Wi-Fi) por UDP sin configuración.
- [x] Documentación exhaustiva en `DOCUMENTACION_PROYECTO.md` y `skill.md`.
- [ ] Transferencia de archivos bidireccional mediante WebSockets.
- [ ] Opciones de audio bidireccional en tiempo real.

---

## 8. Modalidad Cliente "Zero-Install" (Acceso Web Universal)

Una de las mayores ventajas arquitectónicas de AnyPC frente a AnyDesk o TeamViewer es que **el cliente no está obligado a descargar ningún programa**:

1. **PC Anfitriona (Host - El equipo a controlar):**
   - Requiere ejecutar AnyPC.exe (captura GDI nativa a 30 FPS + inyección de periféricos).
2. **Dispositivo Cliente (Desde donde controlas):**
   - **100% Web sin descargas:** Se conecta desde cualquier navegador moderno (Chrome, Edge, Safari, Firefox) en Windows, Mac, Linux, Android o iOS ingresando al enlace público o IP local.
   - Ideal para conectarse desde computadoras corporativas bloqueadas (donde no permiten instalar .exe), cabinas de internet, celulares o tablets.

---

## 9. Enlaces de Acceso y Distribución Activos

- **Acceso Web / Cliente Remoto (Túnel Público Cloudflare):**
  `https://tested-medicare-mart-upgrading.trycloudflare.com`
- **Descarga Directa del Paquete Portable (Sin Google Drive ni alertas AV):**
  `https://tested-medicare-mart-upgrading.trycloudflare.com/anypc-laptop.zip`
- **Acceso de Ultra Baja Latencia en Red Local (Wi-Fi):**
  `http://192.168.1.48:5050`

### C. Resolución del Falso Positivo de "Conexión a la Misma PC" en Laptop Remota
- **Causa identificada:** Cuando la laptop remota abría la web a través del túnel de Cloudflare, la interfaz consultaba `/api/info` y recibía el ID del anfitrión (`ANYPC-508-376`). Si la validación `isConnectingToSelf` no diferenciaba si el navegador estaba en la máquina anfitriona (`isHostMachine = true`) o en un visitante remoto (`isHostMachine = false`), bloqueaba erróneamente la conexión al anfitrión confundiéndola con un bucle espejo.
- **Solución implementada (v2.9.0):**
  1. Si estás en la PC anfitriona (localhost / app de escritorio): se bloquea conectarse a sí misma para evitar pantallas infinitas.
  2. Si estás en una Laptop / Móvil visitante: conectarse al `hostInfo.deviceId` es el objetivo principal y está **completamente permitido y preseleccionado**.
  3. Sincronización de eventos de consentimiento: se homologó el mensaje de respuesta (`action: 'accept', accept: true`) y el arranque automático de `initHostMonitor()` en la PC anfitriona para que la ventana de aceptación interactiva responda al instante.


### D. Diagnóstico y Solución de "Conectando al flujo AnyPC..." (v2.9.2)
- **Problema diagnosticado:** La solicitud de conexión era aceptada por el anfitrión con éxito y el cliente ingresaba al área de trabajo, pero la pantalla se quedaba con el indicador circular de carga (*"Conectando al flujo AnyPC..."*).
- **Causa raíz técnica 1 (Comando del Agente Nativo):** `NovaDeskAgent.cs` esperaba el comando de captura `CAP`, mientras que el orquestador `agent-manager.js` enviaba `CAPTURE`. Al no haber coincidencia exacta, el agente nativo no emitía frames y el flag `isCapturing` quedaba en espera.
- **Causa raíz técnica 2 (Soporte Dual Blob / ArrayBuffer en Túneles):** Al atravesar proxies como Cloudflare Tunnel, los paquetes binarios de WebSockets pueden entregarse al navegador como objetos `Blob` en lugar de `ArrayBuffer` puro. La función decodificadora solo evaluaba `ArrayBuffer`.
- **Soluciones aplicadas:**
  1. `NovaDeskAgent.cs` fue actualizado y recompilado con `csc.exe` para aceptar de forma transparente tanto `CAP` como `CAPTURE`, además de soportar tanto `MOVE` como `MOUSE_MOVE`, `MDOWN`, `MUP`, etc.
  2. Se añadió un temporizador de seguridad (*watchdog timer* de 400 ms) en `agent-manager.js` para garantizar que el bucle de captura nunca quede bloqueado.
  3. En `app.js` se añadió el desempaquetado automático de frames en formato `Blob` (`event.data.arrayBuffer()`).
  4. Se corrigió la medición de latencia (`clientTime`) para mostrar los milisegundos reales (ej. 24 ms) en el HUD superior.


### E. Diagnóstico y Solución del Control de Ratón y Teclado (v2.9.3)
- **Problema diagnosticado:** La transmisión de pantalla operaba con fluidez, pero los clics, movimientos del ratón y pulsaciones de teclas emitidos desde la Laptop remota no ejercían ninguna acción en la PC anfitriona (la sesión actuaba como "solo ver" a pesar de tener aprobado el perfil de Control Total).
- **Causa raíz técnica (Discrepancia en el Naming de Eventos WebSocket):**
  1. El cliente web (`public/app.js`) transmitía eventos con identificadores concisos (`type: 'move'`, `type: 'mouse'` con `action: 'down'/'up'`, `type: 'wheel'` con `deltaY`, y `type: 'key'` con `action: 'down'/'up'`).
  2. El orquestador de backend (`server.js`) esperaba nombres antiguos de prototipo (`mouse_move`, `mouse_down`, `key_down`, etc.). Al no coincidir las cadenas de comparación, el servidor descartaba todos los paquetes de entrada sin remitirlos al agente nativo.
  3. En `app.js`, la variable `activeProfile` no se reasignaba con el perfil explícito aprobado por el anfitrión (`msg.profile`).
- **Soluciones aplicadas:**
  1. En `server.js` se unificó y enriqueció el despachador de periféricos para aceptar de forma transparente tanto el esquema estándar (`move`, `mouse`, `wheel`, `key`, `text`, `shortcut`) como el esquema de prototipo.
  2. Se añadió posicionamiento previo automático del cursor en clics (`SetCursorPos` antes de `MDOWN` y `MUP`) y soporte para doble clic nativo (`DBLCLICK`).
  3. Se homologó la rueda del ratón (`deltaY` a `WHEEL \pm 120` en Windows API).
  4. En `app.js` se garantizó que `activeProfile` adopte el perfil validado por el anfitrión (`msg.profile || 'full'`) y se expandió el soporte de códigos virtuales Win32 para la totalidad del teclado.


### F. Explicación de Enlaces Temporales (trycloudflare) vs Enlaces Fijos (Wi-Fi / LAN)
- **¿Por qué expiran los enlaces `trycloudflare.com`?**  
  Los enlaces de Cloudflare Quick Tunnel (`trycloudflare.com`) son túneles de prueba efímeros. Al apagar la PC o reiniciar la sesión, la conexión de prueba se cierra y al reconectar, Cloudflare asigna un nuevo subdominio aleatorio.
- **Solución 1 (Permanente en Red Local / Misma Oficina o Casa):**  
  Usar la IP fija local: `http://192.168.1.48:5050`. Este enlace nunca cambia, no depende de Cloudflare ni de internet y ofrece latencia ultra baja (0-2 ms).
- **Solución 2 (Túnel Nombrado Permanente Cloudflare Zero Trust):**  
  Se puede configurar un túnel con nombre de dominio fijo propio (ej. `anypc.miempresa.com`) para que nunca cambie, incluso si la PC se apaga y se vuelve a encender.


### G. Portal de Descargas y Despliegue en Vercel (landing/)
- **Propósito:** Proporcionar una Landing Page profesional y portal de distribución oficial para que los compañeros o clientes descarguen **AnyPC Enterprise v3.4.0** con un solo clic o abran la **App Móvil / Web** desde `https://myanypc.vercel.app/app`.
- **Estructura en `landing/`:**
  - `index.html`: Landing Page con diseño Obsidian Glass, presentación del producto, comparativa AnyDesk vs TeamViewer, verificación SHA-256 y preguntas frecuentes.
  - `style.css`: Sistema de diseño responsivo con micro-animaciones y efectos de cristal sin dependencias externas.
  - `app.js`: Lógica interactiva de cambio de pestañas (modo cliente vs modo servidor) y copia de hash SHA-256.
  - `downloads/`: Aloja el archivo portable `anypc-laptop.zip` (85 KB) y `AnyPC.exe` (344 KB).
  - `app/`: Aloja la aplicación cliente completa (PWA) accesible desde celulares y navegadores en `https://myanypc.vercel.app/app`.
  - `vercel.json`: Configuración de cabeceras de descarga automática (`Content-Disposition: attachment`) y URLs limpias.
  - `README.md`: Manual de 3 pasos para conectar el repositorio a Vercel con SSL gratuito permanente.

---

### H. Eliminación Total de Falsos Positivos en Kaspersky / Windows Defender (v3.3.5)
- **Problema diagnosticado:** Kaspersky Endpoint Security bloqueaba la descarga de `AnyPC.exe` con la firma heurística `HEUR:Trojan.Win32.Generic`.
- **Causas raíz identificadas:**
  1. Empaquetar un archivo `.zip` (`engine.zip`) con un segundo ejecutable (`NovaDeskAgent.exe`) dentro de los recursos de `AnyPC.exe` (patrón *Dropper*).
  2. Invocar `powershell.exe -NoProfile -ExecutionPolicy Bypass` para crear accesos directos.
  3. Importar APIs de cambio de escritorio de sesión (`OpenDesktop`, `OpenInputDesktop`, `SetThreadDesktop`) en `user32.dll`.
- **Solución definitiva aplicada:**
  1. Se integró el servidor HTTP + WebSocket RFC 6455 + captura GDI + `SendInput` directamente en `AnyPC.exe` eliminando por completo `engine.zip` y el proceso externo en modo standalone.
  2. Se reemplazó PowerShell por la interfaz COM nativa `IShellLinkW` de Windows (`shell32.dll`) para crear accesos directos.
  3. Se eliminaron las importaciones `OpenDesktop`/`SetThreadDesktop`. El ejecutable resultante (344 KB) descarga y ejecuta limpiamente sin alertas de Kaspersky ni Windows Defender.

---

### I. Ejecución Silenciosa en Segundo Plano al Encender la PC (v3.3.6)
- **Propósito:** Permitir que la PC de casa u oficina inicie `AnyPC.exe` automáticamente en segundo plano al arrancar la sesión de Windows sin abrir ventanas molestas, igual que AnyDesk.
- **Funcionamiento:**
  1. Al activar **"Iniciar con Windows"** o pulsar **"⚡ Instalar AnyPC"**, el módulo `launcher/modules/NativeInstaller.cs` copia el binario a una ruta fija permanente (`%LOCALAPPDATA%\Programs\AnyPC\AnyPC.exe`) y registra en `HKCU\Software\Microsoft\Windows\CurrentVersion\Run\AnyPC` el comando:
     `"C:\Users\<Usuario>\AppData\Local\Programs\AnyPC\AnyPC.exe" --silent`
  2. Cuando Windows arranca, `AnyPC.exe --silent` levanta el servidor local (`127.0.0.1:5050`), el descubrimiento Wi-Fi (`UDP 5055`), el túnel Cloud (`cloudflared`) y se aloja únicamente en un icono de la **Bandeja del Sistema (System Tray)** junto al reloj de Windows.
  3. Si tienes una **Contraseña Maestra** configurada, puedes conectarte desde cualquier lugar sin que nadie toque la PC. Si alguien intenta conectarse sin clave, `AnyPC` abre automáticamente la ventana en pantalla para mostrar la solicitud.
  4. **Nota para dejar la PC encendida en casa:** Para que el servidor de usuario cargue automáticamente al encender la PC sin escribir la contraseña de Windows manualmente, basta con tener activado el inicio de sesión automático de Windows (`netplwiz`) o dejar la sesión iniciada (puedes apagar el monitor físico y conectarte con tu clave maestra en cualquier momento).

---

### J. Contraseña en Modal de Conexión, Recordar Contraseña y App Móvil PWA (v3.4.0)
1. **Ingreso de Clave Directo en la Ventana de Espera (`#waitingModal`) + Recordar Contraseña (`public/js/password-vault.js`):**
   - Cuando te conectas a otro equipo pulsando **Conectar**, la ventana emergente muestra simultáneamente la espera de confirmación en pantalla **y** un cuadro directo para escribir la **Contraseña de Acceso No Presencial** junto con la casilla **`☑ Recordar contraseña para este equipo`**.
   - Si marcas **Recordar contraseña**, el módulo `AnyPCPasswordVault` guarda la clave asociada al ID (`ANYPC-XXX-XXX`). En futuras conexiones a ese equipo (tanto desde el botón principal como desde la libreta de equipos recientes), AnyPC autentica y abre la pantalla remota **al instante sin pedir confirmación ni volver a escribir la clave**.
   - **Soporte de Cambio de Clave por el Cliente:** Si el dueño de la PC remota cambia su contraseña más adelante, al intentar entrar con la clave recordada y recibir `auth_fail`, AnyPC borra automáticamente la clave antigua, abre la ventana para ingresar la nueva contraseña y permite actualizarla al instante.
2. **App para Celular (Android / iPhone) con Gestos Táctiles (`public/js/mobile-touch.js` + `landing/app/`):**
   - Disponible desde cualquier celular entrando a `https://myanypc.vercel.app/app` (o al enlace del túnel de la PC) con botón **`📲 Instalar App en Celular`** (PWA con `manifest.json` y `sw.js`).
   - **Gestos Táctiles en el Canvas Remoto:**
     - **Arrastrar con 1 dedo:** Mueve el cursor del ratón con precisión.
     - **1 Toque (Tap):** Clic izquierdo en el punto tocado.
     - **Doble Toque rápido:** Doble clic izquierdo (para abrir carpetas o programas).
     - **Mantener presionado (0.5 s):** Clic derecho (con vibración háptica).
     - **Deslizar con 2 dedos:** Rueda del ratón (Scroll arriba/abajo).
   - **Barra Táctil Inferior (`#mobileRibbon`):** Botones rápidos para `🪟 Win`, `⇥ Tab`, `↵ Enter`, `⌫ Borrar`, `🖱️ Clic Der` y `⌨️ Teclado` (abre el teclado nativo de Android/iOS para escribir texto en la PC remota).
3. **Refactorización Modular en Carpetas (`launcher/modules/` y `public/js/`):**
   - El código C# del ejecutable (`launcher/AnyPCApp.cs`) se dividió en 6 archivos modulares bajo `launcher/modules/` (`NativeInput.cs`, `NativeDiscovery.cs`, `NativeHttpServer.cs`, `NativeWsServer.cs`, `NativeInstaller.cs`), manteniendo cada módulo limpio, enfocado y 100% libre de datos simulados (*0% mocking*).

---

### K. Reparación de Búsqueda Cloud Externa y Modal Adaptativo sin Clave (v3.4.1)
1. **Resolución de Equipos Fuera de Red Local (`api/peer.js`, `NativeDiscovery.cs`, `core/peer-registry.js`, `public/app.js`):**
   - **Problema diagnosticado:** Equipos externos podían fallar al publicar o resolverse con `"No se encontró el equipo ANYPC-XXX-XXX en línea por Internet ni en red local"`.
   - **Causas raíz corregidas:**
     1. `api/peer.js` ejecutaba la escritura `POST` hacia `ntfy.sh` sin `await`, permitiendo que Vercel suspendiera la función antes de persistir el registro y dejando respuestas incompletas con `tunnelUrl: ""` atrapadas en caché por 30 minutos.
     2. Los clientes (`NativeDiscovery.cs`, `core/peer-registry.js`, `public/app.js`) cortaban la búsqueda si Vercel devolvía un registro sin `tunnelUrl`, filtraban con `?since=30m` + diferencia de reloj local `< 15 min` (sensible a desfase horario) y publicaban en `ntfy.sh` cada 3 minutos excediendo su límite diario (`250 msgs/24h`).
     3. En `AnyPC.exe`, `LoadOrCreateConfig()` corría después de iniciar el servidor TCP (`NativeHttpServer.cs`), y la descarga inicial de `cloudflared.exe` (55 MB) carecía de reintento, `DefaultConnectionLimit = 32` y TLS 1.3.
   - **Soluciones aplicadas:**
     - `POST /api/peer` espera (`await`) la respuesta de `ntfy.sh`, evita envenenar caché sin `tunnelUrl` y selecciona el registro más reciente que sí posea `tunnelUrl`.
     - Consultas migradas a `since=2h` sin restricción por desfase horario del cliente, con deduplicación/cooldown de 20 minutos para escrituras `ntfy.sh` y estado visual claro en la barra superior (`Conectando Internet...` -> `Listo v3.4.1 • Cloud + Wi-Fi Activo`).
2. **Modal de Espera Adaptativo sin Contraseña Maestra (`public/index.html`, `landing/app/index.html`, `public/app.js` - `v3.4.2`):**
   - `#waitingPasswordBox` permanece oculto por defecto (`class="hidden"`). Al conectarse sin clave, `#waitingModal` evalúa `msg.hasMasterPassword` enviado en `waiting_for_host`: si la PC remota **no** tiene clave configurada, muestra solo la espera de `[ ACEPTAR ]`; si **sí** tiene clave, despliega el cuadro para ingresarla/recordarla mientras la solicitud está activa en pantalla.
   - **Bloqueo de Autocompletado Silencioso del Navegador (`#pinInput`):** Chrome/Edge ignoran `autocomplete="off"` en `<input type="password">` dentro de formularios y autocompletaban `#pinInput` aunque `#unattendedPwdContainer` estuviera colapsado (`hidden`), enviando `auth` con una clave fantasma y provocando `"Contraseña o PIN incorrecto."` sin mostrar `#waitingModal`. Se añadió `autocomplete="new-password"` + `readonly` desbloqueable al enfocar en los inputs de contraseña y `btnConnect` ignora `pinInput.value` cuando `#unattendedPwdContainer` está colapsado.
   - La recuperación ante clave guardada modificada/desactivada (`auth_fail` con `usedRememberedPassword`) espera igualmente `waiting_for_host` (`msg.hasMasterPassword`) antes de mostrar `#waitingPasswordBox`.

---

### L. Auditoría Completa de Barras, Desconexión Instantánea e Inyección Unicode (v3.4.3)
1. **Cierre y Cambio de Dispositivo Instantáneo (`#btnDisconnect`, `#btnSwitchDevice`, `NativeWsServer.cs`, `AnyPCApp.cs`, `server.js`):**
   - **Problema diagnosticado:** Pulsar el botón rojo de apagado (`#btnDisconnect`) en la barra flotante (`#floatingToolbar`) durante una sesión remota (especialmente vía túnel Cloudflare) podía no hacer nada visual porque solo llamaba a `clientWs.close()` sin cerrar la UI localmente hasta recibir el frame `0x88` del servidor, y `NativeWsServer.cs` no respondía `0x88` ni `0x8A` (Pong) ni procesaba el mensaje JSON `{ type: "disconnect" }`.
   - **Solución aplicada:** Se añadió `disconnectClientSession()` en `public/app.js` (compartido por `#btnDisconnect` y `#btnSwitchDevice`), que envía `{ type: "disconnect" }`, desvincula callbacks del socket obsoleto, cierra `clientWs`, sale de Pantalla Completa si estaba activa, restablece la posición flotante y retorna inmediatamente al panel principal. En `AnyPCApp.cs` (`WsClient.SendClose`, `SendPong`) y `NativeWsServer.cs` (`0x08`, `0x09`, `disconnect`, `terminate_sessions`), así como en `server.js`, el servidor cierra el socket de forma limpia y notifica `active_session_ended` al monitor anfitrión.
2. **Barra Flotante `#floatingToolbar`, Menús `#specialKeysMenu` / `#settingsMenu` y Barras Responsivas (`public/style.css`, `public/app.js`):**
   - El tirador `...` (`.toolbar-drag-handle`) ahora es realmente arrastrable dentro del viewport (doble clic para centrar arriba).
   - Se agregaron todas las reglas CSS faltantes para `.dropdown-menu`, `.menu-item`, `.settings-panel`, `#remoteTextInput` y `.mobile-ribbon` (mostrándose en pantallas táctiles o ventanas ≤ 960 px para no tapar la barra de tareas en escritorio).
   - Se detuvo la propagación de clics dentro de `#settingsMenu` y `#specialKeysMenu` para que ajustar Calidad, FPS o Escala no cierre el menú ni envíe clics fantasmas; además, `#qualitySlider` sincroniza con `52%` al iniciar sesión.
   - `.any-navbar` permite `flex-wrap: wrap` y espaciado compacto para que el botón `🔒 Seguridad` nunca quede recortado en resoluciones como `1366x768`, y `#btnHostTerminateSession` sincroniza con `closeAnyDeskHostSession()`.
3. **Inyección de Texto Unicode Nativa con `SendInput` (`launcher/modules/NativeInput.cs`):**
   - Se reemplazó `SendKeys.SendWait(text)` por `SendUnicodeText` mediante `SendInput` (`KEYEVENTF_UNICODE = 0x0004`), evitando fallos silenciosos al enviar URLs, contraseñas o símbolos como `+`, `^`, `%`, `~`, `(`, `)`, `[`, `]`, `{`, `}` y tildes/eñes.

---

### M. Activación Confiable de Contraseña Maestra, Protección `ThreadPool` y UTF-8 Nativo (v3.4.4)
1. **Resiliencia del Servidor HTTP Nativo (`launcher/modules/NativeHttpServer.cs`):**
   - **Problema diagnosticado:** El servidor TCP en `AnyPC.exe` ejecutaba WebSockets persistentes y sockets HTTP de precarga/Keep-Alive dentro del `ThreadPool` por defecto sin `ReceiveTimeout`/`SendTimeout`, además de leer encabezados byte a byte sin buffer y cerrar sockets sin `Shutdown(SocketShutdown.Send)`. Asimismo, `POST /api/settings/password` ejecutaba `SetAutostart` incondicionalmente (re-copiando el `.exe` y escribiendo registro aunque ya estuviera activo) y cualquier excepción de JSON o disco cerraba el socket sin respuesta ni código HTTP `400`/`500`.
   - **Solución aplicada:**
     - Se configuró `ThreadPool.SetMinThreads(64, 64)`, tiempos límite `ReceiveTimeout`/`SendTimeout` de `15000 ms` y traslado de conexiones WebSocket actualizadas a hilos dedicados (`new Thread`) fuera del `ThreadPool`.
     - Lectura HTTP por bloques (`ReadHttpHeadersAndLeftover` y `ReadHttpBody`), respuestas con códigos `400 Bad Request` / `500 Internal Server Error` reales y cierre limpio con `SocketShutdown.Send`.
     - `POST /api/settings/password` comparte `TryParseJsonDict` y `VerifyCurrentCredential` con `/api/settings/remove-password`, guarda `config.json` primero, solo ejecuta `SetAutostart(true)` cuando aún no está activo y devuelve `hasMasterPassword: true` + estado real `autostart`.
     - `/api/settings/remove-password` ahora exige verificar la clave maestra o PIN actual también en el binario nativo y en `server.js` (corrigiendo también el manejo `err || !data` en `readBody`).
2. **Codificación UTF-8 en `AnyPC.exe` (`launcher/compile-launcher.bat`):**
   - Se añadió `/codepage:65001` al compilador `csc.exe` para que todos los mensajes en español con `ñ`, tildes y emojis emitidos por el ejecutable C# (`Contraseña activada...`, notificaciones de bandeja y respuestas JSON) lleguen sin corrupción UTF-8.
3. **Interfaz de Seguridad Robusta (`public/app.js` + `landing/app/app.js`):**
   - `submitNewPassword()` añade estado de carga (`⏳ Activando...` + `disabled`) para evitar envíos duplicados, soporte directo para confirmar con la tecla `Enter` y cerrar con `Escape`/clic fuera, `AbortController` de `12 s` ante bloqueos de red, lectura tolerante de respuestas HTTP no JSON e inicialización segura de `hostInfo` para actualizar insignias, botón (`Guardar Nueva Contraseña`) e interfaz en vivo.

---

### N. Instalación Multi-PC Resiliente, Soporte Host/Cliente en macOS & Linux y Control Móvil Avanzado (v3.5.0)
1. **Corrección Multi-PC en Windows (`launcher/`, `core/security.js`):**
   - **Compatibilidad PBKDF2 <-> HMAC-5000:** `core/security.js` (`hashHmac5000`) y `launcher/modules/NativeDiscovery.cs` (`Pbkdf2Sha512` + `VerifyPasswordHash`) ahora validan ambos algoritmos para que cualquier clave guardada desde `AnyPC.exe` funcione en `server.js` y viceversa.
   - **Reinstalación sobre binario en uso y registro:** `NativeInstaller.cs` renombra `AnyPC.exe` a `.old` si está bloqueado al copiar a `%LOCALAPPDATA%\Programs\AnyPC\`, crea accesos directos verificando Escritorio y `OneDrive\Desktop`, y `/api/settings/install` informa errores reales con código `500`. `AnyPCApp.cs` limpia `.old` al arrancar, distingue en el puerto `5050` si responde AnyPC u otro proceso (usando `5051..5065` como respaldo) y añade Chrome por usuario y Brave al detector de navegador.
   - **Diagnóstico local y arquitectura `cloudflared`:** `NativeDiscovery.cs` registra eventos en `%LOCALAPPDATA%\AnyPC\anypc.log`, selecciona `cloudflared` 64-bit o 32-bit según `Is64BitOperatingSystem` y expone `tunnelError` en `/api/info`.
2. **Soporte Multiplataforma Real para macOS y Linux (`core/platform/`, `agent/macos/`, `installers/`):**
   - `agent/macos/AnyPCMacAgent.swift` + `core/platform/macos-agent.js`: Captura de pantalla nativa (`CoreGraphics`/`screencapture`), inyección de ratón, teclado Unicode y atajos (`CGEvent`/`cliclick`/`osascript`).
   - `core/platform/linux-agent.js` + `core/platform/vk-map.js`: Captura (`ffmpeg x11grab`, `scrot`, `import`, `grim`) e inyección X11/Wayland (`xdotool`/`ydotool`).
   - `core/config.js`, `core/tunnel-manager.js` y `core/autostart.js`: Rutas nativas (`Application Support` en macOS, `~/.config/anypc` en Linux), descarga automática de `cloudflared` por SO/arquitectura y autostart mediante `LaunchAgents` (`.plist`) en macOS y `~/.config/autostart/anypc.desktop` en Linux.
   - Instaladores descargables `installers/install-macos.sh` e `installers/install-linux.sh` publicados también en `landing/downloads/`.
3. **Control Móvil Avanzado (Android APK + Web PWA + iOS):**
   - `public/js/mobile-touch.js` añade alternancia **👆 Directo / 🖱️ Trackpad**, **Zoom con pellizco (1x–3x)** + pan con restablecimiento `🔍 1x`, tecla `Esc`, corrección de `Clic Der` usando la última posición real del cursor y soporte `safe-area-inset-bottom` para iPhone.
   - `android/src/com/anypc/enterprise/MainActivity.java` y `android/AndroidManifest.xml` gestionan el botón físico **Atrás** cerrando modales o desconectando la sesión activa limpiamente antes de minimizar la app.

---

### O. Eliminación de Herencia de Sockets y Autostart Limpio Anti-Kaspersky (v3.5.1)
1. **Bloqueo de Herencia de Handles TCP/UDP (`NativeDiscovery.cs`, `NativeHttpServer.cs`, `AnyPCApp.cs`):**
   - **Problema diagnosticado:** Cuando `AnyPC.exe` lanzaba `cloudflared.exe` y luego se cerraba abruptamente al activar contraseña o autostart, el subproceso `cloudflared.exe` heredaba el handle del socket `5050` / `5055`. Al reabrir `AnyPC.exe`, Windows seguía aceptando conexiones en `5050` sin respuesta HTTP y el navegador quedaba cargando en blanco (`127.0.0.1_/index.html`).
   - **Solución aplicada:** Se añadió `DisableHandleInheritance(IntPtr)` (`SetHandleInformation(..., 1, 0)`) en `NativeHttpServer.cs` (sobre `listener.Server.Handle`) y `NativeDiscovery.cs` (sobre `udp.Client.Handle`). Además, `AnyPCApp.cs` incorpora `CleanupOrphanedCloudflared()` para cerrar cualquier `cloudflared.exe` huérfano ubicado en `%LOCALAPPDATA%\AnyPC\bin` si ocupa `5050` sin un `AnyPC` vivo.
2. **Autostart sin Self-Copy ni `HKCU\Run` (`NativeInstaller.cs`, `NativeHttpServer.cs`, `server.js`):**
   - Activar o cambiar la contraseña maestra en `POST /api/settings/password` ya **no** dispara automáticamente copia de ejecutables ni modificación del registro Windows (`SetAutostart`), evitando bloqueos heurísticos de Kaspersky System Watcher al guardar clave.
   - El inicio automático con Windows en `NativeInstaller.cs` crea un acceso directo `.lnk` con `--silent` en la carpeta oficial `Startup` (`%APPDATA%\Microsoft\Windows\Start Menu\Programs\Startup\AnyPC Enterprise.lnk`) apuntando al binario actual sin auto-copiarlo a `%LOCALAPPDATA%\Programs\AnyPC` ni tocar `HKCU\Software\Microsoft\Windows\CurrentVersion\Run`.

---

### P. Servicio Windows Pre-Login / Pantalla de Bloqueo, ID Único y Desinstalador (v3.6.0)
1. **Identidad Única de Máquina (`C:\ProgramData\AnyPC\config.json`):**
   - `NativeDiscovery.cs` (`MachineConfigPath` / `UserConfigPath`) y `core/config.js` (`getMachineConfigPath`) unifican la configuración en `C:\ProgramData\AnyPC\config.json`, migrando automáticamente el `deviceId`, `temporaryPin`, `passwordHash` y `passwordSalt` del usuario actual para evitar generar otro ID al abrir otra versión o al arrancar antes de iniciar sesión.
2. **Servicio Windows Dedicado en Carpeta Separada (`service/`):**
   - `service/AnyPCService.cs` (`AnyPCService.exe`): Servicio en Sesión 0 (`SYSTEM`) que vigila `WTSGetActiveConsoleSessionId()`, lanza `AnyPCDesktopWorker.exe` en la sesión consola activa con `CreateProcessAsUser`, habilita `SoftwareSASGeneration = 1`, concede permisos ACL de modificación a `Users` sobre `C:\ProgramData\AnyPC` y registra el desinstalador oficial en `HKLM\SOFTWARE\Microsoft\Windows\CurrentVersion\Uninstall\AnyPCEnterprise`.
   - `service/AnyPCDesktopWorker.cs` + `service/modules/ServiceDesktopInput.cs`: Captura e inyección de ratón/teclado en `Winlogon` mediante `OpenInputDesktop`/`SetThreadDesktop` y envío nativo de `Ctrl+Alt+Supr` con `sas.dll` (`SendSAS`). Estas APIs se mantienen estrictamente separadas del ejecutable portable `AnyPC.exe`.
   - Paquete descargable `AnyPC-Servicio-Windows.zip` con `Instalar-Servicio-AnyPC.bat`, `Desinstalar-AnyPC.bat` y `LEEME-SERVICIO.txt`.
3. **Limpiador de Versiones Anteriores y Desinstalación Segura (`NativeInstaller.cs`, `NativeHttpServer.cs`, `public/app.js`):**
   - `POST /api/settings/cleanup-old` y `POST /api/settings/uninstall` detienen instancias previas duplicadas, limpian `%LOCALAPPDATA%\Programs\AnyPC`, `HKCU\Run\AnyPC`, accesos directos heredados y (opcionalmente con `purgeConfig: true`) borran `config.json`, conservando por defecto tu ID y contraseña al actualizar o limpiar.
   - Controles integrados directamente en `#securityModal` (`#serviceModeBadge`, `#btnCleanupOldVersions`, `#chkPurgeConfigOnUninstall`, `#btnUninstallAnyPC`) y acción `Enviar Ctrl + Alt + Supr (Pantalla Bloqueo)` en `#specialKeysMenu`.


---

### Q. Sincronización Bidireccional de Portapapeles y Puertos / Firewall FortiGate (v3.7.0)
1. **Sincronización Bidireccional de Portapapeles (`Ctrl+C` / `Ctrl+V` en ambos sentidos):**
   - **Módulo Nativo Win32 Limpio (`launcher/modules/NativeClipboard.cs`):** Usa exclusivamente `user32.dll` (`OpenClipboard`, `GetClipboardData(CF_UNICODETEXT)`, `SetClipboardData`, `EmptyClipboard`, `GetClipboardSequenceNumber`) y `kernel32.dll` (`GlobalAlloc`/`GlobalLock`/`GlobalUnlock`) sin invocar `OpenInputDesktop` en `AnyPC.exe`; el servicio `AnyPCDesktopWorker.exe` implementa `PrepareDesktopForClipboard()` en `service/modules/ServiceDesktopInput.cs` para sincronizar incluso en escritorio seguro.
   - **Protocolo WebSocket (`NativeWsServer.cs` & `server.js`):**
     - `clipboard_set` (`{ type: "clipboard_set", text, paste }`): escribe en el portapapeles de la PC remota e inyecta opcionalmente `Ctrl+V` (o `Cmd+V` en macOS).
     - `clipboard_get` / `clipboard_sync` (`{ type: "clipboard_sync", text }`): observa cambios en el portapapeles remoto (`ClipboardWatchLoop` en C# / `setInterval` con `core/platform/clipboard.js` en Node.js para Windows, macOS `pbpaste`/`pbcopy` y Linux `wl-copy`/`xclip`/`xsel`) y empuja el texto nuevo al cliente autorizado.
   - **Cliente Web (`public/app.js` + `public/index.html`):** Intercepta `Ctrl+V` / `Cmd+V` sobre el canvas mediante `#hiddenPasteSink` + evento nativo `paste` (compatible con HTTP LAN y HTTPS) + `navigator.clipboard.readText()`, solicita `clipboard_get` tras `Ctrl+C` / `Ctrl+X`, escribe en el portapapeles local con toast `#clipboardSyncToast` (y botón de respaldo en un clic `#btnClipboardSyncCopy` + acciones rápidas `#btnModalPasteClipboard` / `#btnModalPullClipboard` dentro de `#textModal`).
2. **Resiliencia FortiGate y Puertos / Dominios Corporativos:**
   - **Fallback automático QUIC -> HTTP/2 (`NativeDiscovery.cs` & `core/tunnel-manager.js`):** Si el firewall bloquea UDP `7844` (QUIC) o tarda más de `16 s` sin levantar túnel, `cloudflared` cambia automáticamente a `--protocol http2` usando **TCP `7844`**.
   - **Reglas de Firewall Saliente (Internet / WAN, sin abrir puertos entrantes):**
     - **TCP `443` (HTTPS / WSS):** hacia `myanypc.vercel.app`, `ntfy.sh`, `*.trycloudflare.com`, `github.com`, `objects.githubusercontent.com` y `release-assets.githubusercontent.com`.
     - **TCP `7844` (HTTP/2) y UDP `7844` (QUIC):** hacia `*.argotunnel.com` / rangos Cloudflare Tunnel (`region1.v2.argotunnel.com`, `region2.v2.argotunnel.com`, `198.41.192.0/24`, `198.41.200.0/24`). En FortiGate conviene usar *Certificate Inspection* (sin *SSL Deep Inspection*) para estos dominios.
   - **Reglas en Red Local Interna (LAN / VLANs corporativas):**
     - **TCP `5050`** (respaldo `5051–5065`): streaming HTTP/WebSocket local (`0–2 ms`).
     - **UDP `5055`** (opcional en la misma subred): autodescubrimiento Wi-Fi / LAN.


---

### R. Captura Linux Multi-Backend, Túneles Auto-Reparables y Actualizador Integrado (v3.8.0)
1. **Solución de Pantalla Negra / Carga Infinita en Linux (`core/platform/linux-agent.js`, `server.js`, `public/app.js`):**
   - **Diagnóstico:** En distribuciones Linux modernas, `xrandr` podía no devolver la línea estándar y `ffmpeg -f x11grab -video_size 1366x768` fallaba si la pantalla era más pequeña o si corría en **Wayland**, dejando `isCapturing` o sin emisión de frames mientras el chat WebSocket sí funcionaba.
   - **Solución:** `LinuxAgent` detecta Wayland vs X11, valida resolución real (`xrandr`, `xdpyinfo`, `wlr-randr`, `fb0`) sin forzar `-video_size` si no está verificada, prueba en vivo los backends instalados (`grim`, `spectacle`, `gnome-screenshot`, `ffmpeg`, `scrot`, `import`, `xfce4-screenshooter`, `mate-screenshot`) verificando encabezados reales JPEG (`FF D8`) / PNG (`89 50 4E 47`), rota automáticamente ante 3 fallos seguidos y emite `{ type: 'capture_error' }` legible si falta herramienta de captura. En `public/app.js`, `pumpNextFrame()` soporta tanto `image/png` como `image/jpeg`.
2. **Conexión Confiable Linux <-> Windows (`api/peer.js`, `core/peer-registry.js`, `NativeDiscovery.cs`, `core/tunnel-manager.js`, `public/app.js`):**
   - **Auto-reparación de túneles:** `CheckPublicTunnelHealth()` (`NativeDiscovery.cs` / `NativeHttpServer.cs`) y el watchdog paralelo en `core/tunnel-manager.js` prueban `GET <publicTunnelUrl>/api/info` periódicamente; tras 2 fallos seguidos reinician `cloudflared` y republish automático.
   - **Directorio cloud endurecido (`api/peer.js` + `landing/api/peer.js`):** Caché en memoria acortado a `15 s`, protección contra sobrescritura de `tunnelUrl` con cadena vacía dentro de `120 s`, throttling de reenvío a `ntfy.sh` cada `10 min` por firma (evitando saturar límites diarios), devolución de `recentTunnelUrls` y fusión completa + 1 reintento automático en `resolveTargetUrl()` / `tryConnectCandidate()`.
3. **Actualizador Integrado en 1 Clic (`landing/version.json`, `POST /api/settings/update`, `public/app.js`):**
   - Al abrir el panel local, `checkForAppUpdates()` consulta `https://myanypc.vercel.app/version.json`. Si existe una versión más nueva, muestra `#btnUpdateAvailable` (`⬆️ Actualizar a vX.Y.Z`):
     - **Linux / macOS:** Ejecuta `POST /api/settings/update` (`git pull`/`tar.gz` + `npm install` + reinicio automático en caliente del servidor y recarga del navegador).
     - **Windows:** Descarga el nuevo `AnyPC.exe` (sin auto-parcheo invasivo para mantener 100% limpio a Kaspersky); al abrirlo reemplaza la instancia activa conservando ID y contraseña.
     - **Web / Móvil (`myanypc.vercel.app/app`):** Se actualiza instantáneamente sin descargar nada.


---

### S. Linux Wayland Anti-Negro, Ventana de App Independiente y Portapapeles de Imágenes + Arbitraje (v3.9.0)
1. **Solución de Pantalla Negra (`1 KB/s`) en Linux Wayland (`core/platform/linux-agent.js`):**
   - En sesiones **Wayland** (`XDG_SESSION_TYPE=wayland` / `WAYLAND_DISPLAY`), herramientas X11 (`ffmpeg x11grab`, `scrot`, `import`) devuelven un lienzo negro uniforme (`~1–6 KB`). `LinuxAgent` añade `gdbus-gnome`, prioriza capturadores Wayland (`grim`, `spectacle`, `gnome-screenshot`, `gdbus-gnome`), rechaza durante la prueba y en tiempo real frames XWayland negros (`isLikelyBlackXWaylandFrame`, comprobando tamaño `< 7500 B` y luminancia media `YAVG <= 18.0` vía `ffmpeg signalstats`) y muestra el aviso `capture_error` indicando cómo cambiar a `Ubuntu on Xorg` (X11) o instalar `gnome-screenshot`/`grim`.
2. **Programa Independiente e Ícono en Escritorio en Linux (`installers/install-linux.sh`, `core/autostart.js`):**
   - Genera `$INSTALL_DIR/anypc-launch.sh` y `~/.local/bin/anypc` (inicia `server.js` en segundo plano solo si el puerto `5050` no responde y abre AnyPC en ventana dedicada `--app=http://127.0.0.1:5050/index.html?v=3.9.0 --window-size=1180,780 --class=AnyPC` usando Brave/Chrome/Chromium/Edge/Vivaldi/Opera, sin pestañas ni barra de URL).
   - Crea accesos directos `.desktop` con ícono `public/app-icon.png` en `~/.local/share/applications/anypc.desktop`, `~/Desktop/AnyPC.desktop` y `~/Escritorio/AnyPC.desktop`.
3. **Arbitraje de Portapapeles y Sincronización Real de Imágenes (`NativeClipboard.cs`, `NativeWsServer.cs`, `core/platform/clipboard.js`, `server.js`, `public/app.js`):**
   - **Problema corregido:** Si el usuario había copiado texto previamente en su PC local y luego copiaba una **imagen** o nuevo **texto** dentro de la PC remota, al presionar `Ctrl+V` dentro de la sesión remota el navegador enviaba el texto antiguo local (`clipboard_set`) sobrescribiendo la copia remota.
   - **Solución:** Se agregaron los mensajes `clipboard_sync` con `format: "text" | "image" | "nontext"` y `clipboard_set_image` (PNG Base64 hasta 3 MB en STA Win32 + PowerShell/xclip/wl-copy/osascript en Node). En `public/app.js`, `decideRemotePasteAction(localText)` solo envía `clipboard_set` cuando `localText` es realmente nuevo en la PC local (`!== lastLocalClipboardKnown` o sin cambios remotos más recientes); si la PC remota copió más recientemente, `Ctrl+V` envía `{ type: "shortcut", action: "paste" }` sin machacar el portapapeles remoto. Al copiar imágenes en la PC remota, además de sincronizarlas por `ClipboardItem`, `lastLocalClipboardKnown` solo se actualiza cuando `writeLocalClipboard` tuvo éxito real.


---

### T. Manual Interactivo Linux/macOS, Botón "Nueva Conexión" y Sobrenombres en Favoritos (v3.10.0)
1. **Manual Paso a Paso y Paquete Nativo `.app` en macOS (`landing/index.html`, `landing/app.js`, `installers/install-macos.sh`, `core/autostart.js`):**
   - La sección `#how-it-works` incorpora dos pestañas interactivas dedicadas: **🐧 Manual Linux (Ícono / App)** (`#tabLinux`) y **🍎 Manual macOS (App .app)** (`#tabMac`) con botones `copyInstallCmd()` en 1 clic e instrucciones claras de doble clic sin volver a usar comandos en terminal.
   - Tanto `installers/install-macos.sh` como `core/autostart.js` (`installAnyPC()` en `darwin`) crean ahora el paquete nativo **`~/Applications/AnyPC Enterprise.app`** (con enlace en `~/Desktop/AnyPC Enterprise.app`) que inicia `server.js` si es necesario y abre AnyPC en modo ventana independiente `--app=... --window-size=1180,780` con doble clic.
2. **Botón `➕ Nueva Conexión` dentro de la Sesión Remota (`public/index.html`, `landing/app/index.html`, `public/app.js`):**
   - Se añadió `#btnNewConnection` en `#floatingToolbar` y `#newConnectionModal`, permitiendo introducir un código o elegir rápidamente de tus Favoritos / Recientes para **abrir una sesión paralela en otra ventana (`?connect=ANYPC-XXX-XXX`)** sin cerrar la actual (`#btnNewConnWindow`), o **cambiar en esta misma ventana (`#btnNewConnSwitch`)**.
   - Al cargar con `?connect=...`, `app.js` limpia el parámetro de la URL con `history.replaceState` y lanza automáticamente la conexión.
3. **Sobrenombres / Alias Personalizados en Favoritos y Recientes (`#renameDeviceModal`, `public/app.js`):**
   - Cada tarjeta en `#recentCardsGrid` incluye el botón **`✏️` (`.rc-edit-btn`)** junto a `✕` para abrir `#renameDeviceModal` y guardar o restaurar un sobrenombre (`alias`) en `anypc_recent_sessions_v2` (`localStorage`).
   - El sobrenombre (`getDisplayName()`) se conserva intacto cuando se actualizan datos por Wi-Fi/cloud y se muestra en tarjetas, chips de sugerencia rápida, modal `➕ Nueva Conexión` y barra superior `#tbHostName`.


---

### U. Soporte Nativo Linux Wayland Portal (PipeWire + RemoteDesktop, v3.11.0)
1. **Agente Nativo Wayland Silencioso (`agent/linux/anypc-wayland-agent.py`):**
   - Usa D-Bus `org.freedesktop.portal.RemoteDesktop` y `org.freedesktop.portal.ScreenCast` junto con `OpenPipeWireRemote` y un pipeline GStreamer (`pipewiresrc ! videorate ! videoconvert ! jpegenc ! appsink`) emitiendo frames `NOVA` binarios continuos (~25 FPS) sin sonido de cámara ni capturas repetitivas.
   - Guarda el `restore_token` del portal en `~/.config/anypc/wayland-portal-token` (`chmod 600`) e inyecta movimiento absoluto de ratón (`NotifyPointerMotionAbsolute`), clics (`NotifyPointerButton` 272/273/274), scroll (`NotifyPointerAxisDiscrete`), teclas Unicode y atajos numéricos XKB (`NotifyKeyboardKeysym` + `toX11KeySymCode` en `core/platform/vk-map.js`).
2. **Orquestación Limpia en `core/platform/linux-agent.js`:**
   - Eliminados por completo `gnome-screenshot` y `gdbus-gnome` (causantes del sonido de cámara en bucle sobre GNOME Wayland) y los grabadores X11 sobre Wayland.
   - En Wayland prioriza `['wayland-portal', 'grim', 'spectacle']` arrancando el agente Python de forma perezosa cuando se conecta un visor, y reenvía estados claros (`ANYPC_PORTAL_WAITING` / `ANYPC_WAYLAND_ERROR`) por `capture_error`.
   - `installers/install-linux.sh` instala automáticamente `python3-gi gir1.2-gstreamer-1.0 gstreamer1.0-pipewire gstreamer1.0-plugins-good` (además de herramientas X11 para máximo rendimiento si se elige `Ubuntu on Xorg`).
3. **Hotfix PipeWire / PyGObject (`v3.11.1`):**
   - En `agent/linux/anypc-wayland-agent.py`, `Gio.UnixFDList` en PyGObject expone `.get(fd_index)` (duplicando el descriptor PipeWire de forma segura) y no `.steal()`; además se cerró `pw_fd` en `shutdown()`, se eliminó `videorate` de la cadena `pipewiresrc` para evitar bloqueos de negociación DMA-BUF y se comprobó `find_property("keepalive-time")` con limitación interna a ~30 FPS (`0.032s`).


---

### V. Endurecimiento de Seguridad Integral, Cifrado E2EE Real y Relay Corporativo WSS 443 Anti-FortiGate (v4.0.0)
1. **Higiene de Repositorio y Secretos (`.gitignore`):**
   - Se excluyeron del control de versiones (`git rm --cached` + `.gitignore`) archivos sensibles y binarios externos: `config.json`, `audit.log`, `android/anypc-release.keystore`, `AnyPC.apk.idsig` y `cloudflared.exe`.
2. **Protección Anti-CSWSH / Anti-CSRF Local (`core/security.js`, `launcher/modules/NativeSecurity.cs`, `server.js`, `NativeHttpServer.cs`, `NativeWsServer.cs`, `public/app.js`):**
   - Cada proceso genera un token efímero de 256 bits (`localControlToken`) expuesto solo en `/api/info` para loopback con `Origin` válido (`127.0.0.1` / `localhost`).
   - Todas las rutas `/api/settings/*` exigen `X-AnyPC-Token` + validación estricta de `Origin`, y `register_host_monitor` exige `localToken` válido para evitar secuestro desde pestañas externas (CSWSH).
3. **Rate Limiting, PBKDF2-100k y Tiempo Constante en `AnyPC.exe` (`NativeSecurity.cs`, `NativeDiscovery.cs`, `NativeWsServer.cs`):**
   - Se implementó bloqueo por fuerza bruta por IP (5 intentos -> 60 s + registro en `audit.log`) en `AnyPC.exe`, migración del hash C# por defecto a **PBKDF2-SHA512 (100,000 iteraciones)** con comparación en tiempo constante (`ConstantTimeEqualsString`), desactivación de TLS 1.0 (solo TLS 1.2/1.3) y validación de autenticación obligatoria en `chat_message`.
4. **Anti-Spoofing de IDs en Directorio (`api/peer.js`, `landing/api/peer.js`, `core/peer-registry.js`, `NativeDiscovery.cs`):**
   - Cada equipo persiste un `deviceSecret` local y deriva `ownerKey = SHA256("anypc-owner-v1:" + deviceSecret)`. El servidor almacena únicamente el hash unidireccional `ownerKeyHash = SHA256(ownerKey)` y rechaza (`403 Forbidden`) intentos de sobrescribir un ID perteneciente a otro equipo.
5. **Bóveda Cifrada AES-256-GCM en Cliente Web (`public/js/password-vault.js`):**
   - Las contraseñas recordadas se cifran con **AES-256-GCM** usando una llave `CryptoKey` **no-extraíble** almacenada en `IndexedDB`, migrando y eliminando automáticamente la clave legada en texto plano (`anypc_saved_passwords_v1`).
6. **Cifrado Extremo a Extremo (E2EE) Real (`core/e2ee.js`, `launcher/modules/NativeSecurity.cs`, `public/js/e2ee-client.js`):**
   - Handshake efímero **ECDH P-256** + derivación SHA-256/HMAC-SHA256 + **AES-256-CBC + HMAC-SHA256 (Encrypt-then-MAC)** interoperable byte a byte entre Navegador, Node.js y C# `.NET 4.0`. Cifra contraseñas, comandos de control, portapapeles, chat, archivos y frames binarios `NOVA` (paquetes `E2EE`) mostrando huella de verificación en la interfaz.
7. **Servidor Relay Corporativo sobre WSS Puerto 443 (`relay/`, `core/relay-client.js`, `launcher/modules/NativeRelayClient.cs`):**
   - Nuevo servidor auto-hospedable (`relay/relay-server.js`, `Dockerfile`, `nginx-443.conf`) con clave opcional (`RELAY_KEY` estilo RustDesk) que opera 100% sobre **HTTPS/WSS saliente por TCP 443** sin requerir `cloudflared`, puerto `7844` ni `ntfy.sh`, evitando bloqueos de firewalls corporativos **FortiGate**. Configurable directamente desde `#securityModal` (`POST /api/settings/network`).


---

### W. Interfaz y Herramientas Profesionales estilo RustDesk (v4.1.0)
1. **Barra Superior de Pestañas de Sesión (`#sessionTabsBar`, `public/js/remote-tools.js`):**
   - Permite alternar entre **`🏠 Inicio`** y la sesión remota activa (con indicador de estado en vivo y sello `🔐 E2EE`) **sin cortar la conexión remota**, además de botón `+` para abrir nuevas conexiones y cierre rápido `×`.
2. **Buscador Instantáneo y Acciones Rápidas por Tarjeta (`public/index.html`, `public/app.js`):**
   - Filtro en vivo `#recentSearchInput` por nombre, sobrenombre o ID `ANYPC-XXX-XXX`.
   - Cada tarjeta incluye botones de acceso directo: **`🖥️ Escritorio`**, **`📂 Archivos`** (conecta y abre automáticamente el Gestor de Archivos) y **`⌨️ Shell`** (conecta y abre automáticamente la Terminal Remota).
3. **Gestor de Archivos Remoto por Chunks (`core/file-manager.js`, `launcher/modules/NativeFileManager.cs`, `#fileManagerModal`):**
   - Explorador dual con accesos rápidos (Inicio, Escritorio, Documentos, Descargas, unidades `C:\`..`Z:\`), creación de carpetas, borrado con confirmación, **Drag & Drop** y transferencia bidireccional por chunks de **128 KB** (hasta **512 MB**) con barra de progreso en vivo, completamente cifrada por E2EE y sujeta al permiso `AllowFiles`.
4. **Terminal Remota Interactiva (`core/remote-terminal.js`, `launcher/modules/NativeTerminal.cs`, `#remoteTerminalDrawer`):**
   - Consola remota ligera (`CMD`/`PowerShell` en Windows, `Bash` en Linux/macOS) con chips de comandos rápidos, historial ↑/↓, consumo mínimo de red y permiso granular **`⌨️ Terminal`** (`#permBtnTerminal`) revocable en vivo desde el Centro de Control del anfitrión (estilo RustDesk 1.5.5 `#17442`).
5. **Modo Privacidad Físico (`launcher/modules/NativePrivacy.cs`, `#btnPrivacyBlackout`):**
   - En Windows 10 (2004+) y Windows 11, oscurece el monitor físico del anfitrión con una ventana click-through (`WS_EX_TRANSPARENT`) excluida de captura mediante `SetWindowDisplayAffinity(..., WDA_EXCLUDEFROMCAPTURE = 0x11)`, manteniendo el escritorio remoto 100% visible y controlable mientras el monitor físico se ve negro; se restaura automáticamente al cerrar sesión o detener `AnyPC.exe`.


---

### X. Rediseño Minimalista 2 Columnas estilo RustDesk y Actualización en `.zip` (v4.2.0)
1. **Layout 2 Columnas estilo RustDesk (`public/index.html`, `public/style.css`, `public/app.js`):**
   - **Barra superior unificada** (`.rd-topbar`): pestañas (`🏠 Inicio`, sesión remota activa con `🔐 E2EE`, `+`) a la izquierda y controles compactos (`⬆️ Actualizar`, `☀️ Claro / 🌌 Aurora / 🌑 Obsidian`, `⚙️ Ajustes`, `☰ Menú`) a la derecha.
   - **Barra lateral izquierda (`Tu escritorio`):** bloques con barra vertical azul (`#1a73e8`) para `ID` (con copiar + enlace) y `Contraseña de un solo uso` (con `🔄` regenerar y `✏️` configurar clave fija), más metadatos compactos al pie.
   - **Área derecha (`Controlar escritorio remoto`):** tarjeta limpia con input grande, botón azul **`Conectar`** dividido con menú `▾` (*Escritorio / Solo Ver / Archivos / Terminal*), barra de pestañas con iconos (`🕒 Recientes`, `★ Favoritos`, `🧭 Wi-Fi LAN`, `📇 Libreta`) + buscador + conmutador Cuadrícula/Lista (`⊞`/`☰`), tarjetas OS con cabecera índigo/azul y menú `⋮`, y barra inferior de estado con enlace directo a **Configurar servidor Relay 443**.
2. **Distribución y Actualización Windows en `AnyPC-Windows.zip` (`landing/version.json`, `server.js`, `NativeHttpServer.cs`):**
   - Se empaqueta `AnyPC.exe` dentro de `AnyPC-Windows.zip` para las descargas web y el botón `⬆️ Actualizar`, reduciendo alertas de navegador ante ejecutables `.exe` sin firma comercial EV.

3. **Servicio Pre-Login Linux (`systemd` + Detección Dinámica `DISPLAY`/`XAUTHORITY`):**
   - `core/config.js` incorpora `/etc/anypc/config.json` como configuración compartida de máquina en Linux.
   - `core/platform/linux-agent.js` añade `resolveActiveX11Env()` (inspeccionando `Xorg`/`X` `-auth` y rutas GDM3/LightDM/SDDM) con re-detección automática al pasar de la pantalla de login al escritorio del usuario.
   - Nuevos scripts con fin de línea LF en `installers/install-linux-service.sh` (soporta `--enable-xorg-login` para GDM3) y `installers/uninstall-linux-service.sh`, sincronizados a `landing/downloads/`.


---

### Y. Auto-Actualizador Windows en 1 Clic con Verificación SHA-256 y Rollback Seguro (v4.3.0)
1. **Módulo Nativo (`launcher/modules/NativeUpdater.cs` + `POST /api/settings/update` en `NativeHttpServer.cs`):**
   - Protegido por loopback + `Origin` + `X-AnyPC-Token`.
   - Descarga `version.json`, valida dominio confiable (`https://myanypc.vercel.app`), descarga `AnyPC.exe` (o `AnyPCDesktopWorker.exe` si corre como servicio Windows), verifica cabecera PE (`MZ`) y **hash SHA-256 en tiempo constante**.
   - Aplica **hot-swap atómico** (`AnyPC.exe` → `.old`, `.new` → `AnyPC.exe`) con **rollback automático** si Kaspersky o permisos bloquean el cambio, relanza `AnyPC.exe --silent` (o reinicia el worker bajo `AnyPCService.exe`) y limpia `.old`/`.new` al arrancar.
2. **Cliente Web (`public/app.js`):**
   - El botón **`⬆️ Actualizar a vX.Y.Z`** ahora funciona en 1 clic también en **Windows**, esperando a que el servidor reiniciado responda y recargando la interfaz automáticamente; si el hot-swap falla por antivirus/permisos, cae automáticamente a descargar `AnyPC-Windows.zip`.


---

### Z. Soporte Multi-Monitor Real, Barra Flotante Plegable/Compactable y Pantalla Completa Real (v4.4.0)
1. **Soporte Multi-Monitor Real (`launcher/modules/NativeInput.cs`, `service/modules/ServiceDesktopInput.cs`, `NativeWsServer.cs`, `server.js`):**
   - Detecta todas las pantallas conectadas (`Screen.AllScreens`, ordenando la principal primero) y envía `monitors` + `activeMonitor` en `auth_ok`.
   - Nuevo evento WebSocket `select_monitor` (`0..N-1` para pantalla individual o `-1` para `SystemInformation.VirtualScreen` mostrando todas juntas) con respuesta `monitor_changed` que redimensiona el canvas del cliente en vivo.
   - `MoveCursorOnActiveMonitor(relX, relY)` aplica el desplazamiento exacto `(bounds.X, bounds.Y)` del monitor seleccionado, permitiendo control preciso incluso si el Monitor 2 está a la izquierda o arriba (coordenadas negativas).
   - `CaptureScreenJpeg` escala hasta `1920 px` en modo *Todas las pantallas* para mantener nitidez en configuraciones duales.
2. **Barra Flotante Inteligente sin Recortes (`public/index.html`, `public/style.css`, `public/js/remote-tools.js`):**
   - **Auto-compactado en laptops (`<= 1520 px`):** oculta etiquetas largas (`.btn-lbl`) manteniendo íconos + tooltips para que `Calidad`, `Pantalla Completa` y `Desconectar` nunca queden recortados en pantallas de 1280–1366 px.
   - **Botón `↔` Compactar / Alargar (`#btnToolbarCompact`):** permite achicar o alargar la barra manualmente (preferencia persistida en `anypc_tb_compact`).
   - **Botón `▲` Plegar (`#btnToolbarCollapse`) + Mini-Lengüeta Superior (`#toolbarCollapsedPill`):** reduce toda la barra a una pestaña compacta en el borde superior (`● PC Remota · XX FPS · ▼`), liberando 100% los íconos superiores del escritorio remoto.
   - **Selector Multi-Monitor (`#monitorSelectorGroup`):** aparece automáticamente cuando la PC remota tiene 2+ pantallas con botones `🖥️ 1 | 2 | Todas`.
3. **Pantalla Completa Real y 3 Modos de Ajuste (`public/app.js`, `public/style.css`):**
   - Al entrar en Pantalla Completa (`body.is-remote-fullscreen`), oculta la barra superior de pestañas (`#sessionTabsBar`), pliega automáticamente la barra flotante a la mini-lengüeta superior y restaura el estado previo al salir.
   - `#fitModeSelect` incorpora **`Llenar pantalla (Sin bordes negros)` (`fill`)** junto con `Ajustar a ventana (Auto-Fit)` (`contain`) y `Tamaño original 1:1 con scroll` (`original`).

### 32. Interfaz Fija `100vh`, Estado de Conexión Visible y Monitor de Visitante Activo (`v4.4.1`)
1. **Ventana Fija Tipo App Nativa (`public/style.css`):**
   - En escritorio (`>= 821 px`), el contenedor raíz usa `height: 100dvh; overflow: hidden;` y `.rd-shell` (`flex: 1; min-height: 0; overflow: hidden;`) fija permanentemente la cabecera superior, el panel izquierdo (`Mi Equipo` + metadatos) y la barra inferior `.rd-statusbar` (`🟢 Listo... · 🔐 E2EE Activo`), de modo que **solo la grilla de equipos (`.rd-main-scroll`)** desplaza con scroll independiente. En móvil (`<= 820 px`), `.rd-statusbar` permanece fija abajo con `position: sticky; bottom: 0;`.
2. **Indicador de Estado en Vivo y Metadatos Limpios (`public/index.html`, `public/app.js`):**
   - La píldora superior izquierda `#stationLivePill` + `#globalStatusDot` reflejan en vivo el estado real (`LISTO • CLOUD + WI-FI`, `LISTO • RELAY 443`, `CONECTANDO INTERNET...`, `SIN CONEXIÓN` o `EN SESIÓN ACTIVA`).
   - Los textos de `.rd-side-meta` (`Acceso`, `Clave fija`, `2do plano`) son concisos para evitar recortes con puntos suspensivos, conservando el detalle completo en tooltips (`title`).
3. **Visibilidad Clara de Quién Está Conectado a Tu PC (`public/app.js`, `launcher/modules/NativeWsServer.cs`, `server.js`):**
   - Cuando un equipo remoto está conectado a esta PC, se muestra su identidad completa (**Nombre + ID `ANYPC-XXX-XXX` + IP real + Modo + huella `🔐 E2EE`**) simultáneamente en: el banner superior `#hostActiveBanner`, la nueva tarjeta fija `#sideActiveVisitorBox` en el panel izquierdo (con botones **⚙️ Panel** y **🛑 Expulsar**), el chip `#statusConnectedChip` en la barra inferior y el Centro de Control `#hostSessionWidget`.
   - `register_host_monitor` en C# y Node.js reenvía también `e2ee`, `e2eeFingerprint`, `transportMode` y `clientIp` si la interfaz local se abre o recarga con una sesión ya en curso.
