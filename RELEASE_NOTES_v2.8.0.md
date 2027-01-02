# Release Notes - v2.8.0

**发布日期**: 2027-01-02
**版本类型**: 桌面端更换（Electron → Tauri 2）
**代号**: Tauri Desktop

---

## 版本概述

v2.8.0 把桌面端从 Electron 换成 **Tauri 2**（Rust + 系统 WebView2），后端 Node 服务作为 sidecar 启动，功能保持不变。

---

## 变更

### 桌面壳：Electron → Tauri 2

- 新增 `src-tauri/`：`Cargo.toml`、`tauri.conf.json`、`src/main.rs`、图标集。
- **后端 sidecar**：`scripts/prepare-tauri-sidecar.js` 准备 `node.exe`；Tauri 启动时运行 `node dist/web/server.js`，等待 3000 端口就绪后开窗，退出时结束子进程。
- **窗口行为对齐**：1280×800（最小 1024×600）、标题「游戏王AI制卡器」、外链交系统浏览器打开、关窗的未保存确认（取消 / 放弃修改并退出 / 保存并退出）、`window.electronAPI.exitApp()` 兼容桥（`tauri-bridge.js`）。
- 删除 `electron/` 与 electron-builder 依赖。
- `package.json`：`package:win` 改走 `tauri build`，新增 `tauri` / `tauri:dev` / `tauri:build` 脚本。
- README 的桌面版构建说明改为 Tauri。

### 已知限制

- 仅 Windows x64。
- Tauri 版没有托盘图标，原先的「最小化到托盘」改为「最小化窗口」。
- 安装包目前会带上整个 `node_modules`，约 170 MB（后续可 `npm ci --omit=dev` 精简）。

---

## 验证

- `npm run build` 通过，`cargo check` 通过。
- `tauri build --bundles nsis` 成功，产出 `yugioh-ai-card-creator.exe` 与 NSIS 安装包（升版前构建的是 2.7.0 命名，源码版本号已升到 2.8.0，重新构建即按 2.8.0 命名）。
- 实测 exe（2.7.0 构建产物）：`/api/health` 返回 `ok / 2.7.0`，页面加载正常，关窗确认弹窗生效。

**完整变更**: https://github.com/Paper-Yuan/yugioh-ai-card-creator/compare/v2.7.0...v2.8.0
