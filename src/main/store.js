// 悬浮课表 · 主进程数据存储：归一化、原子写入、备份恢复与目录回退
const fs = require('fs');
const path = require('path');
const {
  DEF_W,
  DEF_H,
  MIN_W,
  MIN_H,
  MIN_PERIODS_PER_DAY,
  MAX_PERIODS_PER_DAY,
  MIN_WEEK_COUNT,
  MAX_WEEK_COUNT,
  MIN_OPACITY,
  MAX_OPACITY,
  DEFAULT_DATA,
} = require('./constants');

function defaultData() {
  return JSON.parse(JSON.stringify(DEFAULT_DATA));
}

function isPlainObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function isStoreDocument(value) {
  return isPlainObject(value) &&
    value.version === 1 &&
    isPlainObject(value.settings) &&
    isPlainObject(value.weeks);
}

function clampInteger(value, fallback, min, max) {
  const n = Number(value);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(Math.max(Math.round(n), min), max);
}

function isTime(value) {
  if (typeof value !== 'string' || !/^\d{2}:\d{2}$/.test(value)) return false;
  const [hour, minute] = value.split(':').map(Number);
  return hour >= 0 && hour < 24 && minute >= 0 && minute < 60;
}

function isValidDate(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const [year, month, day] = value.split('-').map(Number);
  const date = new Date(year, month - 1, day);
  return date.getFullYear() === year && date.getMonth() === month - 1 && date.getDate() === day;
}

function normalizeWindowBounds(bounds) {
  if (!isPlainObject(bounds) || !Number.isFinite(bounds.x) || !Number.isFinite(bounds.y)) {
    return null;
  }
  return {
    x: Math.round(bounds.x),
    y: Math.round(bounds.y),
    width: clampInteger(bounds.width, DEF_W, MIN_W, 8192),
    height: clampInteger(bounds.height, DEF_H, MIN_H, 8192),
  };
}

function sameBounds(left, right) {
  if (!left || !right) return left === right;
  return left.x === right.x &&
    left.y === right.y &&
    left.width === right.width &&
    left.height === right.height;
}

function normalizeStore(raw) {
  const def = defaultData();
  const source = isPlainObject(raw) ? raw : {};
  const sourceSettings = isPlainObject(source.settings) ? source.settings : {};
  const periodsPerDay = clampInteger(
    sourceSettings.periodsPerDay,
    def.settings.periodsPerDay,
    MIN_PERIODS_PER_DAY,
    MAX_PERIODS_PER_DAY
  );
  const weekCount = clampInteger(
    sourceSettings.weekCount,
    def.settings.weekCount,
    MIN_WEEK_COUNT,
    MAX_WEEK_COUNT
  );
  const sourceTimes = Array.isArray(sourceSettings.periodTimes) ? sourceSettings.periodTimes : [];
  // 调小「每天课数」只隐藏：超出的节次时间保留在数据里，重新调大后原时间仍在。
  const periodTimeCount = Math.min(Math.max(sourceTimes.length, periodsPerDay), MAX_PERIODS_PER_DAY);
  const periodTimes = Array.from({ length: periodTimeCount }, (_, index) => {
    const hasSourceItem = isPlainObject(sourceTimes[index]);
    const item = hasSourceItem ? sourceTimes[index] : {};
    return {
      start: isTime(item.start) ? item.start : (hasSourceItem ? '' : (def.settings.periodTimes[index]?.start || '')),
      end: isTime(item.end) ? item.end : (hasSourceItem ? '' : (def.settings.periodTimes[index]?.end || '')),
    };
  });

  const rawOpacity = sourceSettings.opacity === '' || sourceSettings.opacity === null
    ? NaN
    : Number(sourceSettings.opacity);
  const opacity = Number.isFinite(rawOpacity)
    ? Math.min(Math.max(rawOpacity, MIN_OPACITY), MAX_OPACITY)
    : def.settings.opacity;

  const normalized = {
    version: def.version,
    settings: {
      semesterStart: isValidDate(sourceSettings.semesterStart) ? sourceSettings.semesterStart : '',
      weekCount,
      periodsPerDay,
      periodTimes,
      opacity,
      showWeekend: typeof sourceSettings.showWeekend === 'boolean'
        ? sourceSettings.showWeekend
        : def.settings.showWeekend,
      autoStart: typeof sourceSettings.autoStart === 'boolean' ? sourceSettings.autoStart : def.settings.autoStart,
    },
    window: normalizeWindowBounds(source.window),
    viewWeek: null,
    weeks: {},
  };

  const viewWeek = Number(source.viewWeek);
  if (Number.isInteger(viewWeek) && viewWeek >= 1 && viewWeek <= weekCount) {
    normalized.viewWeek = viewWeek;
  }

  const sourceWeeks = isPlainObject(source.weeks) ? source.weeks : {};
  // 调小「总周数」只隐藏：保留到界面可配置的第 30 周，重新调大后课程原样回来。
  for (let week = 1; week <= MAX_WEEK_COUNT; week++) {
    const sourceWeek = isPlainObject(sourceWeeks[week]) ? sourceWeeks[week] : null;
    if (!sourceWeek) continue;
    const days = {};
    for (let day = 0; day < 7; day++) {
      // 工作日沿用既有完整骨架；周末仅在源数据存在时保留，避免旧课表无意义写入空数组。
      if (day >= 5 && !Array.isArray(sourceWeek[day])) continue;
      const sourceDay = Array.isArray(sourceWeek[day]) ? sourceWeek[day] : [];
      const periodCount = Math.min(Math.max(sourceDay.length, periodsPerDay), MAX_PERIODS_PER_DAY);
      days[day] = Array.from({ length: periodCount }, (_, period) => {
        const value = sourceDay[period];
        return typeof value === 'string' ? value : '';
      });
    }
    normalized.weeks[week] = days;
  }
  return normalized;
}

