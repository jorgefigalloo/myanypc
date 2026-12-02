#!/usr/bin/env bash
set -e

echo "========================================================"
echo "  AnyPC Enterprise v3.11.1 — Instalador para macOS"
echo "========================================================"

if ! command -v node >/dev/null 2>&1; then
  echo "[ERROR] Node.js no está instalado en este Mac."
  echo "Instálalo con Homebrew:  brew install node"
  echo "O descárgalo desde:     https://nodejs.org/"
  exit 1
fi

INSTALL_DIR="$HOME/Applications/AnyPC"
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

if command -v swiftc >/dev/null 2>&1 && [ -f "$INSTALL_DIR/agent/macos/AnyPCMacAgent.swift" ]; then
  BIN_DIR="$HOME/Library/Application Support/AnyPC/bin"
  mkdir -p "$BIN_DIR"
  echo "[AnyPC] Compilando agente nativo CoreGraphics..."
  swiftc -O "$INSTALL_DIR/agent/macos/AnyPCMacAgent.swift" -o "$BIN_DIR/anypc-mac-agent"
  chmod +x "$BIN_DIR/anypc-mac-agent"
fi

if command -v curl >/dev/null 2>&1; then
  curl -s -X POST -H "x-anypc-control: local-upgrade" http://127.0.0.1:5050/api/settings/shutdown >/dev/null 2>&1 || true
fi
pkill -f "$INSTALL_DIR/server.js" >/dev/null 2>&1 || true
sleep 1

NODE_BIN="$(command -v node)"
APP_BUNDLE="$HOME/Applications/AnyPC Enterprise.app"
mkdir -p "$APP_BUNDLE/Contents/MacOS" "$APP_BUNDLE/Contents/Resources"

cat > "$APP_BUNDLE/Contents/Info.plist" <<EOF
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>CFBundleName</key><string>AnyPC Enterprise</string>
  <key>CFBundleDisplayName</key><string>AnyPC Enterprise</string>
  <key>CFBundleIdentifier</key><string>com.anypc.enterprise</string>
  <key>CFBundleVersion</key><string>3.11.1</string>
  <key>CFBundleShortVersionString</key><string>3.11.1</string>
  <key>CFBundleExecutable</key><string>AnyPC</string>
  <key>CFBundlePackageType</key><string>APPL</string>
  <key>LSUIElement</key><false/>
</dict>
</plist>
EOF

cat > "$APP_BUNDLE/Contents/MacOS/AnyPC" <<EOF
#!/usr/bin/env bash
APP_DIR="$INSTALL_DIR"
NODE_BIN="$NODE_BIN"
APP_URL="http://127.0.0.1:5050/index.html?v=3.11.1"
LOG_DIR="\$HOME/Library/Application Support/AnyPC"
PROFILE_DIR="\$LOG_DIR/app-profile"
mkdir -p "\$LOG_DIR" "\$PROFILE_DIR"

if ! curl -fsS "http://127.0.0.1:5050/api/info" >/dev/null 2>&1; then
  nohup "\$NODE_BIN" "\$APP_DIR/server.js" > "\$LOG_DIR/anypc.log" 2>&1 &
  for i in \$(seq 1 30); do
    if curl -fsS "http://127.0.0.1:5050/api/info" >/dev/null 2>&1; then
      break
    fi
    sleep 0.2
  done
fi

if [ -d "/Applications/Google Chrome.app" ]; then
  open -a "Google Chrome" --args --app="\$APP_URL" --window-size=1180,780 --user-data-dir="\$PROFILE_DIR"
elif [ -d "/Applications/Brave Browser.app" ]; then
  open -a "Brave Browser" --args --app="\$APP_URL" --window-size=1180,780 --user-data-dir="\$PROFILE_DIR"
elif [ -d "/Applications/Microsoft Edge.app" ]; then
  open -a "Microsoft Edge" --args --app="\$APP_URL" --window-size=1180,780 --user-data-dir="\$PROFILE_DIR"
else
  open "\$APP_URL" || true
fi
EOF
chmod +x "$APP_BUNDLE/Contents/MacOS/AnyPC"

if [ -d "$HOME/Desktop" ]; then
  ln -sfn "$APP_BUNDLE" "$HOME/Desktop/AnyPC Enterprise.app"
fi

echo ""
echo "[OK] Instalación lista. Recuerda conceder permisos a Terminal / Node en:"
echo "     Ajustes del Sistema -> Privacidad y Seguridad -> Grabación de Pantalla y Accesibilidad"
echo "[OK] Se creó 'AnyPC Enterprise.app' en Aplicaciones y Escritorio (ábrela con doble clic sin usar Terminal)."
echo ""
echo "[AnyPC] Iniciando AnyPC Enterprise..."
open "$APP_BUNDLE" || "$APP_BUNDLE/Contents/MacOS/AnyPC" &
