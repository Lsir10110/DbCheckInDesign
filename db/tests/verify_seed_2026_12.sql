-- verify_seed_2026_12.sql — 2026-12 演示种子（seed/05_demo_2026_12.sql）的只读事实校验
-- 运行身份：att_admin（需要 CREATE TEMPORARY TABLES）
-- 运行方式：mysql ... attendance < db/tests/verify_seed_2026_12.sql
-- 前置：已载入 01_schema.sql、02_views.sql、seed/01_base.sql、seed/02_demo.sql、seed/05_demo_2026_12.sql。
-- 说明：覆盖 P0 新增的假种/多日假（9201–9203）与加班种子（9301–9304），并确认 2026-06 基准未被本文件改变。
--       业务口径（待审逻辑申请 5 条=请假 2+补卡 2+加班 1、加班仅 E01 4 分钟、12 月月报基线）
--       由后端 tests 与验收脚本按 docs/06 §1.2 计算，这里只校验库内原料。

SET NAMES utf8mb4;
SET time_zone = '+08:00';

DROP TEMPORARY TABLE IF EXISTS `seed_checks_2026_12`;
CREATE TEMPORARY TABLE `seed_checks_2026_12` (
  `label`    VARCHAR(90) NOT NULL,
  `expected` VARCHAR(120) NOT NULL,
  `actual`   VARCHAR(120) NOT NULL
) DEFAULT CHARSET=utf8mb4;