function isWritableDir(dir, fsImpl = fs) {
  const probe = path.join(dir, `.schedule-write-${process.pid}-${Date.now()}.tmp`);
  try {
    // Windows 的 access(W_OK) 不检查 ACL；实际创建、删除文件才说明可保存。
    fsImpl.writeFileSync(probe, '', { flag: 'wx' });
    fsImpl.unlinkSync(probe);
    return true;
  } catch {
    return false;
  }
}

function readStoreFile(file, fsImpl = fs) {
  try {
    return JSON.parse(fsImpl.readFileSync(file, 'utf8'));
  } catch {
    return null;
  }
}

function createStoreManager({
  getPreferredDir,
  getFallbackDir,
  warn = () => {},
  error = () => {},
  fsImpl = fs,
}) {
  let resolvedDataDir = null;

  function dataDir() {
    if (resolvedDataDir) return resolvedDataDir;
    const preferred = getPreferredDir();
    if (preferred && isWritableDir(preferred, fsImpl)) {
      resolvedDataDir = preferred;
      return resolvedDataDir;
    }

    const fallback = getFallbackDir();
    fsImpl.mkdirSync(fallback, { recursive: true });
    if (!isWritableDir(fallback, fsImpl)) {
      throw new Error('程序目录与用户数据目录均不可写');
    }
    warn('[store] 程序目录不可写，已回退到用户数据目录:', fallback);
    resolvedDataDir = fallback;
    return resolvedDataDir;
  }

  function dataFile() {
    return path.join(dataDir(), 'schedule.json');
  }

  function backupFile() {
    return path.join(dataDir(), 'schedule.bak');
  }

  function loadStore() {
    const main = readStoreFile(dataFile(), fsImpl);
    if (isStoreDocument(main)) return normalizeStore(main);

    const backup = readStoreFile(backupFile(), fsImpl);
    if (isStoreDocument(backup)) {
      warn('[store] 主数据文件不可读，已从 schedule.bak 恢复');
      return normalizeStore(backup);
    }
    // 文件缺失或损坏：重建默认值，不崩溃
    return defaultData();
  }

  function saveStore(store) {
    const f = dataFile();
    const temp = path.join(dataDir(), `schedule.${process.pid}.${Date.now()}.tmp`);
    const normalized = normalizeStore(store);
    try {
      fsImpl.writeFileSync(temp, JSON.stringify(normalized, null, 2), 'utf8');
      // 只有可解析且结构有效的主文件才有资格成为备份，避免损坏主文件覆盖最后一份有效 bak。
      if (isStoreDocument(readStoreFile(f, fsImpl))) {
        fsImpl.copyFileSync(f, backupFile());
      }
      fsImpl.renameSync(temp, f);
      return normalized;
    } finally {
      if (fsImpl.existsSync(temp)) fsImpl.rmSync(temp, { force: true });
    }
  }

  function saveStoreQuietly(store, context) {
    try {
      return saveStore(store);
    } catch (err) {
      error(`[store] ${context}保存失败:`, err.message);
      return null;
    }
  }

  function saveRendererStore(store) {
    // window 只由主进程维护；渲染层持有的启动快照不能覆盖刚保存的窗口位置。
    const current = loadStore();
    const incoming = isPlainObject(store) ? { ...store } : {};
    incoming.window = current.window;
    return saveStore(incoming);
  }

  function saveWindowBounds(bounds, context = '窗口位置') {
    const nextWindow = normalizeWindowBounds(bounds);
    if (!nextWindow) return null;
    const current = loadStore();
    // 窗口位置/尺寸未变化时不重复写盘，避免无谓覆写 schedule.bak。
    if (sameBounds(current.window, nextWindow)) return current;
    return saveStoreQuietly({ ...current, window: nextWindow }, context);
  }

  function resetResolvedDir() {
    resolvedDataDir = null;
  }

  return {
    dataDir,
    dataFile,
    backupFile,
    loadStore,
    saveStore,
    saveStoreQuietly,
    saveRendererStore,
    saveWindowBounds,
    resetResolvedDir,
  };
}

module.exports = {
  defaultData,
  isPlainObject,
  isStoreDocument,
  clampInteger,
  isTime,
  isValidDate,
  normalizeWindowBounds,
  sameBounds,
  normalizeStore,
  isWritableDir,
  readStoreFile,
  createStoreManager,
};
