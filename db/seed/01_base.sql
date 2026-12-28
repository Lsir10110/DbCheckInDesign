-- seed/01_base.sql — 基础数据：初始管理员账号（仅空库初始化时执行一次）
-- 运行身份：att_admin
-- 运行方式：mysql ... attendance < db/seed/01_base.sql
--
-- 登录账号：admin / Admin@12345
-- 口令仅以 libsodium Argon2id 编码串存储（m=65536,t=2,p=1），不保存明文。
-- 该口令为虚构演示账号，部署前由管理员通过正式流程更换。

SET NAMES utf8mb4;
SET time_zone = '+08:00';

INSERT INTO `account` (`id`, `username`, `password_hash`, `role`, `employee_id`, `enabled`)
VALUES (
  1,
  'admin',
  '$argon2id$v=19$m=65536,t=2,p=1$bZAvy5wzMRP80I6LYfOhTw$nCzQEvce84ywRtUDnyod/I/rhbJPp0uduBprxc6y1Zc',
  'ADMIN',
  NULL,
  1
);
