# 数据库查询计划与性能实测（A19 数据规模）

本文件记录数据库层在 **100 名职工 × 12 个月** 规模下的代表性月报取数耗时与执行计划，
供 A19（"100 人、12 个月数据，预热后同一月报连续 20 次，升序第 19 个值 ≤ 1 秒"）和报告引用。
**服务端完整接口耗时**（含 HTTP、JSON、R5 判定）还需后端在同一数据集上实测，本文件只证明数据库取数余量充足。

## 环境与数据集

- MySQL 8.0.46（Ubuntu 22.04），InnoDB，`utf8mb4_0900_ai_ci`，严格模式，默认参数未调优。
- 独立测试实例 `127.0.0.1:3308`（本次 P0 扩展复测；数据目录 `/tmp/attendance-db-dev`），性能库 `attendance_perf`，与 `attendance` 演示库隔离。
- 数据由 `db/tests/load_perf.sh` 创建并装载（脚本见 `db/seed/04_perf_100x12.sql`；日历按 docs/02 R1 内置 2026 节假日数据生成）：
  - 3 个部门、100 名职工（P001–P100，2025-01-01 入职，无离职日）；
  - 2026-01-01 至 2026-12-31 共 365 行日历，其中 248 个工作日（已扣除法定节假日、计入调休补班）；
  - 48,826 条 `punch`（每人每工作日双卡，按哈希跳过已批假/缺下班卡日）；
  - 24,542 行 `v_raw_day`、516 条 `attendance_request`（约各 1/97 为已批 `LEAVE` 与已批 `FIX_OUT`）、516 行 `v_approved_day`。
- 2026-12-29 在 P0 扩展后的结构上重装并复测（`v_approved_day` 增 `leave_type` 列；新表 `overtime_request` 已建、当前 0 行；申请种子按新列补 `leave_type`/`group_id`）。`load_perf.sh` 输出：employees=100、calendar=365、workdays=248、punches=48,826、raw_days=24,542、requests=516、approved_days=516、overtime_requests=0。

## 被测查询（月报取数路径）

与 `db/tests/explain.sql` 的 Q9 同形，去掉部门筛选、取 2026-06 全月：

```sql
SELECT e.id, e.employee_no, e.name, c.work_date,
       r.raw_in, r.raw_out, a.is_leave, a.fix_in, a.fix_out,
       a.leave_request_id, a.in_request_id, a.out_request_id, a.leave_type
FROM employee e
JOIN work_calendar c
  ON c.work_date >= '2026-06-01' AND c.work_date < '2026-07-01'
LEFT JOIN v_raw_day r
  ON r.employee_id = e.id AND r.work_date = c.work_date
LEFT JOIN v_approved_day a
  ON a.employee_id = e.id AND a.work_date = c.work_date
WHERE e.hire_date <= '2026-06-30'
  AND (e.last_work_date IS NULL OR e.last_work_date >= '2026-06-01')
ORDER BY e.id, c.work_date;
```

返回 100 人 × 30 个日历日 = 3,000 行（含周末；截止日/工作日过滤与 R5 判定由后端统一处理）。
注意：左表是“在职职工 × 当月日历”，两个视图通过 `(employee_id, work_date)` 左连接，右表筛选在视图内完成。

## 耗时

方法：`SET profiling_history_size=100; SET profiling=1`，同一查询先执行 5 次预热、再连续执行 20 次，取 `SHOW PROFILES` 中后 20 次的服务端执行时长（秒，不含客户端启动与网络传输）。数据库与查询缓存均处于自然状态，未重启实例。

| 统计项 | 秒 |
|---|---:|
| 最小 | 0.1177 |
| 中位数 | 0.1221 |
| 平均 | 0.1269 |
| 升序第 19 个（20 次） | **0.1468** |
| 最大 | 0.1483 |

