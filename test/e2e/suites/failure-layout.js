// 悬浮课表 · E2E 套件：写入失败不提交与原地重试 / 460×320 最小视口五七列布局
const fs = require('fs');
const path = require('path');
const { MIN_W, MIN_H } = require('../../../src/main/constants');

async function runFailureE2E(ctx) {
  const { injectSaveFailures, helpers } = ctx;
  const { js, waitFor, scopeLogger, errorMain } = helpers;
  const log = scopeLogger('E2E-FAIL');

  try {
    // 格子：失败时编辑器和输入保留，下一次 Enter 可成功。
    await js(`document.querySelector('.cell:not(.time)').dispatchEvent(new MouseEvent('dblclick', { bubbles: true }))`);
    await waitFor(`document.activeElement?.classList.contains('cell-editor')`);
    injectSaveFailures(1);
    await js(`(() => {
      const editor = document.querySelector('.cell-editor');
      editor.value = '失败后保留并可重试';
      editor.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    })()`);
    await waitFor(`document.querySelector('.cell-editor') && !document.querySelector('.cell-editor').disabled`);
    log('cell-keeps-editor', await js(`
      document.querySelector('.cell-editor')?.value === '失败后保留并可重试' &&
      document.getElementById('save-status').textContent.includes('课程保存失败')
    `));
    await js(`document.querySelector('.cell-editor').dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))`);
    await waitFor(`!document.querySelector('.cell-editor')`);
    log('cell-retry-succeeds', await js(`document.querySelector('.cell:not(.time)').textContent === '失败后保留并可重试'`));

    // 翻周：失败保持原周，重试后才更新周标签。
    const weekBefore = await js(`document.getElementById('week-label').textContent`);
    injectSaveFailures(1);
    await js(`document.getElementById('btn-next').click()`);
    await waitFor(`document.getElementById('save-status').textContent.includes('切换周次失败')`);
    log('week-keeps-current-view', (await js(`document.getElementById('week-label').textContent`)) === weekBefore);
    await js(`document.getElementById('btn-next').click()`);
    await waitFor(`document.getElementById('week-label').textContent !== ${JSON.stringify(weekBefore)}`);
    log('week-retry-succeeds', (await js(`document.getElementById('week-label').textContent`)) !== weekBefore);

    // 复制：失败保持本周内容，重试后才覆盖为上一周。
    const triggerCopy = async () => {
      await js(`document.getElementById('btn-copy').click()`);
      if (await waitFor(`!document.getElementById('copy-confirm-overlay').hidden`, 200)) {
        await js(`document.getElementById('btn-copy-confirm-ok').click()`);
      }
    };
    const copiedBefore = await js(`document.querySelector('.cell:not(.time)').textContent`);
    injectSaveFailures(1);
    await triggerCopy();
    await waitFor(`document.getElementById('save-status').textContent.includes('复制上周失败')`);
    log('copy-keeps-current-grid', (await js(`document.querySelector('.cell:not(.time)').textContent`)) === copiedBefore);
    await triggerCopy();
    await waitFor(`document.querySelector('.cell:not(.time)').textContent === '失败后保留并可重试'`);
    log('copy-retry-succeeds', await js(`document.querySelector('.cell:not(.time)').textContent === '失败后保留并可重试'`));

    // 设置：失败留在面板并保留草稿，重试成功后才关闭和更新。
    await js(`document.getElementById('btn-settings').click()`);
    await waitFor(`!document.getElementById('settings-overlay').hidden && !document.getElementById('btn-settings-save').disabled`);
    const originalWeeks = +(await js(`document.getElementById('set-weeks').value`));
    const draftWeeks = originalWeeks > 1 ? originalWeeks - 1 : originalWeeks + 1;
    const originalShowWeekend = await js(`document.getElementById('set-show-weekend').checked`);
    const draftShowWeekend = !originalShowWeekend;
    const committedDayCount = await js(`document.querySelectorAll('.day-head').length`);
    injectSaveFailures(1);
    await js(`(() => {
      document.getElementById('set-weeks').value = ${draftWeeks};
      const weekend = document.getElementById('set-show-weekend');
      weekend.checked = ${draftShowWeekend};
      weekend.dispatchEvent(new Event('change', { bubbles: true }));
      document.getElementById('btn-settings-save').click();
    })()`);
    await waitFor(`!document.getElementById('settings-error').hidden`);
    log('settings-keeps-draft', await js(`
      !document.getElementById('settings-overlay').hidden &&
      +document.getElementById('set-weeks').value === ${draftWeeks} &&
      document.getElementById('set-show-weekend').checked === ${draftShowWeekend} &&
      document.getElementById('settings-error').textContent.includes('设置保存失败')
    `));
    log('settings-weekend-keeps-committed-grid',
      (await js(`document.querySelectorAll('.day-head').length`)) === committedDayCount);
    await js(`document.getElementById('btn-settings-save').click()`);
    await waitFor(`document.getElementById('settings-overlay').hidden`);
    log('settings-retry-succeeds', await js(`
      document.getElementById('week-label').textContent.includes('共 ${draftWeeks} 周') &&
      document.querySelectorAll('.day-head').length === ${draftShowWeekend ? 7 : 5}
    `));
  } catch (error) {
    errorMain('[E2E-FAIL] failed:', error);
    ctx.failures.push(`E2E-FAIL/exception:${error.message}`);
  } finally {
    injectSaveFailures(0);
  }
}

