// 悬浮课表 · E2E 套件：调小设置数据保留 / 审阅边界回归 / 页面与 IPC 安全防护
const path = require('path');
const { RENDERER_ENTRY_URL } = require('../../../src/main/constants');
const { defaultData } = require('../../../src/main/store');
const { sameWindowsPath } = require('../../../src/main/autostart');

async function runRetentionE2E(ctx) {
  const { store, helpers } = ctx;
  const { js, waitFor, scopeLogger, openSettings, saveDraft, editCell, viewWeekNumber, goToWeek, errorMain } = helpers;
  const log = scopeLogger('E2E-RETAIN');

  try {
    await waitFor(`!document.getElementById('btn-settings').disabled`);
    const originalPeriods = store.loadStore().settings.periodsPerDay;

    // 1) 每天课数：调到 5 节并写入标记课程 → 调到 4 节隐藏 → 恢复原值
    if (!(await saveDraft(`(() => {
      const periods = document.getElementById('set-periods');
      periods.value = '5';
      periods.dispatchEvent(new Event('change', { bubbles: true }));
      const times = document.querySelectorAll('#set-times .time-row input[type="time"]');
      times[8].value = '11:40';
      times[8].dispatchEvent(new Event('change', { bubbles: true }));
      times[9].value = '12:25';
      times[9].dispatchEvent(new Event('change', { bubbles: true }));
    })()`))) throw new Error('无法把每天课数改为 5');

    const shownWeek = await viewWeekNumber();
    const periodMarker = '第 5 节保留课程';
    const periodEdited = await editCell('.cell[data-day="0"][data-period="4"]', periodMarker);
    const timeBeforeShrink = store.loadStore().settings.periodTimes[4]?.start || '';

    if (!(await saveDraft(`(() => {
      const periods = document.getElementById('set-periods');
      periods.value = '4';
      periods.dispatchEvent(new Event('change', { bubbles: true }));
    })()`))) throw new Error('无法把每天课数改为 4');

    const shrunkStore = store.loadStore();
    log('periods-shrink-keeps-course', periodEdited &&
      shrunkStore.settings.periodsPerDay === 4 &&
      shrunkStore.weeks[shownWeek]?.[0]?.[4] === periodMarker,
      JSON.stringify({ periodEdited, periods: shrunkStore.settings.periodsPerDay, course: shrunkStore.weeks[shownWeek]?.[0]?.[4] }));
    log('periods-shrink-keeps-time', timeBeforeShrink === '11:40' &&
      shrunkStore.settings.periodTimes.length >= 5 &&
      shrunkStore.settings.periodTimes[4]?.start === timeBeforeShrink,
      JSON.stringify({ before: timeBeforeShrink, after: shrunkStore.settings.periodTimes[4]?.start, length: shrunkStore.settings.periodTimes.length }));
    log('periods-shrink-hides-row', await js(`
      document.querySelectorAll('.cell-row').length === 4 &&
      !document.querySelector('.cell[data-period="4"]')
    `));

    if (!(await saveDraft(`(() => {
      const periods = document.getElementById('set-periods');
      periods.value = '${originalPeriods}';
      periods.dispatchEvent(new Event('change', { bubbles: true }));
    })()`))) throw new Error('无法恢复每天课数');

    if (!(await openSettings())) throw new Error('无法重新打开设置');
    const restoredTime = await js(`
      document.querySelectorAll('#set-times .time-row input[type="time"]')[8]?.value || ''
    `);
    await js(`document.getElementById('btn-settings-cancel').click()`);
    const restoredCourse = await js(`document.querySelector('.cell[data-day="0"][data-period="4"]')?.textContent`);
    log('periods-restore-shows-course',
      restoredCourse === periodMarker &&
      restoredTime === '11:40' &&
      (await js(`document.querySelectorAll('.cell-row').length === ${originalPeriods}`)),
      JSON.stringify({ course: restoredCourse, time: restoredTime }));

    // 2) 总周数：拉到第 2 周写入标记课程，调成 1 周后隐藏，第 2 周课程仍在
    const originalWeekCount = store.loadStore().settings.weekCount;
    if (!(await saveDraft(`(() => {
      document.getElementById('set-weeks').value = '2';
    })()`))) throw new Error('无法把总周数改为 2');
    if (!(await goToWeek(2))) throw new Error('无法切换到第 2 周');

    const weekMarker = '第 2 周保留课程';
    const weekEdited = await editCell('.cell[data-day="0"][data-period="0"]', weekMarker);
    if (!(await saveDraft(`(() => {
      document.getElementById('set-weeks').value = '1';
    })()`))) throw new Error('无法把总周数改为 1');

    const clampedStore = store.loadStore();
    log('weeks-shrink-keeps-course', weekEdited &&
      clampedStore.settings.weekCount === 1 &&
      clampedStore.weeks[2]?.[0]?.[0] === weekMarker &&
      (await viewWeekNumber()) === 1,
      JSON.stringify({ weekEdited, weekCount: clampedStore.settings.weekCount, hidden: clampedStore.weeks[2]?.[0]?.[0] }));

    if (!(await saveDraft(`(() => {
      document.getElementById('set-weeks').value = '${originalWeekCount}';
    })()`))) throw new Error('无法恢复总周数');
    if (!(await goToWeek(2))) throw new Error('无法回到第 2 周');

    log('weeks-restore-shows-course', await js(`
      document.querySelector('.cell[data-day="0"][data-period="0"]')?.textContent === ${JSON.stringify(weekMarker)}
    `), await js(`document.querySelector('.cell[data-day="0"][data-period="0"]')?.textContent`));

    if (store.loadStore().settings.weekCount !== originalWeekCount) {
      throw new Error('总周数未恢复原值');
    }
  } catch (error) {
    errorMain('[E2E-RETAIN] failed:', error);
    ctx.failures.push(`E2E-RETAIN/exception:${error.message}`);
  }
}

