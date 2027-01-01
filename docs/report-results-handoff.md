# 主站：反馈审核结果收件箱部署交接

## 已实现

- `GET /api/my-report-results`：主站 `requireUser()` 登录验证；时刻表结果按 JWT `email` 过滤，车辆结果按 JWT `userId` 过滤。未接受客户端传入身份，响应由统一 JSON helper 设置 `Cache-Control: no-store`。
- 两类查询只返回已解决且 `RESOLUTION` 为 `verified` / `not-actionable` 的反馈，并使用 `(RESOLVEDTIME, ID)` 降序稳定游标，默认 20 条、最大 100 条。相关时刻表/车辆用 `LEFT JOIN`，不会因关联记录被删除而丢掉反馈。
- 提醒页新增「管理员审核结果」区，显示审核结论、管理员说明及资料仍须独立编辑/审核的提示；车辆反馈详情也显示在「我的车辆」对应卡片。文本通过 `textContent` 输出。
- 原待处理提醒仍保留。反馈单条审核不会在主站修改车辆或时刻表记录。

## D1 部署前必须完成

以上表均使用 Pages `mlttcd` binding 指向的 D1。

1. 对照 `PRAGMA table_info(TIMETABLE_REPORT);` 确认含 `STATUS`, `RESOLVEDBY`, `RESOLVEDTIME`, `RESOLUTION`, `RESOLVENOTE`。按需执行 `functions/TIMETABLE_REPORT.sql` 中适合现状的建表/补列段。
2. 确认 `VEHICLE_REPORT` 已有 `STATUS`, `RESOLVEDBY`, `RESOLVEDTIME`, `RESOLVENOTE`。未建表时执行 `migrations/information/0002_vehicle_report.sql`。
3. 执行 `migrations/information/0004_vehicle_report_resolution.sql`，为车辆反馈增加 `RESOLUTION`（允许值由 CHECK 限制为 `verified` / `not-actionable`）。先用 `PRAGMA table_info(VEHICLE_REPORT);` 核对；该 ALTER 是一次性迁移，不要对已有列重复执行。
4. 管理站必须已部署逐条审核 API，使车辆结果写入 `RESOLUTION`，并在解决时写 `STATUS='resolved'`, `RESOLVEDTIME`, `RESOLVENOTE`。管理站目前报告的审核约定为以上字段。

## 验收建议

- 未登录请求收件箱应为 401；用户 A 登录时，响应不包含用户 B 的反馈。
- 用两种决策各审核一条时刻表和车辆反馈，确认主站结果文字/说明一致；任意 HTML 反馈或说明只作为文本显示。
- 删除被关联资料后，结果仍能显示反馈并显示无资料摘要。
- 调整 limit、翻页并检查相同 `RESOLVEDTIME` 下以 ID 稳定续页；响应含 `Cache-Control: no-store`。
- 验证只更新反馈表，没有更新 `VEHICLE` 或 `TIMETABLE`。

管理站超过处理时间 3 天清理已处理报告，因此结果展示窗口受管理站现有清理行为限制。该清理由管理站列表请求触发，并非精确时刻的后台任务。
