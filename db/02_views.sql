-- 02_views.sql — 两个只读聚合视图，每个（职工, 日期）最多一行
-- 运行身份：att_admin
-- 运行方式：mysql ... attendance < db/02_views.sql
--
-- v_raw_day：按（职工, 日期）条件聚合原始卡；时间列为 TIME(0)，无方向时为 NULL。
-- v_approved_day：只聚合 status = 'APPROVED' 的申请；is_leave 为 0/1，
--   fix_in/fix_out 为 TIME(0)（无则 NULL），并带对应申请编号；
--   2026-12-29 新增末列 leave_type（VARCHAR(8)：PERSONAL/SICK/ANNUAL；无已批假为 NULL）。
-- 注意：筛选 status = 'APPROVED' 在视图内部完成；调用方以“在职职工 × 日历”为左表
-- LEFT JOIN 这两个视图，不要把右表条件移到外层 WHERE（否则无卡日/无申请日会消失）。
-- v_approved_day 的列顺序保持既有 8 列不变、leave_type 追加为第 9 列，兼容旧读取方；
-- 加班不进入本视图（overtime_request 只在后端按月报口径单独读取）。

SET NAMES utf8mb4;

CREATE OR REPLACE SQL SECURITY INVOKER VIEW `v_raw_day` AS
SELECT
  `employee_id`,
  `work_date`,
  MAX(CASE WHEN `direction` = 'IN'  THEN TIME(`punched_at`) END) AS `raw_in`,
  MAX(CASE WHEN `direction` = 'OUT' THEN TIME(`punched_at`) END) AS `raw_out`
FROM `punch`
GROUP BY `employee_id`, `work_date`;

CREATE OR REPLACE SQL SECURITY INVOKER VIEW `v_approved_day` AS
SELECT
  `employee_id`,
  `work_date`,
  MAX(CASE WHEN `kind` = 'LEAVE' THEN 1 ELSE 0 END) AS `is_leave`,
  MAX(CASE WHEN `kind` = 'FIX_IN'  THEN `proposed_time` END) AS `fix_in`,
  MAX(CASE WHEN `kind` = 'FIX_OUT' THEN `proposed_time` END) AS `fix_out`,
  MAX(CASE WHEN `kind` = 'LEAVE'   THEN `id` END) AS `leave_request_id`,
  MAX(CASE WHEN `kind` = 'FIX_IN'  THEN `id` END) AS `in_request_id`,
  MAX(CASE WHEN `kind` = 'FIX_OUT' THEN `id` END) AS `out_request_id`,
  MAX(CASE WHEN `kind` = 'LEAVE'   THEN `leave_type` END) AS `leave_type`
FROM `attendance_request`
WHERE `status` = 'APPROVED'
GROUP BY `employee_id`, `work_date`;
