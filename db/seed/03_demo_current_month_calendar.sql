-- seed/03_demo_current_month_calendar.sql — 可选：补齐“当前自然月”的工作日历，供现场/联调打卡演示
-- 运行身份：att_admin
-- 运行方式：mysql ... attendance < db/seed/03_demo_current_month_calendar.sql
--
-- 说明：
--   * 基准月 2026-06 的样例在 seed/02_demo.sql；本文件只补当前自然月（北京时间）的日历，
--     使用 INSERT IGNORE 只补缺失日期、不覆盖已有人工调整，等价于一次“整月初始化”。
--   * E01–E03 均无离职日，今天为其在职工作日时可直接用于现场打卡演示；
--     如当日为休息日，按规则应拒绝打卡（属于预期行为）。
--   * 可在任意日期重复执行，不会改动已存在的日历行。

SET NAMES utf8mb4;
SET time_zone = '+08:00';

INSERT IGNORE INTO `work_calendar` (`work_date`, `is_workday`, `note`)
WITH RECURSIVE `days` AS (
  SELECT DATE_FORMAT(CURDATE(), '%Y-%m-01') AS `d`
  UNION ALL
  SELECT DATE_ADD(`d`, INTERVAL 1 DAY)
  FROM `days`
  WHERE `d` < LAST_DAY(CURDATE())
)
SELECT `d`, IF(WEEKDAY(`d`) < 5, 1, 0), NULL FROM `days`;
