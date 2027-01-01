# 车辆问题反馈管理端查询交接文档

## 1. 目的与范围

为管理站接入主站用户提交的车辆资料问题反馈，提供受管理员权限保护的查询列表。本文描述现状与建议接口契约；**当前主站尚未实现管理员反馈查询/处理 API**，管理站也尚未在本仓库中，不能将下方建议路径视为已上线接口。

本阶段重点是管理端查询（待处理/已处理筛选、分页、关联车辆资料）；后续可扩展为处理反馈、填写备注和更改状态。反馈本身不应自动修改车辆资料或审核状态。

## 2. 当前已有实现

### 用户提交流程

- 车辆详情页：`information-detail.html`、`src/pages/information-detail.js`。
- 用户在详情页点击「报告车辆信息问题」，通过站内 `showPrompt()` 输入最多 500 字的说明。
- 浏览器向 `POST /api/vehicle-report` 发送 `{ id, content }`。
- 服务端：`functions/api/vehicle-report.js`。
  - 检查 `Origin` 为同源；要求 `env.mlttcd`、`env.JWT_SECRET` 已配置。
  - 使用 `requireUser()` 验证 `auth_token`；反馈限流为每用户 10 分钟最多 5 次。
  - 校验车辆 ID 为 12 位数字，说明为 1–500 字，并确认车辆存在且 `PASS = 1`。
  - 插入 `VEHICLE_REPORT`：车辆 ID、用户 ID、内容、`open` 状态、ISO 提交时间。
- 成功响应 HTTP 201；目前没有管理员通知或自动更改车辆数据的行为。

### 用户查看流程

- `GET /api/information-D1?scope=mine` 在登录验证后，返回本人提交车辆，以及本人最多 100 条反馈。
- 反馈返回字段为 `id, vehicleId, content, status, writeTime`，按提交时间倒序。
- `src/pages/my-vehicles.js` 将 `open` 显示为「待处理」，`resolved` 显示为「已处理」。
- 车辆列表的报告读取处有兼容逻辑：`VEHICLE_REPORT` 尚未部署时忽略查询异常并返回空数组。此行为**不代表**反馈管理接口可用。

### 数据表

迁移文件：`migrations/information/0002_vehicle_report.sql`。

```sql
CREATE TABLE IF NOT EXISTS VEHICLE_REPORT (
    ID INTEGER PRIMARY KEY AUTOINCREMENT,
    VEHICLE_ID TEXT NOT NULL,
    USER_ID INTEGER NOT NULL,
    CONTENT TEXT NOT NULL CHECK (length(trim(CONTENT)) BETWEEN 1 AND 500),
    STATUS TEXT NOT NULL DEFAULT 'open' CHECK (STATUS IN ('open', 'resolved')),
    WRITETIME TEXT NOT NULL,
    RESOLVEDBY INTEGER,
    RESOLVEDTIME TEXT,
    RESOLVENOTE TEXT,
    FOREIGN KEY (VEHICLE_ID) REFERENCES VEHICLE(ID)
);
CREATE INDEX IF NOT EXISTS vehicle_report_status_time
    ON VEHICLE_REPORT (STATUS, WRITETIME DESC);
CREATE INDEX IF NOT EXISTS vehicle_report_user_time
    ON VEHICLE_REPORT (USER_ID, WRITETIME DESC);
```

必须在 Pages `mlttcd` 绑定所指向的同一个 D1 数据库执行迁移。否则用户提交会返回服务暂不可用，管理端也查不到数据。可用以下语句检查：

```sql
SELECT name FROM sqlite_master
WHERE type = 'table' AND name IN ('VEHICLE', 'VEHICLE_REPORT');
```

> `VEHICLE_REPORT.VEHICLE_ID` 是 TEXT，与车辆 `VEHICLE.ID` 一致；迁移创建时车辆表必须已经存在。

## 3. 管理员认证要求

主站已有 `functions/_lib/auth-guard.js` 的 `requireAdmin(request, env)`：

- 优先读取 `Authorization: Bearer <JWT>`，其次读取 `auth_token` Cookie。
- 使用 `env.JWT_SECRET` 验签，并要求 JWT `payload.role === 'admin'`。
- 未登录/令牌无效返回 401；非管理员返回 403。

建议管理站沿用它已有的主站 API 调用和管理员凭据传递方式，不能仅在前端隐藏入口或依靠客户端传入 `userId/role` 授权。若管理站部署在不同 origin，需要明确它目前如何安全调用主站：认证 token 的来源、CORS/Origin 规则、Cookie SameSite/Domain，以及是否通过 Bearer；不可为方便而放宽到任意 Origin。新的写操作应再次使用服务端管理员身份，不接受请求体内的处理人身份。

## 4. 建议的查询接口契约

建议在主站 Pages Functions 新增仅管理员可访问的接口，例如：

```text
GET /api/admin-vehicle-reports?status=open&after=<cursor>&limit=20
```

具体路由名可由管理站维护者与主站维护者协商，但必须保持下面约束：