async function runLayoutE2E(ctx) {
  const { win, shotDir, helpers } = ctx;
  const { js, wait, waitFor, scopeLogger, logMain, errorMain } = helpers;
  const log = scopeLogger('E2E-LAYOUT');

  const readGrid = () => js(`(() => {
    const header = document.getElementById('app-header');
    const scroll = document.getElementById('scroll');
    const head = document.getElementById('head-row');
    const row = document.querySelector('.cell-row');
    const dayWidths = [...row.querySelectorAll('.cell:not(.time)')]
      .map((cell) => cell.getBoundingClientRect().width);
    const headerRect = header.getBoundingClientRect();
    const headRect = head.getBoundingClientRect();
    const rowRect = row.getBoundingClientRect();
    const controlsInside = [...header.querySelectorAll('button')].every((button) => {
      const rect = button.getBoundingClientRect();
      return rect.left >= headerRect.left - 1 && rect.right <= headerRect.right + 1 &&
        rect.top >= headerRect.top - 1 && rect.bottom <= headerRect.bottom + 1;
    });
    return {
      viewport: [innerWidth, innerHeight],
      documentFits: document.documentElement.scrollWidth <= innerWidth + 1,
      headerFits: header.scrollWidth <= header.clientWidth + 1 && controlsInside,
      headCount: document.querySelectorAll('.day-head').length,
      rowCount: document.querySelectorAll('.cell-row').length,
      cellCount: document.querySelectorAll('.cell:not(.time)').length,
      headWidth: headRect.width,
      rowWidth: rowRect.width,
      headLeft: headRect.left,
      rowLeft: rowRect.left,
      minDayWidth: Math.min(...dayWidths),
      headTracks: getComputedStyle(head).gridTemplateColumns,
      rowTracks: getComputedStyle(row).gridTemplateColumns,
      scrollClientWidth: scroll.clientWidth,
      scrollWidth: scroll.scrollWidth,
      scrollLeft: scroll.scrollLeft,
      scrollMax: scroll.scrollWidth - scroll.clientWidth,
      scrollOwnsOverflow: getComputedStyle(scroll).overflowX === 'auto',
    };
  })()`);

  try {
    const grid = await readGrid();
    // Windows 在部分 DPI 下会把无边框窗口的物理边界向上取整 1px。
    log('minimum-window', grid.viewport[0] >= MIN_W && grid.viewport[0] <= MIN_W + 1 &&
      grid.viewport[1] >= MIN_H && grid.viewport[1] <= MIN_H + 1, JSON.stringify(grid.viewport));
    log('header-contained', grid.headerFits && grid.documentFits, JSON.stringify(grid));
    log('five-day-minimum-grid', grid.headCount === 5 && grid.cellCount === grid.rowCount * 5 &&
      grid.rowWidth >= 411.5 && grid.minDayWidth >= 63.5 && grid.scrollOwnsOverflow,
      JSON.stringify(grid));

    await js(`document.getElementById('btn-settings').click()`);
    await wait(150);
    const originalPeriods = await js(`+document.getElementById('set-periods').value`);
    await js(`(() => {
      const input = document.getElementById('set-periods');
      input.value = 14;
      input.dispatchEvent(new Event('change', { bubbles: true }));
    })()`);
    await wait(50);
    const settings = await js(`(() => {
      const app = document.getElementById('app').getBoundingClientRect();
      const overlay = document.getElementById('settings-overlay').getBoundingClientRect();
      const panel = document.getElementById('settings-panel').getBoundingClientRect();
      const head = document.getElementById('settings-head').getBoundingClientRect();
      const body = document.getElementById('settings-body');
      const actions = document.querySelector('.settings-actions').getBoundingClientRect();
      const add = document.getElementById('btn-add-period');
      return {
        overlayInsideCard: overlay.left >= app.left - 1 && overlay.right <= app.right + 1 &&
          overlay.top >= app.top - 1 && overlay.bottom <= app.bottom + 1,
        bodyScrolls: body.scrollHeight > body.clientHeight,
        fixedRegionsVisible: head.top >= panel.top - 1 && head.bottom <= panel.bottom + 1 &&
          actions.top >= panel.top - 1 && actions.bottom <= panel.bottom + 1,
        addHidden: add.hidden && getComputedStyle(add).display === 'none',
        addFocusable: window.__testApi.isVisibleForFocus(add),
      };
    })()`);
    log('overlay-contained-in-card', settings.overlayInsideCard, JSON.stringify(settings));
    log('settings-body-scroll', settings.bodyScrolls && settings.fixedRegionsVisible, JSON.stringify(settings));
    log('hidden-add-skipped', settings.addHidden && !settings.addFocusable, JSON.stringify(settings));

    await js(`(() => {
      const input = document.getElementById('set-periods');
      input.value = 4;
      input.dispatchEvent(new Event('change', { bubbles: true }));
    })()`);
    const deletesSkipped = await js(`
      [...document.querySelectorAll('.time-row-del')].every((button) =>
        button.hidden && getComputedStyle(button).display === 'none' && !window.__testApi.isVisibleForFocus(button))
    `);
    log('hidden-delete-skipped', deletesSkipped);

    await js(`(() => {
      const periods = document.getElementById('set-periods');
      periods.value = ${originalPeriods};
      periods.dispatchEvent(new Event('change', { bubbles: true }));
      const weekend = document.getElementById('set-show-weekend');
      weekend.checked = true;
      weekend.dispatchEvent(new Event('change', { bubbles: true }));
      document.getElementById('btn-settings-save').click();
    })()`);
    await waitFor(
      `document.getElementById('settings-overlay').hidden && document.querySelectorAll('.day-head').length === 7`,
      2500,
      { throwOnTimeout: true, interval: 50 }
    );
    await wait(100);

    const seven = await readGrid();
    log('seven-day-minimum-grid', seven.headCount === 7 && seven.cellCount === seven.rowCount * 7 &&
      seven.rowWidth >= 547.5 && seven.minDayWidth >= 63.5,
      JSON.stringify(seven));
    log('seven-day-scroll-contained', seven.documentFits && seven.scrollOwnsOverflow &&
      seven.scrollMax >= 100 && seven.scrollClientWidth < seven.scrollWidth,
      JSON.stringify(seven));

    await js(`(() => {
      const scroll = document.getElementById('scroll');
      scroll.scrollLeft = scroll.scrollWidth;
    })()`);
    await wait(50);
    const scrolledSeven = await readGrid();
    log('seven-day-header-row-aligned', scrolledSeven.scrollLeft > 0 &&
      Math.abs(scrolledSeven.headWidth - scrolledSeven.rowWidth) <= 1 &&
      Math.abs(scrolledSeven.headLeft - scrolledSeven.rowLeft) <= 1 &&
      scrolledSeven.headTracks === scrolledSeven.rowTracks,
      JSON.stringify(scrolledSeven));

    await wait(100);
    const weekendImage = await win.webContents.capturePage();
    fs.writeFileSync(path.join(shotDir(), 'dev-screenshot-weekend.png'), weekendImage.toPNG());
    logMain('[SHOT] weekend minimum viewport saved');
    await js(`document.getElementById('scroll').scrollLeft = 0`);
  } catch (error) {
    errorMain('[E2E-LAYOUT] failed:', error);
    ctx.failures.push(`E2E-LAYOUT/exception:${error.message}`);
  }
}

module.exports = {
  runFailureE2E,
  runLayoutE2E,
};
