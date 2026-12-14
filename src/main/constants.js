// 悬浮课表 · 主进程常量与默认数据结构
const path = require('path');
const { pathToFileURL } = require('url');

const APP_ID = 'com.floating.schedule';
const GAP = 24; // 距工作区右下角边距
const MIN_W = 460;
const MIN_H = 320;
const DEF_W = 640;
const DEF_H = 480;

// 界面可配置的最大范围：数据层在此范围内一律保留，只有更靠后的内容才在归一化时丢弃。
const MIN_PERIODS_PER_DAY = 4;
const MAX_PERIODS_PER_DAY = 14;
const MIN_WEEK_COUNT = 1;
const MAX_WEEK_COUNT = 30;
const MIN_OPACITY = 0.5;
const MAX_OPACITY = 1;

const LOGIN_ITEM_ARGS = [];

const RENDERER_ENTRY_PATH = path.join(__dirname, '..', 'renderer', 'index.html');
const RENDERER_ENTRY_URL = pathToFileURL(RENDERER_ENTRY_PATH).href;

const DEFAULT_PERIOD_TIMES = [
  { start: '08:00', end: '08:45' },
  { start: '08:55', end: '09:40' },
  { start: '09:50', end: '10:35' },
  { start: '10:45', end: '11:30' },
  { start: '11:40', end: '12:25' },
  { start: '14:00', end: '14:45' },
  { start: '14:55', end: '15:40' },
  { start: '15:50', end: '16:35' },
];

const DEFAULT_DATA = {
  version: 1,
  settings: {
    semesterStart: '', // 第一周周一，用于计算当前周
    weekCount: 20,
    periodsPerDay: 8,
    periodTimes: DEFAULT_PERIOD_TIMES,
    opacity: 0.65,
    showWeekend: false,
    autoStart: false,
  },
  window: null, // { x, y, width, height }
  viewWeek: null, // 上次查看的周，启动时恢复
  weeks: {},
};

module.exports = {
  APP_ID,
  GAP,
  MIN_W,
  MIN_H,
  DEF_W,
  DEF_H,
  MIN_PERIODS_PER_DAY,
  MAX_PERIODS_PER_DAY,
  MIN_WEEK_COUNT,
  MAX_WEEK_COUNT,
  MIN_OPACITY,
  MAX_OPACITY,
  LOGIN_ITEM_ARGS,
  RENDERER_ENTRY_PATH,
  RENDERER_ENTRY_URL,
  DEFAULT_PERIOD_TIMES,
  DEFAULT_DATA,
};
