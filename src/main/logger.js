// 悬浮课表 · 主进程安全日志（防 Windows GUI 子进程 stdout/stderr 管道关闭触发 EPIPE）
const fs = require('fs');

let testLogFile = null;

for (const stream of [process.stdout, process.stderr]) {
  stream?.on('error', () => {});
}

function setTestLogFile(file) {
  testLogFile = file || null;
}

function appendTestLog(level, args) {
  if (!testLogFile) return;
  try {
    fs.appendFileSync(testLogFile, `[${level}] ${args.map(String).join(' ')}\n`, 'utf8');
  } catch {}
}

function logMain(...args) {
  appendTestLog('INFO', args);
  try { console.log(...args); } catch {}
}

function warnMain(...args) {
  appendTestLog('WARN', args);
  try { console.warn(...args); } catch {}
}

function errorMain(...args) {
  appendTestLog('ERROR', args);
  try { console.error(...args); } catch {}
}

module.exports = {
  setTestLogFile,
  logMain,
  warnMain,
  errorMain,
};
