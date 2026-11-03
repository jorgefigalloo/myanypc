---
name: anypc-remote-desktop
description: Manual operativo, reglas de arquitectura, seguridad y desarrollo para el sistema de escritorio remoto AnyPC Enterprise.
---

# AnyPC Enterprise - Manual Operativo y Reglas de Desarrollo

## 1. Propósito y Alcance
Esta skill documenta las reglas, arquitectura y procedimientos estándar para el desarrollo, mantenimiento, seguridad y despliegue de **AnyPC Enterprise**, el sistema de escritorio remoto web y de escritorio para Windows.

---

## 2. Reglas de Arquitectura y Modularidad
1. **Separación de Responsabilidades:**
   - `core/config.js`: Persistencia de configuración, hashing PBKDF2 y generación de claves.
   - `core/security.js`: Rate limiting, auditoría y tokens de sesión.
   - `core/autostart.js`: Registro de usuario en Windows (`HKCU\Software\Microsoft\Windows\CurrentVersion\Run`).
   - `core/lan-discovery.js`: Transmisión y recepción de balizas UDP en el puerto `5055` (incluyendo broadcast de subred local).
   - `core/peer-registry.js`: Directorio híbrido Local + Cloud (`ntfy.sh`) para resolver IDs `ANYPC-XXX-XXX` a través de Internet sin pegar URLs.
   - `core/tunnel-manager.js`: Orquestador y auto-descargador de `cloudflared.exe` para que cada PC tenga su propio túnel WAN al iniciar.
   - `core/agent-manager.js`: Spawner y monitor de `NovaDeskAgent.exe`.
   - `server.js`: Orquestador principal de APIs HTTP y WebSockets.
2. **Archivos Extensos:**
   - Si un archivo supera las 300 líneas, debe refactorizarse en módulos independientes dentro de `core/` (backend) o `public/js/` (frontend).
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
- **Modo Asistido (Interactivo):** Requiere que el usuario frente al equipo presione **[ ACEPTAR ]** dentro de los 35 segundos.
- **PIN Temporal:** Válido únicamente hasta que el anfitrión lo regenere con el botón de refresco.
- **Contraseña Maestra:** Para acceso desatendido seguro y personal.
- **Kill Switch:** La sesión remota puede ser expulsada instantáneamente desde la barra superior de la pantalla anfitriona.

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
