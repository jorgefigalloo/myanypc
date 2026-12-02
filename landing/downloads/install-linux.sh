#!/usr/bin/env bash
set -e

echo "========================================================"
echo "  AnyPC Enterprise v3.8.0 — Instalador para Linux"
echo "========================================================"

if ! command -v node >/dev/null 2>&1; then
  echo "[ERROR] Node.js no está instalado."
  echo "Ubuntu/Debian: sudo apt update && sudo apt install -y nodejs npm scrot ffmpeg xdotool xclip"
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
if [ "${XDG_SESSION_TYPE:-}" = "wayland" ] && ! command -v grim >/dev/null 2>&1; then
  MISSING_TOOLS="$MISSING_TOOLS grim"
fi

if [ -n "$MISSING_TOOLS" ]; then
  echo "[AnyPC] Herramientas recomendadas faltantes:$MISSING_TOOLS"
  if command -v apt-get >/dev/null 2>&1; then
    if [ "$(id -u)" -eq 0 ]; then
      apt-get update && apt-get install -y $MISSING_TOOLS || true
    elif command -v sudo >/dev/null 2>&1; then
      sudo apt-get update && sudo apt-get install -y $MISSING_TOOLS || true
    fi
  elif command -v dnf >/dev/null 2>&1 && command -v sudo >/dev/null 2>&1; then
    sudo dnf install -y $MISSING_TOOLS || true
  elif command -v pacman >/dev/null 2>&1 && command -v sudo >/dev/null 2>&1; then
    sudo pacman -S --noconfirm $MISSING_TOOLS || true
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

mkdir -p "$HOME/.config/anypc"
echo "[AnyPC] Iniciando servidor..."
nohup node "$INSTALL_DIR/server.js" > "$HOME/.config/anypc/anypc.log" 2>&1 &
sleep 2
xdg-open "http://127.0.0.1:5050/index.html?v=3.8.0" >/dev/null 2>&1 || true
