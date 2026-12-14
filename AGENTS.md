# AGENTS.md — 悬浮课表 · 项目工作指引

## 项目定位

个人自用的 Windows 桌面悬浮课程表（Electron 绿色便携单 exe）。坚持 **KISS / YAGNI**：只保留必要功能，界面全中文，不引入前端框架、打包器或未在技术方案声明的运行时依赖。

## 标准文档索引（单一事实来源）

| 文件 | 职责 | 何时读 |
|---|---|---|
| [docs/01-需求文档.md](docs/01-需求文档.md) | 功能需求与交互口径的唯一标准 | 改动任何功能前 |
| [docs/02-技术方案.md](docs/02-技术方案.md) | 架构、窗口、数据、安全、测试与打包契约 | 涉及主进程/数据/IPC/测试/打包时 |
| [docs/03-设计规范.md](docs/03-设计规范.md) | CSS 令牌、排版、交互与响应式布局唯一标准 | 修改 UI 与样式前 |
| [docs/04-执行步骤.md](docs/04-执行步骤.md) | 里程碑总表与通用变更/交付验收清单 | 功能交付与发版验收时 |
| [开发日志/开发日志.md](开发日志/开发日志.md) | 重要完成事项、待办与关键技术决策记录 | 每轮完整任务结束时更新 |

## 常用命令

```bash
npm start            # 开发模式运行（electron .）
npm run test:unit    # 纯 Node 单元测试（毫秒级，零弹窗）
npm test             # 正式隔离回归门禁（语法检查 + 单测 + Electron 全量 E2E 与截图）
npm run dist         # 打包 Windows 便携版（产物在 dist\）
```

打包产物物理隔离黑盒复验：

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File scripts\verify.ps1 -AppPath dist\FloatingSchedule-0.2.0-portable.exe
```

## 目录结构

```text
src\
├─ main.js                 # 主进程入口：生命周期、单实例锁、IPC 来源校验与注册
├─ main\                   # 主进程业务模块（constants / logger / store / autostart / window / tray）
├─ preload.js              # contextBridge 最小白名单 API
└─ renderer\
   ├─ index.html           # 界面结构与内联 SVG 图标（含严格 CSP）
   ├─ style.css            # CSS 变量令牌与响应式样式
   ├─ schedule-logic.js    # 日期/周次、高亮与时间校验纯逻辑（浏览器与 Node 单测共用）
   └─ app.js               # 渲染层交互主控（IIFE 封装，零全局泄漏）
test\
├─ unit\                   # Node 内置 node:test 单元测试
└─ e2e\                    # 隔离 Electron E2E（仅开发态 TEST_MODE 按需加载，不打入打包产物）
scripts\
├─ verify.ps1              # 正式隔离回归门禁（源码全量 / 便携版黑盒）
└─ make-icon.js            # 纯 Node 生成应用与托盘图标
```

## 工作规约

1. **文档先行**：涉及功能、架构或样式口径变化，先同步对应 `docs/` 文档再改代码，避免文档与实现漂移。
2. **数据红线**：运行数据是用户自用的 `schedule.json`（优先存于便携版 exe 同目录），**严禁触碰或拿测试数据覆盖个人课表**；所有测试必须通过系统临时目录隔离运行。
3. **代码约束**：
   - 渲染层原生 HTML/CSS/JS，无框架无构建；所有跨进程调用一律经 `preload.js` 白名单 API，并由主进程校验 `sender` 与入口 URL。
   - 生产打包态（`app.isPackaged`）必须零测试代码、禁用测试模式。
   - 顶栏拖拽区（`-webkit-app-region: drag`）内的所有可交互元素及浮层遮罩必须设为 `no-drag`。
   - 日期与周次计算按本地年月日解析并以 `Date.UTC` 整天数求差，规避跨时区与夏令时偏差。
   - 所有用户可见文案与文档全中文，中文引号统一使用「」与『』。
4. **交付收尾**：改动完成后跑通 `npm test`（发版时再跑 `scripts\verify.ps1 -AppPath` 复验便携版），并在 [开发日志/开发日志.md](开发日志/开发日志.md) 追加简洁记录。
