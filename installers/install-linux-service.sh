#!/usr/bin/env bash
set -e

echo "=================================================================="
echo "  AnyPC Enterprise v4.2.0 — Servicio Pre-Login (systemd) Linux"
echo "=================================================================="

if [ "$(id -u)" -ne 0 ]; then
  echo "[ERROR] Este instalador requiere privilegios de administrador."
  echo "Ejecuta: sudo bash $0"
  exit 1
fi

ENABLE_XORG_LOGIN=0
for arg in "$@"; do
  if [ "$arg" = "--enable-xorg-login" ]; then
    ENABLE_XORG_LOGIN=1
  fi
done

TARGET_USER="${SUDO_USER:-$(logname 2>/dev/null || echo '')}"
if [ -n "$TARGET_USER" ] && [ "$TARGET_USER" != "root" ]; then
  TARGET_HOME="$(eval echo "~$TARGET_USER")"
else
  TARGET_HOME="/root"
fi

echo "[AnyPC] Verificando dependencias del sistema (Node.js + captura X11)..."
if command -v apt-get >/dev/null 2>&1; then
  apt-get update -qq || true
  apt-get install -y nodejs npm ffmpeg scrot xdotool xclip x11-xserver-utils curl || true
elif command -v dnf >/dev/null 2>&1; then
  dnf install -y nodejs npm ffmpeg scrot xdotool xclip xorg-x11-server-utils curl || true
elif command -v pacman >/dev/null 2>&1; then
  pacman -S --noconfirm nodejs npm ffmpeg scrot xdotool xclip xorg-xrandr curl || true
fi

if ! command -v node >/dev/null 2>&1; then
  echo "[ERROR] Node.js no está instalado. Instálalo primero (ej: sudo apt install -y nodejs npm)."
  exit 1
fi

INSTALL_DIR="/opt/anypc"
if [ -f "./server.js" ] && [ -f "./package.json" ]; then
  echo "[AnyPC] Copiando proyecto actual a $INSTALL_DIR ..."
  mkdir -p "$INSTALL_DIR"
  cp -a . "$INSTALL_DIR/"
else
  echo "[AnyPC] Descargando AnyPC Enterprise v4.2.0 en $INSTALL_DIR ..."
  if command -v git >/dev/null 2>&1; then
    if [ -d "$INSTALL_DIR/.git" ]; then
      git -C "$INSTALL_DIR" fetch --all --prune >/dev/null 2>&1 || true
      git -C "$INSTALL_DIR" reset --hard origin/main >/dev/null 2>&1 || git -C "$INSTALL_DIR" pull --ff-only
    else
      rm -rf "$INSTALL_DIR"
      git clone --depth 1 https://github.com/jorgefigalloo/myanypc.git "$INSTALL_DIR"
    fi
  else
    mkdir -p "$INSTALL_DIR"
    TMP_TAR="$(mktemp -t anypc.tar.gz)"
    curl -fsSL https://github.com/jorgefigalloo/myanypc/archive/refs/heads/main.tar.gz -o "$TMP_TAR"
    tar -xzf "$TMP_TAR" -C "$INSTALL_DIR" --strip-components=1
    rm -f "$TMP_TAR"
  fi
fi

cd "$INSTALL_DIR"
echo "[AnyPC] Instalando dependencias Node.js..."
npm install --omit=dev --no-audit --no-fund

# Migrar config.json del usuario a /etc/anypc/config.json para conservar el mismo ID, contraseña y Relay 443
mkdir -p /etc/anypc
USER_CFG="$TARGET_HOME/.config/anypc/config.json"
if [ ! -f /etc/anypc/config.json ] && [ -f "$USER_CFG" ]; then
  echo "[AnyPC] Migrando tu ID, contraseña maestra y Relay 443 desde $USER_CFG -> /etc/anypc/config.json"
  cp "$USER_CFG" /etc/anypc/config.json
fi
chmod 755 /etc/anypc
if [ -f /etc/anypc/config.json ]; then
  chmod 660 /etc/anypc/config.json
  if [ -n "$TARGET_USER" ] && [ "$TARGET_USER" != "root" ]; then
    chown "root:$TARGET_USER" /etc/anypc/config.json 2>/dev/null || true
  fi
fi

# Detener instancias de usuario previas para evitar conflicto en el puerto 5050
pkill -f "anypc/server.js" >/dev/null 2>&1 || true
if [ -n "$TARGET_HOME" ] && [ -f "$TARGET_HOME/.config/autostart/anypc.desktop" ]; then
  rm -f "$TARGET_HOME/.config/autostart/anypc.desktop"
fi

# Opcional: habilitar Xorg en GDM3 para permitir ver y escribir en la pantalla de login de Ubuntu/GNOME
if [ "$ENABLE_XORG_LOGIN" -eq 1 ]; then
  for GDM_CONF in /etc/gdm3/custom.conf /etc/gdm/custom.conf; do
    if [ -f "$GDM_CONF" ]; then
      echo "[AnyPC] Activando Xorg en pantalla de login ($GDM_CONF: WaylandEnable=false)..."
      if grep -qE '^#?WaylandEnable=' "$GDM_CONF"; then
        sed -i 's/^#\?WaylandEnable=.*/WaylandEnable=false/' "$GDM_CONF"
      else
        sed -i '/^\[daemon\]/a WaylandEnable=false' "$GDM_CONF"
      fi
    fi
  done
fi

NODE_BIN="$(command -v node)"

cat > /etc/systemd/system/anypc.service <<EOF
[Unit]
Description=AnyPC Enterprise v4.2.0 Remote Desktop Service (Pre-Login)
After=network-online.target display-manager.service
Wants=network-online.target

[Service]
Type=simple
WorkingDirectory=$INSTALL_DIR
ExecStart=$NODE_BIN $INSTALL_DIR/server.js
Restart=always
RestartSec=3
Environment=NODE_ENV=production
Environment=PORT=5050
Environment=ANYPC_SYSTEM_SERVICE=1
StandardOutput=journal
StandardError=journal

[Install]
WantedBy=multi-user.target
EOF

systemctl daemon-reload
systemctl enable --now anypc.service
sleep 2

echo ""
echo "=================================================================="
echo "  [LISTO] Servicio Pre-Login AnyPC instalado y activo (systemd)"
echo "=================================================================="
systemctl --no-pager --lines=5 status anypc.service || true
echo ""
echo "  Config compartida: /etc/anypc/config.json"
echo "  Ver logs en vivo:  sudo journalctl -u anypc -f"
echo "  Desinstalar:       sudo bash $INSTALL_DIR/installers/uninstall-linux-service.sh"
echo ""
if [ "$ENABLE_XORG_LOGIN" -eq 0 ] && { [ -f /etc/gdm3/custom.conf ] || [ -f /etc/gdm/custom.conf ]; }; then
  echo "  [NOTA UBUNTU / GNOME WAYLAND]:"
  echo "  Si la pantalla de login de tu Linux usa Wayland, la captura antes del login"
  echo "  puede bloquearse por política de Wayland. Para activar Xorg en el login:"
  echo "    sudo bash $INSTALL_DIR/installers/install-linux-service.sh --enable-xorg-login"
  echo "  (Luego reinicia la PC. Terminal Remota y Archivos funcionan siempre incluso sin Xorg)."
fi
echo ""
