-- 20261229_p0_expansion.sql — P0 扩展数据层一次性升级（旧库 → docs/03 2026-12-29 结构）
-- 运行身份：att_admin（拥有 attendance.* 的数据定义与数据权限；对 att_app 的授权见第 7 步说明）
-- 运行方式（在已有业务数据的 attendance 库上；不要 --reset，不要 DROP DATABASE）：
--   MYSQL_PWD='AttendanceAdmin_2026!' mysql --default-character-set=utf8mb4 \
--     -h127.0.0.1 -P3308 -uatt_admin -D attendance < db/migrations/20261229_p0_expansion.sql
-- 前置：
--   * 目标库为 2026-12-29 之前的旧结构（六张表、v_approved_day 八列），由 00_database/01_schema/
--     02_views/03_grants 初始化并有业务数据；MySQL 8.0.16+（CHECK 生效）。
--   * 先备份：mysqldump --single-transaction --routines --triggers attendance > backup.sql；
--     并在维护窗口停写（DDL 隐式提交，不能与业务写入并发执行）。
--   * 当前账号对 attendance.* 有 ALTER/CREATE/UPDATE/SELECT 权限；若要同时补 att_app 授权，
--     还需要 GRANT OPTION（att_admin 默认没有，此时第 7 步自动跳过并提示）。
-- 升级步骤（全部幂等，可重复执行；--reset 禁止用于已有数据）：
--   1. account 增加 must_change_password/temp_password_used 两列（可空→NOT NULL DEFAULT 0，原地添加）；
--   2. attendance_request 增加 leave_type/group_id 两个可空列；
--   3. 事务内回填历史数据：LEAVE 行 leave_type='PERSONAL'、group_id=id（FIX 行保持 NULL）；
--   4. 补 CHECK（account 两列、attendance_request.leave_type）与索引 idx_request_group；
--   5. 新建 overtime_request（含生成列 active_date、唯一键、CHECK、外键）；
--   6. 重建视图 v_approved_day（追加第 9 列 leave_type）；v_raw_day 不变；
--   7. 若当前账号有 GRANT OPTION，为 att_app 增加 overtime_request 的 SELECT/INSERT/UPDATE
--      （不授予 DELETE）；否则跳过。跳过时由 MySQL 管理员执行
--      db/migrations/20261229_p0_expansion_grants.sql（或重跑 db/03_grants.sql，二者等同且幂等）。
--   8. 只读校验表 migration_checks 输出每项 PASS/FAIL 与汇总。
-- 失败说明：
--   * 任一 DDL 失败时 mysql 客户端以非零码终止，之前已执行的步骤已提交（MySQL DDL 自动提交）。
--     修正原因后直接重跑本脚本：所有步骤均先查 information_schema 再执行，已完成的步骤为 no-op。
--   * 若第 3 步回填被中断（事务未提交则整体回滚；已提交则部分行已填），重跑会补齐剩余 NULL。
--   * 校验表 required=1 的项出现 FAIL 即视为迁移未完成：按 label 检查对应列/约束/索引/回填，
--     core 汇总必须为 PASS；scope=grant 的项在授权完成前可以为 FAIL/PENDING，由管理员补授权后重跑校验。
--   * 严禁对已有数据的库执行 init.sh --reset 或 DROP DATABASE 来“重来”，那会丢失业务历史。
--
-- 回滚说明（仅限尚未写入新业务数据的维护窗口）：
--   本脚本不做自动回滚；如需退回旧结构，按相反顺序 DROP TABLE overtime_request、DROP INDEX
--   idx_request_group、DROP CHECK ck_request_leave_type/ck_account_must_change_password/
--   ck_account_temp_password_used、DROP COLUMN leave_type/group_id/must_change_password/
--   temp_password_used，再用旧 02_views.sql 重建 v_approved_day（有备份时优先用备份恢复）。

SET NAMES utf8mb4;

SELECT '== 1. account 新增列 ==' AS step;

