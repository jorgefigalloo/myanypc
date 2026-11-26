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
      const cmdPath = path.join(os.homedir(), 'Desktop', 'AnyPC Enterprise.command');
      const script = `#!/usr/bin/env bash\ncd "${path.dirname(SERVER_PATH)}"\n"${process.execPath}" "${SERVER_PATH}" &\nsleep 1\nopen "http://127.0.0.1:5050/index.html?v=3.5.0"\n`;
      try {
        fs.writeFileSync(cmdPath, script, 'utf8');
        fs.chmodSync(cmdPath, 0o755);
      } catch (e) {}
      const res = setAutostart(true);
      return {
        success: res.success,
        autostart: res.enabled,
        error: res.error || null,
        message: 'AnyPC se configuró como LaunchAgent en macOS (2do plano al iniciar sesión).'
      };
    }

    if (process.platform === 'linux') {
      const appsDir = path.join(os.homedir(), '.local', 'share', 'applications');
      try {
        fs.mkdirSync(appsDir, { recursive: true });
        fs.writeFileSync(
          path.join(appsDir, 'anypc.desktop'),
          `[Desktop Entry]\nType=Application\nName=AnyPC Enterprise\nExec="${process.execPath}" "${SERVER_PATH}"\nTerminal=false\nCategories=Network;\n`,
          'utf8'
        );
      } catch (e) {}
      const res = setAutostart(true);
      return {
        success: res.success,
        autostart: res.enabled,
        error: res.error || null,
        message: 'AnyPC se registró en ~/.config/autostart para iniciar en 2do plano en Linux.'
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
