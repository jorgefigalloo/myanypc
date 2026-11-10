const { execSync } = require('child_process');
const fs = require('fs');
const path = require('path');
const os = require('os');
const configModule = require('./config');

const REG_KEY = 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Run';
const APP_NAME = 'AnyPC';
const EXE_PATH = path.join(__dirname, '..', 'AnyPC.exe');
const ICO_PATH = path.join(__dirname, '..', 'app.ico');

function isAutostartEnabled() {
  try {
    const cmd = 'reg query "' + REG_KEY + '" /v ' + APP_NAME;
    const stdout = execSync(cmd, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
    return stdout.includes(APP_NAME);
  } catch (e) {
    return false;
  }
}

function setAutostart(enable, customExePath = null) {
  try {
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
    console.error('[Autostart] Error updating registry:', e.message);
    return { success: false, error: e.message };
  }
}

function installAnyPC() {
  try {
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

    setAutostart(true, targetExe);
    return {
      success: true,
      autostart: true,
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
