// 悬浮课表 · E2E 套件：周翻页 / 双击编辑 / 复制上一周应用内确认 / 真实键盘输入
const fs = require('fs');
const path = require('path');

async function runScheduleE2E(ctx) {
  const { win, store, shotDir, getWindowBlurCount, helpers } = ctx;
  const { js, wait, waitFor, record, scopeLogger, logMain, errorMain } = helpers;
  const log = scopeLogger('E2E');
  const longCourse = '高等数学课程名称长度超过三十个字符用于验证保存过程不会静默截断内容\n习题课';

  try {
    // 启动周恢复断言（SCHEDULE_EXPECT_WEEK=2 时校验从磁盘恢复的是第 2 周）
    const initialLabel = await js(`document.getElementById('week-label').textContent`);
    const initialWeek = Number(initialLabel.match(/第 (\d+) 周/)?.[1]);
    record('E2E-REVIEW', 'initial-view-week-persisted',
      store.loadStore().viewWeek === initialWeek, `disk=${store.loadStore().viewWeek} view=${initialWeek}`);
    if (process.env.SCHEDULE_EXPECT_WEEK) {
      log('initial-restore-week' + process.env.SCHEDULE_EXPECT_WEEK,
        initialLabel.includes(`第 ${process.env.SCHEDULE_EXPECT_WEEK} 周`), initialLabel);
    } else {
      logMain('[E2E] initial-week -> ' + initialLabel);
    }

    // 归一到第 1 周，保证后续断言确定性
    for (let i = 0; i < 40; i++) {
      if ((await js(`document.getElementById('week-label').textContent`)).includes('第 1 周')) break;
      await js(`document.getElementById('btn-prev').click()`);
      await wait(30);
    }
    await js(`document.getElementById('btn-next').click()`);
    await waitFor(`document.getElementById('week-label').textContent.includes('第 2 周')`);
    const weekLabel = await js(`document.getElementById('week-label').textContent`);
    log('nav-to-week2', weekLabel.includes('第 2 周'), weekLabel);

    const editStart = await js(`(() => {
      try {
        const cell = document.querySelectorAll('.cell:not(.time)')[0];
        cell.dispatchEvent(new MouseEvent('dblclick', { bubbles: true }));
        const editor = document.querySelector('.cell-editor');
        return { ok: !!editor, active: document.activeElement?.className || '' };
      } catch (error) {
        return { ok: false, error: String(error), stack: error.stack };
      }
    })()`);
    const firstEditorFocused = editStart.ok && await waitFor(
      `document.activeElement?.classList.contains('cell-editor')`
    );
    log('start-edit-week2', firstEditorFocused, JSON.stringify(editStart));
    if (!editStart.ok) throw new Error(editStart.error || '编辑器未出现');
    log('editor-without-silent-30-char-limit',
      !(await js(`document.querySelector('.cell-editor').hasAttribute('maxlength')`)));

    await js(`(() => {
      const i = document.querySelector('.cell-editor');
      i.value = ${JSON.stringify(longCourse)};
      i.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
      return true;
    })()`);
    await waitFor(`document.querySelectorAll('.cell:not(.time)')[0].textContent === ${JSON.stringify(longCourse)}`);
    log('edit-week2-multiline-cell',
      (await js(`document.querySelectorAll('.cell:not(.time)')[0].textContent`)) === longCourse);

    await js(`document.getElementById('btn-next').click()`);
    await waitFor(`document.getElementById('week-label').textContent.includes('第 3 周')`);
    log('week3-independent',
      (await js(`document.querySelectorAll('.cell:not(.time)')[0].textContent`)) === '');

    // 建立「用户已经点击并激活窗口」的起始条件；复制完成后不再补焦。
    win.show();
    win.focus();
    win.webContents.focus();
    await wait(100);
    const blurBeforeCopy = getWindowBlurCount();

    // 空周点击「复制上周」：跳过多余覆盖确认，直接复制且保持焦点
    await js(`(() => {
      const button = document.getElementById('btn-copy');
      button.focus();
      button.click();
    })()`);
    await waitFor(`document.querySelectorAll('.cell:not(.time)')[0].textContent === ${JSON.stringify(longCourse)}`);
    log('copy-empty-week-direct',
      (await js(`document.getElementById('copy-confirm-overlay').hidden`)) &&
      (await js(`document.querySelectorAll('.cell:not(.time)')[0].textContent`)) === longCourse);

    // 直接在复制后的格子上用真实鼠标双击 + 真实键盘输入替换为 K
    const cellPoint = await js(`(() => {
      const rect = document.querySelectorAll('.cell:not(.time)')[0].getBoundingClientRect();
      return { x: Math.round(rect.left + rect.width / 2), y: Math.round(rect.top + rect.height / 2) };
    })()`);
    for (const event of [
      { type: 'mouseDown', button: 'left', clickCount: 1 },
      { type: 'mouseUp', button: 'left', clickCount: 1 },
      { type: 'mouseDown', button: 'left', clickCount: 2 },
      { type: 'mouseUp', button: 'left', clickCount: 2 },
    ]) {
      win.webContents.sendInputEvent({ ...event, x: cellPoint.x, y: cellPoint.y });
    }
    const copiedEditorFocused = await waitFor(`document.activeElement?.classList.contains('cell-editor')`);
    const focusState = await js(`({ document: document.hasFocus(), editor: document.activeElement?.classList.contains('cell-editor') })`);
    log('copy-then-edit', copiedEditorFocused && win.isFocused() && focusState.document && focusState.editor,
      `window=${win.isFocused()} document=${focusState.document} editor=${focusState.editor}`);

    const beforeInput = await js(`document.querySelector('.cell-editor').value`);
    win.webContents.sendInputEvent({ type: 'char', keyCode: 'K' });
    await waitFor(`document.querySelector('.cell-editor')?.value !== ${JSON.stringify(beforeInput)}`);
    const typedText = await js(`document.querySelector('.cell-editor')?.value`);
    log('copy-then-real-key-input', typeof typedText === 'string' && typedText !== beforeInput,
      JSON.stringify({ before: beforeInput, after: typedText }));

    win.webContents.sendInputEvent({ type: 'keyDown', keyCode: 'ENTER' });
    win.webContents.sendInputEvent({ type: 'keyUp', keyCode: 'ENTER' });
    await waitFor(`document.querySelectorAll('.cell:not(.time)')[0].textContent === 'K'`);
    log('copy-then-edit-saved',
      (await js(`document.querySelectorAll('.cell:not(.time)')[0].textContent`)) === 'K');

    // 本周已有课程时再次点击「复制上周」：必须弹出应用内覆盖确认层，且全程不触发窗口失焦
    await js(`(() => {
      const button = document.getElementById('btn-copy');
      button.focus();
      button.click();
    })()`);
    await waitFor(`
      !document.getElementById('copy-confirm-overlay').hidden &&
      document.activeElement === document.getElementById('btn-copy-confirm-cancel')
    `);
    const confirmState = await js(`(() => ({
      open: !document.getElementById('copy-confirm-overlay').hidden,
      cancelFocused: document.activeElement === document.getElementById('btn-copy-confirm-cancel')
    }))()`);
    log('copy-confirm-in-app', confirmState.open && confirmState.cancelFocused, JSON.stringify(confirmState));
    const confirmImage = await win.webContents.capturePage();
    fs.writeFileSync(path.join(shotDir(), 'dev-screenshot-copy-confirm.png'), confirmImage.toPNG());

    win.webContents.sendInputEvent({ type: 'keyDown', keyCode: 'ESCAPE' });
    win.webContents.sendInputEvent({ type: 'keyUp', keyCode: 'ESCAPE' });
    await waitFor(`document.getElementById('copy-confirm-overlay').hidden`);
    const cancelState = await js(`(() => ({
      hidden: document.getElementById('copy-confirm-overlay').hidden,
      openerFocused: document.activeElement === document.getElementById('btn-copy'),
      text: document.querySelectorAll('.cell:not(.time)')[0].textContent
    }))()`);
    log('copy-confirm-cancel', cancelState.hidden && cancelState.openerFocused && cancelState.text === 'K',
      JSON.stringify(cancelState));

    await js(`document.getElementById('btn-copy').click()`);
    await waitFor(`
      !document.getElementById('copy-confirm-overlay').hidden &&
      document.activeElement === document.getElementById('btn-copy-confirm-cancel')
    `);
    await js(`document.getElementById('btn-copy-confirm-ok').click()`);
    await waitFor(`document.querySelectorAll('.cell:not(.time)')[0].textContent === ${JSON.stringify(longCourse)}`);
    log('copy-prev-week',
      (await js(`document.querySelectorAll('.cell:not(.time)')[0].textContent`)) === longCourse);

    const naturalFocus = await js(`({
      document: document.hasFocus(),
      opener: document.activeElement === document.getElementById('btn-copy')
    })`);
    const blurAfterCopy = getWindowBlurCount();
    log('copy-confirm-keeps-window-focus', blurAfterCopy === blurBeforeCopy && win.isFocused() &&
      naturalFocus.document && naturalFocus.opener,
      `blur=${blurBeforeCopy}->${blurAfterCopy} window=${win.isFocused()} document=${naturalFocus.document} opener=${naturalFocus.opener}`);

    const todayDisabled = await js(`document.getElementById('btn-today').disabled`);
    if (todayDisabled) {
      log('back-to-today-disabled-without-semester', true);
    } else {
      await js(`document.getElementById('btn-today').click()`);
      log('back-to-today', (await js(`document.getElementById('week-label').textContent`)).includes('第 1 周'));
    }

    await js(`document.getElementById('btn-next').click()`); // 结束在周 2：供下一次运行的恢复断言
    await waitFor(`!document.getElementById('btn-settings').disabled`);
  } catch (error) {
    errorMain('[E2E] failed:', error);
    ctx.failures.push(`E2E/exception:${error.message}`);
  }
}

module.exports = { runScheduleE2E };
