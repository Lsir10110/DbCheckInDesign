-- explain.sql — 关键读取路径的执行计划（docs/03 §3 要求记录访问类型、候选/实际索引、估计行数）
-- 运行方式（只读，不修改数据）：
--   MYSQL_PWD=... mysql -h127.0.0.1 -P3306 -uatt_admin -D attendance -t < db/tests/explain.sql
-- 说明：在演示数据（4 人/1 个基准月）上结果会显示小表扫描；判定“是否走索引”看 key 列。
--       100 人 × 12 个月规模下的计划与耗时见 db/PERF.md。

-- Q1 审批队列：状态过滤 + 按提交时间、主键稳定排序
EXPLAIN SELECT id, employee_id, work_date, kind, status, submitted_at
FROM attendance_request
WHERE status = 'PENDING'
ORDER BY submitted_at, id
LIMIT 20;

-- Q2 月历完整性检查：月范围覆盖主键
EXPLAIN SELECT COUNT(*)
FROM work_calendar
WHERE work_date >= '2026-06-01' AND work_date < '2026-07-01';

-- Q3 整月原始卡批量读取（按月范围，再按人日聚合）
EXPLAIN SELECT employee_id, work_date,
       MAX(CASE WHEN direction = 'IN'  THEN TIME(punched_at) END) AS raw_in,
       MAX(CASE WHEN direction = 'OUT' THEN TIME(punched_at) END) AS raw_out
FROM punch
WHERE work_date >= '2026-06-01' AND work_date < '2026-07-01'
GROUP BY employee_id, work_date;

-- Q4 日详情：某职工某日原始卡
EXPLAIN SELECT direction, punched_at
FROM punch
WHERE employee_id = 1 AND work_date = '2026-06-10';

-- Q5 日详情：某职工某日全部申请（含终态历史，按提交时间排序）
EXPLAIN SELECT id, kind, status, proposed_time, submitted_at
FROM attendance_request
WHERE employee_id = 1 AND work_date = '2026-06-10'
ORDER BY submitted_at, id;

-- Q6 个人月历：某职工整月原始卡
EXPLAIN SELECT work_date, direction, punched_at
FROM punch
WHERE employee_id = 1 AND work_date >= '2026-06-01' AND work_date < '2026-07-01';

-- Q7 个人申请历史：某职工整月申请
EXPLAIN SELECT id, work_date, kind, status, submitted_at
FROM attendance_request
WHERE employee_id = 1 AND work_date >= '2026-06-01' AND work_date < '2026-07-01'
ORDER BY submitted_at, id;

-- Q8 改日历前的活跃申请冲突检查
EXPLAIN SELECT employee_id, id
FROM attendance_request
WHERE work_date = '2026-06-11' AND status IN ('PENDING', 'APPROVED');

-- Q9 月报驱动：部门在职职工 × 当月日历，LEFT JOIN 两个日聚合视图（不得把右表条件挪到外层）
EXPLAIN SELECT e.id, e.employee_no, e.name, c.work_date,
       r.raw_in, r.raw_out, a.is_leave, a.fix_in, a.fix_out
FROM employee e
JOIN work_calendar c
  ON c.work_date >= '2026-06-01' AND c.work_date < '2026-07-01'
LEFT JOIN v_raw_day r
  ON r.employee_id = e.id AND r.work_date = c.work_date
LEFT JOIN v_approved_day a
  ON a.employee_id = e.id AND a.work_date = c.work_date
WHERE e.department_id = 1
  AND e.hire_date <= '2026-06-30'
  AND (e.last_work_date IS NULL OR e.last_work_date >= '2026-06-01')
ORDER BY e.id, c.work_date;

-- Q10 加班审批队列：状态过滤 + 按提交时间、主键稳定排序（idx_overtime_status_submitted）
EXPLAIN SELECT id, employee_id, work_date, start_time, end_time, status, submitted_at
FROM overtime_request
WHERE status = 'PENDING'
ORDER BY submitted_at, id
LIMIT 20;

-- Q11 月报加班批量读取：某月已批且已核实口径的加班原料（按 work_date 范围，idx_overtime_date_employee）
EXPLAIN SELECT employee_id, work_date, start_time, end_time, status
FROM overtime_request
WHERE work_date >= '2026-12-01' AND work_date < '2027-01-01'
  AND status = 'APPROVED';

-- Q12 个人加班历史：某职工某月全部加班（idx_overtime_employee_date）
EXPLAIN SELECT id, work_date, start_time, end_time, status, submitted_at
FROM overtime_request
WHERE employee_id = 1 AND work_date >= '2026-12-01' AND work_date < '2027-01-01'
ORDER BY work_date, id;

-- Q13 工作台待审计数（合并申请与加班两类队列）：各自按状态索引计数
EXPLAIN SELECT
  (SELECT COUNT(*) FROM attendance_request WHERE status = 'PENDING') AS pending_requests,
  (SELECT COUNT(*) FROM overtime_request WHERE status = 'PENDING') AS pending_overtime;

-- Q14 多日假逻辑组读取：按 group_id 聚合同组日行（idx_request_group）
EXPLAIN SELECT id, employee_id, work_date, status, leave_type, group_id
FROM attendance_request
WHERE group_id = 9201
ORDER BY work_date, id;
