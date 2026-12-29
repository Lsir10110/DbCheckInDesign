-- verify_seed.sql — 基准月演示数据的只读校验（docs/06 期望的“数据库侧原料”）
-- 运行身份：att_admin（需要 CREATE TEMPORARY TABLES）
-- 运行方式：mysql ... attendance < db/tests/verify_seed.sql
-- 前置：已按顺序载入 01_schema.sql、02_views.sql、seed/01_base.sql、seed/02_demo.sql。
-- 说明：这里只校验库内事实与视图输出；R4/R5 的业务判定与月报数字由后端统一计算。
--       2026-06 的基准口径使用测试时钟 2026-06-13 10:00:00（截止日 2026-06-12）。

SET NAMES utf8mb4;
SET time_zone = '+08:00';

DROP TEMPORARY TABLE IF EXISTS `seed_checks`;
CREATE TEMPORARY TABLE `seed_checks` (
  `label`    VARCHAR(80) NOT NULL,
  `expected` VARCHAR(80) NOT NULL,
  `actual`   VARCHAR(80) NOT NULL
) DEFAULT CHARSET=utf8mb4;

INSERT INTO `seed_checks` (`label`, `expected`, `actual`) VALUES
  ('schema: base tables', '6',
    (SELECT CAST(COUNT(*) AS CHAR) FROM information_schema.tables
      WHERE table_schema = DATABASE() AND table_type = 'BASE TABLE')),
  ('schema: views', '2',
    (SELECT CAST(COUNT(*) AS CHAR) FROM information_schema.views
      WHERE table_schema = DATABASE())),
  ('schema: employees', '4',
    (SELECT CAST(COUNT(*) AS CHAR) FROM employee)),
  ('schema: accounts', '5',
    (SELECT CAST(COUNT(*) AS CHAR) FROM account)),
  ('calendar: 2026-06 rows', '30',
    (SELECT CAST(COUNT(*) AS CHAR) FROM work_calendar
      WHERE work_date >= '2026-06-01' AND work_date < '2026-07-01')),
  ('calendar: 2026-06 workdays', '21',
    (SELECT CAST(COUNT(*) AS CHAR) FROM work_calendar
      WHERE work_date >= '2026-06-01' AND work_date < '2026-07-01' AND is_workday = 1)),
  ('calendar: 2026-06-19 端午休息（note NULL）', '0|1',
    (SELECT CONCAT_WS('|', CAST(is_workday AS CHAR), CAST(note IS NULL AS CHAR))
       FROM work_calendar WHERE work_date = '2026-06-19')),
  ('calendar: 2026-06-22 周一工作（note NULL）', '1|1',
    (SELECT CONCAT_WS('|', CAST(is_workday AS CHAR), CAST(note IS NULL AS CHAR))
       FROM work_calendar WHERE work_date = '2026-06-22')),
  ('calendar: 2026-06 default notes all NULL', '30',
    (SELECT CAST(COUNT(*) AS CHAR) FROM work_calendar
      WHERE work_date >= '2026-06-01' AND work_date < '2026-07-01' AND note IS NULL)),
  ('account: admin is unbound ADMIN enabled', 'ADMIN|NULL|1',
    (SELECT CONCAT_WS('|', role, IFNULL(CAST(employee_id AS CHAR), 'NULL'), CAST(enabled AS CHAR))
       FROM account WHERE username = 'admin')),
  ('account: e04 disabled former employee', '0|4|2026-05-31',
    (SELECT CONCAT_WS('|', CAST(a.enabled AS CHAR), CAST(e.id AS CHAR), e.last_work_date)
       FROM account a JOIN employee e ON e.id = a.employee_id WHERE a.username = 'e04')),
  ('account: 4 employee bindings', '4',
    (SELECT CAST(COUNT(*) AS CHAR) FROM account WHERE role = 'EMPLOYEE' AND employee_id IS NOT NULL)),
  ('punch: E01 June raw cards', '5',
    (SELECT CAST(COUNT(*) AS CHAR) FROM punch WHERE employee_id = 1
       AND work_date >= '2026-06-01' AND work_date < '2026-07-01')),
  ('punch: E02/E03 no raw cards', '0',
    (SELECT CAST(COUNT(*) AS CHAR) FROM punch WHERE employee_id IN (2, 3))),
  ('requests: June active (PENDING/APPROVED)', '2',
    (SELECT CAST(COUNT(*) AS CHAR) FROM attendance_request
      WHERE work_date >= '2026-06-01' AND work_date < '2026-07-01'
        AND status IN ('PENDING', 'APPROVED'))),
  ('requests: June PENDING', '1',
    (SELECT CAST(COUNT(*) AS CHAR) FROM attendance_request
      WHERE work_date >= '2026-06-01' AND work_date < '2026-07-01' AND status = 'PENDING')),
  ('requests: June APPROVED', '1',
    (SELECT CAST(COUNT(*) AS CHAR) FROM attendance_request
      WHERE work_date >= '2026-06-01' AND work_date < '2026-07-01' AND status = 'APPROVED')),
  ('request: 6/10 pending FIX_OUT 18:01', 'PENDING|FIX_OUT|18:01:00|FIX_OUT|NULL',
    (SELECT CONCAT_WS('|', status, kind, proposed_time, active_kind, IFNULL(CAST(handled_by AS CHAR), 'NULL'))
       FROM attendance_request WHERE employee_id = 1 AND work_date = '2026-06-10')),
  ('request: 6/11 approved LEAVE by admin', 'APPROVED|LEAVE|NULL|LEAVE|1',
    (SELECT CONCAT_WS('|', status, kind, IFNULL(proposed_time, 'NULL'), active_kind, CAST(handled_by AS CHAR))
       FROM attendance_request WHERE employee_id = 1 AND work_date = '2026-06-11')),
  ('view v_raw_day: total rows', '3',
    (SELECT CAST(COUNT(*) AS CHAR) FROM v_raw_day)),
  ('view v_raw_day: E01 6/8 09:00/18:00', '09:00:00/18:00:00',
    (SELECT CONCAT_WS('/', IFNULL(CAST(raw_in AS CHAR), 'NULL'), IFNULL(CAST(raw_out AS CHAR), 'NULL'))
       FROM v_raw_day WHERE employee_id = 1 AND work_date = '2026-06-08')),
  ('view v_raw_day: E01 6/9 09:05/17:50', '09:05:00/17:50:00',
    (SELECT CONCAT_WS('/', IFNULL(CAST(raw_in AS CHAR), 'NULL'), IFNULL(CAST(raw_out AS CHAR), 'NULL'))
       FROM v_raw_day WHERE employee_id = 1 AND work_date = '2026-06-09')),
  ('view v_raw_day: E01 6/10 08:55/no out', '08:55:00/NULL',
    (SELECT CONCAT_WS('/', IFNULL(CAST(raw_in AS CHAR), 'NULL'), IFNULL(CAST(raw_out AS CHAR), 'NULL'))
       FROM v_raw_day WHERE employee_id = 1 AND work_date = '2026-06-10')),
  ('view v_approved_day: total rows', '1',
    (SELECT CAST(COUNT(*) AS CHAR) FROM v_approved_day)),
  ('view v_approved_day: E01 6/11 leave id=2', '1|NULL|NULL|2',
    (SELECT CONCAT_WS('|', CAST(is_leave AS CHAR), IFNULL(CAST(fix_in AS CHAR), 'NULL'),
            IFNULL(CAST(fix_out AS CHAR), 'NULL'), CAST(leave_request_id AS CHAR))
       FROM v_approved_day WHERE employee_id = 1 AND work_date = '2026-06-11')),
  ('view v_approved_day: 6/10 pending fix excluded', '0',
    (SELECT CAST(COUNT(*) AS CHAR) FROM v_approved_day WHERE employee_id = 1 AND work_date = '2026-06-10')),
  ('r5 material: E01/E02 workdays 6/8–6/12', '5',
    (SELECT CAST(COUNT(*) AS CHAR) FROM work_calendar
      WHERE is_workday = 1 AND work_date >= '2026-06-08' AND work_date <= '2026-06-12')),
  ('r5 material: E03 workdays from 6/15 to month end', '11',
    (SELECT CAST(COUNT(*) AS CHAR) FROM work_calendar
      WHERE is_workday = 1 AND work_date >= '2026-06-15' AND work_date < '2026-07-01')),
  ('r5 material: E04 not in 2026-06 report', '0',
    (SELECT CAST(COUNT(*) AS CHAR) FROM employee
      WHERE id = 4 AND hire_date <= '2026-06-30' AND (last_work_date IS NULL OR last_work_date >= '2026-06-01'))),
  ('r5 material: E01/E02/E03 in 2026-06 report', '3',
    (SELECT CAST(COUNT(*) AS CHAR) FROM employee
      WHERE id IN (1, 2, 3) AND hire_date <= '2026-06-30' AND (last_work_date IS NULL OR last_work_date >= '2026-06-01')));

SELECT `label`, `expected`, `actual`,
       IF(`expected` = `actual`, 'PASS', 'FAIL') AS `result`
FROM `seed_checks`;

SELECT IF(COUNT(*) = SUM(`expected` = `actual`),
          CONCAT('ALL PASS: ', COUNT(*), ' checks'),
          CONCAT('FAIL: ', SUM(`expected` <> `actual`), ' of ', COUNT(*), ' checks')) AS `summary`
FROM `seed_checks`;
