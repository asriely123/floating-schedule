# 悬浮课表 FloatingSchedule

一个个人自用的 Windows 桌面悬浮课程表小工具：淡蓝半透明卡片式「桌面挂件」，常驻桌面底层——**只在桌面之上、其他一切窗口之下**；点击即可临时前置编辑，失焦后自动落回。绿色免安装单文件便携版 exe，双击即用，界面全中文，无任何运行时网络请求。

## 功能特性

- **课表网格**：默认显示周一至周五，可在设置中一键开启周六、周日；每天 4–14 节，双击或键盘 `Enter`/空格编辑，`Shift+Enter` 换行，支持中文输入法组合态保护
- **灵活作息与周次**：每节课起止时间逐条自定义，总周数 1–30 周；**调小每天课数、总周数或关闭周末仅缩小可见范围，不删除已录入课程与时间**
- **独立周视图**：每周内容独立编辑，重启自动恢复上次查看的周；一键「复制上周」（本周全空时直接复制，已有课程时弹出应用内覆盖确认）
- **自动周次与实时高亮**：按开学日期（第一周周一）计算当前周，「回本周」一键跳转；查看本周时自动高亮今天列与正在上的课程（对齐整分钟准点刷新，下课自动恢复）
- **桌面挂件与托盘**：无边框、可拖动可缩放、自动记忆位置与尺寸、掉屏自动回主屏；系统托盘左键显隐，右键提供「显示 / 隐藏课表」「恢复默认位置」「退出」
- **安全本地存储**：数据优先保存在程序同目录 `schedule.json`，临时文件原子写入并自动轮换有效备份 `schedule.bak`；主文件损坏自动从备份恢复，目录不可写时回退至用户数据目录
- **开机自启**：设置面板内一键开关（便携版自动登记外层真实 exe 路径）

## 快速开始

### 直接使用（便携版）

从 GitHub Releases 下载（或本地执行 `npm run dist` 生成）`FloatingSchedule-0.2.0-portable.exe`，放到任意可写文件夹双击运行即可。换电脑时拷走 exe 与同目录 `schedule.json` 即可保留全部课表与设置。

> 注：未进行商业代码签名，个别安全软件可能提示未知发布者，放行即可。

### 开发模式

要求 Node.js 20+（实测 Node 24）：

```bash
npm install
npm start
```

若国内网络下载 Electron 二进制失败，可使用镜像源：

```powershell
$env:ELECTRON_MIRROR = "https://npmmirror.com/mirrors/electron/"
node node_modules/electron/install.js
```

### 测试

```bash
npm run test:unit   # 运行纯 Node 单元测试（毫秒级）
npm test            # 运行完整隔离回归门禁（语法检查 + 单测 + Electron 全量 E2E 与截图）
```

正式门禁全程使用系统临时目录隔离课表与 Electron 用户目录，绝不触碰个人 `schedule.json`，任一断言失败或超时均返回非零退出码。

打包后可用同一脚本对便携版 exe 做物理隔离黑盒启动与同目录落盘验收：

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File scripts\verify.ps1 -AppPath dist\FloatingSchedule-0.2.0-portable.exe
```

### 打包

```powershell
$env:ELECTRON_MIRROR = "https://npmmirror.com/mirrors/electron/"
$env:ELECTRON_BUILDER_BINARIES_MIRROR = "https://npmmirror.com/mirrors/electron-builder-binaries/"
npm run dist
```

产物位于 `dist\FloatingSchedule-<版本>-portable.exe`（仅打包 `src/` 与 `assets/`，不包含任何测试代码）。

## 数据结构概览

`schedule.json` 主要字段（详细规范见 [docs/02-技术方案.md](docs/02-技术方案.md)）：

| 字段 | 含义 |
|---|---|
| `settings` | 每天课数、节次时间表、总周数、开学日期、不透明度、显示周末、开机自启 |
| `window` | 窗口位置与大小（由主进程独占维护，越界启动自动回右下角） |
| `viewWeek` | 上次查看的周 |
| `weeks` | 各周课表（周 → 星期 `0`=周一至 `6`=周日 → 节次 → 课程名） |

## 目录结构

```text
├─ src\            # 应用源码（main.js 入口 / main\ 业务模块 / preload.js / renderer\ 界面与纯逻辑）
├─ test\           # 单元测试（unit\）与隔离 Electron E2E 套件（e2e\）
├─ assets\         # 应用与托盘图标（由 scripts\make-icon.js 零依赖生成）
├─ scripts\        # 正式回归门禁脚本（verify.ps1）与图标生成脚本
├─ docs\           # 标准文档（需求 / 技术方案 / 设计规范 / 执行与验收清单）
├─ 开发日志\        # 里程碑与关键技术决策记录
└─ AGENTS.md       # AI 代理与维护工作指引
```

## 技术栈

Electron 44 + 原生 HTML/CSS/JS（零框架、零前端打包器）+ `koffi`（调用 Win32 `SetWindowPos` 实现窗口置底），开发依赖仅 `electron` 与 `electron-builder`。

## 已知说明

- 目标环境为 Windows 11（实测 150% DPI 正常）。
- 半透明采用「透明窗口 + CSS 自绘淡蓝卡片」实现（Electron 的 Acrylic 系统材质在当前 Win11 环境实测不生效）。
- 开机自启需在打包便携版下验收（开发模式会登记裸 `electron.exe`）。
