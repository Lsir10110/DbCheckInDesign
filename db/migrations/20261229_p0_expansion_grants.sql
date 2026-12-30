-- 20261229_p0_expansion_grants.sql — P0 扩展对 att_app 的增量授权（由 MySQL 管理员执行）
-- 运行身份：root 或其他有 GRANT OPTION 的管理账号（att_admin 默认没有 GRANT OPTION）
-- 运行方式（库名固定 attendance）：
--   mysql --default-character-set=utf8mb4 -u root -p attendance < db/migrations/20261229_p0_expansion_grants.sql
-- 说明：
--   * 与 db/03_grants.sql 中新表授权等价；两者任选其一执行，重复执行无副作用。
--   * 仅授予 overtime_request 的 SELECT/INSERT/UPDATE（业务表读取、提交、审批与撤回），
--     不授予 DELETE、不授予任何 DDL 权限。
--   * 若 00_database.sql 建过 att_app@localhost 与 att_app@127.0.0.1，两条都会生效；
--     只在其中一种连接方式下使用时可删去另一条。
--   * 授权后可用 db/migrations/20261229_p0_expansion.sql 末尾的校验段复核
--     （MIGRATION GRANT CHECKS: PASS）。

SET NAMES utf8mb4;

GRANT SELECT, INSERT, UPDATE ON `attendance`.`overtime_request` TO 'att_app'@'localhost';
GRANT SELECT, INSERT, UPDATE ON `attendance`.`overtime_request` TO 'att_app'@'127.0.0.1';

SELECT
  GRANTEE, TABLE_SCHEMA, TABLE_NAME, PRIVILEGE_TYPE
FROM information_schema.TABLE_PRIVILEGES
WHERE TABLE_SCHEMA = 'attendance'
  AND TABLE_NAME = 'overtime_request'
  AND GRANTEE LIKE '''att_app''@%'
ORDER BY GRANTEE, PRIVILEGE_TYPE;