SET @sql = (
  SELECT IF(COUNT(*) = 0,
    'ALTER TABLE `account` ADD COLUMN `must_change_password` TINYINT UNSIGNED NOT NULL DEFAULT 0 AFTER `enabled`',
    'DO 0')
  FROM information_schema.COLUMNS
  WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'account' AND COLUMN_NAME = 'must_change_password'
);
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @sql = (
  SELECT IF(COUNT(*) = 0,
    'ALTER TABLE `account` ADD COLUMN `temp_password_used` TINYINT UNSIGNED NOT NULL DEFAULT 0 AFTER `must_change_password`',
    'DO 0')
  FROM information_schema.COLUMNS
  WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'account' AND COLUMN_NAME = 'temp_password_used'
);
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SELECT '== 2. attendance_request 新增可空列 ==' AS step;

SET @sql = (
  SELECT IF(COUNT(*) = 0,
    'ALTER TABLE `attendance_request` ADD COLUMN `leave_type` VARCHAR(8) CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_bin NULL DEFAULT NULL AFTER `active_kind`',
    'DO 0')
  FROM information_schema.COLUMNS
  WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'attendance_request' AND COLUMN_NAME = 'leave_type'
);
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @sql = (
  SELECT IF(COUNT(*) = 0,
    'ALTER TABLE `attendance_request` ADD COLUMN `group_id` BIGINT UNSIGNED NULL DEFAULT NULL AFTER `leave_type`',
    'DO 0')
  FROM information_schema.COLUMNS
  WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'attendance_request' AND COLUMN_NAME = 'group_id'
);
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SELECT '== 3. 回填历史 LEAVE（leave_type=PERSONAL、group_id=id；FIX 保持 NULL） ==' AS step;

START TRANSACTION;
UPDATE `attendance_request`
   SET `leave_type` = 'PERSONAL'
 WHERE `kind` = 'LEAVE' AND `leave_type` IS NULL;
UPDATE `attendance_request`
   SET `group_id` = `id`
 WHERE `kind` = 'LEAVE' AND `group_id` IS NULL;
COMMIT;

SELECT '== 4. 补 CHECK 与索引 ==' AS step;

SET @sql = (
  SELECT IF(COUNT(*) = 0,
    'ALTER TABLE `account` ADD CONSTRAINT `ck_account_must_change_password` CHECK (`must_change_password` IN (0, 1))',
    'DO 0')
  FROM information_schema.TABLE_CONSTRAINTS
  WHERE CONSTRAINT_SCHEMA = DATABASE() AND TABLE_NAME = 'account'
    AND CONSTRAINT_NAME = 'ck_account_must_change_password'
);
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @sql = (
  SELECT IF(COUNT(*) = 0,
    'ALTER TABLE `account` ADD CONSTRAINT `ck_account_temp_password_used` CHECK (`temp_password_used` IN (0, 1))',
    'DO 0')
  FROM information_schema.TABLE_CONSTRAINTS
  WHERE CONSTRAINT_SCHEMA = DATABASE() AND TABLE_NAME = 'account'
    AND CONSTRAINT_NAME = 'ck_account_temp_password_used'
);
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @sql = (
  SELECT IF(COUNT(*) = 0,
    'ALTER TABLE `attendance_request` ADD CONSTRAINT `ck_request_leave_type` CHECK ((`kind` = ''LEAVE'' AND `leave_type` IS NOT NULL AND `leave_type` IN (''PERSONAL'', ''SICK'', ''ANNUAL'')) OR (`kind` IN (''FIX_IN'', ''FIX_OUT'') AND `leave_type` IS NULL))',
    'DO 0')
  FROM information_schema.TABLE_CONSTRAINTS
  WHERE CONSTRAINT_SCHEMA = DATABASE() AND TABLE_NAME = 'attendance_request'
    AND CONSTRAINT_NAME = 'ck_request_leave_type'
);
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @sql = (
  SELECT IF(COUNT(*) = 0,
    'ALTER TABLE `attendance_request` ADD INDEX `idx_request_group` (`group_id`)',
    'DO 0')
  FROM information_schema.STATISTICS
  WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'attendance_request' AND INDEX_NAME = 'idx_request_group'
);
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SELECT '== 5. 新建 overtime_request ==' AS step;

