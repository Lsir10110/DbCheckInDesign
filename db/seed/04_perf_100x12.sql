-- seed/04_perf_100x12.sql — A19 性能验证用合成数据：100 名职工 × 2026 全年 12 个月
-- 运行身份：att_admin
-- 运行位置：独立测试库（推荐 attendance_perf，由 db/tests/load_perf.sh 自动创建并装载）
-- 前置：该库已有 01_schema.sql、02_views.sql、seed/01_base.sql（处理人 admin 的 id=1）
--
-- 数据口径（与 docs/06 A19 对应，仅用于性能/查询计划，不代表验收基准样例）：
--   * 3 个部门、100 名职工（P001–P100，2025-01-01 入职、无离职日），无业务账号。
--   * 2026-01-01 至 2026-12-31 每个自然日一行日历，按内置 2026 节假日数据初始化
--     （docs/02 R1；法定休假与调休补班优先，其余周一至周五工作），共 248 个工作日。
--   * 每人每个工作日默认上下班双卡（时间 08:45–09:14 / 17:45–18:14 轮换，产生迟到/早退）；
--   * 不插入加班申请（overtime_request 为空）；已批假均为 PERSONAL 单日假（group_id=id）。
--     按 (employee_id*13 + dayofyear) % 97 的取值，约 1/97 为已批整日假（无卡），
--     另约 1/97 为缺下班卡并有一条已批 FIX_OUT。
--   * 不插入 PENDING 申请；不用于演示登录。

SET NAMES utf8mb4;
SET time_zone = '+08:00';

-- 部门
INSERT INTO `department` (`name`) VALUES ('部门A'), ('部门B'), ('部门C');

-- 100 名职工（P001–P100，轮流分到 3 个部门）
INSERT INTO `employee` (`employee_no`, `name`, `department_id`, `hire_date`)
WITH RECURSIVE `n` AS (
  SELECT 1 AS `k`
  UNION ALL
  SELECT `k` + 1 FROM `n` WHERE `k` < 100
)
SELECT CONCAT('P', LPAD(`k`, 3, '0')),
       CONCAT('测试职工', LPAD(`k`, 3, '0')),
       1 + ((`k` - 1) % 3),
       '2025-01-01'
FROM `n`;

-- 2026 全年日历：内置 2026 节假日数据优先（docs/02 R1），无记录日期回退周末规则
-- `holidays` CTE 只列与周末规则不同的特殊日期，抄自 data/holidays/2026.json；年度数据更新时须同步
INSERT INTO `work_calendar` (`work_date`, `is_workday`, `note`)
WITH RECURSIVE `days` AS (
  SELECT DATE('2026-01-01') AS `d`
  UNION ALL
  SELECT DATE_ADD(`d`, INTERVAL 1 DAY) FROM `days` WHERE `d` < DATE('2026-12-31')
),
`holidays` AS (
  SELECT DATE('2026-01-01') AS `d`, 0 AS `is_workday`  -- 元旦
  UNION ALL SELECT DATE('2026-01-02'), 0  -- 元旦
  UNION ALL SELECT DATE('2026-01-04'), 1  -- 元旦
  UNION ALL SELECT DATE('2026-02-14'), 1  -- 春节
  UNION ALL SELECT DATE('2026-02-16'), 0  -- 春节
  UNION ALL SELECT DATE('2026-02-17'), 0  -- 春节
  UNION ALL SELECT DATE('2026-02-18'), 0  -- 春节
  UNION ALL SELECT DATE('2026-02-19'), 0  -- 春节
  UNION ALL SELECT DATE('2026-02-20'), 0  -- 春节
  UNION ALL SELECT DATE('2026-02-23'), 0  -- 春节
  UNION ALL SELECT DATE('2026-02-28'), 1  -- 春节
  UNION ALL SELECT DATE('2026-04-06'), 0  -- 清明节
  UNION ALL SELECT DATE('2026-05-01'), 0  -- 劳动节
  UNION ALL SELECT DATE('2026-05-04'), 0  -- 劳动节
  UNION ALL SELECT DATE('2026-05-05'), 0  -- 劳动节
  UNION ALL SELECT DATE('2026-05-09'), 1  -- 劳动节
  UNION ALL SELECT DATE('2026-06-19'), 0  -- 端午节
  UNION ALL SELECT DATE('2026-09-20'), 1  -- 国庆节
  UNION ALL SELECT DATE('2026-09-25'), 0  -- 中秋节
  UNION ALL SELECT DATE('2026-10-01'), 0  -- 国庆节
  UNION ALL SELECT DATE('2026-10-02'), 0  -- 国庆节
  UNION ALL SELECT DATE('2026-10-05'), 0  -- 国庆节
  UNION ALL SELECT DATE('2026-10-06'), 0  -- 国庆节
  UNION ALL SELECT DATE('2026-10-07'), 0  -- 国庆节
  UNION ALL SELECT DATE('2026-10-10'), 1  -- 国庆节
)
SELECT `days`.`d`,
       IFNULL(`holidays`.`is_workday`, IF(WEEKDAY(`days`.`d`) < 5, 1, 0)),
       NULL
