-- seed/02_demo.sql — 独立演示/联调数据（docs/06 基准月 2026-06 + 1 名已离职停用职工）
-- 运行身份：att_admin
-- 运行方式：mysql ... attendance < db/seed/02_demo.sql
-- 前置：01_schema.sql、02_views.sql、seed/01_base.sql 已执行；仅装入空库/独立测试库。
--
-- 虚构登录账号（口令明文仅用于本地演示，与 backend/frontend 约定一致）：
--   admin / Admin@12345  （管理员，不绑定职工）
--   e01   / Emp@123456   （职工 E01 林青，运营部，2026-06-08 入职）
--   e02   / Emp@123456   （职工 E02 周宁，运营部，2026-06-08 入职）
--   e03   / Emp@123456   （职工 E03 陈雨，研发部，2026-06-15 入职）
--   e04   / Emp@123456   （职工 E04 赵岑，运营部，2025-11-03 入职，2026-05-31 最后在职，账号停用）
--
-- 基准月口径（docs/06 §1，测试时钟 2026-06-13 10:00:00）：
--   * 2026-06 整月按内置 2026 节假日数据初始化：共 30 行日历、21 个工作日；
--     6/19（周五）端午节休息，6/20–21 为周末，其余周一至周五工作（6/8–6/12 为第 2 个完整工作周）。
--     E03 6/15–6/30 在职区间内共 11 个工作日（6/19 不计）。
--   * E01 原始卡：6/8 09:00/18:00；6/9 09:05/17:50；6/10 08:55 上班、无下班。
--   * E01 申请：6/10 FIX_OUT 18:01 待审；6/11 LEAVE 已批准（PERSONAL 事假，单日假 group_id=id=2）。
--     （2026-12-29 P0：attendance_request 新增 leave_type/group_id；LEAVE 必填假种，FIX 两列为 NULL。）
--   * E02、E03 无卡无申请；E04 与 6 月无在职交集、不进入 6 月月报。
--   * 基准截止 2026-06-12 之前的工作日与节假日无关，故预期不变（待审/批准后）：
--     E01 W5 L1 N1→2 B1 M1→0 A1 D4 P2→3 50.00%→75.00%；E02 0.00%；
--     E03 零分母 null；全体 22.22%→33.33%。

SET NAMES utf8mb4;
SET time_zone = '+08:00';

-- 部门
INSERT INTO `department` (`id`, `name`) VALUES
  (1, '运营部'),
  (2, '研发部'),
  (3, '综合办公室');

-- 职工
INSERT INTO `employee` (`id`, `employee_no`, `name`, `department_id`, `hire_date`, `last_work_date`) VALUES
  (1, 'E01', '林青', 1, '2026-06-08', NULL),
  (2, 'E02', '周宁', 1, '2026-06-08', NULL),
  (3, 'E03', '陈雨', 2, '2026-06-15', NULL),
  (4, 'E04', '赵岑', 1, '2025-11-03', '2026-05-31');

-- 职工账号（id 1 为 seed/01_base.sql 的管理员；启用值 1/0）
INSERT INTO `account` (`id`, `username`, `password_hash`, `role`, `employee_id`, `enabled`) VALUES
  (2, 'e01', '$argon2id$v=19$m=65536,t=2,p=1$vqLSiNYCRrhpy/6pRdQUCQ$ge8+x7m03X6jCvFy+SkJK4poq7mabKDboF5Bk7E+dic', 'EMPLOYEE', 1, 1),
  (3, 'e02', '$argon2id$v=19$m=65536,t=2,p=1$W91epxvpVHyoJu1P54+AMw$khlMjuLuuGlCv+wfH/TLOuxOPYgYjFC9Ejn9KNtTYyA', 'EMPLOYEE', 2, 1),
  (4, 'e03', '$argon2id$v=19$m=65536,t=2,p=1$3tY0q45jhF6jxGTCUcEalg$qDucyDmO+Kc0XAztfsQ6InSu4u/u0SSZimB1oSTXJDM', 'EMPLOYEE', 3, 1),
  (5, 'e04', '$argon2id$v=19$m=65536,t=2,p=1$h3x3ougteGTSoc1en0TJ+A$Nq20IMnBUa6QP6JNc0bUh+JFg3y+ZRy026He0V4fnJg', 'EMPLOYEE', 4, 0);

-- 2026-06 整月日历：按内置节假日数据（docs/02 R1），6/19 端午休息；其余日期按周末规则。
-- 自动初始化行 note 一律为 NULL；共 21 个工作日。
INSERT INTO `work_calendar` (`work_date`, `is_workday`, `note`)
WITH RECURSIVE `days` AS (
  SELECT DATE('2026-06-01') AS `d`
  UNION ALL
  SELECT DATE_ADD(`d`, INTERVAL 1 DAY) FROM `days` WHERE `d` < DATE('2026-06-30')
)
SELECT `d`,
       IF(`d` = DATE('2026-06-19'), 0, IF(WEEKDAY(`d`) < 5, 1, 0)),
       NULL
FROM `days`;

-- E01 原始卡：6/8、6/9 双卡，6/10 仅上班卡
INSERT INTO `punch` (`id`, `employee_id`, `work_date`, `direction`, `punched_at`) VALUES
  (1, 1, '2026-06-08', 'IN',  '2026-06-08 09:00:00'),
  (2, 1, '2026-06-08', 'OUT', '2026-06-08 18:00:00'),
  (3, 1, '2026-06-09', 'IN',  '2026-06-09 09:05:00'),
  (4, 1, '2026-06-09', 'OUT', '2026-06-09 17:50:00'),
  (5, 1, '2026-06-10', 'IN',  '2026-06-10 08:55:00');

-- E01 申请：6/10 补下班卡待审；6/11 整日假已批准（处理人 admin = account.id 1）
-- 单日假 group_id = 自身 id；补卡 leave_type/group_id 为 NULL（docs/03 §2）。
INSERT INTO `attendance_request`
  (`id`, `employee_id`, `work_date`, `kind`, `proposed_time`, `reason`, `status`,
   `submitted_at`, `handled_by`, `handled_at`, `comment`, `leave_type`, `group_id`)
VALUES
  (1, 1, '2026-06-10', 'FIX_OUT', '18:01:00', '当天离开时忘记打下班卡，实际 18:01 离开公司。', 'PENDING',
   '2026-06-11 08:40:00', NULL, NULL, NULL, NULL, NULL),
  (2, 1, '2026-06-11', 'LEAVE', NULL, '家中事务，申请整日假。', 'APPROVED',
   '2026-06-09 16:10:00', 1, '2026-06-10 09:12:00', '已确认，准假。', 'PERSONAL', 2);