CREATE TABLE IF NOT EXISTS `overtime_request` (
  `id`           BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  `employee_id`  BIGINT UNSIGNED NOT NULL,
  `work_date`    DATE NOT NULL,
  `start_time`   TIME(0) NOT NULL,
  `end_time`     TIME(0) NOT NULL,
  `reason`       VARCHAR(300) NOT NULL,
  `status`       VARCHAR(10) CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_bin NOT NULL DEFAULT 'PENDING',
  `submitted_at` DATETIME(0) NOT NULL,
  `handled_by`   BIGINT UNSIGNED NULL DEFAULT NULL,
  `handled_at`   DATETIME(0) NULL DEFAULT NULL,
  `comment`      VARCHAR(300) NULL DEFAULT NULL,
  `active_date`  DATE GENERATED ALWAYS AS (
    CASE WHEN `status` IN ('PENDING', 'APPROVED') THEN `work_date` ELSE NULL END
  ) STORED,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_overtime_active` (`employee_id`, `active_date`),
  KEY `idx_overtime_employee_date` (`employee_id`, `work_date`),
  KEY `idx_overtime_date_employee` (`work_date`, `employee_id`),
  KEY `idx_overtime_status_submitted` (`status`, `submitted_at`, `id`),
  CONSTRAINT `fk_overtime_employee`
    FOREIGN KEY (`employee_id`) REFERENCES `employee` (`id`)
    ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT `fk_overtime_work_calendar`
    FOREIGN KEY (`work_date`) REFERENCES `work_calendar` (`work_date`)
    ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT `fk_overtime_handled_by`
    FOREIGN KEY (`handled_by`) REFERENCES `account` (`id`)
    ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT `ck_overtime_time_range`
    CHECK (
      `start_time` >= CAST('00:00:00' AS TIME)
      AND `start_time` < `end_time`
      AND `end_time` <= CAST('23:59:59' AS TIME)
    ),
  CONSTRAINT `ck_overtime_reason`
    CHECK (CHAR_LENGTH(TRIM(`reason`)) > 0),
  CONSTRAINT `ck_overtime_status`
    CHECK (`status` IN ('PENDING', 'APPROVED', 'REJECTED', 'CANCELLED')),
  CONSTRAINT `ck_overtime_handling`
    CHECK (
      (
        `status` = 'PENDING'
        AND `handled_by` IS NULL
        AND `handled_at` IS NULL
        AND `comment` IS NULL
      )
      OR (
        `status` IN ('APPROVED', 'REJECTED', 'CANCELLED')
        AND `handled_by` IS NOT NULL
        AND `handled_at` IS NOT NULL
        AND `handled_at` >= `submitted_at`
        AND (
          `status` <> 'REJECTED'
          OR (`comment` IS NOT NULL AND CHAR_LENGTH(TRIM(`comment`)) > 0)
        )
      )
    )
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

SELECT '== 6. 重建视图 v_approved_day（追加 leave_type） ==' AS step;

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

SELECT '== 7. att_app 授权（管理账号可见 att_app 授权时执行，否则跳过） ==' AS step;

SELECT COUNT(*) INTO @app_visible
FROM (
  SELECT 1 FROM information_schema.USER_PRIVILEGES
   WHERE GRANTEE LIKE '''att_app''@%'
  UNION ALL
  SELECT 1 FROM information_schema.SCHEMA_PRIVILEGES
   WHERE GRANTEE LIKE '''att_app''@%' AND TABLE_SCHEMA = DATABASE()
  UNION ALL
  SELECT 1 FROM information_schema.TABLE_PRIVILEGES
   WHERE GRANTEE LIKE '''att_app''@%' AND TABLE_SCHEMA = DATABASE()
) a;

-- 说明：information_schema.USER_PRIVILEGES/SCHEMA_PRIVILEGES 不列 GRANT OPTION 行
-- （SHOW GRANTS 里的 WITH GRANT OPTION 不会出现在这两个视图中），因此这里用
-- “当前账号能否看见 att_app 的授权行”判断是否为管理账号：能看见才执行 GRANT。
-- att_admin（无 GRANT OPTION）看不到他人授权，会跳过并提示改由管理员运行授权脚本。
SET @sql = IF(@app_visible > 0,
  CONCAT('GRANT SELECT, INSERT, UPDATE ON `', REPLACE(DATABASE(), '`', '``'), '`.`overtime_request` TO ''att_app''@''localhost'''),
  'DO 0');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @sql = IF(@app_visible > 0,
  CONCAT('GRANT SELECT, INSERT, UPDATE ON `', REPLACE(DATABASE(), '`', '``'), '`.`overtime_request` TO ''att_app''@''127.0.0.1'''),
  'DO 0');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SELECT IF(@app_visible > 0,
  'GRANT STEP: executed for att_app@localhost and att_app@127.0.0.1 (SELECT, INSERT, UPDATE on overtime_request; no DELETE)',
  'GRANT STEP: SKIPPED — att_app grants are not visible to this account (no GRANT OPTION); run db/migrations/20261229_p0_expansion_grants.sql as MySQL admin (or re-run db/03_grants.sql)'
) AS `grant_step`;

