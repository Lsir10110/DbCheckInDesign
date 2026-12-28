-- 00_database.sql — 建库与两个分离的数据库账号
-- 运行身份：MySQL 管理员（如 root / 有 CREATE USER 与 GRANT 权限的账号）
-- 运行方式：mysql --default-character-set=utf8mb4 < db/00_database.sql
--
-- 账号职责（docs/03 §4）：
--   att_admin — 结构与初始化账号，仅在迁移/初始化时使用，拥有 attendance.* 全部权限
--   att_app   — 应用运行账号，无建删表权限、无 DELETE 权限；权限在 03_grants.sql 中授予
--
-- 下列口令仅为本地演示默认值，正式/共享部署前必须修改（或用环境变量驱动的部署脚本替换）。
-- 业务登录口令不在此处：它们以 Argon2id 编码存于 account 表，见 seed/01_base.sql。

SET NAMES utf8mb4;

CREATE DATABASE IF NOT EXISTS `attendance`
  DEFAULT CHARACTER SET utf8mb4
  DEFAULT COLLATE utf8mb4_0900_ai_ci;

CREATE USER IF NOT EXISTS 'att_admin'@'localhost' IDENTIFIED BY 'AttendanceAdmin_2026!';
CREATE USER IF NOT EXISTS 'att_admin'@'127.0.0.1' IDENTIFIED BY 'AttendanceAdmin_2026!';
CREATE USER IF NOT EXISTS 'att_app'@'localhost' IDENTIFIED BY 'AttendanceApp_2026!';
CREATE USER IF NOT EXISTS 'att_app'@'127.0.0.1' IDENTIFIED BY 'AttendanceApp_2026!';

GRANT ALL PRIVILEGES ON `attendance`.* TO 'att_admin'@'localhost';
GRANT ALL PRIVILEGES ON `attendance`.* TO 'att_admin'@'127.0.0.1';
