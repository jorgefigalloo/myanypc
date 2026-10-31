const { execSync } = require('child_process');
const path = require('path');
const configModule = require('./config');

const REG_KEY = 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Run';
const APP_NAME = 'AnyPC';
const EXE_PATH = path.join(__dirname, '..', 'AnyPC.exe');

function isAutostartEnabled() {
  try {
    const cmd = 'reg query "' + REG_KEY + '" /v ' + APP_NAME;
    const stdout = execSync(cmd, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
    return stdout.includes(APP_NAME);
  } catch (e) {
    return false;
  }
}

function setAutostart(enable) {
  try {
    if (enable) {
      const addCmd = 'reg add "' + REG_KEY + '" /v ' + APP_NAME + ' /t REG_SZ /d "\\"' + EXE_PATH + '\\"" /f';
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

module.exports = {
  isAutostartEnabled,
  setAutostart
};
