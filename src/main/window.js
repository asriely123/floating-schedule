// 悬浮课表 · 主进程窗口管理：透明卡片窗口、位置恢复、显示器监听与 Win32 置底
const path = require('path');
const {
  GAP,
  MIN_W,
  MIN_H,
  DEF_W,
  DEF_H,
  RENDERER_ENTRY_PATH,
  RENDERER_ENTRY_URL,
} = require('./constants');

let nativeSetWindowPos = undefined;

function loadSetWindowPos(warn) {
  if (nativeSetWindowPos !== undefined) return nativeSetWindowPos;
  try {
    const koffi = require('koffi');
    const user32 = koffi.load('user32.dll');
    nativeSetWindowPos = user32.func(
      'int SetWindowPos(void* hWnd, void* hWndInsertAfter, int X, int Y, int cx, int cy, unsigned int uFlags)'
    );
  } catch (error) {
    nativeSetWindowPos = null;
    warn('[Z] koffi 不可用，窗口将不置底:', error.message);
  }
  return nativeSetWindowPos;
}

function defaultBounds(screen) {
  const wa = screen.getPrimaryDisplay().workArea;
  return {
    x: wa.x + wa.width - DEF_W - GAP,
    y: wa.y + wa.height - DEF_H - GAP,
    width: DEF_W,
    height: DEF_H,
  };
}

function isBoundsVisible(bounds, screen) {
  return screen.getAllDisplays().some((display) => {
    const area = display.workArea;
    const intersectionWidth = Math.min(bounds.x + bounds.width, area.x + area.width) - Math.max(bounds.x, area.x);
    const intersectionHeight = Math.min(bounds.y + bounds.height, area.y + area.height) - Math.max(bounds.y, area.y);
    return intersectionWidth >= 100 && intersectionHeight >= 60;
  });
}

// 恢复上次位置；若窗口已完全不在任何屏幕内（被拖出屏外/拔掉显示器），回右下角
function restoreBounds(store, screen) {
  const saved = store.window || {};
  if (typeof saved.x !== 'number' || typeof saved.y !== 'number') {
    return { bounds: defaultBounds(screen), restored: false };
  }
  const candidate = {
    x: saved.x,
    y: saved.y,
    width: saved.width || DEF_W,
    height: saved.height || DEF_H,
  };
  const visible = isBoundsVisible(candidate, screen); // 至少露出 100×60
  return { bounds: visible ? candidate : defaultBounds(screen), restored: visible };
}

function pinWindowToBottom(win, warn = () => {}) {
  const setWindowPos = loadSetWindowPos(warn);
  if (!setWindowPos || !win || win.isDestroyed()) return false;
  try {
    const buffer = win.getNativeWindowHandle();
    const hwnd = buffer.length === 8 ? buffer.readBigUInt64LE() : BigInt(buffer.readUInt32LE());
    // HWND_BOTTOM(1) + SWP_NOMOVE(0x2)|SWP_NOSIZE(0x1)|SWP_NOACTIVATE(0x10)
    const succeeded = !!setWindowPos(hwnd, 1, 0, 0, 0, 0, 0x13);
    if (!succeeded) warn('[Z] SetWindowPos 置底失败');
    return succeeded;
  } catch (error) {
    warn('[Z] 窗口置底失败:', error.message);
    return false;
  }
}

