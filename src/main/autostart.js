// 悬浮课表 · 主进程开机自启管理（便携版外层 exe 路径登记与历史项迁移）
const fs = require('fs');
const path = require('path');
const { APP_ID, LOGIN_ITEM_ARGS } = require('./constants');

function sameWindowsPath(left, right) {
  if (!left || !right) return false;
  return path.normalize(String(left)).toLowerCase() === path.normalize(String(right)).toLowerCase();
}

function createAutoStartManager({ app, log = () => {} }) {
  function autoStartExecutable() {
    const portableFile = process.env.PORTABLE_EXECUTABLE_FILE;
    if (app.isPackaged && portableFile && path.isAbsolute(portableFile)) {
      return path.normalize(portableFile);
    }
    return process.execPath;
  }

  function readAutoStart(target = autoStartExecutable()) {
    return app.getLoginItemSettings({ path: target, args: LOGIN_ITEM_ARGS }).openAtLogin;
  }

  function ownedAutoStartItems(target) {
    const settings = app.getLoginItemSettings({ path: target, args: LOGIN_ITEM_ARGS });
    return (settings.launchItems || []).filter(
      (item) => String(item.name || '').toLowerCase() === APP_ID.toLowerCase()
    );
  }

  function legacyAutoStartItems(target) {
    return ownedAutoStartItems(target).filter((item) => item.path && !sameWindowsPath(item.path, target));
  }

  function clearLegacyAutoStart(target, items = legacyAutoStartItems(target)) {
    for (const item of items) {
      app.setLoginItemSettings({
        openAtLogin: false,
        path: item.path,
        args: Array.isArray(item.args) ? item.args : LOGIN_ITEM_ARGS,
        name: item.name || APP_ID,
      });
      log('[AUTOSTART] removed legacy path=' + item.path);
    }
  }

  function setAutoStart(enabled) {
    const target = autoStartExecutable();
    if (enabled && !fs.existsSync(target)) {
      throw new Error(`开机自启目标不存在：${target}`);
    }
    const previousTarget = readAutoStart(target);
    const previousLegacy = legacyAutoStartItems(target);
    try {
      // 先写入正式目标，再移除历史临时路径；任一步失败都恢复调用前状态。
      app.setLoginItemSettings({
        openAtLogin: !!enabled,
        path: target,
        args: LOGIN_ITEM_ARGS,
        name: APP_ID,
      });
      clearLegacyAutoStart(target, previousLegacy);
      return readAutoStart(target);
    } catch (error) {
      try {
        app.setLoginItemSettings({
          openAtLogin: previousTarget,
          path: target,
          args: LOGIN_ITEM_ARGS,
          name: APP_ID,
        });
        for (const item of previousLegacy) {
          app.setLoginItemSettings({
            openAtLogin: item.enabled !== false,
            path: item.path,
            args: Array.isArray(item.args) ? item.args : LOGIN_ITEM_ARGS,
            name: item.name || APP_ID,
          });
        }
      } catch (rollbackError) {
        throw new Error(`开机自启设置失败，且原状态恢复失败：${rollbackError.message}`);
      }
      throw error;
    }
  }

  function migrateLegacyAutoStart() {
    const target = autoStartExecutable();
    if (sameWindowsPath(target, process.execPath)) return;
    const targetEnabled = readAutoStart(target);
    const legacyEnabled = legacyAutoStartItems(target).some((item) => item.enabled !== false);
    if (!targetEnabled && legacyEnabled) {
      const migrated = setAutoStart(true);
      log('[AUTOSTART] migrated-to-portable=' + migrated + ' path=' + target);
    } else if (targetEnabled) {
      clearLegacyAutoStart(target);
    }
  }

  return {
    autoStartExecutable,
    readAutoStart,
    ownedAutoStartItems,
    legacyAutoStartItems,
    clearLegacyAutoStart,
    setAutoStart,
    migrateLegacyAutoStart,
  };
}

module.exports = {
  sameWindowsPath,
  createAutoStartManager,
};
