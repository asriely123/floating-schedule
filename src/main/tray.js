// 悬浮课表 · 系统托盘图标与右键菜单（F12）
const path = require('path');

function createTray({ app, Menu, Tray, nativeImage, onToggle, onRestoreDefaultPosition }) {
  const icon = nativeImage.createFromPath(path.join(app.getAppPath(), 'assets', 'tray.png'));
  const tray = new Tray(icon);
  tray.setToolTip('悬浮课表');
  tray.setContextMenu(Menu.buildFromTemplate([
    { label: '显示 / 隐藏课表', click: onToggle },
    { label: '恢复默认位置', click: onRestoreDefaultPosition },
    { type: 'separator' },
    { label: '退出', click: () => app.quit() },
  ]));
  tray.on('click', onToggle);
  return tray;
}

module.exports = { createTray };
