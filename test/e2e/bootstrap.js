// 悬浮课表 · 隔离 E2E 引导器（仅在非打包开发态 + SCHEDULE_TEST_MODE=1 时按需加载）
const fs = require('fs');
const os = require('os');
const path = require('path');
const { desktopCapturer } = require('electron');

const { MIN_W, MIN_H } = require('../../src/main/constants');
const { sameWindowsPath } = require('../../src/main/autostart');
const { createE2EHelpers } = require('./helpers');
const { runScheduleE2E } = require('./suites/schedule');
const { runSettingsWeekendE2E, runHighlightE2E } = require('./suites/settings-weekend');
const { runFailureE2E, runLayoutE2E } = require('./suites/failure-layout');
const { runRetentionE2E, runReviewE2E, runSecurityE2E } = require('./suites/retention-review-security');

const flag = (name) => process.env[name] === '1';
const shotDir = () => process.env.SCHEDULE_SHOT_DIR || os.tmpdir();

let injectedSaveFailures = 0;
let testAutoStartState = false;
let windowBlurCount = 0;

function onWindowBlur() {
  windowBlurCount++;
}

function beforeRendererSave() {
  if (injectedSaveFailures > 0) {
    injectedSaveFailures--;
    throw new Error('模拟写入失败');
  }
}

function getAutoStart(autoStart) {
  if (!flag('SCHEDULE_TEST_AUTOSTART')) return testAutoStartState;
  return autoStart.readAutoStart();
}

function setAutoStart(value, autoStart) {
  if (!flag('SCHEDULE_TEST_AUTOSTART')) {
    const previous = testAutoStartState;
    testAutoStartState = value;
    return { previous, current: testAutoStartState };
  }
  const previous = autoStart.readAutoStart();
  const current = autoStart.setAutoStart(value);
  return { previous, current };
}

function runAutoStartSelfCheck(autoStart, logMain) {
  const target = autoStart.autoStartExecutable();
  if (!sameWindowsPath(target, target.toUpperCase())) {
    throw new Error('Windows 自启路径比较未忽略大小写');
  }
  const ownedItems = autoStart.ownedAutoStartItems(target);
  if (autoStart.legacyAutoStartItems(target).length || ownedItems.some((item) => item.enabled === false)) {
    logMain('[AUTOSTART] self-check skipped to preserve existing login item state');
    return;
  }
  const original = autoStart.readAutoStart(target);
  const probe = !original;
  try {
    const changed = autoStart.setAutoStart(probe);
    if (changed !== probe) throw new Error('测试状态未能写入');
    logMain('[AUTOSTART] probe -> ' + changed + ' path=' + target);
  } finally {
    const restored = autoStart.setAutoStart(original);
    if (restored !== original) throw new Error('原有开机自启状态未能恢复');
    logMain('[AUTOSTART] restored -> ' + restored + ' path=' + target);
  }
}