SELECT '== 8. 校验 ==' AS step;

DROP TEMPORARY TABLE IF EXISTS `migration_checks`;
CREATE TEMPORARY TABLE `migration_checks` (
  `seq`      INT NOT NULL AUTO_INCREMENT,
  `label`    VARCHAR(120) NOT NULL,
  `expected` VARCHAR(120) NOT NULL,
  `actual`   VARCHAR(120) NOT NULL,
  `required` TINYINT NOT NULL DEFAULT 1,
  PRIMARY KEY (`seq`)
) DEFAULT CHARSET=utf8mb4;

INSERT INTO `migration_checks` (`label`, `expected`, `actual`, `required`) VALUES
  ('schema: base tables', '7',
    (SELECT CAST(COUNT(*) AS CHAR) FROM information_schema.TABLES
      WHERE TABLE_SCHEMA = DATABASE() AND TABLE_TYPE = 'BASE TABLE'), 1),
  ('schema: views', '2',
    (SELECT CAST(COUNT(*) AS CHAR) FROM information_schema.VIEWS
      WHERE TABLE_SCHEMA = DATABASE()), 1),
  ('account: must_change_password column', '1',
    (SELECT CAST(COUNT(*) AS CHAR) FROM information_schema.COLUMNS
      WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'account'
        AND COLUMN_NAME = 'must_change_password' AND IS_NULLABLE = 'NO' AND COLUMN_DEFAULT = '0'), 1),
  ('account: temp_password_used column', '1',
    (SELECT CAST(COUNT(*) AS CHAR) FROM information_schema.COLUMNS
      WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'account'
        AND COLUMN_NAME = 'temp_password_used' AND IS_NULLABLE = 'NO' AND COLUMN_DEFAULT = '0'), 1),
  ('account: flag CHECK constraints', '2',
    (SELECT CAST(COUNT(*) AS CHAR) FROM information_schema.TABLE_CONSTRAINTS
      WHERE CONSTRAINT_SCHEMA = DATABASE() AND TABLE_NAME = 'account' AND CONSTRAINT_TYPE = 'CHECK'
        AND CONSTRAINT_NAME IN ('ck_account_must_change_password', 'ck_account_temp_password_used')), 1),
  ('account: flag values only 0/1', '0',
    (SELECT CAST(COUNT(*) AS CHAR) FROM account
      WHERE must_change_password NOT IN (0, 1) OR temp_password_used NOT IN (0, 1)), 1),
  ('attendance_request: leave_type/group_id columns', '2',
    (SELECT CAST(COUNT(*) AS CHAR) FROM information_schema.COLUMNS
      WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'attendance_request'
        AND COLUMN_NAME IN ('leave_type', 'group_id') AND IS_NULLABLE = 'YES'), 1),
  ('attendance_request: ck_request_leave_type', '1',
    (SELECT CAST(COUNT(*) AS CHAR) FROM information_schema.TABLE_CONSTRAINTS
      WHERE CONSTRAINT_SCHEMA = DATABASE() AND TABLE_NAME = 'attendance_request'
        AND CONSTRAINT_TYPE = 'CHECK' AND CONSTRAINT_NAME = 'ck_request_leave_type'), 1),
  ('attendance_request: idx_request_group', '1',
    (SELECT CAST(COUNT(*) AS CHAR) FROM information_schema.STATISTICS
      WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'attendance_request'
        AND INDEX_NAME = 'idx_request_group' AND SEQ_IN_INDEX = 1 AND COLUMN_NAME = 'group_id'), 1),
  ('backfill: LEAVE leave_type not NULL', '0',
    (SELECT CAST(COUNT(*) AS CHAR) FROM attendance_request
      WHERE kind = 'LEAVE' AND leave_type IS NULL), 1),
  ('backfill: LEAVE group_id not NULL', '0',
    (SELECT CAST(COUNT(*) AS CHAR) FROM attendance_request
      WHERE kind = 'LEAVE' AND group_id IS NULL), 1),
  ('backfill: LEAVE leave_type in PERSONAL/SICK/ANNUAL', '0',
    (SELECT CAST(COUNT(*) AS CHAR) FROM attendance_request
      WHERE kind = 'LEAVE' AND leave_type NOT IN ('PERSONAL', 'SICK', 'ANNUAL')), 1),
  ('backfill: FIX leave_type/group_id stay NULL', '0',
    (SELECT CAST(COUNT(*) AS CHAR) FROM attendance_request
      WHERE kind IN ('FIX_IN', 'FIX_OUT')
        AND (leave_type IS NOT NULL OR group_id IS NOT NULL)), 1),
  ('overtime_request: table', '1',
    (SELECT CAST(COUNT(*) AS CHAR) FROM information_schema.TABLES
      WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'overtime_request' AND TABLE_TYPE = 'BASE TABLE'), 1),
  ('overtime_request: 12 columns', '12',
    (SELECT CAST(COUNT(*) AS CHAR) FROM information_schema.COLUMNS
      WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'overtime_request'), 1),
  ('overtime_request: active_date generated STORED', '1',
    (SELECT CAST(COUNT(*) AS CHAR) FROM information_schema.COLUMNS
      WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'overtime_request'
        AND COLUMN_NAME = 'active_date' AND EXTRA LIKE '%GENERATED%' AND EXTRA LIKE '%STORED%'), 1),
  ('overtime_request: CHECK constraints', '4',
    (SELECT CAST(COUNT(*) AS CHAR) FROM information_schema.TABLE_CONSTRAINTS
      WHERE CONSTRAINT_SCHEMA = DATABASE() AND TABLE_NAME = 'overtime_request' AND CONSTRAINT_TYPE = 'CHECK'
        AND CONSTRAINT_NAME IN ('ck_overtime_time_range', 'ck_overtime_reason',
                                'ck_overtime_status', 'ck_overtime_handling')), 1),
  ('overtime_request: named indexes', '4',
    (SELECT CAST(COUNT(DISTINCT INDEX_NAME) AS CHAR) FROM information_schema.STATISTICS
      WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'overtime_request'
        AND INDEX_NAME IN ('uq_overtime_active', 'idx_overtime_employee_date',
                           'idx_overtime_date_employee', 'idx_overtime_status_submitted')), 1),
  ('overtime_request: unique key columns', 'employee_id,active_date',
    (SELECT GROUP_CONCAT(COLUMN_NAME ORDER BY SEQ_IN_INDEX)
       FROM information_schema.STATISTICS
      WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'overtime_request'
        AND INDEX_NAME = 'uq_overtime_active' AND NON_UNIQUE = 0), 1),
  ('overtime_request: foreign keys', '3',
    (SELECT CAST(COUNT(*) AS CHAR) FROM information_schema.TABLE_CONSTRAINTS
      WHERE CONSTRAINT_SCHEMA = DATABASE() AND TABLE_NAME = 'overtime_request' AND CONSTRAINT_TYPE = 'FOREIGN KEY'
        AND CONSTRAINT_NAME IN ('fk_overtime_employee', 'fk_overtime_work_calendar', 'fk_overtime_handled_by')), 1),
  ('view v_approved_day: 9 columns incl. leave_type', '9|1',
    (SELECT CONCAT_WS('|', CAST(COUNT(*) AS CHAR),
            CAST(SUM(COLUMN_NAME = 'leave_type') AS CHAR))
       FROM information_schema.COLUMNS
      WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'v_approved_day'), 1),
  ('view v_raw_day: 4 columns unchanged', '4',
    (SELECT CAST(COUNT(*) AS CHAR) FROM information_schema.COLUMNS
      WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'v_raw_day'), 1);