function createWindowController({
  BrowserWindow,
  screen,
  store,
  log = () => {},
  warn = () => {},
  onBlur = null,
}) {
  let win = null;
  let pinTimer = null;
  let saveTimer = null;
  let displayRecoveryTimer = null;
  let displayListenersAttached = false;

  function clearTimers() {
    clearTimeout(pinTimer);
    clearTimeout(saveTimer);
    clearTimeout(displayRecoveryTimer);
    pinTimer = null;
    saveTimer = null;
    displayRecoveryTimer = null;
  }

  function pinToBottom() {
    return pinWindowToBottom(win, warn);
  }

  function scheduleDisplayRecovery() {
    clearTimeout(displayRecoveryTimer);
    displayRecoveryTimer = setTimeout(() => {
      if (!win || win.isDestroyed() || isBoundsVisible(win.getBounds(), screen)) return;
      const bounds = defaultBounds(screen);
      win.setBounds(bounds);
      store.saveWindowBounds(bounds, '显示器变化后窗口位置');
      log('[WIN] display changed, restored to ' + JSON.stringify(bounds));
    }, 250);
  }

  function attachDisplayListeners() {
    if (displayListenersAttached) return;
    displayListenersAttached = true;
    for (const eventName of ['display-added', 'display-removed', 'display-metrics-changed']) {
      screen.on(eventName, scheduleDisplayRecovery);
    }
  }

  function createWindow() {
    const data = store.loadStore();
    const { bounds, restored } = restoreBounds(data, screen);

    win = new BrowserWindow({
      ...bounds,
      minWidth: MIN_W,
      minHeight: MIN_H,
      frame: false,
      transparent: true, // 真半透明：透明窗口 + CSS 自绘卡片
      backgroundColor: '#00000000',
      alwaysOnTop: false, // 桌面挂件：不置顶，靠 pinToBottom 压到其他窗口之下
      resizable: true,
      skipTaskbar: true,
      show: false,
      title: '悬浮课表',
      webPreferences: {
        preload: path.join(__dirname, '..', 'preload.js'),
        contextIsolation: true,
        nodeIntegration: false,
        spellcheck: false,
      },
    });

    win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
    win.webContents.on('will-navigate', (event, url) => {
      if (url !== RENDERER_ENTRY_URL) event.preventDefault();
    });
    win.loadFile(RENDERER_ENTRY_PATH);
    win.once('ready-to-show', () => win.show());
    log('[MAT] window mode=transparent');

    // 桌面挂件置底：显示后与失焦时压到底层（点击窗口可临时前置编辑，失焦自动回落）
    win.on('show', () => {
      clearTimeout(pinTimer);
      pinTimer = setTimeout(() => pinToBottom(), 150);
    });
    win.on('blur', () => {
      if (onBlur) onBlur();
      pinToBottom();
    });

    // 位置/大小变化防抖保存（400ms），关闭时清理定时器并兜底保存
    const persistBounds = () => {
      clearTimeout(saveTimer);
      saveTimer = setTimeout(() => {
        if (win && !win.isDestroyed()) {
          store.saveWindowBounds(win.getBounds(), '窗口位置');
        }
      }, 400);
    };
    win.on('move', persistBounds);
    win.on('resize', persistBounds);
    win.on('close', () => {
      clearTimeout(saveTimer);
      saveTimer = null;
      if (win && !win.isDestroyed()) {
        store.saveWindowBounds(win.getBounds(), '窗口位置');
      }
    });
    win.on('closed', () => {
      clearTimers();
      win = null;
    });

    log(
      '[WIN] bounds=' + JSON.stringify(win.getBounds()) +
      (restored ? ' (restored)' : ' (default bottom-right)')
    );
    return win;
  }

  function toggleWindow() {
    if (!win || win.isDestroyed()) return;
    if (win.isVisible()) {
      win.hide();
    } else {
      win.show();
      win.focus();
    }
  }

  function restoreDefaultPosition() {
    if (!win || win.isDestroyed()) return;
    win.show();
    win.setBounds(defaultBounds(screen));
    store.saveWindowBounds(win.getBounds(), '恢复默认位置');
    log('[WIN] restored default position: ' + JSON.stringify(win.getBounds()));
  }

  return {
    createWindow,
    getWindow: () => win,
    toggleWindow,
    restoreDefaultPosition,
    pinToBottom,
    scheduleDisplayRecovery,
    attachDisplayListeners,
    isBoundsVisible: (bounds) => isBoundsVisible(bounds, screen),
  };
}

module.exports = {
  defaultBounds,
  isBoundsVisible,
  restoreBounds,
  pinWindowToBottom,
  createWindowController,
};