FROM `days`
LEFT JOIN `holidays` ON `holidays`.`d` = `days`.`d`;

-- 全月原始卡：正常日双卡；h=0 为已批假（无卡）；h=1 缺下班卡（只有 IN）
INSERT INTO `punch` (`employee_id`, `work_date`, `direction`, `punched_at`)
SELECT e.`id`, c.`work_date`, 'IN',
       TIMESTAMP(c.`work_date`)
         + INTERVAL (525 + ((e.`id` * 7 + DAYOFYEAR(c.`work_date`)) % 30)) MINUTE
FROM `employee` e
CROSS JOIN `work_calendar` c
WHERE c.`is_workday` = 1
  AND ((e.`id` * 13 + DAYOFYEAR(c.`work_date`)) % 97) <> 0
UNION ALL
SELECT e.`id`, c.`work_date`, 'OUT',
       TIMESTAMP(c.`work_date`)
         + INTERVAL (1065 + ((e.`id` * 11 + DAYOFYEAR(c.`work_date`)) % 30)) MINUTE
FROM `employee` e
CROSS JOIN `work_calendar` c
WHERE c.`is_workday` = 1
  AND ((e.`id` * 13 + DAYOFYEAR(c.`work_date`)) % 97) NOT IN (0, 1);

-- 已批申请：h=0 为整日假；h=1 为缺下班卡的已批补卡（在次日提交并审批）。
-- 2026-12-29 P0：LEAVE 行 leave_type='PERSONAL'；补卡行 leave_type/group_id 为 NULL。
-- 全部为单日假，插入后把 group_id 回填为自身 id（与契约“单日假 group_id=id”一致）。
INSERT INTO `attendance_request`
  (`employee_id`, `work_date`, `kind`, `proposed_time`, `reason`, `status`,
   `submitted_at`, `handled_by`, `handled_at`, `comment`, `leave_type`, `group_id`)
SELECT e.`id`, c.`work_date`, 'LEAVE', NULL, '性能测试：整日假', 'APPROVED',
       TIMESTAMP(DATE_SUB(c.`work_date`, INTERVAL 2 DAY), '10:00:00'),
       1,
       TIMESTAMP(DATE_SUB(c.`work_date`, INTERVAL 1 DAY), '09:00:00'),
       '性能测试：准假', 'PERSONAL', NULL
FROM `employee` e
CROSS JOIN `work_calendar` c
WHERE c.`is_workday` = 1
  AND ((e.`id` * 13 + DAYOFYEAR(c.`work_date`)) % 97) = 0
UNION ALL
SELECT e.`id`, c.`work_date`, 'FIX_OUT', '18:05:00', '性能测试：补下班卡', 'APPROVED',
       TIMESTAMP(DATE_ADD(c.`work_date`, INTERVAL 1 DAY), '08:40:00'),
       1,
       TIMESTAMP(DATE_ADD(c.`work_date`, INTERVAL 1 DAY), '09:00:00'),
       '性能测试：同意', NULL, NULL
FROM `employee` e
CROSS JOIN `work_calendar` c
WHERE c.`is_workday` = 1
  AND ((e.`id` * 13 + DAYOFYEAR(c.`work_date`)) % 97) = 1;

UPDATE `attendance_request`
   SET `group_id` = `id`
 WHERE `kind` = 'LEAVE' AND `group_id` IS NULL;
