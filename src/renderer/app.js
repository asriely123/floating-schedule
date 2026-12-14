// 悬浮课表 · 渲染层主控：课表渲染 / 内联编辑 / 翻页 / 复制上周 / 设置面板
(() => {
  'use strict';

  const {
    DAY_NAMES,
    MIN_PERIODS_PER_DAY,
    MAX_PERIODS_PER_DAY,
    MIN_WEEK_COUNT,
    MAX_WEEK_COUNT,
    DEFAULT_OPACITY,
    computeCurrentWeek,
    validatePeriodTimes,
    visibleDayCount: getVisibleDayCount,
    weekHasCourses,
    computeHighlightState,
  } = window.ScheduleLogic;

  const $ = (sel) => document.querySelector(sel);

  // 主界面状态
  let data = null;              // schedule.json 已提交权威快照（主进程维护 window 字段）
  let viewWeek = 1;             // 当前显示周
  let editingKey = null;        // 正在编辑的格子 'day-period'
  let editingWeek = null;
  let editingSavePromise = null;
  let scheduleSaving = false;
  let saveQueue = Promise.resolve();
  let lastWeekLabelKey = '';
  let highlightTimer = null;

  // 复制确认层状态
  let copyConfirmResolve = null;
  let copyConfirmOpener = null;

  // 设置面板状态
  let draft = null;
  let prevAlpha = DEFAULT_OPACITY;
  let settingsSession = 0;
  let autoStartLoading = false;
  let autoStartResolved = false;
  let settingsSaving = false;
  let settingsOpener = null;
  let settingsClicked = false;

  /* ---------- 数据辅助 ---------- */

  function cloneStore(store = data) {
    return JSON.parse(JSON.stringify(store));
  }

  function currentWeek(now = new Date()) {
    const s = data?.settings;
    return computeCurrentWeek(s?.semesterStart, s?.weekCount, now);
  }

  function visibleDayCount(store = data) {
    return getVisibleDayCount(store?.settings);
  }

  function cellText(week, day, period) {
    const arr = data.weeks[week]?.[day];
    return (arr && arr[period]) || '';
  }

  function setCellText(store, week, day, period, text) {
    if (!store.weeks[week]) store.weeks[week] = {};
    const arr = store.weeks[week][day] || (store.weeks[week][day] = []);
    arr[period] = text;
  }

  function chineseErrorMessage(error, fallback) {
    const message = String(error?.message || '').trim();
    return /[\u3400-\u9fff]/.test(message) ? message : fallback;
  }

  function setSaveError(error, action = '保存失败') {
    const status = $('#save-status');
    status.textContent = `${action}：${chineseErrorMessage(error, '请检查程序目录权限后重试')}`;
    status.hidden = false;
  }

  function clearSaveError() {
    const status = $('#save-status');
    status.textContent = '';
    status.hidden = true;
  }

  function saveData(store = data) {
    const snapshot = cloneStore(store);
    snapshot.viewWeek ??= viewWeek;
    const request = saveQueue.catch(() => {}).then(() => window.api.save(snapshot));
    saveQueue = request;
    return request;
  }

  /* ---------- 无障碍与焦点辅助 ---------- */

  function cellAriaLabel(day, period, text) {
    const course = text ? `课程：${text.replace(/\n/g, '；')}` : '空课程';
    return `${DAY_NAMES[day]}第 ${period + 1} 节，${course}。按 Enter 或空格编辑`;
  }

  function updateCellAccessibility(cell, day, period, text) {
    cell.tabIndex = 0;
    cell.setAttribute('role', 'button');
    cell.setAttribute('aria-label', cellAriaLabel(day, period, text));
  }

  // Tab 循环只纳入当前确实可见的控件，避免 4/14 节边界的 hidden 控件抢焦点。
  function isVisibleForFocus(element) {
    if (!(element instanceof HTMLElement)) return false;
    if (element.hidden || element.closest('[hidden], [inert], [aria-hidden="true"]')) return false;
    const style = window.getComputedStyle(element);
    return style.display !== 'none' &&
      style.visibility !== 'hidden' &&
      style.visibility !== 'collapse' &&
      element.getClientRects().length > 0;
  }

  function trapFocus(container, event) {
    const focusables = [...container.querySelectorAll(
      'button:not([disabled]), input:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])'
    )].filter(isVisibleForFocus);
    if (!focusables.length) return;
    const first = focusables[0];
    const last = focusables[focusables.length - 1];
    const active = document.activeElement;
    if (!container.contains(active) || !focusables.includes(active)) {
      event.preventDefault();
      (event.shiftKey ? last : first).focus();
      return;
    }
    if (event.shiftKey && active === first) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && active === last) {
      event.preventDefault();
      first.focus();
    }
  }

  /* ---------- 主课表渲染 ---------- */

  function renderHead() {
    const head = $('#head-row');
    head.innerHTML = '';
    const timeHead = document.createElement('div');
    timeHead.className = 'time-head';
    timeHead.textContent = '时间';
    head.appendChild(timeHead);

    DAY_NAMES.slice(0, visibleDayCount()).forEach((name, i) => {
      const day = document.createElement('div');
      day.className = 'day-head';
      day.dataset.day = name;
      day.dataset.dayIndex = i;
      day.textContent = name;
      head.appendChild(day);
    });
  }

  function renderGrid() {
    const body = $('#grid-body');
    body.innerHTML = '';
    const times = data.settings.periodTimes || [];
    const periodCount = data.settings.periodsPerDay;
    const dayCount = visibleDayCount();

    for (let p = 0; p < periodCount; p++) {
      const row = document.createElement('div');
      row.className = 'cell-row';

      const timeCell = document.createElement('div');
      timeCell.className = 'cell time';
      const item = times[p];
      if (item) {
        const startSpan = document.createElement('span');
        startSpan.textContent = item.start;
        const endSpan = document.createElement('span');
        endSpan.textContent = item.end;
        timeCell.append(startSpan, endSpan);
      } else {
        timeCell.textContent = '\u00A0';
      }
      row.appendChild(timeCell);

      for (let d = 0; d < dayCount; d++) {
        const text = cellText(viewWeek, d, p);
        const cell = document.createElement('div');
        cell.className = 'cell' + (text ? '' : ' empty');
        cell.dataset.day = d;
        cell.dataset.period = p;
        updateCellAccessibility(cell, d, p, text);
        cell.textContent = text;
        row.appendChild(cell);
      }
      body.appendChild(row);
    }
  }

  function renderHeader(highlight = computeHighlightState(data.settings, viewWeek)) {
    const s = data.settings;
    const labelKey = `${viewWeek}|${s.weekCount}|${highlight.isCurrentWeek}`;
    if (labelKey !== lastWeekLabelKey) {
      lastWeekLabelKey = labelKey;
      const label = $('#week-label');
      label.textContent = `第 ${viewWeek} 周 ／ 共 ${s.weekCount} 周`;
      if (highlight.isCurrentWeek) {
        const tag = document.createElement('span');
        tag.className = 'cur-week';
        tag.textContent = ' · 本周';
        label.appendChild(tag);
      }
    }

    $('#btn-prev').disabled = scheduleSaving || viewWeek <= 1;
    $('#btn-next').disabled = scheduleSaving || viewWeek >= s.weekCount;
    $('#btn-copy').disabled = scheduleSaving || viewWeek <= 1;
    $('#btn-today').disabled = scheduleSaving || viewWeek === highlight.currentWeek || !s.semesterStart;
    $('#btn-settings').disabled = scheduleSaving;
    $('#hint').hidden = !!s.semesterStart;
    const setupButton = $('#btn-set-semester');
    if (setupButton) setupButton.disabled = scheduleSaving;
  }

  function setScheduleBusy(busy) {
    scheduleSaving = busy;
    $('#app').setAttribute('aria-busy', String(busy));
    $('#app').classList.toggle('schedule-saving', busy);
    $('#grid-body').inert = busy;
    renderHeader();
  }

  function refreshHighlight() {
    if (!data) return;
    const highlight = computeHighlightState(data.settings, viewWeek);
    renderHeader(highlight); // 日期跨周时，顶栏与高亮使用同一次时钟计算。

    document.querySelectorAll('.day-head').forEach((el) => {
      el.classList.toggle('today', +el.dataset.dayIndex === highlight.todayIndex);
    });
    document.querySelectorAll('.cell[data-day]').forEach((el) => {
      const day = +el.dataset.day;
      el.classList.toggle('today', day === highlight.todayIndex);
      el.classList.toggle('now', day === highlight.todayIndex && +el.dataset.period === highlight.nowPeriodIndex);
    });
  }

  function scheduleNextHighlightTick() {
    clearTimeout(highlightTimer);
    const now = new Date();
    const msToNextMinute = (60 - now.getSeconds()) * 1000 - now.getMilliseconds() + 200;
    // 对齐整分钟边界确保上下课准点切换，同时上限 30 秒兜底系统睡眠唤醒或改时钟。
    const delay = Math.max(500, Math.min(msToNextMinute, 30000));
    highlightTimer = setTimeout(() => {
      refreshHighlight();
      scheduleNextHighlightTick();
    }, delay);
  }

  function applyOpacity(alpha) {
    const value = Number.isFinite(alpha) ? alpha : DEFAULT_OPACITY;
    const stickyAlpha = Math.min(0.94, +(value + 0.22).toFixed(2));
    document.documentElement.style.setProperty('--alpha', value);
    document.documentElement.style.setProperty('--surface-sticky', `rgba(var(--surface-rgb), ${stickyAlpha})`);
  }

  function syncScrollState() {
    const scroll = $('#scroll');
    scroll.classList.toggle('is-scrolled', scroll.scrollTop > 2);
  }

  function createCloseIconSvg() {
    const ns = 'http://www.w3.org/2000/svg';
    const svg = document.createElementNS(ns, 'svg');
    svg.setAttribute('class', 'icon-svg');
    svg.setAttribute('viewBox', '0 0 16 16');
    svg.setAttribute('aria-hidden', 'true');
    const path = document.createElementNS(ns, 'path');
    path.setAttribute('d', 'M4.5 4.5l7 7M11.5 4.5l-7 7');
    svg.appendChild(path);
    return svg;
  }

  function renderAll() {
    const dayCount = visibleDayCount();
    const scroll = $('#scroll');
    scroll.style.setProperty('--day-count', dayCount);
    scroll.classList.toggle('weekend-visible', dayCount === DAY_NAMES.length);
    renderHead();
    renderGrid();
    refreshHighlight();
    syncScrollState();
  }

  /* ---------- 格子内联编辑 ---------- */

  function activeCell(day, period) {
    return document.querySelector(`.cell[data-day="${day}"][data-period="${period}"]`);
  }

  function exitEditCell(cell, day, period, text) {
    editingKey = null;
    editingWeek = null;
    if (!cell) return;
    cell.classList.remove('editing', 'saving');
    cell.removeAttribute('aria-busy');
    cell.textContent = text;
    cell.classList.toggle('empty', !text);
    updateCellAccessibility(cell, day, period, text);
    cell.focus();
  }

  async function startEdit(cell) {
    if (scheduleSaving || !$('#settings-overlay').hidden || !$('#copy-confirm-overlay').hidden) return;
    const day = +cell.dataset.day;
    const period = +cell.dataset.period;
    const nextKey = `${day}-${period}`;
    if (editingKey === nextKey) return;
    if (editingKey !== null && !(await commitEdit())) return; // 保存成功后再切换格子
    if (scheduleSaving || editingKey !== null || !cell.isConnected) return;

    editingKey = nextKey;
    editingWeek = viewWeek;
    cell.classList.add('editing');
    cell.classList.remove('empty');
    cell.textContent = '';
    cell.removeAttribute('role');
    cell.removeAttribute('tabindex');
    cell.setAttribute('aria-label', `正在编辑${DAY_NAMES[day]}第 ${period + 1} 节课程`);

    const input = document.createElement('textarea');
    input.className = 'cell-editor';
    input.placeholder = 'Shift+Enter 换行，Enter 保存';
    input.setAttribute('aria-label', `${DAY_NAMES[day]}第 ${period + 1} 节课程`);
    input.value = cellText(viewWeek, day, period);
    input.addEventListener('keydown', (e) => {
      if (e.isComposing || e.keyCode === 229) return;
      if (e.key === 'Enter' && !e.shiftKey) {
        e.preventDefault();
        void commitEdit();
      } else if (e.key === 'Escape') {
        cancelEdit();
      }
    });
    input.addEventListener('blur', () => { void commitEdit(); });
    cell.appendChild(input);

    if (editingKey === nextKey && input.isConnected) {
      input.focus();
      input.select();
    }
  }

  function commitEdit() {
    if (editingSavePromise) return editingSavePromise;
    if (editingKey === null) return Promise.resolve(true);
    const key = editingKey;
    const week = editingWeek;
    const [day, period] = key.split('-').map(Number);
    const cell = activeCell(day, period);
    const input = cell?.querySelector('.cell-editor');
    const previousText = cellText(week, day, period);
    if (!input) {
      exitEditCell(cell, day, period, previousText);
      return Promise.resolve(true);
    }

    const text = input.value.trim();
    if (previousText === text) {
      exitEditCell(cell, day, period, text);
      return Promise.resolve(true);
    }

    const operation = (async () => {
      input.disabled = true;
      cell.classList.add('saving');
      cell.setAttribute('aria-busy', 'true');
      try {
        const next = cloneStore(data);
        setCellText(next, week, day, period, text);
        const saved = await saveData(next);
        data = saved;
        clearSaveError();
        exitEditCell(cell, day, period, text);
        return true;
      } catch (error) {
        setSaveError(error, '课程保存失败');
        input.disabled = false;
        cell.classList.remove('saving');
        cell.removeAttribute('aria-busy');
        setTimeout(() => {
          if (editingKey === key && input.isConnected) input.focus();
        }, 0);
        return false;
      }
    })();

    editingSavePromise = operation;
    operation.finally(() => {
      if (editingSavePromise === operation) editingSavePromise = null;
    });
    return operation;
  }

  function cancelEdit() {
    if (editingKey === null || editingSavePromise) return;
    const [day, period] = editingKey.split('-').map(Number);
    const cell = activeCell(day, period);
    exitEditCell(cell, day, period, cellText(viewWeek, day, period));
  }

  /* ---------- 周导航与复制上一周 ---------- */

  function requestCopyConfirmation() {
    if (copyConfirmResolve) return Promise.resolve(false);
    copyConfirmOpener = $('#btn-copy');
    $('#copy-confirm-overlay').hidden = false;
    $('#btn-copy-confirm-cancel').focus();
    return new Promise((resolve) => { copyConfirmResolve = resolve; });
  }

  function closeCopyConfirmation(confirmed) {
    if (!copyConfirmResolve) return;
    const resolve = copyConfirmResolve;
    const opener = copyConfirmOpener;
    copyConfirmResolve = null;
    copyConfirmOpener = null;
    $('#copy-confirm-overlay').hidden = true;
    if (opener instanceof HTMLElement && opener.isConnected) opener.focus();
    resolve(confirmed);
  }

  async function goWeek(target) {
    if (scheduleSaving || !(await commitEdit())) return;
    if (scheduleSaving) return;
    const targetWeek = Math.min(Math.max(target, 1), data.settings.weekCount);
    if (targetWeek === viewWeek) return;
    setScheduleBusy(true);
    try {
      const next = cloneStore(data);
      next.viewWeek = targetWeek; // 保存成功后才切换界面
      const saved = await saveData(next);
      data = saved;
      viewWeek = targetWeek;
      clearSaveError();
      renderAll();
    } catch (error) {
      setSaveError(error, '切换周次失败');
    } finally {
      setScheduleBusy(false);
    }
  }

  async function copyPrevWeek() {
    if (scheduleSaving || viewWeek <= 1 || !(await commitEdit())) return;
    if (scheduleSaving || viewWeek <= 1) return;
    // 本周全空时直接复制，避免多余弹窗；仅本周已有课程时才提示覆盖确认。
    if (weekHasCourses(data.weeks[viewWeek])) {
      const confirmed = await requestCopyConfirmation();
      if (!confirmed) return;
    }
    const copyButton = $('#btn-copy');
    setScheduleBusy(true);
    try {
      const next = cloneStore(data);
      const prev = next.weeks[viewWeek - 1] || {};
      next.weeks[viewWeek] = cloneStore(prev);
      const saved = await saveData(next);
      data = saved;
      clearSaveError();
      renderAll();
    } catch (error) {
      setSaveError(error, '复制上周失败');
    } finally {
      setScheduleBusy(false);
      if (copyButton.isConnected && !copyButton.disabled) copyButton.focus();
    }
  }

  /* ---------- 设置面板 ---------- */

  function syncSettingsControls() {
    const busy = settingsSaving || autoStartLoading;
    $('#settings-body').querySelectorAll('button, input').forEach((control) => {
      control.disabled = settingsSaving;
    });
    $('#set-autostart').disabled = busy || !autoStartResolved;
    $('#btn-settings-save').disabled = busy || !autoStartResolved;
    $('#btn-settings-close').disabled = settingsSaving;
    $('#btn-settings-cancel').disabled = settingsSaving;
    $('#btn-quit').disabled = settingsSaving;
    $('#btn-settings-save').textContent = settingsSaving ? '保存中…' : '保存';
    $('#settings-panel').setAttribute('aria-busy', String(busy));
  }

  function setSettingsError(target, message, error, fallback = '请检查程序目录权限或系统设置后重试') {
    const status = $(target);
    const detail = error ? `：${chineseErrorMessage(error, fallback)}` : '';
    status.textContent = `${message}${detail}`;
    status.hidden = false;
  }

  function clearSettingsError() {
    ['#settings-error', '#time-error', '#autostart-error'].forEach((target) => {
      const status = $(target);
      status.textContent = '';
      status.hidden = true;
    });
  }

  function syncDraftTimesFromDom() {
    if (!draft) return;
    document.querySelectorAll('#set-times .time-row').forEach((row, index) => {
      const inputs = row.querySelectorAll('input[type="time"]');
      if (inputs.length < 2) return;
      if (!draft.times[index]) draft.times[index] = { start: '', end: '' };
      draft.times[index].start = inputs[0].value;
      draft.times[index].end = inputs[1].value;
    });
  }

  function rebuildTimeRows() {
    const wrap = $('#set-times');
    wrap.innerHTML = '';
    for (let i = 0; i < draft.periodsPerDay; i++) {
      const row = document.createElement('div');
      row.className = 'time-row';

      const label = document.createElement('span');
      label.className = 'time-row-label';
      label.textContent = `第 ${i + 1} 节`;

      const start = document.createElement('input');
      start.type = 'time';
      start.value = draft.times[i]?.start || '';
      const syncStart = () => {
        if (!draft.times[i]) draft.times[i] = { start: '', end: '' };
        draft.times[i].start = start.value;
      };
      start.addEventListener('input', syncStart);
      start.addEventListener('change', syncStart);

      const sep = document.createElement('span');
      sep.className = 'time-row-sep';
      sep.setAttribute('aria-hidden', 'true');
      sep.textContent = '–';

      const end = document.createElement('input');
      end.type = 'time';
      end.value = draft.times[i]?.end || '';
      const syncEnd = () => {
        if (!draft.times[i]) draft.times[i] = { start: '', end: '' };
        draft.times[i].end = end.value;
      };
      end.addEventListener('input', syncEnd);
      end.addEventListener('change', syncEnd);

      const del = document.createElement('button');
      del.type = 'button';
      del.className = 'time-row-del';
      del.title = '减少一节（保留课程和时间）';
      del.setAttribute('aria-label', '减少一节');
      del.appendChild(createCloseIconSvg());
      del.hidden = draft.periodsPerDay <= MIN_PERIODS_PER_DAY || i !== draft.periodsPerDay - 1;
      del.addEventListener('click', () => removeTimeRow());

      row.append(label, start, sep, end, del);
      wrap.appendChild(row);
    }
    $('#set-periods').value = draft.periodsPerDay;
    $('#btn-add-period').hidden = draft.periodsPerDay >= MAX_PERIODS_PER_DAY;
  }

  function addTimeRow() {
    if (!draft || draft.periodsPerDay >= MAX_PERIODS_PER_DAY) return;
    syncDraftTimesFromDom();
    draft.periodsPerDay++;
    rebuildTimeRows();
  }

  function removeTimeRow() {
    if (!draft || draft.periodsPerDay <= MIN_PERIODS_PER_DAY) return;
    syncDraftTimesFromDom();
    draft.periodsPerDay--;
    rebuildTimeRows();
  }

  async function openSettings() {
    if (scheduleSaving || !(await commitEdit())) return;
    if (scheduleSaving || !$('#settings-overlay').hidden) return;
    settingsClicked = true;
    settingsOpener = document.activeElement;
    const session = ++settingsSession;
    const s = data.settings;

    draft = {
      periodsPerDay: s.periodsPerDay,
      times: cloneStore(s.periodTimes || []),
      showWeekend: !!s.showWeekend,
      initialAutoStart: !!s.autoStart,
    };
    prevAlpha = s.opacity ?? DEFAULT_OPACITY;

    $('#set-periods').value = draft.periodsPerDay;
    $('#set-show-weekend').checked = draft.showWeekend;
    $('#set-weeks').value = s.weekCount;
    $('#set-semester-start').value = s.semesterStart || '';
    $('#set-opacity').value = prevAlpha;
    $('#opacity-value').textContent = Math.round(prevAlpha * 100) + '%';
    rebuildTimeRows();
    clearSettingsError();
    $('#settings-overlay').hidden = false;

    autoStartLoading = true;
    autoStartResolved = false;
    syncSettingsControls();
    $('#set-autostart').checked = draft.initialAutoStart;
    $('#set-periods').focus();

    window.api.getAutoStart().then((enabled) => {
      if (session !== settingsSession || !draft) return;
      draft.initialAutoStart = !!enabled;
      $('#set-autostart').checked = !!enabled;
      autoStartResolved = true;
    }).catch((error) => {
      if (session !== settingsSession || !draft) return;
      setSettingsError('#autostart-error', '读取开机自启失败', error, '请关闭设置后重新打开再试');
    }).finally(() => {
      if (session !== settingsSession || !draft) return;
      autoStartLoading = false;
      syncSettingsControls();
    });
  }

  function closeSettings(commit) {
    if (!commit) {
      applyOpacity(prevAlpha); // 还原透明度预览
    }
    $('#settings-overlay').hidden = true;
    settingsSession++;
    autoStartLoading = false;
    autoStartResolved = false;
    settingsSaving = false;
    draft = null;
    if (settingsOpener instanceof HTMLElement && settingsOpener.isConnected) settingsOpener.focus();
    settingsOpener = null;
  }

  function buildSettingsPayload() {
    syncDraftTimesFromDom();
    const periodsPerDay = Number($('#set-periods').value);
    const weekCount = Number($('#set-weeks').value);

    if (!Number.isInteger(periodsPerDay) || periodsPerDay < MIN_PERIODS_PER_DAY || periodsPerDay > MAX_PERIODS_PER_DAY) {
      setSettingsError('#settings-error', `每天课数必须是 ${MIN_PERIODS_PER_DAY} 到 ${MAX_PERIODS_PER_DAY} 之间的整数`);
      $('#set-periods').focus();
      return null;
    }
    if (!Number.isInteger(weekCount) || weekCount < MIN_WEEK_COUNT || weekCount > MAX_WEEK_COUNT) {
      setSettingsError('#settings-error', `总周数必须是 ${MIN_WEEK_COUNT} 到 ${MAX_WEEK_COUNT} 之间的整数`);
      $('#set-weeks').focus();
      return null;
    }

    const next = cloneStore(data);
    const s = next.settings;
    s.periodsPerDay = periodsPerDay;
    s.weekCount = weekCount;
    s.semesterStart = $('#set-semester-start').value || '';
    s.opacity = +$('#set-opacity').value;
    s.showWeekend = !!draft.showWeekend;
    s.autoStart = $('#set-autostart').checked || false;

    // 调小每天课数只隐藏：不足补空，已配置的节次时间保留在数据里
    s.periodTimes = cloneStore(draft.times);
    while (s.periodTimes.length < s.periodsPerDay) s.periodTimes.push({ start: '', end: '' });

    // 只校验当前可见节次；被隐藏的时间不参与校验，也不会因调小设置而丢失
    const timeError = validatePeriodTimes(s.periodTimes.slice(0, s.periodsPerDay));
    if (timeError) {
      setSettingsError('#time-error', '节次时间有误', new Error(timeError));
      return null;
    }

    // 调小每天课数只隐藏：补齐可见行，不截断已录入的课程
    for (const w of Object.keys(next.weeks)) {
      for (let d = 0; d < DAY_NAMES.length; d++) {
        const arr = next.weeks[w]?.[d];
        if (!arr) continue;
        while (arr.length < s.periodsPerDay) arr.push('');
      }
    }
    if (viewWeek > s.weekCount) next.viewWeek = s.weekCount;
    return next;
  }

  async function saveSettings() {
    if (!draft || autoStartLoading || settingsSaving) return;
    clearSettingsError();
    const next = buildSettingsPayload();
    if (!next) return;

    settingsSaving = true;
    syncSettingsControls();
    let autoStartBeforeSave = null;
    let autoStartWritten = false;
    try {
      if (autoStartResolved) {
        const result = await window.api.setAutoStart(next.settings.autoStart);
        const actualAutoStart = typeof result === 'object' ? result.current : result;
        autoStartBeforeSave = typeof result === 'object' ? result.previous : draft.initialAutoStart;
        if (actualAutoStart !== next.settings.autoStart) throw new Error('开机自启状态未能更新');
        autoStartWritten = true;
      }
      const saved = await saveData(next);
      data = saved;
      viewWeek = saved.viewWeek;
      applyOpacity(saved.settings.opacity);
      clearSaveError();
      closeSettings(true);
      renderAll();
    } catch (error) {
      let rollbackError = null;
      if (draft && autoStartResolved && autoStartWritten && autoStartBeforeSave !== null) {
        try {
          const rollbackResult = await window.api.setAutoStart(autoStartBeforeSave);
          const rolledBack = typeof rollbackResult === 'object' ? rollbackResult.current : rollbackResult;
          if (rolledBack !== autoStartBeforeSave) throw new Error('开机自启状态未能还原');
        } catch (rollbackFailure) {
          rollbackError = rollbackFailure;
        }
      }
      const action = autoStartWritten ? '设置保存失败' : '无法保存设置';
      setSettingsError('#settings-error', action, error);
      if (rollbackError) {
        setSettingsError('#settings-error', `${action}；开机自启状态回退失败`, rollbackError);
      }
      settingsSaving = false;
      syncSettingsControls();
    }
  }

  /* ---------- 事件绑定 ---------- */

  function bindEvents() {
    $('#grid-body').addEventListener('dblclick', (e) => {
      const cell = e.target.closest('.cell:not(.time)');
      if (cell) void startEdit(cell);
    });
    $('#grid-body').addEventListener('keydown', (e) => {
      if (e.target.matches('.cell-editor')) return;
      const cell = e.target.closest('.cell:not(.time)');
      if (cell && (e.key === 'Enter' || e.key === ' ')) {
        e.preventDefault();
        void startEdit(cell);
      }
    });

    $('#btn-prev').addEventListener('click', () => { void goWeek(viewWeek - 1); });
    $('#btn-next').addEventListener('click', () => { void goWeek(viewWeek + 1); });
    $('#btn-today').addEventListener('click', () => { void goWeek(currentWeek()); });
    $('#btn-copy').addEventListener('click', () => { void copyPrevWeek(); });
    $('#btn-copy-confirm-cancel').addEventListener('click', () => closeCopyConfirmation(false));
    $('#btn-copy-confirm-ok').addEventListener('click', () => closeCopyConfirmation(true));
    $('#btn-settings').addEventListener('click', () => { void openSettings(); });
    $('#btn-set-semester').addEventListener('click', () => { void openSettings(); });
    $('#btn-settings-close').addEventListener('click', () => closeSettings(false));
    $('#btn-settings-cancel').addEventListener('click', () => closeSettings(false));
    $('#btn-settings-save').addEventListener('click', () => { void saveSettings(); });
    $('#btn-quit').addEventListener('click', () => window.api.quit());
    $('#btn-add-period').addEventListener('click', () => addTimeRow());

    $('#set-show-weekend').addEventListener('change', () => {
      if (draft) draft.showWeekend = $('#set-show-weekend').checked;
    });
    $('#set-periods').addEventListener('change', () => {
      const count = Number($('#set-periods').value);
      if (!Number.isInteger(count) || count < MIN_PERIODS_PER_DAY || count > MAX_PERIODS_PER_DAY) return;
      syncDraftTimesFromDom();
      draft.periodsPerDay = count;
      rebuildTimeRows();
    });
    $('#set-opacity').addEventListener('input', () => {
      const v = +$('#set-opacity').value;
      $('#opacity-value').textContent = Math.round(v * 100) + '%';
      applyOpacity(v);
    });
    $('#scroll').addEventListener('scroll', syncScrollState, { passive: true });

    document.addEventListener('keydown', (e) => {
      if (!$('#copy-confirm-overlay').hidden) {
        if (e.key === 'Escape') {
          e.preventDefault();
          closeCopyConfirmation(false);
        } else if (e.key === 'Tab') {
          trapFocus($('#copy-confirm-panel'), e);
        }
        return;
      }
      if ($('#settings-overlay').hidden) return;
      if (e.key === 'Escape' && !settingsSaving) {
        e.preventDefault();
        closeSettings(false);
      } else if (e.key === 'Tab') {
        trapFocus($('#settings-panel'), e);
      }
    });
  }

  /* ---------- 测试专用受控接口（仅测试模式暴露，打包产物永久关闭） ---------- */

  function exposeTestApi() {
    if (!window.api.testMode) return;
    window.__testApi = {
      getState: () => ({ data: cloneStore(data), viewWeek }),
      getCurrentWeek: () => currentWeek(),
      refreshHighlight,
      isVisibleForFocus,
      wasSettingsClicked: () => settingsClicked,
      async applyFixture(nextData, nextViewWeek) {
        if (!$('#settings-overlay').hidden) closeSettings(false);
        cancelEdit();
        data = await window.api.save(cloneStore(nextData));
        viewWeek = nextViewWeek ?? data.viewWeek ?? currentWeek();
        applyOpacity(data.settings.opacity ?? DEFAULT_OPACITY);
        renderAll();
      },
      setViewWeekForClockTest(nextWeek) {
        viewWeek = nextWeek;
        renderAll();
      },
      setPeriodTimeForClockTest(periodsPerDay, periodIndex, time) {
        data.settings.periodsPerDay = periodsPerDay;
        data.settings.periodTimes[periodIndex] = time;
        renderAll();
      },
    };
  }

  /* ---------- 启动 ---------- */

  async function init() {
    data = await window.api.load();
    if (!data.weeks || typeof data.weeks !== 'object') data.weeks = {};
    const s = data.settings;
    viewWeek = (typeof data.viewWeek === 'number' && data.viewWeek >= 1 && data.viewWeek <= s.weekCount)
      ? data.viewWeek
      : currentWeek();
    if (data.viewWeek !== viewWeek) {
      try {
        data = await saveData();
      } catch (error) {
        setSaveError(error, '保存查看周失败');
      }
    }
    applyOpacity(s.opacity ?? DEFAULT_OPACITY);
    exposeTestApi();
    bindEvents();
    renderAll();
    scheduleNextHighlightTick();
  }

  init();
})();