INSERT INTO `seed_checks_2026_12` (`label`, `expected`, `actual`) VALUES
  ('calendar: 2026-12 rows', '31',
    (SELECT CAST(COUNT(*) AS CHAR) FROM work_calendar
      WHERE work_date >= '2026-12-01' AND work_date < '2027-01-01')),
  ('calendar: 2026-12 workdays', '23',
    (SELECT CAST(COUNT(*) AS CHAR) FROM work_calendar
      WHERE work_date >= '2026-12-01' AND work_date < '2027-01-01' AND is_workday = 1)),
  ('punch: 2026-12 total', '102',
    (SELECT CAST(COUNT(*) AS CHAR) FROM punch
      WHERE work_date >= '2026-12-01' AND work_date < '2027-01-01')),
  ('punch: 2026-12 E01/E02/E03 counts', '33|33|36',
    (SELECT CONCAT_WS('|',
            CAST(SUM(employee_id = 1) AS CHAR),
            CAST(SUM(employee_id = 2) AS CHAR),
            CAST(SUM(employee_id = 3) AS CHAR))
       FROM punch WHERE work_date >= '2026-12-01' AND work_date < '2027-01-01')),
  ('requests: 2026-12 total', '10',
    (SELECT CAST(COUNT(*) AS CHAR) FROM attendance_request
      WHERE work_date >= '2026-12-01' AND work_date < '2027-01-01')),
  ('requests: 2026-12 PENDING rows', '6',
    (SELECT CAST(COUNT(*) AS CHAR) FROM attendance_request
      WHERE work_date >= '2026-12-01' AND work_date < '2027-01-01' AND status = 'PENDING')),
  ('requests: 2026-12 APPROVED rows', '4',
    (SELECT CAST(COUNT(*) AS CHAR) FROM attendance_request
      WHERE work_date >= '2026-12-01' AND work_date < '2027-01-01' AND status = 'APPROVED')),
  ('requests: 2026-12 LEAVE by leave_type', 'ANNUAL:3,PERSONAL:2,SICK:1',
    (SELECT GROUP_CONCAT(CONCAT(t.leave_type, ':', t.cnt) ORDER BY t.leave_type)
       FROM (SELECT leave_type, COUNT(*) AS cnt FROM attendance_request
              WHERE work_date >= '2026-12-01' AND work_date < '2027-01-01'
                AND kind = 'LEAVE'
              GROUP BY leave_type) t)),
  ('requests: 2026-12 FIX rows all have NULL leave_type/group_id', '4|0',
    (SELECT CONCAT_WS('|', CAST(COUNT(*) AS CHAR),
            CAST(SUM(leave_type IS NOT NULL OR group_id IS NOT NULL) AS CHAR))
       FROM attendance_request
      WHERE work_date >= '2026-12-01' AND work_date < '2027-01-01'
        AND kind IN ('FIX_IN', 'FIX_OUT'))),
  ('requests: 2026-12 LEAVE rows all have leave_type/group_id', '6|0',
    (SELECT CONCAT_WS('|', CAST(COUNT(*) AS CHAR),
            CAST(SUM(leave_type IS NULL OR group_id IS NULL) AS CHAR))
       FROM attendance_request
      WHERE work_date >= '2026-12-01' AND work_date < '2027-01-01' AND kind = 'LEAVE')),
  ('requests: single-day LEAVE group_id=id, multi-day share group', '0',
    (SELECT CAST(COUNT(*) AS CHAR) FROM attendance_request r
      WHERE r.kind = 'LEAVE' AND r.group_id <> r.id
        AND NOT EXISTS (SELECT 1 FROM attendance_request s
                         WHERE s.kind = 'LEAVE' AND s.group_id = r.group_id
                           AND s.id <> r.id))),
  ('requests: multi-day ANNUAL group 9201', '3|9201|9201|9203|2026-12-29|2026-12-31|ANNUAL|PENDING|1',
    (SELECT CONCAT_WS('|', CAST(COUNT(*) AS CHAR), CAST(MIN(group_id) AS CHAR),
            CAST(MIN(id) AS CHAR), CAST(MAX(id) AS CHAR),
            CAST(MIN(work_date) AS CHAR), CAST(MAX(work_date) AS CHAR),
            MIN(leave_type), MIN(status), CAST(COUNT(DISTINCT submitted_at) AS CHAR))
       FROM attendance_request WHERE group_id = 9201)),
  ('requests: 2026-12 pending logical groups (leave|fix)', '2|2',
    (SELECT CONCAT_WS('|',
            CAST(COUNT(DISTINCT CASE WHEN kind = 'LEAVE' THEN group_id END) AS CHAR),
            CAST(COUNT(DISTINCT CASE WHEN kind IN ('FIX_IN', 'FIX_OUT') THEN id END) AS CHAR))
       FROM attendance_request
      WHERE status = 'PENDING' AND work_date >= '2026-12-01' AND work_date < '2027-01-01')),
  ('overtime: 2026-12 total', '4',
    (SELECT CAST(COUNT(*) AS CHAR) FROM overtime_request
      WHERE work_date >= '2026-12-01' AND work_date < '2027-01-01')),
  ('overtime: 2026-12 by status', 'APPROVED:2,PENDING:1,REJECTED:1',
    (SELECT GROUP_CONCAT(CONCAT(t.status, ':', t.cnt) ORDER BY t.status)
       FROM (SELECT status, COUNT(*) AS cnt FROM overtime_request
              WHERE work_date >= '2026-12-01' AND work_date < '2027-01-01'
              GROUP BY status) t)),
  ('overtime 9301 E01 12/9 approved, active_date=12/9',
    'APPROVED|1|2026-12-09|18:00:00|19:00:00|1|2026-12-10 09:10:00|2026-12-09',
    (SELECT CONCAT_WS('|', status, CAST(employee_id AS CHAR), CAST(work_date AS CHAR),
            CAST(start_time AS CHAR), CAST(end_time AS CHAR), CAST(handled_by AS CHAR),
            CAST(handled_at AS CHAR), IFNULL(CAST(active_date AS CHAR), 'NULL'))
       FROM overtime_request WHERE id = 9301)),
  ('overtime 9302 E01 12/10 approved, active_date=12/10',
    'APPROVED|2026-12-10|18:30:00|21:00:00|2026-12-10',
    (SELECT CONCAT_WS('|', status, CAST(work_date AS CHAR), CAST(start_time AS CHAR),
            CAST(end_time AS CHAR), IFNULL(CAST(active_date AS CHAR), 'NULL'))
       FROM overtime_request WHERE id = 9302)),
  ('overtime 9303 E02 12/23 pending, no handler, active_date=12/23',
    'PENDING|2|2026-12-23|18:30:00|20:00:00|NULL|NULL|NULL|2026-12-23',
    (SELECT CONCAT_WS('|', status, CAST(employee_id AS CHAR), CAST(work_date AS CHAR),
            CAST(start_time AS CHAR), CAST(end_time AS CHAR),
            IFNULL(CAST(handled_by AS CHAR), 'NULL'), IFNULL(CAST(handled_at AS CHAR), 'NULL'),
            IFNULL(comment, 'NULL'), IFNULL(CAST(active_date AS CHAR), 'NULL'))
       FROM overtime_request WHERE id = 9303)),
  ('overtime 9304 E03 12/22 rejected with comment, active_date NULL',
    'REJECTED|3|2026-12-22|19:00:00|21:00:00|1|未提前申请，不予认定。|NULL',
    (SELECT CONCAT_WS('|', status, CAST(employee_id AS CHAR), CAST(work_date AS CHAR),
            CAST(start_time AS CHAR), CAST(end_time AS CHAR), CAST(handled_by AS CHAR),
            comment, IFNULL(CAST(active_date AS CHAR), 'NULL'))
       FROM overtime_request WHERE id = 9304)),
  ('overtime: active rows and duplicate active (employee,date)', '3|0',
    (SELECT CONCAT_WS('|', CAST(COUNT(*) AS CHAR), CAST(COUNT(*) - COUNT(DISTINCT employee_id, active_date) AS CHAR))
       FROM overtime_request WHERE active_date IS NOT NULL)),
  ('overtime: 2026-12 pending logical rows', '1',
    (SELECT CAST(COUNT(*) AS CHAR) FROM overtime_request
      WHERE status = 'PENDING' AND work_date >= '2026-12-01' AND work_date < '2027-01-01')),
  ('pending logical items as of 12/28: leave 2 + fix 2 + overtime 1', '5',
    (SELECT CAST(
       (SELECT COUNT(DISTINCT group_id) FROM attendance_request
         WHERE status = 'PENDING' AND kind = 'LEAVE'
           AND work_date >= '2026-12-01' AND work_date < '2027-01-01')
       + (SELECT COUNT(*) FROM attendance_request
           WHERE status = 'PENDING' AND kind IN ('FIX_IN', 'FIX_OUT')
             AND work_date >= '2026-12-01' AND work_date < '2027-01-01')
       + (SELECT COUNT(*) FROM overtime_request
           WHERE status = 'PENDING'
             AND work_date >= '2026-12-01' AND work_date < '2027-01-01') AS CHAR))),
  ('view v_approved_day: 2026-12 rows', '4',
    (SELECT CAST(COUNT(*) AS CHAR) FROM v_approved_day
      WHERE work_date >= '2026-12-01' AND work_date < '2027-01-01')),
  ('view v_approved_day: E01 12/11 leave PERSONAL id=9102', '1|NULL|NULL|9102|PERSONAL',
    (SELECT CONCAT_WS('|', CAST(is_leave AS CHAR), IFNULL(CAST(fix_in AS CHAR), 'NULL'),
            IFNULL(CAST(fix_out AS CHAR), 'NULL'), CAST(leave_request_id AS CHAR),
            IFNULL(leave_type, 'NULL'))
       FROM v_approved_day WHERE employee_id = 1 AND work_date = '2026-12-11')),
  ('view v_approved_day: E03 12/16 leave SICK id=9106', '1|NULL|NULL|9106|SICK',
    (SELECT CONCAT_WS('|', CAST(is_leave AS CHAR), IFNULL(CAST(fix_in AS CHAR), 'NULL'),
            IFNULL(CAST(fix_out AS CHAR), 'NULL'), CAST(leave_request_id AS CHAR),
            IFNULL(leave_type, 'NULL'))
       FROM v_approved_day WHERE employee_id = 3 AND work_date = '2026-12-16')),
  ('view v_approved_day: E01 12/24 approved FIX_IN, leave_type NULL', '0|08:59:00|NULL|9103|NULL',
    (SELECT CONCAT_WS('|', CAST(is_leave AS CHAR), IFNULL(CAST(fix_in AS CHAR), 'NULL'),
            IFNULL(CAST(fix_out AS CHAR), 'NULL'), CAST(in_request_id AS CHAR),
            IFNULL(leave_type, 'NULL'))
       FROM v_approved_day WHERE employee_id = 1 AND work_date = '2026-12-24')),
  ('baseline 2026-06 unchanged: punches 5, requests 2, approved rows 1', '5|2|1',
    (SELECT CONCAT_WS('|',
            (SELECT CAST(COUNT(*) AS CHAR) FROM punch
              WHERE work_date >= '2026-06-01' AND work_date < '2026-07-01'),
            (SELECT CAST(COUNT(*) AS CHAR) FROM attendance_request
              WHERE work_date >= '2026-06-01' AND work_date < '2026-07-01'),
            (SELECT CAST(COUNT(*) AS CHAR) FROM v_approved_day
              WHERE work_date >= '2026-06-01' AND work_date < '2026-07-01'))));

SELECT `label`, `expected`, `actual`,
       IF(`expected` = `actual`, 'PASS', 'FAIL') AS `result`
FROM `seed_checks_2026_12`;

SELECT IF(COUNT(*) = SUM(`expected` = `actual`),
          CONCAT('ALL PASS: ', COUNT(*), ' checks (2026-12)'),
          CONCAT('FAIL: ', SUM(`expected` <> `actual`), ' of ', COUNT(*), ' checks (2026-12)')) AS `summary`
FROM `seed_checks_2026_12`;