20 次原始值（按执行顺序）：`0.1218, 0.1177, 0.1187, 0.1377, 0.1365, 0.1468, 0.1483, 0.1206, 0.1197, 0.1334, 0.1321, 0.1387, 0.1210, 0.1221, 0.1203, 0.1225, 0.1182, 0.1177, 0.1214, 0.1226`。

结论：在 100 人 × 12 个月规模下，数据库取数第 19 次耗时约 **0.1468 秒**，距 1 秒目标有约 6.8 倍余量（与 P0 扩展前的 0.1425 秒同一量级，新增 `leave_type` 列未改变计划形态）。

## 执行计划（EXPLAIN，2026-06 全量月报取数）

| 表/派生表 | type | 候选索引 | 实际索引 | 估计行数 | 关键 Extra |
|---|---|---|---|---:|---|
| `c`（work_calendar） | range | PRIMARY | PRIMARY | 30 | Using index; Using temporary; Using filesort |
| `e`（employee） | ALL | 无（无部门筛选时） | 无 | 100 | Using where; hash join |
| `<derived2>`（v_raw_day） | ref | `<auto_key0>` | `<auto_key0>` | 488 | 连接键 `(employee_id, work_date)` |
| `<derived3>`（v_approved_day） | ref | `<auto_key0>` | `<auto_key0>` | 10 | 连接键 `(employee_id, work_date)` |
| `derived2` 内部：`punch` | index | uq_punch_employee_date_direction / idx_punch_date_employee | uq_punch_employee_date_direction | 48,826 | 聚合并物化全部 punch |
| `derived3` 内部：`attendance_request` | index | uq_request_active 等 | uq_request_active | 516 | 过滤 `status='APPROVED'` 后聚合并物化 |

要点：

1. 视图定义不含月份参数，带 GROUP BY 的视图会被物化为派生表，因此每次月报都会扫描全年 `punch`（约 4.9 万行）与 `attendance_request`（516 行）。在目标规模下该开销约 0.13 秒，可接受。
2. 连接阶段派生表通过自动生成的 `(employee_id, work_date)` 索引按人日取数；`employee` 无筛选时全表 100 行属正常（带 `department_id` 筛选时会走 `idx_employee_department(department_id, id)`，见演示库 `db/tests/explain.sql` Q9）。
3. 若未来数据量显著增长，可按 docs/03 §3 的预案：把两个视图的聚合改为“先按月范围过滤再聚合”的内联派生表（`WHERE work_date >= ? AND work_date < ?`），其余连接顺序不变；当前验收规模无需改动。
4. 审批队列 `WHERE status='PENDING' ORDER BY submitted_at, id` 走 `idx_request_status_submitted(status, submitted_at, id)`；个人月历/日详情走 `(employee_id, work_date, …)` 左前缀；日历完整性检查走 `work_calendar` 主键范围。新增路径：加班审批队列走 `idx_overtime_status_submitted(status, submitted_at, id)`，加班按日期范围取数走 `idx_overtime_date_employee(work_date, employee_id)`，同人同日唯一性走 `uq_overtime_active(employee_id, active_date)`，多日假按组读取走 `idx_request_group(group_id)`（`db/tests/explain.sql` Q10–Q14）。详见 `db/tests/explain.sql`。

## 复现

```bash
# 1) 创建/装载性能库 attendance_perf（会 DROP 该库，不触碰 attendance）
#    端口换成你实际使用的独立实例（本文数据为 3308 / /tmp/attendance-db-dev）
MYSQL_HOST=127.0.0.1 MYSQL_PORT=3308 \
  MYSQL_ADMIN_SOCKET=/tmp/attendance-db-dev/run/mysqld.sock \
  bash db/tests/load_perf.sh

# 2) 连接性能库执行 EXPLAIN/计时
MYSQL_PWD=AttendanceAdmin_2026! mysql -h127.0.0.1 -P3308 -uatt_admin -D attendance_perf -t < db/tests/explain.sql
```
