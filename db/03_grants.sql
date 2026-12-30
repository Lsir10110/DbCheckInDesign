-- 03_grants.sql — 为应用运行账号 att_app 授予最小权限（在 01_schema.sql、02_views.sql 之后运行）
-- 运行身份：MySQL 管理员（root 或具备 GRANT 的账号）
-- 运行方式：mysql --default-character-set=utf8mb4 < db/03_grants.sql
--
-- 权限原则（docs/03）：
--   * 无建删表/改表权限；无 DELETE（业务历史不物理删除）。
--   * punch 仅 SELECT、INSERT（原始事实不可改）。
--   * 其余业务表（含 2026-12-29 新增的 overtime_request）SELECT、INSERT、UPDATE；
--     两个视图 SELECT。overtime_request 同样不授予 DELETE。
--   * account / attendance_request 新增列随原表级权限自动覆盖，无需逐列授权。

SET NAMES utf8mb4;

-- localhost（Unix socket）与 127.0.0.1（TCP）分别授权，避免主机匹配差异。
GRANT SELECT, INSERT, UPDATE ON `attendance`.`department`         TO 'att_app'@'localhost';
GRANT SELECT, INSERT, UPDATE ON `attendance`.`employee`           TO 'att_app'@'localhost';
GRANT SELECT, INSERT, UPDATE ON `attendance`.`account`            TO 'att_app'@'localhost';
GRANT SELECT, INSERT, UPDATE ON `attendance`.`work_calendar`      TO 'att_app'@'localhost';
GRANT SELECT, INSERT          ON `attendance`.`punch`             TO 'att_app'@'localhost';
GRANT SELECT, INSERT, UPDATE ON `attendance`.`attendance_request` TO 'att_app'@'localhost';
GRANT SELECT, INSERT, UPDATE ON `attendance`.`overtime_request`   TO 'att_app'@'localhost';
GRANT SELECT                  ON `attendance`.`v_raw_day`         TO 'att_app'@'localhost';
GRANT SELECT                  ON `attendance`.`v_approved_day`    TO 'att_app'@'localhost';

GRANT SELECT, INSERT, UPDATE ON `attendance`.`department`         TO 'att_app'@'127.0.0.1';
GRANT SELECT, INSERT, UPDATE ON `attendance`.`employee`           TO 'att_app'@'127.0.0.1';
GRANT SELECT, INSERT, UPDATE ON `attendance`.`account`            TO 'att_app'@'127.0.0.1';
GRANT SELECT, INSERT, UPDATE ON `attendance`.`work_calendar`      TO 'att_app'@'127.0.0.1';
GRANT SELECT, INSERT          ON `attendance`.`punch`             TO 'att_app'@'127.0.0.1';
GRANT SELECT, INSERT, UPDATE ON `attendance`.`attendance_request` TO 'att_app'@'127.0.0.1';
GRANT SELECT, INSERT, UPDATE ON `attendance`.`overtime_request`   TO 'att_app'@'127.0.0.1';
GRANT SELECT                  ON `attendance`.`v_raw_day`         TO 'att_app'@'127.0.0.1';
GRANT SELECT                  ON `attendance`.`v_approved_day`    TO 'att_app'@'127.0.0.1';
