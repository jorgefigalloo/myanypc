#!/usr/bin/env bash
set -e

echo "========================================================"
echo "  AnyPC Enterprise v3.11.0 — Instalador para Linux"
echo "========================================================"

if ! command -v node >/dev/null 2>&1; then
  echo "[ERROR] Node.js no está instalado."
  echo "Ubuntu/Debian: sudo apt update && sudo apt install -y nodejs npm scrot ffmpeg xdotool xclip python3-gi gstreamer1.0-pipewire gstreamer1.0-plugins-good"
  exit 1
fi

MISSING_TOOLS=""
if ! command -v xdotool >/dev/null 2>&1 && ! command -v ydotool >/dev/null 2>&1; then
  MISSING_TOOLS="$MISSING_TOOLS xdotool"
fi
if ! command -v ffmpeg >/dev/null 2>&1; then
  MISSING_TOOLS="$MISSING_TOOLS ffmpeg"
fi
if ! command -v scrot >/dev/null 2>&1; then
  MISSING_TOOLS="$MISSING_TOOLS scrot"
fi
if ! command -v xclip >/dev/null 2>&1 && ! command -v xsel >/dev/null 2>&1; then
  MISSING_TOOLS="$MISSING_TOOLS xclip"
fi
WAYLAND_PKGS=""
if [ "${XDG_SESSION_TYPE:-}" = "wayland" ] || [ -n "${WAYLAND_DISPLAY:-}" ]; then
  if command -v apt-get >/dev/null 2>&1; then
    WAYLAND_PKGS="python3 python3-gi gir1.2-gstreamer-1.0 gstreamer1.0-pipewire gstreamer1.0-plugins-base gstreamer1.0-plugins-good"
  elif command -v dnf >/dev/null 2>&1; then
    WAYLAND_PKGS="python3 python3-gobject gstreamer1-plugin-pipewire gstreamer1-plugins-good"
  elif command -v pacman >/dev/null 2>&1; then
    WAYLAND_PKGS="python python-gobject gst-plugin-pipewire gst-plugins-good"
  fi
fi

ALL_PKGS="$MISSING_TOOLS $WAYLAND_PKGS"
if [ -n "${ALL_PKGS// /}" ]; then
  echo "[AnyPC] Verificando dependencias de escritorio y Wayland/PipeWire:$ALL_PKGS"
  if command -v apt-get >/dev/null 2>&1; then
    if [ "$(id -u)" -eq 0 ]; then
      apt-get update && apt-get install -y $ALL_PKGS || true
    elif command -v sudo >/dev/null 2>&1; then
      sudo apt-get update && sudo apt-get install -y $ALL_PKGS || true
    fi
  elif command -v dnf >/dev/null 2>&1 && command -v sudo >/dev/null 2>&1; then
    sudo dnf install -y $ALL_PKGS || true
  elif command -v pacman >/dev/null 2>&1 && command -v sudo >/dev/null 2>&1; then
    sudo pacman -S --noconfirm $ALL_PKGS || true
  fi
fi

INSTALL_DIR="$HOME/.local/share/anypc"
mkdir -p "$INSTALL_DIR"

if [ -f "./server.js" ] && [ -f "./package.json" ]; then
  echo "[AnyPC] Usando carpeta actual del proyecto: $(pwd)"
  INSTALL_DIR="$(pwd)"
else
  echo "[AnyPC] Descargando AnyPC Enterprise en $INSTALL_DIR ..."
  if command -v git >/dev/null 2>&1; then
    if [ -d "$INSTALL_DIR/.git" ]; then
      git -C "$INSTALL_DIR" fetch --all --prune >/dev/null 2>&1 || true
      git -C "$INSTALL_DIR" reset --hard origin/main >/dev/null 2>&1 || git -C "$INSTALL_DIR" pull --ff-only
    else
      rm -rf "$INSTALL_DIR"
      git clone --depth 1 https://github.com/jorgefigalloo/myanypc.git "$INSTALL_DIR"
    fi
  else
    TMP_TAR="$(mktemp -t anypc.tar.gz)"
    curl -fsSL https://github.com/jorgefigalloo/myanypc/archive/refs/heads/main.tar.gz -o "$TMP_TAR"
    tar -xzf "$TMP_TAR" -C "$INSTALL_DIR" --strip-components=1
    rm -f "$TMP_TAR"
  fi
