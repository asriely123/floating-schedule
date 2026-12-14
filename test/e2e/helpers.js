// 悬浮课表 · 隔离 E2E 公共辅助工具（统一执行、等待与常用界面操作）

function createE2EHelpers({ win, logMain, errorMain, failures }) {
  const js = (code) => win.webContents.executeJavaScript(code).catch((error) => {
    const snippet = String(code).replace(/\s+/g, ' ').trim().slice(0, 80);
    throw new Error(`渲染层脚本执行失败：${snippet} → ${error.message}`);
  });

  const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

  const waitFor = async (code, timeout = 2500, { throwOnTimeout = false, interval = 30 } = {}) => {
    const deadline = Date.now() + timeout;
    while (Date.now() < deadline) {
      if (await js(code)) return true;
      await wait(interval);
    }
    if (throwOnTimeout) {
      throw new Error(`等待界面条件超时：${String(code).replace(/\s+/g, ' ').trim().slice(0, 80)}`);
    }
    return false;
  };

  const record = (scope, name, ok, detail) => {
    logMain(`[${scope}] ${ok ? 'PASS' : 'FAIL'} ${name}${detail !== undefined ? ' -> ' + detail : ''}`);
    if (!ok) failures.push(`${scope}/${name}`);
    return ok;
  };

  const scopeLogger = (scope) => (name, ok, detail) => record(scope, name, ok, detail);

  const openSettings = async () => {
    await js(`document.getElementById('btn-settings').click()`);
    return waitFor(`!document.getElementById('settings-overlay').hidden &&
      !document.getElementById('btn-settings-save').disabled`);
  };

  const saveSettings = async () => {
    await js(`document.getElementById('btn-settings-save').click()`);
    return waitFor(`document.getElementById('settings-overlay').hidden`);
  };

  const saveDraft = async (setupCode) => {
    if (!(await openSettings())) return false;
    await js(setupCode);
    const closed = await saveSettings();
    if (!closed) await js(`document.getElementById('btn-settings-cancel').click()`);
    return closed;
  };

  const editCell = async (selector, text) => {
    await js(`document.querySelector(${JSON.stringify(selector)})
      .dispatchEvent(new MouseEvent('dblclick', { bubbles: true }))`);
    if (!(await waitFor(`document.activeElement?.classList.contains('cell-editor')`))) return false;
    await js(`(() => {
      const editor = document.querySelector('.cell-editor');
      editor.value = ${JSON.stringify(text)};
      editor.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    })()`);
    return waitFor(`document.querySelector(${JSON.stringify(selector)})?.textContent === ${JSON.stringify(text)}`);
  };

  const viewWeekNumber = async () => {
    const label = await js(`document.getElementById('week-label').textContent`);
    const matched = String(label).match(/第 (\d+) 周/);
    if (!matched) throw new Error(`周标签不可识别：${JSON.stringify(label)}`);
    return +matched[1];
  };

  const goToWeek = async (target) => {
    for (let i = 0; i < 40; i++) {
      const current = await viewWeekNumber();
      if (current === target) return true;
      const buttonId = current < target ? 'btn-next' : 'btn-prev';
      if (await js(`document.getElementById(${JSON.stringify(buttonId)}).disabled`)) return false;
      await js(`document.getElementById(${JSON.stringify(buttonId)}).click()`);
      await wait(80);
    }
    return (await viewWeekNumber()) === target;
  };

  return {
    js,
    wait,
    waitFor,
    record,
    scopeLogger,
    openSettings,
    saveSettings,
    saveDraft,
    editCell,
    viewWeekNumber,
    goToWeek,
    logMain,
    errorMain,
  };
}

module.exports = { createE2EHelpers };
