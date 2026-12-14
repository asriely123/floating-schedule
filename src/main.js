// 悬浮课表 · 主进程入口：生命周期、单实例锁与白名单 IPC 注册
const { app, BrowserWindow, ipcMain, screen, Menu, Tray, nativeImage } = require('electron');
const path = require('path');
const fs = require('fs');

const { APP_ID, RENDERER_ENTRY_URL } = require('./main/constants');
const { setTestLogFile, logMain, warnMain, errorMain } = require('./main/logger');
const { createStoreManager } = require('./main/store');
const { createAutoStartManager } = require('./main/autostart');
const { createWindowController } = require('./main/window');
const { createTray } = require('./main/tray');

// 打包后的生产产物永远禁用测试模式，确保不暴露任何测试捷径。
const TEST_MODE = !app.isPackaged && process.env.SCHEDULE_TEST_MODE === '1';
if (app.isPackaged) {
  delete process.env.SCHEDULE_TEST_MODE;
}

// 在 ready 和单实例锁之前隔离测试模式的 Chromium 用户目录，回退数据也只会写到测试目录。
if (TEST_MODE) {
  const testDataDir = process.env.SCHEDULE_TEST_DATA_DIR;
  if (!testDataDir || !path.isAbsolute(testDataDir)) {
    throw new Error('测试模式必须指定绝对路径 SCHEDULE_TEST_DATA_DIR');
  }
  for (const name of ['userData', 'sessionData']) {
    const directory = path.join(testDataDir, name);
    fs.mkdirSync(directory, { recursive: true });
    app.setPath(name, directory);
  }
  setTestLogFile(process.env.SCHEDULE_LOG_FILE);
}

let testHooks = null;
if (TEST_MODE) {
  const bootstrapPath = path.join(__dirname, '..', 'test', 'e2e', 'bootstrap.js');
  testHooks = require(bootstrapPath);
}

const store = createStoreManager({
  getPreferredDir: () => {
    if (TEST_MODE && process.env.SCHEDULE_TEST_DATA_DIR) return process.env.SCHEDULE_TEST_DATA_DIR;
    if (app.isPackaged) {
      if (process.env.PORTABLE_EXECUTABLE_DIR) return process.env.PORTABLE_EXECUTABLE_DIR;
      return path.dirname(process.execPath);
    }
    return app.getAppPath();
  },
  getFallbackDir: () => app.getPath('userData'),
  warn: warnMain,
  error: errorMain,
});

const autoStart = createAutoStartManager({ app, log: logMain });
const windowController = createWindowController({
  BrowserWindow,
  screen,
  store,
  log: logMain,
  warn: warnMain,
  onBlur: () => testHooks?.onWindowBlur?.(),
});

let tray = null;

function isTrustedIpcEvent(event) {
  const win = windowController.getWindow();
  return !!(win && !win.isDestroyed() &&
    event?.sender === win.webContents &&
    event?.senderFrame?.url === RENDERER_ENTRY_URL);
}

function trustedIpcHandler(handler) {
  return (event, ...args) => {
    if (!isTrustedIpcEvent(event)) throw new Error('已拒绝非应用页面的请求');
    return handler(...args);
  };
}

function setRendererAutoStart(value) {
  if (typeof value !== 'boolean') throw new TypeError('开机自启参数必须是布尔值');
  if (testHooks?.setAutoStart) return testHooks.setAutoStart(value, autoStart);
  const previous = autoStart.readAutoStart();
  const current = autoStart.setAutoStart(value);
  return { previous, current };
}

function getRendererAutoStart() {
  if (testHooks?.getAutoStart) return testHooks.getAutoStart(autoStart);
  return autoStart.readAutoStart();
}

function saveRendererData(payload) {
  testHooks?.beforeRendererSave?.();
  return store.saveRendererStore(payload);
}

// 隔离 E2E 不与用户正在运行的实例争抢单实例锁。
const gotLock = (TEST_MODE && process.env.SCHEDULE_ISOLATED_E2E === '1')
  ? true
  : app.requestSingleInstanceLock();

if (!gotLock) {
  app.quit();
} else {
  app.on('second-instance', () => {
    const win = windowController.getWindow();
    if (win && !win.isDestroyed()) {
      win.show();
      win.focus();
    }
  });

  app.whenReady().then(() => {
    app.setAppUserModelId(APP_ID);

    if (!TEST_MODE || process.env.SCHEDULE_TEST_AUTOSTART === '1') {
      try {
        autoStart.migrateLegacyAutoStart();
      } catch (error) {
        errorMain('[AUTOSTART] legacy migration failed:', error);
      }
    }

    ipcMain.handle('app:quit', trustedIpcHandler(() => app.quit()));
    ipcMain.handle('store:load', trustedIpcHandler(() => store.loadStore()));
    ipcMain.handle('store:save', trustedIpcHandler((data) => saveRendererData(data)));
    ipcMain.handle('app:set-autostart', trustedIpcHandler(setRendererAutoStart));
    ipcMain.handle('app:get-autostart', trustedIpcHandler(getRendererAutoStart));

    const win = windowController.createWindow();
    tray = createTray({
      app,
      Menu,
      Tray,
      nativeImage,
      onToggle: () => windowController.toggleWindow(),
      onRestoreDefaultPosition: () => windowController.restoreDefaultPosition(),
    });
    windowController.attachDisplayListeners();

    if (testHooks?.onAppReady) {
      testHooks.onAppReady({
        app,
        BrowserWindow,
        screen,
        win,
        store,
        autoStart,
        windowController,
        isTrustedIpcEvent,
        getRendererAutoStart,
        logMain,
        errorMain,
      });
    }

    app.on('activate', () => {
      if (BrowserWindow.getAllWindows().length === 0) windowController.createWindow();
    });
  });

  app.on('window-all-closed', () => app.quit());
}
