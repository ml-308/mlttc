# mlttc

## 版本号与更新日志

站点有「每次打开检查新版本」的能力：页面加载时（以及 iOS 从 bfcache 还原时的 `pageshow`）
请求 `lib/data/changelog.json`（带 `?_=<时间戳>` 破缓存）读取其中的 `latestVersion`，
与当前代码内置的 `APP_VERSION` 比较版本号（同一版本的 Beta 早于正式版），只有部署版本更新时才弹「发现新版本」提示
（同一个版本只提醒一次；点「立即更新」带 `_v` 参数强刷当前页）。

**发版流程（四步，都不需要碰 Cloudflare KV）：**

1. **改版本号** —— 改 `src/version.js` 里的 `APP_VERSION`（前端唯一真相源，
   首页 `Version:` 展示位会自动跟随）。
2. **写发版记录** —— 在 `CHANGELOG.md` 顶部加一节 `## [新版本号] - 日期`，分组写条目；
   网页版更新日志（`/changelog.html`）直接渲染这份记录，纯修复版本也不会漏。
3. **重生成部署标记** —— `node tools/gen-changelog.mjs`，它会把 `APP_VERSION`、
   `CHANGELOG.md` 的版本记录，以及 git 里 `feat` 提交（作为按版本记录之前的「更早的改动」）
   一起写进 `lib/data/changelog.json`；`APP_VERSION` 与最新版本号不一致时会告警。
4. **提交推送** —— 部署后旧客户端下次打开就会读到新的 `latestVersion`，从而提示刷新。

早期版本用 Cloudflare KV 的 `site:latest-version` 与 `GET /api/version` 做版本通知：
版本一旦依赖人工改 KV，忘了改就会出现「部署了新代码但没人被通知到」的情况，所以已废弃。
`/api/version` 现在仍然保留，但只作为「缓存着旧版 JS 的客户端」的兼容入口，
版本号由同一次部署下发的静态标记提供（见 v1.3.0 更新日志）。

静态资源缓存策略在仓库根目录的 `_headers`（Cloudflare Pages 语法）：
`/src/*`、`/style/*`、`/lib/*` 全部 `max-age=0, must-revalidate`，
避免手机端长期停留在旧 JS/CSS（曾导致 iOS 与 Windows 版本号、样式不一致）；
`/asset/*` 图片不加，静态二进制没必要每次重校验。

更新日志见 [`CHANGELOG.md`](CHANGELOG.md)，网页版在 `/changelog.html`。

## 站点图标

图标是一辆侧视公交车（白色车身 + 两扇横向车窗 + 两只从底盘探出的轮子），
配色取自全站主色 `#1ed760`。三个成品都在仓库根目录，24 个页面统一在 `<head>` 里声明三条 `<link>`：

| 文件 | 用途 |
| --- | --- |
| `favicon.ico` | 16 / 24 / 32 / 48 / 64 / 128 / 256 七档打包，浏览器与 Windows 快捷方式 |
| `favicon.svg` | 矢量版，现代浏览器优先使用 |
| `apple-touch-icon.png` | 180×180 满铺，iOS 主屏（系统自己加圆角） |

设计源是 `tools/icons/` 下的 `icon.svg`（精细版，也是 `favicon.svg` 本身）、
`icon-small.svg`（16 / 24px 简化版：去渐变与内描边、轮子放大）、`apple-touch.svg`（满铺版）。
**改图标只改这三份 SVG，然后重跑**：

```bash
node tools/icons/build.mjs
```

脚本零依赖：自己解析这三份 SVG 里用到的几何（圆角矩形 / 圆 / 线性渐变 / 圆角裁剪 等），
每像素超采样后按 premultiplied alpha 合成，再按 ICO 规范把 PNG 打进容器。
16 / 24px 走简化版、其余走精细版 —— 直接把大图缩小到 16px 会糊成一团。

画这个图标时最容易翻车的地方是**轮子**：轮心要落在车身内部、车身下沿压过轮心，
轮子只露出底部约 1/3。轮子整个挂在车身下面会立刻读成房车，露出半截以上又像面包车。

车窗与轮心的「镂空」不是擦除，而是用与底色相同的渐变填充，且与底色同处一层
（裁剪组内、光影覆盖层之下），所以挖出来的绿色与车身周围一像素不差。
不需要遮罩、混合模式或复合路径。

预览拼图写到 `.workbuddy/icon-preview.png`（6×，全部尺寸）与
`.workbuddy/icon-preview-small.png`（14×，16 / 24 / 32px），都不入库。

## 车辆信息 D1

车辆资料使用现有 D1 数据库 `mlttcd1`（Pages 绑定 `mlttcd`）。首次部署该功能前执行车辆表迁移，迁移只创建车辆表和索引，支持重复执行。

```sh
wrangler d1 execute mlttcd1 --remote --file migrations/information/0001_vehicle.sql
```

登录用户提交后进入待审核。具备车辆审核权限的账号可以在管理站的「车辆审核」中查看、通过或驳回。公开搜索使用固定分页。车辆详情展示已审核车辆的全部录入字段（含 VIN 与备注）。查询不消耗 KV 写额度，可在 Cloudflare WAF 为 `/api/information-D1` 设置边缘查询限流。提交使用现有 `mlttckv` 按账号限流。

