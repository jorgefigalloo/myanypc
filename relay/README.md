# AnyPC Relay Server v4.0.0 (Anti-FortiGate sobre WSS Puerto 443)

Este servidor reemplaza `cloudflared` (puerto 7844) y `ntfy.sh` por un **canal único saliente por TCP 443 (HTTPS/WSS)** con:
- Directorio de equipos con protección **anti-spoofing** (`ownerKeyHash`).
- **Relay WebSocket 1-a-1 opaco** (todo el tráfico viaja cifrado **E2EE** desde el cliente al host; el relay no puede ver pantalla, teclado ni contraseñas).
- Clave opcional de acceso (`RELAY_KEY`, igual que la clave de servidor en RustDesk) para que solo los equipos de tu empresa puedan usarlo.

## Despliegue rápido (elige 1 opción)

### Opción 1: Render / Railway / Fly.io (Gratis o bajo costo con SSL 443 automático)
1. Sube esta carpeta `relay/` (o conecta el repo apuntando Root Directory = `relay`).
2. Configura las variables de entorno:
   - `RELAY_KEY`: una clave secreta de tu empresa (ej. `mi-clave-empresa-2026`).
3. Copia la URL HTTPS asignada (ej. `https://anypc-relay.onrender.com`) y pégala en **AnyPC → Seguridad → Servidor Relay Corporativo (WSS 443)**.

### Opción 2: VPS propio con Docker + Nginx/Caddy en puerto 443
```bash
cd relay
docker build -t anypc-relay .
docker run -d --name anypc-relay --restart unless-stopped \
  -p 127.0.0.1:8080:8080 \
  -e RELAY_KEY="tu-clave-secreta" \
  -e PUBLIC_RELAY_URL="wss://relay.tudominio.com" \
  anypc-relay
```
Luego apunta `nginx-443.conf` (o Caddy `reverse_proxy 127.0.0.1:8080`) a tu dominio con certificado TLS válido.

## Regla única en FortiGate
- Solo requiere **salida TCP 443 (HTTPS)** hacia `relay.tudominio.com`. No requiere abrir puertos entrantes, ni UDP, ni puerto 7844.
