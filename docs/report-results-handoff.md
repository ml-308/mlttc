# 主站：车辆与时刻表错误反馈闭环部署交接

## 主站实现

- `GET /api/report?mine=1`：身份来自已验证 Cookie/JWT 邮箱，按 `TIMETABLE.WRITER` 查作者自己的 open 报告，包含 `returned`（待修改）与 `author-resubmitted`（待管理员复核）。不使用请求传入的身份字段。
- `GET /api/information-D1?scope=mine`：车辆报告按认证用户的车辆作者关系查询，返回 `workflowStatus`、`resolution`、`resolveNote`、`resolvedTime`；作者自己的 `author-action` / `author-resubmitted` 提醒显示在车辆详情。
- 作者修改时刻表：时刻表更新与报告从 `returned` 到 `author-resubmitted` 在同一 D1 batch 执行；反馈保持 `STATUS='open'`，只由管理端复核关闭。
- 作者修改车辆：保留本人 owner 校验、唯一性检查和 `PASS=0`；在同一 D1 batch 将作者车辆的 `author-action` 报告改为 `author-resubmitted`，反馈保持 open。
- `GET /api/my-report-results`：只返回已完成结果，时刻表 `RESOLUTION IN ('corrected','not-actionable')`；车辆 `WORKFLOW_STATUS IN ('completed','dismissed')`。报告人范围分别取认证 JWT email 和 userId，不使用 query/body 身份。结果按 `(RESOLVEDTIME, ID)` 稳定分页，默认 20、最大 100。关联资料用 LEFT JOIN，报告不会因资料删除而丢失。
- 页面反馈与管理员说明都按纯文本展示。报告人收件箱与资料作者提醒分开，避免混淆提交人和作者。

## Pages D1 `mlttcd` 部署

必须先核对目标数据库：

```sql
PRAGMA table_info(TIMETABLE_REPORT);
PRAGMA table_info(VEHICLE_REPORT);
```

1. `TIMETABLE_REPORT` 应有 `STATUS`, `RESOLVEDBY`, `RESOLVEDTIME`, `RESOLUTION`, `RESOLVENOTE`。按现状选择执行 `functions/TIMETABLE_REPORT.sql` 中建表或补列段。
2. `VEHICLE_REPORT` 应先按需执行 `migrations/information/0002_vehicle_report.sql` 与 `0004_vehicle_report_resolution.sql`。
3. 再执行新增的一次性迁移 `migrations/information/0005_vehicle_report_workflow.sql`：新增 `WORKFLOW_STATUS`，旧记录默认进入 `pending-review`，并建立 owner/workflow 查询索引。执行前先通过 PRAGMA 确认该列不存在，避免重复 ALTER。
4. 管理站须同步部署交接契约中描述的状态机：车辆 `pending-review → author-action → author-resubmitted → completed` 或 `pending-review → dismissed`；时刻表 `open/returned → open/author-resubmitted → resolved/corrected` 或 `open → resolved/not-actionable`。管理端审核需原子条件更新并检查 changes。

## 验收要点

- 报告人 A 的完成结果仅 A 可见；作者 B 的待处理反馈仅在 B 的主页显示。
- 时刻表作者修改后报告仍 open/author-resubmitted，资料仍待审核；管理端通过后才 resolved/corrected。
- 车辆核实后下架待审核；作者更新后报告仍 open/author-resubmitted；管理端通过后车辆才 PASS=1 且报告 completed。
- 不采纳不会改变资料状态，完成结果只返回给原反馈人。
- 检查未登录 401、分页游标拒绝非法值、响应 no-store，以及 HTML 报告/说明按文本渲染。
- 管理端清理只删 resolved 且完成满 3 天的反馈；Pages 请求触发的清理不是精确 Cron。要保证定时清理需另配 Cron Worker/Trigger。
