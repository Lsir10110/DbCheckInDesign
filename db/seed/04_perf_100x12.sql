-- seed/04_perf_100x12.sql — A19 性能验证用合成数据：100 名职工 × 2026 全年 12 个月
-- 运行身份：att_admin
-- 运行位置：独立测试库（推荐 attendance_perf，由 db/tests/load_perf.sh 自动创建并装载）
-- 前置：该库已有 01_schema.sql、02_views.sql、seed/01_base.sql（处理人 admin 的 id=1）
--
-- 数据口径（与 docs/06 A19 对应，仅用于性能/查询计划，不代表验收基准样例）：
--   * 3 个部门、100 名职工（P001–P100，2025-01-01 入职、无离职日），无业务账号。
--   * 2026-01-01 至 2026-12-31 每个自然日一行日历，周一至周五工作（261 个工作日）。
--   * 每人每个工作日默认上下班双卡（时间 08:45–09:14 / 17:45–18:14 轮换，产生迟到/早退）；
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

-- 2026 全年日历：周一至周五工作
INSERT INTO `work_calendar` (`work_date`, `is_workday`, `note`)
WITH RECURSIVE `days` AS (
  SELECT DATE('2026-01-01') AS `d`
  UNION ALL
  SELECT DATE_ADD(`d`, INTERVAL 1 DAY) FROM `days` WHERE `d` < DATE('2026-12-31')
)
SELECT `d`, IF(WEEKDAY(`d`) < 5, 1, 0), NULL FROM `days`;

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

-- 已批申请：h=0 为整日假；h=1 为缺下班卡的已批补卡（在次日提交并审批）
INSERT INTO `attendance_request`
  (`employee_id`, `work_date`, `kind`, `proposed_time`, `reason`, `status`,
   `submitted_at`, `handled_by`, `handled_at`, `comment`)
SELECT e.`id`, c.`work_date`, 'LEAVE', NULL, '性能测试：整日假', 'APPROVED',
       TIMESTAMP(DATE_SUB(c.`work_date`, INTERVAL 2 DAY), '10:00:00'),
       1,
       TIMESTAMP(DATE_SUB(c.`work_date`, INTERVAL 1 DAY), '09:00:00'),
       '性能测试：准假'
FROM `employee` e
CROSS JOIN `work_calendar` c
WHERE c.`is_workday` = 1
  AND ((e.`id` * 13 + DAYOFYEAR(c.`work_date`)) % 97) = 0
UNION ALL
SELECT e.`id`, c.`work_date`, 'FIX_OUT', '18:05:00', '性能测试：补下班卡', 'APPROVED',
       TIMESTAMP(DATE_ADD(c.`work_date`, INTERVAL 1 DAY), '08:40:00'),
       1,
       TIMESTAMP(DATE_ADD(c.`work_date`, INTERVAL 1 DAY), '09:00:00'),
       '性能测试：同意'
FROM `employee` e
CROSS JOIN `work_calendar` c
WHERE c.`is_workday` = 1
  AND ((e.`id` * 13 + DAYOFYEAR(c.`work_date`)) % 97) = 1;