function runShotSelfCheck(runtime) {
  const { app, screen, win, logMain, errorMain } = runtime;
  const failures = [];
  const helpers = createE2EHelpers({ win, logMain, errorMain, failures });

  const ctx = {
    ...runtime,
    shotDir,
    failures,
    helpers,
    getWindowBlurCount: () => windowBlurCount,
    injectSaveFailures: (count) => { injectedSaveFailures = count; },
  };

  win.webContents.once('did-finish-load', () => {
    setTimeout(async () => {
      try {
        const checks = await win.webContents.executeJavaScript(`(() => {
          const cs = (sel, prop) => getComputedStyle(document.querySelector(sel)).getPropertyValue(prop);
          return {
            headerDrag: cs('#app-header', '-webkit-app-region'),
            btnNoDrag: cs('#btn-settings', '-webkit-app-region'),
            rows: document.querySelectorAll('.cell-row').length,
            cells: document.querySelectorAll('.cell:not(.time)').length,
            timeBg: cs('.cell.time', 'background-color'),
            timeBorder: cs('.cell.time', 'border-top-width'),
          };
        })()`);

        if (flag('SCHEDULE_TEST_MIN_VIEWPORT')) {
          win.setSize(MIN_W, MIN_H);
          await helpers.wait(900);
          logMain('[SHOT] resized to ' + JSON.stringify(win.getBounds()));
        }

        await win.webContents.executeJavaScript(
          'document.body.style.background = "#9fb8d0";' // 模拟桌面底色便于查看半透明效果
        );
        const img = await win.webContents.capturePage();
        fs.writeFileSync(path.join(shotDir(), 'dev-screenshot.png'), img.toPNG());
        logMain('[SHOT] ' + JSON.stringify(checks));

        if (flag('SCHEDULE_E2E')) {
          await runScheduleE2E(ctx);
          await runSettingsWeekendE2E(ctx);
          await runHighlightE2E(ctx);
          if (flag('SCHEDULE_FAILURE_E2E')) await runFailureE2E(ctx);
          if (flag('SCHEDULE_TEST_MIN_VIEWPORT')) await runLayoutE2E(ctx);
          await runRetentionE2E(ctx);
          await runReviewE2E(ctx);
          await runSecurityE2E(ctx);
          if (failures.length) throw new Error(`E2E 失败 ${failures.length} 项：${failures.join('；')}`);
        }

        // 截取真实屏幕：验证半透明观感（整屏 + 窗口区域）
        const scale = screen.getPrimaryDisplay().scaleFactor || 1;
        logMain('[SHOT] scaleFactor=' + scale + ' display=' + JSON.stringify(screen.getPrimaryDisplay().size));
        const srcs = await desktopCapturer.getSources({
          types: ['screen'],
          thumbnailSize: screen.getPrimaryDisplay().size,
        });
        if (srcs[0]) {
          fs.writeFileSync(path.join(shotDir(), 'dev-screen-full.png'), srcs[0].thumbnail.toPNG());
          const b = win.getBounds();
          const pad = 80;
          const crop = srcs[0].thumbnail.crop({
            x: Math.max(0, Math.round(b.x * scale) - pad),
            y: Math.max(0, Math.round(b.y * scale) - pad),
            width: Math.round(b.width * scale) + pad * 2,
            height: Math.round(b.height * scale) + pad * 2,
          });
          fs.writeFileSync(path.join(shotDir(), 'dev-screen-crop.png'), crop.toPNG());
          logMain('[SHOT] screen-crop saved, thumbnail=' + JSON.stringify(srcs[0].thumbnail.getSize()));
        }

        // 设置浮层可打开性断言（截图后再开，避免遮住网格图）
        await win.webContents.executeJavaScript(`document.getElementById('btn-settings').click()`);
        await helpers.wait(100);
        const settingsOk = await win.webContents.executeJavaScript(`
          window.__testApi?.wasSettingsClicked() === true && !document.getElementById('settings-overlay').hidden
        `);
        logMain('[SHOT] settingsOpen=' + settingsOk);
        if (settingsOk) {
          await helpers.wait(300);
          const img2 = await win.webContents.capturePage();
          fs.writeFileSync(path.join(shotDir(), 'dev-screenshot-settings.png'), img2.toPNG());
          await win.webContents.executeJavaScript(`document.getElementById('btn-settings-close').click()`);
        }
      } catch (error) {
        process.exitCode = 1;
        errorMain('[SHOT] failed:', error);
      }
      app.exit(process.exitCode || 0);
    }, 1200);
  });
}

function onAppReady(runtime) {
  if (flag('SCHEDULE_TEST_AUTOSTART')) {
    try {
      runAutoStartSelfCheck(runtime.autoStart, runtime.logMain);
    } catch (error) {
      process.exitCode = 1;
      runtime.errorMain('[AUTOSTART] failed:', error);
    }
  }
  if (flag('SCHEDULE_SHOT')) {
    runShotSelfCheck(runtime);
  }
}

module.exports = {
  onWindowBlur,
  beforeRendererSave,
  getAutoStart,
  setAutoStart,
  onAppReady,
};
