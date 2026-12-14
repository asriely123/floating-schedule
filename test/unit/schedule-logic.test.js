const test = require('node:test');
const assert = require('node:assert/strict');

const mainConstants = require('../../src/main/constants');
const logic = require('../../src/renderer/schedule-logic');

test('constants-sync: 渲染层与主进程范围常量保持一致', () => {
  assert.equal(logic.MIN_PERIODS_PER_DAY, mainConstants.MIN_PERIODS_PER_DAY);
  assert.equal(logic.MAX_PERIODS_PER_DAY, mainConstants.MAX_PERIODS_PER_DAY);
  assert.equal(logic.MIN_WEEK_COUNT, mainConstants.MIN_WEEK_COUNT);
  assert.equal(logic.MAX_WEEK_COUNT, mainConstants.MAX_WEEK_COUNT);
  assert.equal(logic.DEFAULT_OPACITY, mainConstants.DEFAULT_DATA.settings.opacity);
});

test('parseLocalDate: 合法日期、闰年、Date 对象与非法日期边界', () => {
  assert.deepEqual(logic.parseLocalDate('2026-09-07'), { year: 2026, month: 9, day: 7 });
  assert.deepEqual(logic.parseLocalDate('2024-02-29'), { year: 2024, month: 2, day: 29 });
  assert.deepEqual(logic.parseLocalDate(new Date(2026, 9, 26, 23, 59)), { year: 2026, month: 10, day: 26 });
  assert.equal(logic.parseLocalDate('2026-02-29'), null);
  assert.equal(logic.parseLocalDate('2026-02-30'), null);
  assert.equal(logic.parseLocalDate('2026-13-01'), null);
  assert.equal(logic.parseLocalDate(''), null);
  assert.equal(logic.parseLocalDate(new Date('invalid')), null);
});

test('computeCurrentWeek: 跨周、非周一开学日期、跨年、夏令时边界与夹取', () => {
  // 2026-09-07 是周一
  assert.equal(logic.computeCurrentWeek('2026-09-07', 20, new Date(2026, 8, 6, 23, 59)), 1); // 开学前夹取到 1
  assert.equal(logic.computeCurrentWeek('2026-09-07', 20, new Date(2026, 8, 7, 0, 0)), 1);
  assert.equal(logic.computeCurrentWeek('2026-09-07', 20, new Date(2026, 8, 13, 23, 59)), 1); // 第 1 周周日
  assert.equal(logic.computeCurrentWeek('2026-09-07', 20, new Date(2026, 8, 14, 0, 0)), 2);   // 第 2 周周一
  assert.equal(logic.computeCurrentWeek('2026-09-07', 4, new Date(2026, 10, 30, 10, 0)), 4); // 超过总周数夹取

  // 即使开学日期选在周三（2026-09-09），也回溯到所在周周一（2026-09-07）计算，下周一即第 2 周
  assert.equal(logic.computeCurrentWeek('2026-09-09', 20, new Date(2026, 8, 14, 0, 0)), 2);

  // 跨欧美春季/秋季夏令时切换日与跨年（2026-03-02 周一 -> 2026-03-16 周一必为第 3 周；2026-12-28 -> 2027-01-04 必为第 2 周）
  assert.equal(logic.computeCurrentWeek('2026-03-02', 20, new Date(2026, 2, 16, 0, 0)), 3);
  assert.equal(logic.computeCurrentWeek('2026-10-26', 20, new Date(2026, 10, 9, 0, 0)), 3);
  assert.equal(logic.computeCurrentWeek('2026-12-28', 20, new Date(2027, 0, 4, 0, 0)), 2);

  // 无开学日期或非法字符串均安全回退为第 1 周
  assert.equal(logic.computeCurrentWeek('', 20, new Date(2026, 8, 14)), 1);
  assert.equal(logic.computeCurrentWeek('not-a-date', 20, new Date(2026, 8, 14)), 1);
});