async function runReviewE2E(ctx) {
  const { app, store, windowController, getRendererAutoStart, helpers } = ctx;
  const { js, waitFor, scopeLogger, openSettings, saveSettings, errorMain } = helpers;
  const log = scopeLogger('E2E-REVIEW');

  const { data: original, viewWeek: originalView } = await js('window.__testApi.getState()');
  const fixture = defaultData();
  fixture.settings.semesterStart = '2026-10-19';
  fixture.settings.weekCount = 4;
  fixture.settings.periodsPerDay = 5;
  fixture.viewWeek = 1;
  fixture.weeks = { 1: { 0: ['首节课程', '第二节课程', '', '', '末节课程'] } };

  try {
    log('renderer-no-global-leak', await js(`
      typeof window.data === 'undefined' && typeof window.viewWeek === 'undefined' && typeof window.saveData === 'undefined'
    `));
    log('electron-profile-isolated', ['userData', 'sessionData'].every((name) =>
      sameWindowsPath(app.getPath(name), path.join(process.env.SCHEDULE_TEST_DATA_DIR, name))));

    await js(`window.__testApi.applyFixture(${JSON.stringify(fixture)}, 1)`);

    await openSettings();
    const lastOnly = await js(`(() => {
      const buttons = [...document.querySelectorAll('.time-row-del')].filter((button) => !button.hidden);
      const rows = [...document.querySelectorAll('.time-row')];
      const correct = buttons.length === 1 && rows[4].contains(buttons[0]);
      if (buttons[0]) buttons[0].click();
      return correct;
    })()`);
    await saveSettings();
    const reduced = store.loadStore();
    log('period-decrease-keeps-data', lastOnly && reduced.settings.periodsPerDay === 4 &&
      JSON.stringify(reduced.settings.periodTimes) === JSON.stringify(fixture.settings.periodTimes) &&
      reduced.weeks[1]?.[0]?.[1] === '第二节课程' && reduced.weeks[1]?.[0]?.[4] === '末节课程');

    await openSettings();
    await js(`document.getElementById('btn-add-period').click()`);
    const restoredTime = await js(`document.querySelectorAll('.time-row input[type="time"]')[8].value`);
    await saveSettings();
    log('period-increase-restores-data', restoredTime === '11:40' &&
      await js(`document.querySelector('.cell[data-day="0"][data-period="4"]').textContent === '末节课程'`));

    await openSettings();
    const autoStartBefore = getRendererAutoStart();
    const invalidCounts = await js(`(() => {
      const weeks = document.getElementById('set-weeks');
      const periods = document.getElementById('set-periods');
      const save = document.getElementById('btn-settings-save');
      weeks.value = '2.5';
      document.getElementById('set-autostart').checked = ${!autoStartBefore};
      save.click();
      const weekRejected = weeks.value === '2.5' && window.__testApi.getState().data.settings.weekCount === 4 &&
        document.activeElement === weeks && document.getElementById('settings-error').textContent.includes('整数');
      weeks.value = '4';
      periods.value = '4.5';
      periods.dispatchEvent(new Event('change', { bubbles: true }));
      save.click();
      const periodRejected = periods.value === '4.5' && window.__testApi.getState().data.settings.periodsPerDay === 5 &&
        document.activeElement === periods && document.querySelectorAll('.time-row').length === 5 &&
        document.getElementById('settings-error').textContent.includes('整数');
      document.getElementById('btn-settings-cancel').click();
      return weekRejected && periodRejected;
    })()`);
    log('fractional-counts-rejected', invalidCounts && getRendererAutoStart() === autoStartBefore &&
      store.loadStore().settings.weekCount === 4 && store.loadStore().settings.periodsPerDay === 5);

    await js(`document.querySelector('.cell[data-day="0"][data-period="0"]')
      .dispatchEvent(new MouseEvent('dblclick', { bubbles: true }))`);
    await waitFor(`!!document.querySelector('.cell-editor')`, 2500, { throwOnTimeout: true });
    const composing = await js(`(() => {
      const editor = document.querySelector('.cell-editor');
      editor.value = '拼音组合输入';
      for (const event of [
        { key: 'Enter', isComposing: true },
        { key: 'Escape', isComposing: true },
        { key: 'Enter', keyCode: 229 },
      ]) editor.dispatchEvent(new KeyboardEvent('keydown', { ...event, bubbles: true }));
      const kept = editor.isConnected && !editor.disabled && editor.value === '拼音组合输入' &&
        window.__testApi.getState().data.weeks[1][0][0] === '首节课程';
      editor.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
      return kept;
    })()`);
    log('ime-composition-keeps-editor', composing && store.loadStore().weeks[1]?.[0]?.[0] === '首节课程');

    const clock = await js(`(() => {
      const OriginalDate = window.Date;
      let now = new OriginalDate(2026, 9, 25, 23, 59).getTime();
      try {
        window.Date = class extends OriginalDate {
          constructor(...args) { super(...(args.length ? args : [now])); }
          static now() { return now; }
        };
        window.__testApi.setViewWeekForClockTest(1);
        const before = document.getElementById('btn-today').disabled &&
          document.getElementById('week-label').textContent.includes('本周');
        now = new OriginalDate(2026, 9, 26, 11, 50).getTime();
        window.__testApi.refreshHighlight();
        const rollover = before && !document.getElementById('btn-today').disabled &&
          !document.getElementById('week-label').textContent.includes('本周') &&
          document.querySelectorAll('.cell.today').length === 0;
        window.__testApi.setViewWeekForClockTest(2);
        window.__testApi.setPeriodTimeForClockTest(4, 3, { start: '11:40', end: '12:25' });
        const visibleNow = document.querySelector('.cell[data-day="0"][data-period="3"]')
          .classList.contains('now') && document.querySelectorAll('.cell.now').length === 1;
        now = new OriginalDate(2026, 9, 26, 12, 25).getTime();
        window.__testApi.refreshHighlight();
        return { rollover, visibleNow, ended: document.querySelectorAll('.cell.now').length === 0 };
      } finally {
        window.Date = OriginalDate;
      }
    })()`);
    log('week-rollover-refreshes-header', clock.rollover);
    log('hidden-period-ignored', clock.visibleNow);
    log('period-end-not-highlighted', clock.ended);
  } catch (error) {
    errorMain('[E2E-REVIEW] failed:', error);
    ctx.failures.push(`E2E-REVIEW/exception:${error.message}`);
  } finally {
    await js(`window.__testApi.applyFixture(${JSON.stringify(original)}, ${originalView})`);
  }
  log('native-bottom-call-succeeds', windowController.pinToBottom());
}

