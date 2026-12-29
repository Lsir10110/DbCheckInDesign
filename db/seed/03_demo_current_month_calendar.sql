-- seed/03_demo_current_month_calendar.sql — 可选：补齐“当前自然月”的工作日历，供现场/联调打卡演示
-- 运行身份：att_admin
-- 运行方式：mysql ... attendance < db/seed/03_demo_current_month_calendar.sql
--
-- 说明：
--   * 基准月 2026-06 的样例在 seed/02_demo.sql；本文件只补当前自然月（北京时间）的日历，
--     使用 INSERT IGNORE 只补缺失日期、不覆盖已有人工调整，等价于一次“整月初始化”。
--   * 默认值按 docs/02 R1：内置节假日数据（data/holidays/YYYY.json）优先，未记录的日期按
--     周一至周五工作、周末休息；数据中没有的年份整年回退周末规则。自动初始化行 note 为 NULL。
--   * 下面的 `holidays` CTE 只列“与周末规则不同”的特殊日期（法定休假与调休补班），
--     内容逐条抄自 data/holidays/{2026,2027}.json；年度数据更新时须同步本文件。
--     文件缺失的年份不在列表中，自然回退周末规则。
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
  UNION ALL SELECT DATE('2027-01-01'), 0  -- 元旦
  UNION ALL SELECT DATE('2027-01-31'), 1  -- 春节
  UNION ALL SELECT DATE('2027-02-05'), 0  -- 春节
  UNION ALL SELECT DATE('2027-02-08'), 0  -- 春节
  UNION ALL SELECT DATE('2027-02-09'), 0  -- 春节
  UNION ALL SELECT DATE('2027-02-10'), 0  -- 春节
  UNION ALL SELECT DATE('2027-02-11'), 0  -- 春节
  UNION ALL SELECT DATE('2027-02-12'), 0  -- 春节
  UNION ALL SELECT DATE('2027-02-14'), 1  -- 春节
  UNION ALL SELECT DATE('2027-04-05'), 0  -- 清明节
  UNION ALL SELECT DATE('2027-05-03'), 0  -- 劳动节
  UNION ALL SELECT DATE('2027-05-04'), 0  -- 劳动节
  UNION ALL SELECT DATE('2027-05-05'), 0  -- 劳动节
  UNION ALL SELECT DATE('2027-05-08'), 1  -- 劳动节
  UNION ALL SELECT DATE('2027-06-09'), 0  -- 端午节
  UNION ALL SELECT DATE('2027-09-15'), 0  -- 中秋节
  UNION ALL SELECT DATE('2027-09-26'), 1  -- 国庆节
  UNION ALL SELECT DATE('2027-10-01'), 0  -- 国庆节
  UNION ALL SELECT DATE('2027-10-04'), 0  -- 国庆节
  UNION ALL SELECT DATE('2027-10-05'), 0  -- 国庆节
  UNION ALL SELECT DATE('2027-10-06'), 0  -- 国庆节
  UNION ALL SELECT DATE('2027-10-07'), 0  -- 国庆节
  UNION ALL SELECT DATE('2027-10-09'), 1  -- 国庆节
)
SELECT `days`.`d`,
       IFNULL(`holidays`.`is_workday`, IF(WEEKDAY(`days`.`d`) < 5, 1, 0)),
       NULL
FROM `days`
LEFT JOIN `holidays` ON `holidays`.`d` = `days`.`d`;
