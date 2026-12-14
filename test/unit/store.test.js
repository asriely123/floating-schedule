const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const {
  normalizeStore,
  createStoreManager,
} = require('../../src/main/store');
const { sameWindowsPath } = require('../../src/main/autostart');

function makeTempDir(prefix) {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

test('weekend-data-compatibility: 周末字段兼容、归一化与稀疏旧数据保留', () => {
  const saved = normalizeStore({
    settings: {
      periodsPerDay: 99,
      weekCount: 0,
      semesterStart: '2026-09-07',
      periodTimes: [{ start: '99:99', end: '08:45' }],
      opacity: 9,
    },
    window: { x: 'bad', y: 12 },
    viewWeek: 99,
    weeks: {
      1: {
        0: ['数据结构', 123],
        5: ['周六课程', 456],
        6: ['周日课程'],
      },
    },
  });

  assert.equal(saved.settings.periodsPerDay, 14);
  assert.equal(saved.settings.weekCount, 1);
  assert.equal(saved.settings.semesterStart, '2026-09-07');
  assert.equal(saved.settings.opacity, 1);
  assert.equal(saved.settings.showWeekend, false);
  assert.equal(saved.settings.periodTimes[0].start, '');
  assert.equal(saved.settings.periodTimes[0].end, '08:45');
  assert.equal(saved.window, null);
  assert.equal(saved.weeks[1][0][0], '数据结构');
  assert.equal(saved.weeks[1][0][1], '');
  assert.equal(saved.weeks[1][5][0], '周六课程');
  assert.equal(saved.weeks[1][5][1], '');
  assert.equal(saved.weeks[1][5].length, 14);
  assert.equal(saved.weeks[1][6][0], '周日课程');
  assert.equal(saved.weeks[1][6].length, 14);

  const weekendEnabled = normalizeStore({
    ...saved,
    settings: { ...saved.settings, showWeekend: true },
  });
  assert.equal(weekendEnabled.settings.showWeekend, true);
  assert.equal(weekendEnabled.weeks[1][5][0], '周六课程');

  const withoutWeekendDays = normalizeStore({
    ...saved,
    weeks: { 1: { 0: ['仅工作日'] } },
  });
  assert.equal(Object.hasOwn(withoutWeekendDays.weeks[1], 5), false);
  assert.equal(Object.hasOwn(withoutWeekendDays.weeks[1], 6), false);
});

test('opacity-normalization: 0 夹取到下限 0.5，非法值回退默认 0.65', () => {
  assert.equal(normalizeStore({ settings: { opacity: 0 } }).settings.opacity, 0.5);
  assert.equal(normalizeStore({ settings: { opacity: 0.2 } }).settings.opacity, 0.5);
  assert.equal(normalizeStore({ settings: { opacity: 2 } }).settings.opacity, 1);
  assert.equal(normalizeStore({ settings: { opacity: '' } }).settings.opacity, 0.65);
  assert.equal(normalizeStore({ settings: { opacity: null } }).settings.opacity, 0.65);
  assert.equal(normalizeStore({ settings: { opacity: 'bad' } }).settings.opacity, 0.65);
});

test('normalize-and-backup-recovery: 备份恢复不破坏有效 bak 且渲染层不得覆盖 window', () => {
  const dir = makeTempDir('floating-schedule-unit-backup-');
  const fallback = path.join(dir, 'fallback');
  const manager = createStoreManager({
    getPreferredDir: () => dir,
    getFallbackDir: () => fallback,
  });

  try {
    const saved = manager.saveStore({
      settings: { semesterStart: '2026-09-07', periodsPerDay: 8, weekCount: 10 },
      weeks: {
        1: {
          0: ['数据结构'],
          5: ['周六课程'],
          6: ['周日课程'],
        },
      },
    });
    // 第二次保存生成有效备份
    manager.saveStore(saved);
    const backupBeforeRepair = fs.readFileSync(manager.backupFile(), 'utf8');

    for (const invalidMain of ['{损坏的数据', '{}', '{"settings":{}}']) {
      fs.writeFileSync(manager.dataFile(), invalidMain, 'utf8');
      const recovered = manager.loadStore();
      assert.equal(recovered.weeks[1]?.[0]?.[0], '数据结构');
      assert.equal(recovered.settings.showWeekend, false);
      assert.equal(recovered.weeks[1]?.[5]?.[0], '周六课程');
      assert.equal(recovered.weeks[1]?.[6]?.[0], '周日课程');
      manager.saveStore(recovered);
      assert.equal(fs.readFileSync(manager.backupFile(), 'utf8'), backupBeforeRepair);
    }

    const recovered = manager.loadStore();
    const authoritativeWindow = { x: 24, y: 36, width: 640, height: 480 };
    manager.saveStore({ ...recovered, window: authoritativeWindow });

    const rendererSaved = manager.saveRendererStore({
      ...recovered,
      window: { x: 999, y: 999, width: 999, height: 999 },
      viewWeek: 2,
    });
    assert.deepEqual(rendererSaved.window, authoritativeWindow);
    assert.equal(rendererSaved.viewWeek, 2);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('window-bounds-no-redundant-write: 窗口边界无变化时不重盘也不覆写既有 bak', () => {
  const dir = makeTempDir('floating-schedule-unit-bounds-');
  const manager = createStoreManager({
    getPreferredDir: () => dir,
    getFallbackDir: () => path.join(dir, 'fallback'),
  });

  try {
    const initialWindow = { x: 100, y: 120, width: 640, height: 480 };
    manager.saveStore({
      settings: { periodsPerDay: 8, weekCount: 20 },
      window: initialWindow,
      weeks: { 1: { 0: ['旧课表'] } },
    });
    manager.saveStore({
      settings: { periodsPerDay: 8, weekCount: 20 },
      window: initialWindow,
      weeks: { 1: { 0: ['新课表'] } },
    });
    const backupBefore = fs.readFileSync(manager.backupFile(), 'utf8');
    assert.match(backupBefore, /旧课表/);

    // 传入完全一致的 bounds，不应触发写盘或轮换 bak
    manager.saveWindowBounds({ ...initialWindow }, '窗口位置');
    assert.equal(fs.readFileSync(manager.backupFile(), 'utf8'), backupBefore);

    // 传入变化后的 bounds，才更新主文件与 bak
    const movedWindow = { x: 220, y: 240, width: 700, height: 500 };
    manager.saveWindowBounds(movedWindow, '窗口位置');
    assert.deepEqual(manager.loadStore().window, movedWindow);
    assert.match(fs.readFileSync(manager.backupFile(), 'utf8'), /新课表/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('shrink-keeps-hidden-data: 调小每天课数与总周数保留隐藏数据，硬上限 30×14 生效', () => {
  const beforeShrink = normalizeStore({
    settings: {
      periodsPerDay: 9,
      weekCount: 5,
      periodTimes: Array.from({ length: 9 }, (_, index) => ({
        start: `${String(index + 8).padStart(2, '0')}:00`,
        end: `${String(index + 8).padStart(2, '0')}:45`,
      })),
    },
    weeks: {
      1: { 0: ['一', '二', '三', '四', '五', '六', '七', '八', '九'] },
      4: { 0: ['第四周'] },
      5: { 0: ['第五周'] },
    },
  });

  const afterShrink = normalizeStore({
    ...beforeShrink,
    settings: { ...beforeShrink.settings, periodsPerDay: 4, weekCount: 2 },
  });
  assert.equal(afterShrink.settings.periodsPerDay, 4);
  assert.equal(afterShrink.settings.weekCount, 2);
  assert.equal(afterShrink.settings.periodTimes.length, 9);
  assert.equal(afterShrink.settings.periodTimes[8].start, '16:00');
  assert.equal(afterShrink.weeks[1][0].length, 9);
  assert.equal(afterShrink.weeks[1][0][8], '九');
  assert.equal(afterShrink.weeks[4]?.[0]?.[0], '第四周');
  assert.equal(afterShrink.weeks[5]?.[0]?.[0], '第五周');

  const hardCapped = normalizeStore({
    settings: { periodsPerDay: 14, weekCount: 30 },
    weeks: {
      30: { 0: Array.from({ length: 20 }, (_, index) => `第${index + 1}节`) },
      31: { 0: ['界面无法配置的越界周'] },
    },
  });
  assert.equal(hardCapped.weeks[30][0].length, 14);
  assert.equal(hardCapped.weeks[30][0][13], '第14节');
  assert.equal(Object.hasOwn(hardCapped.weeks, 31), false);
});

test('writable-directory-fallback: 模拟 Windows ACL 拒绝写入时回退用户目录', () => {
  const root = makeTempDir('floating-schedule-unit-acl-');
  const blockedDir = path.join(root, 'blocked');
  const fallbackDir = path.join(root, 'userData');
  fs.mkdirSync(blockedDir, { recursive: true });

  let probeDenied = false;
  const mockFs = {
    ...fs,
    writeFileSync(file, ...args) {
      if (path.dirname(String(file)) === blockedDir) {
        probeDenied = true;
        const error = new Error('模拟目录 ACL 拒绝写入');
        error.code = 'EACCES';
        throw error;
      }
      return fs.writeFileSync(file, ...args);
    },
  };

  const manager = createStoreManager({
    getPreferredDir: () => blockedDir,
    getFallbackDir: () => fallbackDir,
    fsImpl: mockFs,
  });

  try {
    const saved = manager.saveStore({
      settings: { periodsPerDay: 8, weekCount: 10 },
      viewWeek: 1,
      weeks: { 1: { 0: ['数据结构'] } },
    });
    assert.equal(probeDenied, true);
    assert.equal(manager.dataDir(), fallbackDir);
    assert.equal(saved.weeks[1]?.[0]?.[0], '数据结构');
    assert.equal(manager.loadStore().weeks[1]?.[0]?.[0], '数据结构');
    assert.equal(fs.existsSync(path.join(blockedDir, 'schedule.json')), false);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('windows-path-comparison: Windows 自启路径比较忽略大小写与分隔符', () => {
  assert.equal(
    sameWindowsPath('C:\\Users\\Demo\\FloatingSchedule.exe', 'c:/users/demo/floatingschedule.exe'),
    true
  );
  assert.equal(sameWindowsPath('C:\\A\\app.exe', 'C:\\B\\app.exe'), false);
  assert.equal(sameWindowsPath('', 'C:\\A\\app.exe'), false);
});