async function runSecurityE2E(ctx) {
  const { BrowserWindow, win, windowController, isTrustedIpcEvent, helpers } = ctx;
  const { js, wait, scopeLogger, errorMain } = helpers;
  const log = scopeLogger('E2E-SECURITY');

  try {
    const csp = await js(`document.querySelector('meta[http-equiv="Content-Security-Policy"]')?.content || ''`);
    log('csp-present', csp.includes("default-src 'self'") && csp.includes("object-src 'none'"), csp);

    const windowsBefore = BrowserWindow.getAllWindows().length;
    await js(`window.open('https://example.com/', '_blank')`);
    await wait(100);
    log('new-window-denied', BrowserWindow.getAllWindows().length === windowsBefore,
      `before=${windowsBefore} after=${BrowserWindow.getAllWindows().length}`);

    await js(`location.href = 'https://example.com/'`);
    await wait(100);
    log('external-navigation-denied', win.webContents.getURL() === RENDERER_ENTRY_URL, win.webContents.getURL());

    const trustedShapeAccepted = isTrustedIpcEvent({
      sender: win.webContents,
      senderFrame: { url: RENDERER_ENTRY_URL },
    });
    const wrongSenderRejected = !isTrustedIpcEvent({
      sender: {},
      senderFrame: { url: RENDERER_ENTRY_URL },
    });
    const wrongUrlRejected = !isTrustedIpcEvent({
      sender: win.webContents,
      senderFrame: { url: 'https://example.com/' },
    });
    log('ipc-source-checked', trustedShapeAccepted && wrongSenderRejected && wrongUrlRejected,
      `trusted=${trustedShapeAccepted} sender=${wrongSenderRejected} url=${wrongUrlRejected}`);

    const invalidTypeRejected = await js(`
      window.api.setAutoStart('true').then(() => false, (error) => String(error).includes('布尔值'))
    `);
    log('ipc-type-checked', invalidTypeRejected);

    const previousBounds = win.getBounds();
    win.setBounds({ ...previousBounds, x: 100000, y: 100000 });
    windowController.scheduleDisplayRecovery();
    await wait(400);
    log('offscreen-window-recovered', windowController.isBoundsVisible(win.getBounds()), JSON.stringify(win.getBounds()));
  } catch (error) {
    errorMain('[E2E-SECURITY] failed:', error);
    ctx.failures.push(`E2E-SECURITY/exception:${error.message}`);
  }
}

module.exports = {
  runRetentionE2E,
  runReviewE2E,
  runSecurityE2E,
};