fi

cd "$INSTALL_DIR"
echo "[AnyPC] Instalando dependencias..."
npm install --omit=dev --no-audit --no-fund

if command -v curl >/dev/null 2>&1; then
  curl -s -X POST -H "x-anypc-control: local-upgrade" http://127.0.0.1:5050/api/settings/shutdown >/dev/null 2>&1 || true
fi
pkill -f "$INSTALL_DIR/server.js" >/dev/null 2>&1 || true
sleep 1

mkdir -p "$HOME/.config/anypc" "$HOME/.local/bin" "$HOME/.local/share/applications"

NODE_BIN="$(command -v node)"
LAUNCHER_SH="$INSTALL_DIR/anypc-launch.sh"
cat > "$LAUNCHER_SH" <<EOF
#!/usr/bin/env bash
APP_DIR="$INSTALL_DIR"
NODE_BIN="$NODE_BIN"
URL="http://127.0.0.1:5050/index.html?v=3.11.0"
mkdir -p "\$HOME/.config/anypc" "\$HOME/.config/anypc/app-profile"

if ! curl -fsS "http://127.0.0.1:5050/api/info" >/dev/null 2>&1; then
  nohup "\$NODE_BIN" "\$APP_DIR/server.js" > "\$HOME/.config/anypc/anypc.log" 2>&1 &
  for i in \$(seq 1 30); do
    if curl -fsS "http://127.0.0.1:5050/api/info" >/dev/null 2>&1; then
      break
    fi
    sleep 0.2
  done
fi

for b in brave-browser google-chrome google-chrome-stable chromium chromium-browser microsoft-edge vivaldi opera; do
  if command -v "\$b" >/dev/null 2>&1; then
    nohup "\$b" --app="\$URL" --window-size=1180,780 --class=AnyPC --user-data-dir="\$HOME/.config/anypc/app-profile" >/dev/null 2>&1 &
    exit 0
  fi
done

xdg-open "\$URL" >/dev/null 2>&1 || true
EOF
chmod +x "$LAUNCHER_SH"
ln -sf "$LAUNCHER_SH" "$HOME/.local/bin/anypc"

ICON_PATH="$INSTALL_DIR/public/app-icon.png"
DESKTOP_CONTENT="[Desktop Entry]
Type=Application
Name=AnyPC Enterprise
Comment=Control Remoto Web y Escritorio AnyPC
Exec=$LAUNCHER_SH
Icon=$ICON_PATH
Terminal=false
Categories=Network;RemoteAccess;
StartupWMClass=AnyPC
StartupNotify=true
"
printf "%s" "$DESKTOP_CONTENT" > "$HOME/.local/share/applications/anypc.desktop"
chmod +x "$HOME/.local/share/applications/anypc.desktop"

for DDIR in "$HOME/Desktop" "$HOME/Escritorio"; do
  if [ -d "$DDIR" ]; then
    printf "%s" "$DESKTOP_CONTENT" > "$DDIR/AnyPC.desktop"
    chmod +x "$DDIR/AnyPC.desktop"
    if command -v gio >/dev/null 2>&1; then
      gio set "$DDIR/AnyPC.desktop" metadata::trusted true >/dev/null 2>&1 || true
    fi
  fi
done

if [ "${XDG_SESSION_TYPE:-}" = "wayland" ] || [ -n "${WAYLAND_DISPLAY:-}" ]; then
  echo ""
  echo "[WAYLAND PIPEWIRE LISTO] Tu Linux usa Wayland."
  echo "  La primera vez que alguien se conecte a este equipo, Linux mostrará una"
  echo "  ventana del sistema: pulsa [Compartir / Permitir] para dar video fluido"
  echo "  y control remoto total sin sonidos de captura (o usa 'Ubuntu on Xorg')."
  echo ""
fi

echo "[AnyPC] Iniciando programa AnyPC Enterprise..."
"$LAUNCHER_SH"
echo "[OK] Instalado. La próxima vez solo abre 'AnyPC Enterprise' desde tu Escritorio/Menú o ejecuta: anypc"
