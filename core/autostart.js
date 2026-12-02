const { execSync } = require('child_process');
const fs = require('fs');
const path = require('path');
const os = require('os');
const configModule = require('./config');

const REG_KEY = 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Run';
const APP_NAME = 'AnyPC';
const EXE_PATH = path.join(__dirname, '..', 'AnyPC.exe');
const ICO_PATH = path.join(__dirname, '..', 'app.ico');
const SERVER_PATH = path.join(__dirname, '..', 'server.js');
const MAC_PLIST_PATH = path.join(os.homedir(), 'Library', 'LaunchAgents', 'com.anypc.enterprise.plist');
const LINUX_DESKTOP_PATH = path.join(os.homedir(), '.config', 'autostart', 'anypc.desktop');

function isAutostartEnabled() {
  try {
    if (process.platform === 'darwin') return fs.existsSync(MAC_PLIST_PATH);
    if (process.platform === 'linux') return fs.existsSync(LINUX_DESKTOP_PATH);

    const cmd = 'reg query "' + REG_KEY + '" /v ' + APP_NAME;
    const stdout = execSync(cmd, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
    return stdout.includes(APP_NAME);
  } catch (e) {
    return false;
  }
}

function setAutostart(enable, customExePath = null) {
  try {
    if (process.platform === 'darwin') {
      if (enable) {
        fs.mkdirSync(path.dirname(MAC_PLIST_PATH), { recursive: true });
        const nodeBin = process.execPath;
        const logOut = path.join(configModule.getAppDataDir(), 'anypc.log');
        const plist = `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key><string>com.anypc.enterprise</string>
  <key>ProgramArguments</key>
  <array>
    <string>${nodeBin}</string>
    <string>${SERVER_PATH}</string>
  </array>
  <key>RunAtLoad</key><true/>
  <key>KeepAlive</key><true/>
  <key>StandardOutPath</key><string>${logOut}</string>
  <key>StandardErrorPath</key><string>${logOut}</string>
</dict>
</plist>\n`;
        fs.writeFileSync(MAC_PLIST_PATH, plist, 'utf8');
      } else if (fs.existsSync(MAC_PLIST_PATH)) {
        fs.unlinkSync(MAC_PLIST_PATH);
      }
      const cfg = configModule.loadConfig();
      cfg.autostart = Boolean(enable);
      configModule.saveConfig(cfg);
      return { success: true, enabled: Boolean(enable) };
    }

    if (process.platform === 'linux') {
      if (enable) {
        fs.mkdirSync(path.dirname(LINUX_DESKTOP_PATH), { recursive: true });
        const desktop = `[Desktop Entry]
Type=Application
Name=AnyPC Enterprise
Comment=Escritorio Remoto AnyPC en 2do Plano
Exec="${process.execPath}" "${SERVER_PATH}"
Terminal=false
X-GNOME-Autostart-enabled=true\n`;
        fs.writeFileSync(LINUX_DESKTOP_PATH, desktop, 'utf8');
      } else if (fs.existsSync(LINUX_DESKTOP_PATH)) {
        fs.unlinkSync(LINUX_DESKTOP_PATH);
      }
      const cfg = configModule.loadConfig();
      cfg.autostart = Boolean(enable);
      configModule.saveConfig(cfg);
      return { success: true, enabled: Boolean(enable) };
    }

    const targetExe = customExePath || EXE_PATH;
    if (enable) {
      const addCmd = 'reg add "' + REG_KEY + '" /v ' + APP_NAME + ' /t REG_SZ /d "\\"' + targetExe + '\\" --silent" /f';
      execSync(addCmd, { stdio: 'ignore' });
    } else {
      const delCmd = 'reg delete "' + REG_KEY + '" /v ' + APP_NAME + ' /f';
      execSync(delCmd, { stdio: 'ignore' });
    }
    const cfg = configModule.loadConfig();
    cfg.autostart = Boolean(enable);
    configModule.saveConfig(cfg);
    return { success: true, enabled: Boolean(enable) };
  } catch (e) {
    console.error('[Autostart] Error updating autostart:', e.message);
    return { success: false, error: e.message };
  }
}

function installAnyPC() {
  try {
    if (process.platform === 'darwin') {
      const appDir = path.dirname(SERVER_PATH);
      const appBundle = path.join(os.homedir(), 'Applications', 'AnyPC Enterprise.app');
      const macOsDir = path.join(appBundle, 'Contents', 'MacOS');
      const url = 'http://127.0.0.1:5050/index.html?v=3.10.0';
      try {
        fs.mkdirSync(macOsDir, { recursive: true });
        fs.writeFileSync(
          path.join(appBundle, 'Contents', 'Info.plist'),
          `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>CFBundleName</key><string>AnyPC Enterprise</string>
  <key>CFBundleDisplayName</key><string>AnyPC Enterprise</string>
  <key>CFBundleIdentifier</key><string>com.anypc.enterprise</string>
  <key>CFBundleVersion</key><string>3.10.0</string>
  <key>CFBundleShortVersionString</key><string>3.10.0</string>
  <key>CFBundleExecutable</key><string>AnyPC</string>
  <key>CFBundlePackageType</key><string>APPL</string>
  <key>LSUIElement</key><false/>
</dict>
</plist>\n`,
          'utf8'
        );
        const macRunner = `#!/usr/bin/env bash
APP_DIR="${appDir}"
NODE_BIN="${process.execPath}"
APP_URL="${url}"
LOG_DIR="$HOME/Library/Application Support/AnyPC"
PROFILE_DIR="$LOG_DIR/app-profile"
mkdir -p "$LOG_DIR" "$PROFILE_DIR"

if ! curl -fsS "http://127.0.0.1:5050/api/info" >/dev/null 2>&1; then
  nohup "$NODE_BIN" "$APP_DIR/server.js" > "$LOG_DIR/anypc.log" 2>&1 &
  for i in $(seq 1 30); do
    if curl -fsS "http://127.0.0.1:5050/api/info" >/dev/null 2>&1; then
      break
    fi
    sleep 0.2
  done
fi

if [ -d "/Applications/Google Chrome.app" ]; then
  open -a "Google Chrome" --args --app="$APP_URL" --window-size=1180,780 --user-data-dir="$PROFILE_DIR"
elif [ -d "/Applications/Brave Browser.app" ]; then
  open -a "Brave Browser" --args --app="$APP_URL" --window-size=1180,780 --user-data-dir="$PROFILE_DIR"
elif [ -d "/Applications/Microsoft Edge.app" ]; then
  open -a "Microsoft Edge" --args --app="$APP_URL" --window-size=1180,780 --user-data-dir="$PROFILE_DIR"
else
  open "$APP_URL" || true
fi
`;
        const macExec = path.join(macOsDir, 'AnyPC');
        fs.writeFileSync(macExec, macRunner, 'utf8');
        fs.chmodSync(macExec, 0o755);
        const deskApp = path.join(os.homedir(), 'Desktop', 'AnyPC Enterprise.app');
        try { if (fs.existsSync(os.homedir() + '/Desktop')) execSync(`ln -sfn "${appBundle}" "${deskApp}"`, { stdio: 'ignore' }); } catch (_) {}
      } catch (e) {}
      const res = setAutostart(true);
      return {
        success: res.success,
        autostart: res.enabled,
        error: res.error || null,
        message: 'Se creó AnyPC Enterprise.app en Aplicaciones y Escritorio + inicio automático en macOS.'
      };
    }

    if (process.platform === 'linux') {
      const appDir = path.dirname(SERVER_PATH);
      const launcherSh = path.join(appDir, 'anypc-launch.sh');
      const localBin = path.join(os.homedir(), '.local', 'bin');
      const appsDir = path.join(os.homedir(), '.local', 'share', 'applications');
      const iconPath = path.join(appDir, 'public', 'app-icon.png');
      const url = 'http://127.0.0.1:5050/index.html?v=3.10.0';

      const launcherContent = `#!/usr/bin/env bash
APP_DIR="${appDir}"
NODE_BIN="${process.execPath}"
URL="${url}"
mkdir -p "$HOME/.config/anypc" "$HOME/.config/anypc/app-profile"

if ! curl -fsS "http://127.0.0.1:5050/api/info" >/dev/null 2>&1; then
  nohup "$NODE_BIN" "$APP_DIR/server.js" > "$HOME/.config/anypc/anypc.log" 2>&1 &
  for i in $(seq 1 30); do
    if curl -fsS "http://127.0.0.1:5050/api/info" >/dev/null 2>&1; then
      break
    fi
    sleep 0.2
  done
fi

for b in brave-browser google-chrome google-chrome-stable chromium chromium-browser microsoft-edge vivaldi opera; do
  if command -v "$b" >/dev/null 2>&1; then
    nohup "$b" --app="$URL" --window-size=1180,780 --class=AnyPC --user-data-dir="$HOME/.config/anypc/app-profile" >/dev/null 2>&1 &
    exit 0
  fi
done

xdg-open "$URL" >/dev/null 2>&1 || true
`;

      try {
        fs.writeFileSync(launcherSh, launcherContent, 'utf8');
        fs.chmodSync(launcherSh, 0o755);
        fs.mkdirSync(localBin, { recursive: true });
        fs.writeFileSync(path.join(localBin, 'anypc'), launcherContent, 'utf8');
        fs.chmodSync(path.join(localBin, 'anypc'), 0o755);
      } catch (e) {}

      const desktopEntry = `[Desktop Entry]
Type=Application
Name=AnyPC Enterprise
Comment=Control Remoto Web y Escritorio AnyPC
Exec="${launcherSh}"
Icon=${iconPath}
Terminal=false
Categories=Network;RemoteAccess;
StartupWMClass=AnyPC
StartupNotify=true
`;

      try {
        fs.mkdirSync(appsDir, { recursive: true });
        const appDesktop = path.join(appsDir, 'anypc.desktop');
        fs.writeFileSync(appDesktop, desktopEntry, 'utf8');
        fs.chmodSync(appDesktop, 0o755);
      } catch (e) {}

      for (const deskName of ['Desktop', 'Escritorio']) {
        const dPath = path.join(os.homedir(), deskName);
        if (fs.existsSync(dPath)) {
          try {
            const deskFile = path.join(dPath, 'AnyPC.desktop');
            fs.writeFileSync(deskFile, desktopEntry, 'utf8');
            fs.chmodSync(deskFile, 0o755);
            try { execSync(`gio set "${deskFile}" metadata::trusted true`, { stdio: 'ignore' }); } catch (_) {}
          } catch (e) {}
        }
      }

      const res = setAutostart(true);
      return {
        success: res.success,
        autostart: res.enabled,
        error: res.error || null,
        message: 'AnyPC se instaló en tu Escritorio y Menú de Aplicaciones (ejecutable sin volver a instalar).'
      };
    }

    const desktopDir = path.join(os.homedir(), 'Desktop');
    const startMenuDir = path.join(
      process.env.APPDATA || path.join(os.homedir(), 'AppData', 'Roaming'),
      'Microsoft', 'Windows', 'Start Menu', 'Programs'
    );

    const targetExe = EXE_PATH;
    const workDir = path.join(__dirname, '..');
    const iconFile = fs.existsSync(ICO_PATH) ? ICO_PATH : targetExe;

    const createShortcut = (lnkPath) => {
      const psScript = `$ws = New-Object -ComObject WScript.Shell; $s = $ws.CreateShortcut('${lnkPath.replace(/'/g, "''")}'); $s.TargetPath = '${targetExe.replace(/'/g, "''")}'; $s.WorkingDirectory = '${workDir.replace(/'/g, "''")}'; $s.IconLocation = '${iconFile.replace(/'/g, "''")}'; $s.Description = 'AnyPC Enterprise - Control Remoto'; $s.Save()`;
      execSync(`powershell -NoProfile -Command "${psScript}"`, { stdio: 'ignore' });
    };

    if (fs.existsSync(desktopDir)) {
      createShortcut(path.join(desktopDir, 'AnyPC Enterprise.lnk'));
    }
    if (fs.existsSync(startMenuDir)) {
      createShortcut(path.join(startMenuDir, 'AnyPC Enterprise.lnk'));
    }

    const regRes = setAutostart(true, targetExe);
    return {
      success: Boolean(regRes && regRes.success),
      autostart: isAutostartEnabled(),
      error: regRes && !regRes.success ? regRes.error : null,
      message: 'AnyPC se instaló en tu Escritorio y quedó activo en segundo plano al iniciar Windows.'
    };
  } catch (e) {
    return { success: false, error: e.message };
  }
}

module.exports = {
  isAutostartEnabled,
  setAutostart,
  installAnyPC
};
