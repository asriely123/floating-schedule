// 悬浮课表 · E2E 套件：设置面板 / 周末开关与编辑 / 当前天与当前节高亮

async function runSettingsWeekendE2E(ctx) {
  const { store, helpers } = ctx;
  const { js, wait, waitFor, scopeLogger, errorMain } = helpers;
  const log = scopeLogger('E2E3');
  const eq = (a, b) => a === b;

  try {
    await waitFor(`!document.getElementById('btn-settings').disabled`);
    const initialGrid = await js(`(() => ({
      heads: document.querySelectorAll('.day-head').length,
      rows: document.querySelectorAll('.cell-row').length,
      cells: document.querySelectorAll('.cell:not(.time)').length
    }))()`);
    log('weekend-default-hidden', initialGrid.heads === 5 && initialGrid.cells === initialGrid.rows * 5,
      JSON.stringify(initialGrid));
    log('no-highlight-without-semester', await js(`
      document.querySelectorAll('.cell.today, .cell.now, .day-head.today').length === 0
    `));

    await js(`document.getElementById('btn-set-semester').click()`);
    await waitFor(`!document.getElementById('settings-overlay').hidden`);
    log('open-settings-from-semester-hint', await js(`!document.getElementById('settings-overlay').hidden`));
    for (let i = 0; i < 20; i++) {
      if (!(await js(`document.getElementById('btn-settings-save').disabled`))) break;
      await wait(50);
    }
    log('autostart-ready', !(await js(`document.getElementById('btn-settings-save').disabled`)));
    log('weekend-setting-default-off', !(await js(`document.getElementById('set-show-weekend').checked`)));

    // 4/14 节边界不留下可点击但无结果的按钮
    await js(`(() => {
      const i = document.getElementById('set-periods');
      i.value = '4';
      i.dispatchEvent(new Event('change', { bubbles: true }));
    })()`);
    log('four-periods-hide-delete', await js(`
      [...document.querySelectorAll('#set-times .time-row-del')].every((button) => button.hidden)
    `));
    await js(`(() => {
      const i = document.getElementById('set-periods');
      i.value = '14';
      i.dispatchEvent(new Event('change', { bubbles: true }));
    })()`);
    log('fourteen-periods-hide-add', await js(`document.getElementById('btn-add-period').hidden`));

    // 每天课数 → 9（草稿即时联动时间列表）
    await js(`(() => {
      const i = document.getElementById('set-periods');
      i.value = '9';
      i.dispatchEvent(new Event('change', { bubbles: true }));
      return true;
    })()`);
    log('draft-rows-9', eq(await js(`document.querySelectorAll('#set-times .time-row').length`), 9));

    // 第 1 节开始时间改为 08:10
    await js(`(() => {
      const s = document.querySelector('#set-times .time-row input[type="time"]');
      s.value = '08:10';
      s.dispatchEvent(new Event('change', { bubbles: true }));
      return true;
    })()`);

    // 时间错误留在设置面板内，不关闭草稿
    await js(`(() => {
      const end = document.querySelectorAll('#set-times .time-row input[type="time"]')[1];
      end.value = '08:00';
      end.dispatchEvent(new Event('change', { bubbles: true }));
      document.getElementById('btn-settings-save').click();
    })()`);
    log('time-error-keeps-settings-draft', await js(`
      !document.getElementById('settings-overlay').hidden &&
      !document.getElementById('time-error').hidden &&
      document.getElementById('time-error').textContent.includes('节次时间有误')
    `));
    await js(`(() => {
      const end = document.querySelectorAll('#set-times .time-row input[type="time"]')[1];
      end.value = '08:45';
      end.dispatchEvent(new Event('change', { bubbles: true }));
    })()`);

    // 开学日期 + 不透明度 0.8（input 事件触发即时预览）
    await js(`(() => {
      const d = document.getElementById('set-semester-start'); d.value = '2026-09-07';
      const o = document.getElementById('set-opacity'); o.value = '0.8';
      o.dispatchEvent(new Event('input', { bubbles: true }));
      const weekend = document.getElementById('set-show-weekend');
      weekend.checked = true;
      weekend.dispatchEvent(new Event('change', { bubbles: true }));
      return true;
    })()`);
    log('weekend-draft-does-not-preview', eq(await js(`document.querySelectorAll('.day-head').length`), 5));

    const savingLabel = await js(`(() => {
      document.getElementById('btn-settings-save').click();
      return document.getElementById('btn-settings-save').textContent;
    })()`);
    log('settings-saving-label', savingLabel === '保存中…', savingLabel);
    await waitFor(`document.getElementById('settings-overlay').hidden`);

    log('grid-rows-9', eq(await js(`document.querySelectorAll('.cell-row').length`), 9));
    const enabledGrid = await js(`(() => ({
      heads: [...document.querySelectorAll('.day-head')].map((head) => head.textContent),
      cells: document.querySelectorAll('.cell:not(.time)').length,
      rows: document.querySelectorAll('.cell-row').length,
      headTracks: getComputedStyle(document.getElementById('head-row')).gridTemplateColumns.split(' ').filter(Boolean).length,
      rowTracks: getComputedStyle(document.querySelector('.cell-row')).gridTemplateColumns.split(' ').filter(Boolean).length
    }))()`);
    log('weekend-enabled-after-save',
      JSON.stringify(enabledGrid.heads) === JSON.stringify(['周一', '周二', '周三', '周四', '周五', '周六', '周日']) &&
      enabledGrid.cells === enabledGrid.rows * 7 && enabledGrid.headTracks === 8 && enabledGrid.rowTracks === 8 &&
      store.loadStore().settings.showWeekend === true,
      JSON.stringify(enabledGrid));
    log('time-updated', eq(await js(`document.querySelector('.cell.time span').textContent`), '08:10'));
    log('hint-hidden', await js(`document.getElementById('hint').hidden`));
    const appBg = await js(`getComputedStyle(document.getElementById('app')).backgroundColor`);
    log('alpha-applied', /rgba\(214, 232, 248, 0\.8/.test(appBg), appBg);

    // 重开设置：值应从已保存数据回填
    await js(`document.getElementById('btn-settings').click()`);
    await waitFor(`!document.getElementById('settings-overlay').hidden`);
    log('reopen-persisted',
      eq(await js(`document.getElementById('set-periods').value`), '9') &&
      eq(await js(`document.getElementById('set-semester-start').value`), '2026-09-07') &&
      await js(`document.getElementById('set-show-weekend').checked`));
    await js(`document.getElementById('btn-settings-cancel').click()`);

    // 七天模式下，当前周的任意星期（包含周末）都使用同一高亮范围。
    const expectedCurrentWeek = await js(`window.__testApi.getCurrentWeek()`);
    await js(`document.getElementById('btn-today').click()`);
    await waitFor(`
      document.getElementById('week-label').textContent.includes('第 ${expectedCurrentWeek} 周') &&
      !document.getElementById('btn-settings').disabled
    `);
    const sevenDayHighlight = await js(`(() => {
      window.__testApi.refreshHighlight();
      const dayIndex = (new Date().getDay() + 6) % 7;
      const heads = [...document.querySelectorAll('.day-head.today')].map((head) => +head.dataset.dayIndex);
      const cells = [...document.querySelectorAll('.cell.today')].map((cell) => +cell.dataset.day);
      const rows = document.querySelectorAll('.cell-row').length;
      return { dayIndex, heads, cells, rows };
    })()`);
    log('seven-day-highlight-range',
      sevenDayHighlight.heads.length === 1 && sevenDayHighlight.heads[0] === sevenDayHighlight.dayIndex &&
      sevenDayHighlight.cells.length === sevenDayHighlight.rows &&
      sevenDayHighlight.cells.every((day) => day === sevenDayHighlight.dayIndex),
      JSON.stringify(sevenDayHighlight));

    // 周末格沿用原编辑链路，多行内容落盘；下一周复制时包含周末。
    const weekendCourse = '周六课程\n实验';
    await js(`document.querySelector('.cell[data-day="5"][data-period="0"]')
      .dispatchEvent(new MouseEvent('dblclick', { bubbles: true }))`);
    await waitFor(`document.activeElement?.classList.contains('cell-editor')`);
    await js(`(() => {
      const editor = document.querySelector('.cell-editor');
      editor.value = ${JSON.stringify(weekendCourse)};
      editor.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    })()`);
    await waitFor(`document.querySelector('.cell[data-day="5"][data-period="0"]')?.textContent === ${JSON.stringify(weekendCourse)}`);
    log('weekend-cell-edit-saved',
      eq(await js(`document.querySelector('.cell[data-day="5"][data-period="0"]').textContent`), weekendCourse));

    const sourceWeek = +(await js(`document.getElementById('week-label').textContent.match(/第 (\\d+) 周/)[1]`));
    await js(`document.getElementById('btn-next').click()`);
    await waitFor(`document.getElementById('week-label').textContent.includes('第 ${sourceWeek + 1} 周')`);
    await js(`document.getElementById('btn-copy').click()`);
    if (await waitFor(`!document.getElementById('copy-confirm-overlay').hidden`, 200)) {
      await js(`document.getElementById('btn-copy-confirm-ok').click()`);
    }
    await waitFor(`document.querySelector('.cell[data-day="5"][data-period="0"]')?.textContent === ${JSON.stringify(weekendCourse)}`);
    log('copy-prev-week-includes-weekend',
      eq(await js(`document.querySelector('.cell[data-day="5"][data-period="0"]').textContent`), weekendCourse));

    // 隐藏仅改变可见列；重新开启后，同一周的周末课程仍在。
    await js(`document.getElementById('btn-settings').click()`);
    await waitFor(`!document.getElementById('settings-overlay').hidden && !document.getElementById('btn-settings-save').disabled`);
    await js(`(() => {
      const weekend = document.getElementById('set-show-weekend');
      weekend.checked = false;
      weekend.dispatchEvent(new Event('change', { bubbles: true }));
      document.getElementById('btn-settings-save').click();
    })()`);
    await waitFor(`document.getElementById('settings-overlay').hidden && document.querySelectorAll('.day-head').length === 5`);
    const copiedWeek = sourceWeek + 1;
    const hiddenStore = store.loadStore();
    log('weekend-hidden-data-retained', hiddenStore.settings.showWeekend === false &&
      hiddenStore.weeks[copiedWeek]?.[5]?.[0] === weekendCourse &&
      await js(`!document.querySelector('.cell[data-day="5"]')`));

    await js(`document.getElementById('btn-settings').click()`);
    await waitFor(`!document.getElementById('settings-overlay').hidden && !document.getElementById('btn-settings-save').disabled`);
    await js(`(() => {
      const weekend = document.getElementById('set-show-weekend');
      weekend.checked = true;
      weekend.dispatchEvent(new Event('change', { bubbles: true }));
      document.getElementById('btn-settings-save').click();
    })()`);
    await waitFor(`document.getElementById('settings-overlay').hidden && document.querySelectorAll('.day-head').length === 7`);
    log('weekend-reshow-restores-course',
      eq(await js(`document.querySelector('.cell[data-day="5"][data-period="0"]').textContent`), weekendCourse));

    await js(`(() => {
      const cell = document.querySelector('.cell[data-day="5"][data-period="0"]');
      cell.focus();
      cell.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    })()`);
    await waitFor(`document.activeElement?.classList.contains('cell-editor')`);
    const shiftEnterAllowed = await js(`(() => {
      const editor = document.querySelector('.cell-editor');
      const event = new KeyboardEvent('keydown', { key: 'Enter', shiftKey: true, bubbles: true, cancelable: true });
      editor.dispatchEvent(event);
      editor.value = '这段内容应被取消';
      editor.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
      return !event.defaultPrevented;
    })()`);
    await waitFor(`!document.querySelector('.cell-editor')`);
    log('weekend-keyboard-edit-cancel', shiftEnterAllowed &&
      eq(await js(`document.querySelector('.cell[data-day="5"][data-period="0"]').textContent`), weekendCourse));

    const blurCourse = weekendCourse + '\n失焦保存';
    await js(`(() => {
      const cell = document.querySelector('.cell[data-day="5"][data-period="0"]');
      cell.focus();
      cell.dispatchEvent(new KeyboardEvent('keydown', { key: ' ', bubbles: true }));
    })()`);
    await waitFor(`document.activeElement?.classList.contains('cell-editor')`);
    await js(`(() => {
      document.querySelector('.cell-editor').value = ${JSON.stringify(blurCourse)};
      document.getElementById('btn-next').focus();
    })()`);
    await waitFor(`document.querySelector('.cell[data-day="5"][data-period="0"]')?.textContent === ${JSON.stringify(blurCourse)}`);
    log('weekend-blur-save',
      eq(await js(`document.querySelector('.cell[data-day="5"][data-period="0"]').textContent`), blurCourse));
  } catch (error) {
    errorMain('[E2E3] failed:', error);
    ctx.failures.push(`E2E3/exception:${error.message}`);
  }
}

async function runHighlightE2E(ctx) {
  const { helpers } = ctx;
  const { js, scopeLogger, errorMain } = helpers;
  const log = scopeLogger('E2E4');

  try {
    const r = await js(`(() => {
      window.__testApi.refreshHighlight();
      const d = new Date();
      const dayIndex = (d.getDay() + 6) % 7;
      const viewingCurrentWeek = document.getElementById('week-label').textContent.includes('第 ' + window.__testApi.getCurrentWeek() + ' 周');
      const visibleDays = document.querySelectorAll('.day-head').length;
      const today = viewingCurrentWeek && dayIndex < visibleDays ? dayIndex : -1;
      const minutes = d.getHours() * 60 + d.getMinutes();
      const toMin = (s) => { const [h, m] = String(s).split(':').map(Number); return h * 60 + m; };
      let nowP = -1;
      document.querySelectorAll('.cell-row').forEach((row, i) => {
        const spans = row.querySelectorAll('.cell.time span');
        if (spans.length >= 2) {
          const s = toMin(spans[0].textContent);
          const e = toMin(spans[1].textContent);
          if (!isNaN(s) && !isNaN(e) && minutes >= s && minutes < e) nowP = i;
        }
      });
      const rows = document.querySelectorAll('.cell-row').length;
      const todayCells = [...document.querySelectorAll('.cell.today')].map((c) => +c.dataset.day);
      const nowCells = [...document.querySelectorAll('.cell.now')].map((c) => c.dataset.day + '-' + c.dataset.period);
      const headToday = [...document.querySelectorAll('.day-head.today')].map((c) => +c.dataset.dayIndex);
      return { today, nowP, rows, todayCells, nowCells, headToday, viewingCurrentWeek };
    })()`);

    const okToday = r.today >= 0
      ? r.todayCells.length === r.rows &&
        r.todayCells.every((x) => x === r.today) &&
        r.headToday.length === 1 && r.headToday[0] === r.today
      : r.todayCells.length === 0 && r.headToday.length === 0;
    log('today-column' + (r.today >= 0 ? '-' + (r.today + 1) : '-not-current-week'), okToday,
      `cells=${r.todayCells.length}/${r.rows} head=${JSON.stringify(r.headToday)}`);

    const expectNow = r.nowP >= 0 && r.today >= 0 ? [r.today + '-' + r.nowP] : [];
    const okNow = JSON.stringify(r.nowCells) === JSON.stringify(expectNow);
    log('current-period' + (r.nowP >= 0 ? '-p' + (r.nowP + 1) : '-none'), okNow,
      'now=' + JSON.stringify(r.nowCells));
  } catch (error) {
    errorMain('[E2E4] failed:', error);
    ctx.failures.push(`E2E4/exception:${error.message}`);
  }
}

module.exports = {
  runSettingsWeekendE2E,
  runHighlightE2E,
};