test('validatePeriodTimes: 完整校验空行、半空行、倒序与重叠', () => {
  assert.equal(logic.validatePeriodTimes([
    { start: '08:00', end: '08:45' },
    { start: '', end: '' },
    { start: '08:45', end: '09:30' },
  ]), '');
  assert.match(logic.validatePeriodTimes([{ start: '08:00', end: '' }]), /同时填写/);
  assert.match(logic.validatePeriodTimes([{ start: '08:45', end: '08:45' }]), /必须晚于/);
  assert.match(logic.validatePeriodTimes([{ start: '09:00', end: '08:45' }]), /必须晚于/);
  assert.match(logic.validatePeriodTimes([
    { start: '08:00', end: '08:45' },
    { start: '08:40', end: '09:25' },
  ]), /重叠或顺序错误/);
});

test('computeHighlightState: 周末开关、隐藏节次与闭开区间 [start, end)', () => {
  const settings = {
    semesterStart: '2026-10-19', // 周一
    weekCount: 4,
    periodsPerDay: 2,
    showWeekend: false,
    periodTimes: [
      { start: '08:00', end: '08:45' },
      { start: '08:55', end: '09:40' },
      { start: '09:50', end: '10:35' }, // 第 3 节为隐藏节次，不应触发高亮
    ],
  };

  // 第 1 周周一 08:00（开始时刻包含）
  assert.deepEqual(
    logic.computeHighlightState(settings, 1, new Date(2026, 9, 19, 8, 0)),
    { currentWeek: 1, isCurrentWeek: true, todayIndex: 0, nowPeriodIndex: 0 }
  );
  // 第 1 周周一 08:45（结束时刻不包含）
  assert.deepEqual(
    logic.computeHighlightState(settings, 1, new Date(2026, 9, 19, 8, 45)),
    { currentWeek: 1, isCurrentWeek: true, todayIndex: 0, nowPeriodIndex: -1 }
  );
  // 落在隐藏第 3 节时间段内，不触发 nowPeriodIndex
  assert.deepEqual(
    logic.computeHighlightState(settings, 1, new Date(2026, 9, 19, 10, 0)),
    { currentWeek: 1, isCurrentWeek: true, todayIndex: 0, nowPeriodIndex: -1 }
  );
  // 浏览非本周时不高亮
  assert.deepEqual(
    logic.computeHighlightState(settings, 2, new Date(2026, 9, 19, 8, 10)),
    { currentWeek: 1, isCurrentWeek: false, todayIndex: -1, nowPeriodIndex: -1 }
  );
  // 周六：关闭周末时不高亮，开启周末时正常高亮
  assert.deepEqual(
    logic.computeHighlightState(settings, 1, new Date(2026, 9, 24, 8, 10)),
    { currentWeek: 1, isCurrentWeek: true, todayIndex: -1, nowPeriodIndex: -1 }
  );
  assert.deepEqual(
    logic.computeHighlightState({ ...settings, showWeekend: true }, 1, new Date(2026, 9, 24, 8, 10)),
    { currentWeek: 1, isCurrentWeek: true, todayIndex: 5, nowPeriodIndex: 0 }
  );
  // 无开学日期时不高亮
  assert.deepEqual(
    logic.computeHighlightState({ ...settings, semesterStart: '' }, 1, new Date(2026, 9, 19, 8, 10)),
    { currentWeek: 1, isCurrentWeek: false, todayIndex: -1, nowPeriodIndex: -1 }
  );
});

test('weekHasCourses: 正确区分空周、纯空白周与含课周（含周末）', () => {
  assert.equal(logic.weekHasCourses(null), false);
  assert.equal(logic.weekHasCourses({}), false);
  assert.equal(logic.weekHasCourses({ 0: ['', '   ', ''], 1: [] }), false);
  assert.equal(logic.weekHasCourses({ 0: ['', '高等数学'] }), true);
  assert.equal(logic.weekHasCourses({ 5: ['周六实验'] }), true);
});