## 请求频率限制（Rate limiting）

防「请求过多」分两层：应用层在本仓库代码里（随代码生效），边缘层需要在 Cloudflare
控制台配置（拦截更早、更省资源）。两层不冲突，建议都开。

### 1. 应用层（已实现）

实现在 `functions/ratelimit.js`，基于 Cloudflare KV（绑定名 `mlttckv`）做**固定窗口**计数。
阈值统一收在文件末尾的 `LIMITS` 里，调阈值只改那一处。

| 用途 | 端点 | 额度 | 窗口 |
| --- | --- | --- | --- |
| 时刻表搜索 / 详情 | `GET /api/timetable-D1` | 30 次 | 60 秒 |
| 邮箱查重、注册白名单校验 | `GET /api/register-D1?email=`、`GET /api/KV` | 20 次 | 60 秒 |
| 个人资料读取 | `GET /api/profile` | 60 次 | 60 秒 |
| 新增 / 修改时刻表 | `POST /api/timetable-D1` | 10 次 | 10 分钟 |
| 删除时刻表 | `DELETE /api/timetable-D1` | 20 次 | 10 分钟 |
| 登录 | `POST /api/login-D1` | 10 次 | 5 分钟 |
| 注册 | `POST /api/register-D1` | 5 次 | 10 分钟 |
| 修改昵称 / 城市 | `POST /api/update-profile` | 10 次 | 10 分钟 |
| BUG 反馈 | `POST /api/bugback` | 5 次 | 10 分钟 |

超限时返回 **HTTP 429**，并带 `Retry-After`、`X-RateLimit-Limit`、`X-RateLimit-Remaining` 响应头：

```json
{
  "success": false,
  "message": "请求过于频繁，请在 42 秒后重试",
  "error": "请求过于频繁，请在 42 秒后重试",
  "retryAfter": 42
}
```

> `message` 与 `error` 两个字段内容相同，是因为前端各处的错误读取习惯不一致
> （有的读 `data.message`，有的读 `data.error`）。这样无论哪边都能显示真正的限流原因，
> 而不是一句笼统的「提交失败」。

**调整阈值**：编辑 `functions/ratelimit.js` 的 `LIMITS`——`max` 是次数、`window` 是秒。
每个接口用独立的 `name`，计数桶互不影响。需要「在 IP 之外再加一个维度」（例如按账号限流）时，
给 `consume()` 传 `suffix` 即可，`enforceRateLimit()` 的签名支持这一项。

**已知局限**（属于选型取舍，不是 bug）：

- KV 是**最终一致**的，多地并发请求时计数可能偏少 → 挡得住单机脚本和手抖连点，
  挡不住分布式高频刷；后者要靠下面的边缘层规则。
- 计数**按 IP 归并**，同一出口 IP 的用户（公司、校园网）会共享额度。
- KV 读写异常时**一律放行**（fail-open）——限流组件出故障不应该让全站不可用。

### 2. 边缘层（在 Cloudflare 控制台配置，不改代码）

在请求到达 Functions 之前就拦掉，最省资源。大致路径（不同套餐界面文案可能略有差异）：

1. 登录 Cloudflare Dashboard → 选中域名 `mlttc.bond`
2. 进入 **Security → WAF → Rate limiting rules** → *Create rule*
3. **总闸规则**（防整体刷量）
   - 名称：`API 总量`
   - 匹配：`URI Path` `starts with` `/api/`
   - 特征（Characteristics）：`IP`
   - 速率：如 `60 requests / 1 minute`
   - 超出动作：`Block`（或 `Managed Challenge`，对真人更友好）
4. **重点接口规则**（登录 / 注册，防撞库与批量注册）
   - 表达式：`(http.request.uri.path eq "/api/login-D1" or http.request.uri.path eq "/api/register-D1")`
   - 速率：如 `10 requests / 1 minute` → `Block`，并把 `Retry after` 设为 60 秒以上
5. 可选补充：开启 **Bot Fight Mode**，或对 `POST` 到 `/api/` 的请求加 `Managed Challenge`

**留意的点**

- 阈值要比应用层**宽松**一档，让应用层先返回 429（能带上有意义的 JSON 提示），
  边缘层只兜底；否则用户会收到 Cloudflare 的拦截页而不是站内提示。
- 记下规则命中情况（Security → Events），上线初期观察一两天再收紧。

### 3. 怎么验证

- 应用层：连续请求同一接口超过上表额度，应返回 429，且响应头带 `Retry-After`。
  本地无法直接跑 `functions/`，可用 Node 以 stub 方式 import 端点函数后自行调用；
  或在线上用 `curl -i` 循环请求 `/api/timetable-D1?id=1` 观察第 31 次的结果。
- 前端表现：被限流时页面顶部弹出红色浮动提示「请求过于频繁，请在 N 秒后重试」；
  提交类按钮（登录 / 注册 / 保存 / 提交时刻表）连点会被 `lib/ui/guard.mjs` 拦住，只发一次请求。
