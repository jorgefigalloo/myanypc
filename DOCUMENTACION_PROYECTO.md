# DOCUMENTACIÓN TÉCNICA Y DE ARQUITECTURA - AnyPC Enterprise

## 1. Visión General del Proyecto
**AnyPC Enterprise** es una solución de escritorio remoto ultraligera y de baja latencia inspirada en el flujo de trabajo de AnyDesk y RustDesk. Permite la visualización de pantalla en tiempo real (hasta 30-60 FPS), inyección de eventos de ratón, teclado, atajos del sistema operativo y control desatendido o asistido mediante autorización interactiva.

---

## 2. Estructura Modular del Proyecto
Siguiendo las mejores prácticas de ingeniería de software, el código monolítico ha sido refactorizado en módulos desacoplados y mantenibles:

```
anypc/
├── core/                        # Módulos del servidor backend (Node.js)
│   ├── config.js                # Gestión y persistencia de configuración del dispositivo
│   ├── security.js              # Criptografía PBKDF2, tokens y control de fuerza bruta
│   ├── autostart.js             # Gestión segura de inicio con Windows (HKCU Run)
│   ├── lan-discovery.js         # Descubrimiento UDP en red local (Wi-Fi / Ethernet)
│   ├── peer-registry.js         # Directorio de equipos WAN y enrutamiento
│   └── agent-manager.js         # Orquestador del proceso nativo de captura GDI
│
├── agent/                       # Captura e inyección nativa de Windows (C#)
│   ├── NovaDeskAgent.cs         # Código fuente auditable con Win32 API
│   └── compile-agent.bat        # Script de compilación local usando csc.exe nativo
│
├── launcher/                    # Aplicativo de escritorio Windows
│   ├── AnyPCApp.cs              # Código del wrapper para ventana nativa independiente
│   └── compile-launcher.bat     # Script de compilación con app.ico corporativo
│
├── public/                      # Interfaz web y aplicativo de usuario
│   ├── index.html               # Vistas Obsidian Glass
│   ├── style.css                # Sistema de diseño, modales y tarjetas
│   ├── app.js                   # Controlador del cliente (WebSockets, Canvas, HUD)
│   ├── app-icon.png             # Logo de alta resolución en 3D
│   └── favicon.ico              # Icono para navegador y accesos directos
│
├── NovaDeskAgent.exe            # Binario nativo de captura
├── AnyPC.exe                    # Ejecutable de escritorio independiente
├── server.js                    # Punto de entrada orquestador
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
- **Propósito:** Proporcionar una Landing Page profesional y portal de distribución oficial para que los compañeros o clientes descarguen **AnyPC Enterprise v2.9.4** con un solo clic.
- **Estructura en `landing/`:**
  - `index.html`: Landing Page con diseño Obsidian Glass, presentación del producto, comparativa AnyDesk vs TeamViewer, verificación SHA-256 y preguntas frecuentes.
  - `style.css`: Sistema de diseño responsivo con micro-animaciones y efectos de cristal sin dependencias externas.
  - `app.js`: Lógica interactiva de cambio de pestañas (modo cliente vs modo servidor) y copia de hash SHA-256.
  - `downloads/`: Aloja el archivo portable `anypc-laptop.zip` (684 KB) y `AnyPC.exe`.
  - `vercel.json`: Configuración de cabeceras de descarga automática (`Content-Disposition: attachment`) y URLs limpias.
  - `README.md`: Manual de 3 pasos para conectar el repositorio a Vercel con SSL gratuito permanente.
