# Go 后端 PoC

只读路由的 Go 重写验证（标准库 `net/http`，无第三方依赖），用于对比现有 Express 版的 JSON 行为、体积与内存。

## 运行

仓库根目录执行（Windows 下若 PATH 无 go，用全路径或先 `set PATH=C:\Program Files\Go\bin;%PATH%`）：

```bat
cd poc\go-server
set PORT=3000
go run .
:: 或构建
go build -o go-poc.exe . && go-poc.exe
```

- `PORT` 环境变量指定监听端口（默认 3000，与 Express 版一致）。
- 静态文件默认在仓库的 `src/web/public`；可用 `PUBLIC_DIR` 覆盖，或从 `poc/go-server` 目录或其上级定位。
- 效果模块数据来自 `assets/modules.json`（由 TS 的 `EFFECT_MODULES` 导出并 `go:embed`）。

## 数据更新

修改 `src/script-modules/module-library.ts` 后重新导出：

```bat
npx tsx poc/go-server/gen/export-modules.mjs
```

会同时写入 `assets/modules.json` 与 `assets/version.txt`（取 `package.json` 的 version）。

## 已实现路由

| 路由 | 行为 |
| --- | --- |
| `GET /api/health` | `{ status, timestamp, modulesCount, version }`，时间戳与 Node `toISOString()` 同为毫秒精度 UTC |
| `GET /api/detect-local-ygopro` | `{ found, path }`；未找到时 `{ found: false }`（与 server.ts 一致） |
| `GET /api/local-cdb` | 找到则回传 `cards.cdb` 二进制（`application/octet-stream`），否则 404 `{ error: 'Local cards.cdb not found' }` |
| `GET /api/modules` | 全量模块数组；支持 `?cardType=`，分类过滤规则同 `getModulesForCardType` |
| `GET /api/modules/:id` | 单个模块；不存在时 404 `{ error: 'Module not found' }` |
| 静态资源 | `src/web/public`（`index.html`、`js/`、`css/` 等） |

未实现：AI 生成、图片渲染、导出打包、`/api/shutdown` 及所有写路由（PoC 范围外）。

## 与 Express 版的差异（实测）

- 所有 `/api/*` 只读路由：状态码、`Content-Type: application/json; charset=utf-8`、响应体**逐字节一致**（含 `?cardType=1/2/4/32/0/abc` 与 `local-cdb` 二进制）。
- `GET /index.html`：Go 的 `http.FileServer` 会 301 重定向到 `./`；Express 直接 200。访问 `/` 两者都 200。
- 静态 JS 的 `Content-Type`：Express 为 `application/javascript`，Go 为 `text/javascript`。
- 404 响应体：Express 为 HTML 错误页（`Cannot GET ...`），Go 为纯文本 `404 page not found`（`/api/unknown`、不存在的静态文件）。
- 非 GET 方法命中已定义路由：Go 返回 405 + `Allow` 头，Express 落入 404 HTML；Express 的 `/api` 非 GET 来源校验（CSRF guard）在 Go 版中未实现（当前无写路由）。
- 响应头：Express 附带 `X-Powered-By` 与 `ETag`（sendFile），Go 无。

## 实测指标（本机 Windows x64，Go 1.27.5 / Node v24.19.0）

| 项目 | Go | Node (`node --import tsx src/web/server.ts`) |
| --- | --- | --- |
| 二进制/依赖 | 单文件 10,217,984 B（`-s -w` 后 7,078,400 B） | 需 node_modules（485 包） |
| 冷启动到首次 `/api/health` 成功 | 110–141 ms | 1.21–1.73 s |
| 空载 RSS（启动 2s 后） | 10.7–10.8 MiB | 114–118 MiB |
