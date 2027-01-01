# Go 后端 PoC

只读路由 + 导出路由的 Go 重写验证，用于对比现有 Express 版的 JSON 行为、导出产物、体积与内存。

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
- 依赖：标准库 + `modernc.org/sqlite`（纯 Go SQLite，写 CDB）+ `golang.org/x/image/webp`（解码 webp 卡面）。`go.sum` 已随仓库提交；本机 `sum.golang.org` 不可达时用 `GOSUMDB=off go mod download`。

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
| `POST /api/export-single-card` | multipart：`card`（单卡 JSON）+ 可选 `image` 封面覆盖；ZIP 内含 `{id}.cdb`、`script/c{id}.lua`、`strings.conf`（有字段时）、`pics/{id}.png`（有卡面时） |
| `POST /api/export-cards` | multipart：`cards`（卡片 JSON 数组）；ZIP 内含 `cards.cdb`、`pack.json`、`script/c*.lua`、`strings.conf`、`pics/*.png` |
| 静态资源 | `src/web/public`（`index.html`、`js/`、`css/` 等） |

未实现：AI 生成、图片渲染生成、`/api/shutdown`、`/api/export-archetype` 等其他写路由（PoC 范围外）。
导出接口复用了 `readLibraryCards` 的字段校验与错误文案（非法 ID、空数组、超 300 张、非数组、坏 JSON、缺字段）以及 `/api` 非 GET 请求的来源校验（`isTrustedOrigin`）。

## 与 Express 版的对比（实测）

只读路由：
- 所有 `/api/*` 只读路由：状态码、`Content-Type: application/json; charset=utf-8`、响应体**逐字节一致**（含 `?cardType=1/2/4/32/0/abc` 与 `local-cdb` 二进制）。
- `GET /index.html`：Go 的 `http.FileServer` 会 301 重定向到 `./`；Express 直接 200。访问 `/` 两者都 200。
- 静态 JS 的 `Content-Type`：Express 为 `application/javascript`，Go 为 `text/javascript`。
- 404 响应体：Express 为 HTML 错误页（`Cannot GET ...`），Go 为纯文本 `404 page not found`（`/api/unknown`、不存在的静态文件）。
- 非 GET 方法命中已定义路由：Go 返回 405 + `Allow` 头，Express 落入 404 HTML。
- 响应头：Express 附带 `X-Powered-By` 与 `ETag`（sendFile），Go 无。

导出路由（同一请求分别打两边，3 张卡：普通怪兽带 imageBase64、灵摆怪兽带 image 表单覆盖、连接怪兽，另含 6 组非法请求）：
- ZIP 内条目名集合一致；`script/c*.lua`、`strings.conf`、`pack.json` 字节一致。
- CDB（SQLite）表结构一致（`datas`/`texts` 同 DDL），`datas` 与 `texts` 每行字段值一致（含 setcode、灵摆 scale/level 编码、连接标记 def、注音清理、日文/灵摆 desc 拼接、str1..str16）。
- 6 组非法请求（ID 为 0、空数组、301 张、缺字段、坏 JSON、`cards` 非数组）：状态码与错误 JSON 文案一致。
- `Content-Disposition`（含 RFC 5987 中文文件名编码）一致。
- 差异：`pics/*.png` 字节不同（Node 用 @napi-rs/canvas 重绘、Go 用 `image/png` 重编码，均为合法 PNG），ZIP 未做逐字节比对（压缩实现不同）。
- 耗时（3 卡多卡导出，各 5 次，本机热态）：Node 11–32 ms（中位 14.5 ms），Go 35–52 ms（中位 44.5 ms）。Go 的 modernc SQLite + 临时文件落盘比 sql.js 慢；Go 首次请求含 SQLite 初始化。

## 实测指标（只读阶段，Windows x64，Go 1.27.5 / Node v24.19.0）

| 项目 | Go | Node (`node --import tsx src/web/server.ts`) |
| --- | --- | --- |
| 只读版二进制（无 SQLite 依赖） | 10,217,984 B（`-s -w` 后 7,078,400 B） | 需 485 个 npm 包 |
| 冷启动到首次 `/api/health` 成功 | 110–141 ms | 1.21–1.73 s |
| 空载 RSS（启动 2s 后） | 10.7–10.8 MiB | 114–118 MiB |

加入 sqlite/webp 依赖后 Go 二进制约 17.7 MB（未 strip）。
