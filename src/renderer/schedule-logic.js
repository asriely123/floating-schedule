// 悬浮课表 · 渲染层纯逻辑（日期/周次、高亮计算、节次时间校验），支持浏览器与 Node 单测双端加载
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) {
    module.exports = api;
  } else {
    root.ScheduleLogic = Object.freeze(api);
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, () => {
  const DAY_NAMES = Object.freeze(['周一', '周二', '周三', '周四', '周五', '周六', '周日']);
  const WEEKDAY_COUNT = 5;
  const MIN_PERIODS_PER_DAY = 4;
  const MAX_PERIODS_PER_DAY = 14;
  const MIN_WEEK_COUNT = 1;
  const MAX_WEEK_COUNT = 30;
  const DEFAULT_OPACITY = 0.65;
  const MS_PER_DAY = 86400000;

  function parseLocalDate(value) {
    if (Object.prototype.toString.call(value) === '[object Date]') {
      if (Number.isNaN(value.getTime())) return null;
      return {
        year: value.getFullYear(),
        month: value.getMonth() + 1,
        day: value.getDate(),
      };
    }
    if (typeof value !== 'string') return null;
    const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value.trim());
    if (!match) return null;
    const year = Number(match[1]);
    const month = Number(match[2]);
    const day = Number(match[3]);
    const check = new Date(year, month - 1, day);
    if (check.getFullYear() !== year || check.getMonth() !== month - 1 || check.getDate() !== day) {
      return null;
    }
    return { year, month, day };
  }

  // 使用 UTC 整天数定位周一，彻底规避非东八区 UTC 零点偏移和夏令时（DST）23/25 小时切换误差。
  function mondayDayNumber(value) {
    const parts = parseLocalDate(value);
    if (!parts) return NaN;
    const utcMs = Date.UTC(parts.year, parts.month - 1, parts.day);
    const utcDayOfWeek = new Date(utcMs).getUTCDay(); // 0=周日 .. 6=周六
    const offsetFromMonday = (utcDayOfWeek + 6) % 7;  // 0=周一 .. 6=周日
    return Math.floor(utcMs / MS_PER_DAY) - offsetFromMonday;
  }

  function computeCurrentWeek(semesterStart, weekCount, now = new Date()) {
    if (!semesterStart) return 1;
    const startMonday = mondayDayNumber(semesterStart);
    const nowMonday = mondayDayNumber(now);
    if (!Number.isFinite(startMonday) || !Number.isFinite(nowMonday)) return 1;
    const week = Math.floor((nowMonday - startMonday) / 7) + 1;
    const maxWeek = Math.max(1, Number(weekCount) || 1);
    return Math.min(Math.max(week, 1), maxWeek);
  }

  function timeToMinutes(value) {
    if (typeof value !== 'string' || !/^\d{2}:\d{2}$/.test(value)) return NaN;
    const [hour, minute] = value.split(':').map(Number);
    if (hour < 0 || hour >= 24 || minute < 0 || minute >= 60) return NaN;
    return hour * 60 + minute;
  }

  function validatePeriodTimes(times) {
    let previousEnd = -1;
    for (let i = 0; i < times.length; i++) {
      const { start = '', end = '' } = times[i] || {};
      if (!start && !end) continue;
      if (!start || !end) return `第 ${i + 1} 节需要同时填写开始和结束时间`;
      const startMinute = timeToMinutes(start);
      const endMinute = timeToMinutes(end);
      if (!Number.isFinite(startMinute) || !Number.isFinite(endMinute) || startMinute >= endMinute) {
        return `第 ${i + 1} 节的结束时间必须晚于开始时间`;
      }
      if (startMinute < previousEnd) return `第 ${i + 1} 节与上一节时间重叠或顺序错误`;
      previousEnd = endMinute;
    }
    return '';
  }

  function visibleDayCount(settings) {
    return settings?.showWeekend ? DAY_NAMES.length : WEEKDAY_COUNT;
  }

  function weekHasCourses(weekData) {
    if (!weekData || typeof weekData !== 'object') return false;
    return Object.values(weekData).some(
      (periods) => Array.isArray(periods) && periods.some((text) => typeof text === 'string' && text.trim() !== '')
    );
  }

  function computeHighlightState(settings, viewWeek, now = new Date()) {
    const hasSemester = !!(settings && settings.semesterStart && parseLocalDate(settings.semesterStart));
    const curWeek = computeCurrentWeek(settings?.semesterStart, settings?.weekCount, now);
    const isCurrentWeek = hasSemester && viewWeek === curWeek;
    const dayIndex = (now.getDay() + 6) % 7; // 0=周一 .. 6=周日
    const todayIndex = isCurrentWeek && dayIndex < visibleDayCount(settings) ? dayIndex : -1;

    let nowPeriodIndex = -1;
    if (todayIndex >= 0) {
      const minutes = now.getHours() * 60 + now.getMinutes();
      const times = settings.periodTimes || [];
      const periodsPerDay = Number(settings.periodsPerDay) || 0;
      for (let i = 0; i < periodsPerDay; i++) {
        const item = times[i];
        if (!item || !item.start || !item.end) continue;
        const start = timeToMinutes(item.start);
        const end = timeToMinutes(item.end);
        if (Number.isFinite(start) && Number.isFinite(end) && minutes >= start && minutes < end) {
          nowPeriodIndex = i;
        }
      }
    }

    return {
      currentWeek: curWeek,
      isCurrentWeek,
      todayIndex,
      nowPeriodIndex,
    };
  }

  return {
    DAY_NAMES,
    WEEKDAY_COUNT,
    MIN_PERIODS_PER_DAY,
    MAX_PERIODS_PER_DAY,
    MIN_WEEK_COUNT,
    MAX_WEEK_COUNT,
    DEFAULT_OPACITY,
    parseLocalDate,
    mondayDayNumber,
    computeCurrentWeek,
    timeToMinutes,
    validatePeriodTimes,
    visibleDayCount,
    weekHasCourses,
    computeHighlightState,
  };
});