-- 运行账号权限校验只在“当前账号能看到 att_app 的表级授权”时执行（MySQL 的
-- information_schema.TABLE_PRIVILEGES 对无 GRANT OPTION 的账号不显示他人授权）。
-- 因此 att_admin 执行时这些行不出现、汇总显示 SKIPPED；权威校验见 db/tests/check_grants.sh。
SET @visible_app_grants := (
  SELECT COUNT(*) FROM information_schema.TABLE_PRIVILEGES
   WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'overtime_request'
     AND GRANTEE LIKE '''att_app''@%'
);

INSERT INTO `migration_checks` (`label`, `expected`, `actual`, `required`)
SELECT t.`label`, t.`expected`, t.`actual`, 0
FROM (
  SELECT 1 AS `ord`,
         'att_app: SELECT/INSERT/UPDATE on overtime_request' AS `label`,
         '3' AS `expected`,
         (SELECT CAST(COUNT(DISTINCT `PRIVILEGE_TYPE`) AS CHAR)
            FROM information_schema.TABLE_PRIVILEGES
           WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'overtime_request'
             AND GRANTEE LIKE '''att_app''@%'
             AND `PRIVILEGE_TYPE` IN ('SELECT', 'INSERT', 'UPDATE')) AS `actual`
  UNION ALL
  SELECT 2,
         'att_app: no DELETE on overtime_request',
         '0',
         (SELECT CAST(COUNT(*) AS CHAR)
            FROM information_schema.TABLE_PRIVILEGES
           WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'overtime_request'
             AND GRANTEE LIKE '''att_app''@%' AND `PRIVILEGE_TYPE` = 'DELETE')
) t
WHERE @visible_app_grants > 0
ORDER BY t.`ord`;

SELECT `seq`, `label`, `expected`, `actual`,
       IF(`expected` = `actual`, 'PASS', 'FAIL') AS `result`,
       IF(`required` = 1, 'required', 'grant') AS `scope`
FROM `migration_checks`
ORDER BY `seq`;

SELECT CONCAT(
  'MIGRATION CORE CHECKS: ',
  IF(SUM(`required` = 1 AND `expected` = `actual`) = SUM(`required` = 1),
     'PASS', 'FAIL'),
  ' (', SUM(`required` = 1 AND `expected` = `actual`), '/', SUM(`required` = 1), ')'
) AS `summary`
FROM `migration_checks`;

SELECT IF(@visible_app_grants = 0,
  'MIGRATION GRANT CHECKS: SKIPPED (att_app privileges not visible to this account; run db/tests/check_grants.sh as att_app, or rerun as MySQL admin)',
  CONCAT('MIGRATION GRANT CHECKS: ',
    IF(SUM(`required` = 0 AND `expected` <> `actual`) = 0, 'PASS', 'FAIL'),
    ' (', SUM(`required` = 0 AND `expected` = `actual`), '/', SUM(`required` = 0), ')')
) AS `grant_summary`
FROM `migration_checks`;
