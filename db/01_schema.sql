-- 01_schema.sql — 业务表、约束与索引（七张表）
-- 运行身份：att_admin
-- 运行方式：mysql ... attendance < db/01_schema.sql
-- 目标：MySQL 8.0.16+（CHECK 生效），InnoDB，utf8mb4，严格模式。
--
-- 约定：
--   * 所有外键 ON DELETE RESTRICT / ON UPDATE RESTRICT，不级联删除业务历史。
--   * 状态/类型/方向/角色/工号/用户名/假种使用 utf8mb4_0900_bin（大小写敏感、NO PAD），
--     且 CHECK 限定为 ASCII 枚举/规范化值，尾随空格不会被 PAD SPACE 比较放过；
--     CHECK 显式判空，避免 UNKNOWN 放行。
--   * 工号统一大写、用户名统一小写、部门名去两端空格，数据库拒绝未规范化或空白值。
--   * 固定班次 09:00:00–18:00:00 是后端版本化业务常量，不建表（docs/03 §1）。
--   * 2026-12-29 P0 扩展（docs/03 §2）：account 两列、attendance_request 两列/CHECK/索引、
--     新表 overtime_request；已有库升级用 db/migrations/20261229_p0_expansion.sql。

SET NAMES utf8mb4;

-- 1. 部门：名称去两端空格后非空且唯一；允许暂时无人。
CREATE TABLE `department` (
  `id`   BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  `name` VARCHAR(64) NOT NULL,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_department_name` (`name`),
  CONSTRAINT `ck_department_name`
    CHECK (`name` = TRIM(`name`) AND CHAR_LENGTH(`name`) > 0)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

-- 2. 职工：工号大写规范化且唯一；姓名可重复但非空白；最后在职日为空或 >= 入职日。
CREATE TABLE `employee` (
  `id`             BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  `employee_no`    VARCHAR(20) CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_bin NOT NULL,
  `name`           VARCHAR(64) NOT NULL,
  `department_id`  BIGINT UNSIGNED NOT NULL,
  `hire_date`      DATE NOT NULL,
  `last_work_date` DATE NULL DEFAULT NULL,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_employee_no` (`employee_no`),
  KEY `idx_employee_department` (`department_id`, `id`),
  CONSTRAINT `fk_employee_department`
    FOREIGN KEY (`department_id`) REFERENCES `department` (`id`)
    ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT `ck_employee_no`
    CHECK (`employee_no` = UPPER(TRIM(`employee_no`)) AND CHAR_LENGTH(`employee_no`) > 0),
  CONSTRAINT `ck_employee_name`
    CHECK (CHAR_LENGTH(TRIM(`name`)) > 0),
  CONSTRAINT `ck_employee_last_work_date`
    CHECK (`last_work_date` IS NULL OR `last_work_date` >= `hire_date`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

-- 3. 账号：用户名小写规范化且唯一；管理账号不绑定职工，职工账号必须绑定且至多一个；
--    enabled 默认 1，仅允许 0/1；must_change_password/temp_password_used 默认 0，仅允许 0/1
--    （docs/03 §2“账号的密码状态”：临时密码与一次性消耗由业务事务维护，库只校验值域）。
CREATE TABLE `account` (
  `id`                   BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  `username`             VARCHAR(48) CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_bin NOT NULL,
  `password_hash`        VARCHAR(255) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  `role`                 VARCHAR(8) CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_bin NOT NULL,
  `employee_id`          BIGINT UNSIGNED NULL DEFAULT NULL,
  `enabled`              TINYINT UNSIGNED NOT NULL DEFAULT 1,
  `must_change_password` TINYINT UNSIGNED NOT NULL DEFAULT 0,
  `temp_password_used`   TINYINT UNSIGNED NOT NULL DEFAULT 0,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_account_username` (`username`),
  UNIQUE KEY `uq_account_employee` (`employee_id`),
  CONSTRAINT `fk_account_employee`
    FOREIGN KEY (`employee_id`) REFERENCES `employee` (`id`)
    ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT `ck_account_username`
    CHECK (`username` = LOWER(TRIM(`username`)) AND CHAR_LENGTH(`username`) > 0),
  CONSTRAINT `ck_account_password_hash`
    CHECK (CHAR_LENGTH(`password_hash`) > 0),
  CONSTRAINT `ck_account_role`
    CHECK (`role` IN ('ADMIN', 'EMPLOYEE')),
  CONSTRAINT `ck_account_role_binding`
    CHECK (
      (`role` = 'ADMIN' AND `employee_id` IS NULL)
      OR (`role` = 'EMPLOYEE' AND `employee_id` IS NOT NULL)
    ),
  CONSTRAINT `ck_account_enabled`
    CHECK (`enabled` IN (0, 1)),
  CONSTRAINT `ck_account_must_change_password`
    CHECK (`must_change_password` IN (0, 1)),
  CONSTRAINT `ck_account_temp_password_used`
    CHECK (`temp_password_used` IN (0, 1))
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

-- 4. 工作日历：每个自然日一行；is_workday 0/1；note 为空或去空格后非空。
--    “人工调整必须填写说明”“仅可调整明天及以后”“有活跃申请禁止改休息”由业务事务校验。
CREATE TABLE `work_calendar` (
  `work_date`  DATE NOT NULL,
  `is_workday` TINYINT UNSIGNED NOT NULL,
  `note`       VARCHAR(100) NULL DEFAULT NULL,
  PRIMARY KEY (`work_date`),
  CONSTRAINT `ck_calendar_is_workday`
    CHECK (`is_workday` IN (0, 1)),
  CONSTRAINT `ck_calendar_note`
    CHECK (`note` IS NULL OR CHAR_LENGTH(TRIM(`note`)) > 0)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

-- 5. 原始打卡：每人每天每方向最多一条（唯一键兜底并发重复）；
--    日期必须等于打卡时间的日期部分；必须已有日历行（外键）。
CREATE TABLE `punch` (
  `id`          BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  `employee_id` BIGINT UNSIGNED NOT NULL,
  `work_date`   DATE NOT NULL,
  `direction`   VARCHAR(3) CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_bin NOT NULL,
  `punched_at`  DATETIME(0) NOT NULL,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_punch_employee_date_direction` (`employee_id`, `work_date`, `direction`),
  KEY `idx_punch_date_employee` (`work_date`, `employee_id`),
  CONSTRAINT `fk_punch_employee`
    FOREIGN KEY (`employee_id`) REFERENCES `employee` (`id`)
    ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT `fk_punch_work_calendar`
    FOREIGN KEY (`work_date`) REFERENCES `work_calendar` (`work_date`)
    ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT `ck_punch_direction`
    CHECK (`direction` IN ('IN', 'OUT')),
  CONSTRAINT `ck_punch_date_matches_time`
    CHECK (`work_date` = DATE(`punched_at`))
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

-- 6. 申请：待审/已批占住 active_kind，唯一键拦住重复有效申请；
--    终态不占位，故可按当前规则重提。假与补卡互斥、处理人角色、跨行时间次序由事务校验。
--    多日假按日一行，同一张假共用 group_id（= 组内最小 id）；单日假 group_id=id；补卡为 NULL。
--    group_id 故意不设非空 CHECK：首行插入拿到自增 id 后再回填，组完整性由 T4 事务保证。
CREATE TABLE `attendance_request` (
  `id`            BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  `employee_id`   BIGINT UNSIGNED NOT NULL,
  `work_date`     DATE NOT NULL,
  `kind`          VARCHAR(8) CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_bin NOT NULL,
  `proposed_time` TIME(0) NULL DEFAULT NULL,
  `reason`        VARCHAR(300) NOT NULL,
  `status`        VARCHAR(10) CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_bin NOT NULL DEFAULT 'PENDING',
  `submitted_at`  DATETIME(0) NOT NULL,
  `handled_by`    BIGINT UNSIGNED NULL DEFAULT NULL,
  `handled_at`    DATETIME(0) NULL DEFAULT NULL,
  `comment`       VARCHAR(300) NULL DEFAULT NULL,
  `active_kind`   VARCHAR(8) CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_bin
    GENERATED ALWAYS AS (
      CASE WHEN `status` IN ('PENDING', 'APPROVED') THEN `kind` ELSE NULL END
    ) STORED,
  `leave_type`    VARCHAR(8) CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_bin NULL DEFAULT NULL,
  `group_id`      BIGINT UNSIGNED NULL DEFAULT NULL,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_request_active` (`employee_id`, `work_date`, `active_kind`),
  KEY `idx_request_date_employee_status` (`work_date`, `employee_id`, `status`),
  KEY `idx_request_status_submitted` (`status`, `submitted_at`, `id`),
  KEY `idx_request_employee_submitted` (`employee_id`, `submitted_at`, `id`),
  KEY `idx_request_group` (`group_id`),
  CONSTRAINT `fk_request_employee`
    FOREIGN KEY (`employee_id`) REFERENCES `employee` (`id`)
    ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT `fk_request_work_calendar`
    FOREIGN KEY (`work_date`) REFERENCES `work_calendar` (`work_date`)
    ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT `fk_request_handled_by`
    FOREIGN KEY (`handled_by`) REFERENCES `account` (`id`)
    ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT `ck_request_kind`
    CHECK (`kind` IN ('LEAVE', 'FIX_IN', 'FIX_OUT')),
  CONSTRAINT `ck_request_kind_time`
    CHECK (
      (`kind` = 'LEAVE' AND `proposed_time` IS NULL)
      OR (
        `kind` IN ('FIX_IN', 'FIX_OUT')
        AND `proposed_time` IS NOT NULL
        AND `proposed_time` >= CAST('00:00:00' AS TIME)
        AND `proposed_time` <= CAST('23:59:59' AS TIME)
      )
    ),
  CONSTRAINT `ck_request_leave_type`
    CHECK (
      (`kind` = 'LEAVE' AND `leave_type` IS NOT NULL
        AND `leave_type` IN ('PERSONAL', 'SICK', 'ANNUAL'))
      OR (`kind` IN ('FIX_IN', 'FIX_OUT') AND `leave_type` IS NULL)
    ),
  CONSTRAINT `ck_request_reason`
    CHECK (CHAR_LENGTH(TRIM(`reason`)) > 0),
  CONSTRAINT `ck_request_status`
    CHECK (`status` IN ('PENDING', 'APPROVED', 'REJECTED', 'CANCELLED')),
  CONSTRAINT `ck_request_handling`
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

-- 7. 加班申请：独立于 attendance_request（两类历史互不覆盖，docs/03 §2）。
--    每人每天最多一条待审/已批加班（active_date 生成列 + 唯一键）；驳回/撤回不占位，可重提。
--    工作日/开始≥18:00/不晚于今天/在职等资格由 T7 事务校验，库只保证时间区间与状态一致性；
--    加班时长与核定状态由后端读有效卡与批准时段派生，不落库。
CREATE TABLE `overtime_request` (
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