- 入口第一步调用 `requireAdmin()`，之后才访问 D1。
- 默认只返回 `open`；允许 `open`、`resolved`、`all` 三种明确筛选值。拒绝未知筛选值。
- 使用服务端分页，建议每页 20、硬上限 100；游标应稳定且经过校验。避免将用户输入拼进 SQL。
- 默认排序：`WRITETIME DESC, ID DESC`，游标分页排序字段要与查询排序一致。
- 响应字段采用白名单，建议包含：
  - 报告：`id, vehicleId, userId, content, status, writeTime, resolvedBy, resolvedTime, resolveNote`。
  - 车辆摘要（LEFT JOIN）：`city, company, branch, selfNo, model, plate, pass`。
  - 需要显示报告人昵称/邮箱时再关联 `USER`，只选管理 UI 必需字段，避免返回整行用户数据。
  - `next` 或等价的下一页游标。
- 报告关联车辆使用 `LEFT JOIN`，不要 `INNER JOIN`；车辆可能被删除，管理端仍须能查看孤立反馈。
- 设置 `Cache-Control: no-store`，避免用户报告内容被共享缓存。
- 查询失败返回通用错误并记录服务端诊断信息；不要把 SQL、堆栈或内部 D1 错误直接返回浏览器。

示意 SQL（分页参数须由服务端校验并绑定；按实际字段调整）：

```sql
SELECT
  r.ID AS id,
  r.VEHICLE_ID AS vehicleId,
  r.USER_ID AS userId,
  r.CONTENT AS content,
  r.STATUS AS status,
  r.WRITETIME AS writeTime,
  r.RESOLVEDBY AS resolvedBy,
  r.RESOLVEDTIME AS resolvedTime,
  r.RESOLVENOTE AS resolveNote,
  v.CITY AS city,
  v.COMPANY AS company,
  v.BRANCH AS branch,
  v.SELFNO AS selfNo,
  v.MODEL AS model,
  v.PLATE AS plate,
  v.PASS AS vehiclePass
FROM VEHICLE_REPORT r
LEFT JOIN VEHICLE v ON v.ID = r.VEHICLE_ID
WHERE (? = 'all' OR r.STATUS = ?)
ORDER BY r.WRITETIME DESC, r.ID DESC
LIMIT ?;
```

以上 `WHERE` 只作契约示意；正式实现应按筛选值生成固定 SQL 分支，避免重复条件写法影响索引使用。建议确认并按实际游标补充 `(WRITETIME, ID)` 条件。

## 5. 管理页面交互建议

管理站查询页面建议至少具备：

- 状态筛选：待处理、已处理、全部；默认待处理。
- 列表展示：反馈 ID、车辆 ID、城市/公司/车型/车牌摘要、问题描述、提交时间、报告人（若有权限和业务需要）。
- 明确空状态、加载状态、请求失败状态、分页加载状态；失败可以重试。
- 报告内容按纯文本渲染（DOM `textContent`），不可将用户内容直接拼接 `innerHTML`。
- 点击车辆 ID 可跳转管理站已有车辆审核/详情页（需确认其 URL 契约）；若车辆已不存在，应仍可查看报告并显示「关联车辆已删除」。
- 如果后续增加处理操作，成功后刷新当前筛选列表；处理按钮必须由后端授权并防止重复/并发处理。

## 6. 后续处理闭环（不属于当前查询接口）

表里预留了 `RESOLVEDBY`、`RESOLVEDTIME`、`RESOLVENOTE`，但当前没有写入它们的管理员 API。若做「标记已处理」，建议另建明确的管理员写接口：

- 只允许 `open → resolved`，服务端用 JWT 管理员身份填 `RESOLVEDBY`，以服务端时间填 `RESOLVEDTIME`，`RESOLVENOTE` 做长度/控制字符校验。
- 使用条件更新，例如 `WHERE ID = ? AND STATUS = 'open'`，并检查变更行数；并发重复处理应返回冲突/已处理，不得覆盖他人操作。
- 写审计日志：报告 ID、管理员 ID、原状态、目标状态、时间、必要的处理备注。
- 是否据报告内容修改车辆资料，仍须走车辆本身审核规则；反馈处理不应直接将车辆设为通过或绕过车辆审核。
- 若需要通知反馈提交者，需另行定义通知渠道和失败重试策略；当前没有通知逻辑。

## 7. 验收清单

- [ ] 确认 `VEHICLE_REPORT` 已在正确的 `mlttcd` D1 中创建。
- [ ] 普通用户调用管理查询接口得到 403，未登录得到 401。
- [ ] 管理员能按 open/resolved/all 查询，分页无重复、无漏项。
- [ ] 反馈内容按纯文本显示；特殊 HTML 字符不会执行。
- [ ] 已删除车辆对应的反馈仍可查，车辆摘要显示缺失而不导致整行丢失。
- [ ] 查询只返回必要字段，不返回 JWT、Cookie、SQL 错误或整行用户数据。
- [ ] 配置缓存为 no-store；跨域策略只允许约定管理站来源/认证方式。
- [ ] 用户提交流程和「我的车辆」反馈列表在管理接口上线后仍正常工作。
