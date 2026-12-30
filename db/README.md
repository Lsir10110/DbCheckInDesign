# 数据库交付说明（db/）

MySQL **8.0.16+**（实测 8.0.46）、InnoDB、`utf8mb4`、严格模式；库名 **`attendance`**。
表、约束、索引、视图与事务边界对照 `docs/03-数据库设计.md`；演示数据对照 `docs/06-验收与答辩.md` 基准月。

## 1. 目录

| 路径 | 作用 | 运行身份 |
|---|---|---|
| `00_database.sql` | 建 `attendance` 库、创建 `att_admin` 与 `att_app` 两个分离账号 | MySQL 管理员 |
| `01_schema.sql` | 七张业务表：CHECK、唯一键、外键、生成列 `active_kind`/`active_date`、索引 | `att_admin` |
| `02_views.sql` | 只读视图 `v_raw_day`、`v_approved_day`（`SQL SECURITY INVOKER`；P0 起 `v_approved_day` 含 `leave_type`） | `att_admin` |
| `03_grants.sql` | 为 `att_app` 授最小权限（无 DDL、无 DELETE；`punch` 仅 SELECT/INSERT；P0 起含 `overtime_request` 的 SELECT/INSERT/UPDATE） | MySQL 管理员 |
| `migrations/20261229_p0_expansion.sql` | **已有库**一次性升级（P0 新列/回填/CHECK/索引/新表/视图/条件授权/自校验，幂等） | `att_admin`（授权步骤见 §2.5） |
| `migrations/20261229_p0_expansion_grants.sql` | **已有库**补授权：`att_app` 对 `overtime_request` 的 SELECT/INSERT/UPDATE | MySQL 管理员 |
| `seed/01_base.sql` | 基础数据：初始管理员账号（Argon2id） | `att_admin` |
| `seed/02_demo.sql` | 独立演示数据：2026-06 基准月（E01–E03）+ 已离职停用职工 E04 | `att_admin` |
| `seed/03_demo_current_month_calendar.sql` | 可选：按内置节假日规则补齐当前自然月日历（只补缺、不覆盖），供现场打卡 | `att_admin` |
| `seed/04_perf_100x12.sql` | A19 性能验证用：100 人 × 2026 全年，日历按 2026 节假日规则（248 个工作日；装入独立性能库） | `att_admin` |
| `seed/05_demo_2026_12.sql` | 可选：2026-12 仿真演示数据（当月打卡与申请，供真实时钟下的月历/月报演示） | `att_admin` |
| `init.sh` | 串起 00→01→02→03→seed/01；可加 `--demo`、`--reset` | 管理员 |
| `dev_instance.sh` | 本机无管理员凭据时，在 `/tmp` 启动独立 MySQL 实例（127.0.0.1:3307） | 当前 OS 用户 |
| `tests/` | 约束、种子、权限、写事务、迁移、执行计划与性能验证，见 §6；`tests/fixtures/pre_20261229/` 为迁移测试用的旧版脚本快照 | — |
| `PERF.md` | 100 人 × 12 个月规模下的实测耗时与 EXPLAIN 证据 | — |

## 2. 快速开始

### 2.1 系统 MySQL（有管理员凭据时）

```bash
# 空库初始化 + 基准月演示数据
MYSQL_ADMIN_SOCKET=/var/run/mysqld/mysqld.sock db/init.sh --demo
# 或者：MYSQL_HOST=127.0.0.1 MYSQL_PORT=3306 MYSQL_ADMIN_USER=root \
#       MYSQL_ADMIN_PASSWORD=... db/init.sh --demo

# 仅基础数据（不装演示数据）
MYSQL_ADMIN_SOCKET=/var/run/mysqld/mysqld.sock db/init.sh
```

`init.sh` 会先校验管理员连接；`--demo` 额外执行 `seed/02_demo.sql` 与 `seed/03_demo_current_month_calendar.sql`。

### 2.2 本机无管理员凭据时（当前开发环境采用的方式）

本机系统 MySQL 的 `root` 为 `auth_socket`、`sudo` 需口令，开发者没有共享管理员凭据，因此用独立实例联调：

```bash
bash db/dev_instance.sh init --reset --demo
# 等价于：start 独立 mysqld（127.0.0.1:3307，数据 /tmp/attendance-mysql）
#         + MYSQL_ADMIN_SOCKET=... MYSQL_PORT=3307 db/init.sh --reset --demo
```

- 实例地址：`127.0.0.1:3307`，socket `/tmp/attendance-mysql/run/mysqld.sock`。
- 独立实例的 `att_admin` / `att_app` 账号与口令和 §3 一致；`root` 仅本机 socket 免密（无口令）。
- `bash db/dev_instance.sh {start|stop|status}` 管理进程；数据在 `/tmp`，机器重启后需重新 `init --reset --demo`。
- 与系统 3306 实例互不影响；两种实例上运行的 SQL 脚本完全相同。
- 本轮 P0 数据库自测为避免占用共享 3307，另起 `/tmp/attendance-db-dev`（**3308**）；迁移全流程用 `tests/check_migration.sh` 自带的 `/tmp/attendance-migration-check`（3310）。命令里把 `MYSQL_PORT`/实例目录换成实际值即可。

### 2.3 重建与数据安全

- `--reset` 会 `DROP DATABASE attendance`（以及 `load_perf.sh` 会 `DROP DATABASE attendance_perf`），**只允许用于独立测试库**，执行前确认没有正在写入的联调会话。
- 演示数据使用固定主键（`department` 1–3、`employee` 1–4、`account` 1–5 等），只能装入空库；非空库会因主键/唯一键冲突报错。
- 正式/已有数据的环境升级**不得**用 `--reset`，应执行 `db/migrations/` 下的一次性升级脚本（P0 为 `20261229_p0_expansion.sql`，授权步骤与校验见 §2.5）；`--reset` 只用于空库/独立测试库重建。

### 2.4 A19 性能库

```bash
MYSQL_HOST=127.0.0.1 MYSQL_PORT=3307 \
  MYSQL_ADMIN_SOCKET=/tmp/attendance-mysql/run/mysqld.sock \
  bash db/tests/load_perf.sh
```

生成独立库 `attendance_perf`（100 人 × 2026 年 12 个月）；结果与计划见 `PERF.md`。不会改动 `attendance`。

### 2.5 已有库升级（P0，2026-12-29）

已有数据的库**不要** `--reset`，按下列顺序执行（脚本头注释含前置/失败/回滚说明）：

```bash
# 1) 结构迁移（att_admin；自动跳过授权步骤并提示，因为没有 GRANT OPTION）
MYSQL_PWD="$MYSQL_ATT_ADMIN_PASSWORD" mysql --default-character-set=utf8mb4 \
  -h127.0.0.1 -P3307 -uatt_admin -D attendance < db/migrations/20261229_p0_expansion.sql

# 2) 补授权（MySQL 管理员）
MYSQL_PWD="$MYSQL_ADMIN_PASSWORD" mysql --default-character-set=utf8mb4 \
  -h127.0.0.1 -P3307 -uroot < db/migrations/20261229_p0_expansion_grants.sql
# 也可以直接用管理员执行第 1 步脚本：它会识别出自己能管理 att_app 授权并执行 GRANT。

# 3) 全流程迁移验证（独立 3310 实例 + 旧版夹具，不触碰共享/开发库）
bash db/tests/check_migration.sh
```

- **回填口径**：历史 `LEAVE` 行 `leave_type` 一律回填 `PERSONAL`、`group_id=id`（单日假）；`FIX_IN`/`FIX_OUT` 两列保持 NULL。旧数据的真实假种（如 2026-12 种子里的 `9106=SICK`）在升级库中会按 `PERSONAL` 回填；`SICK`/`ANNUAL` 仅在新种子/新申请中出现，如需修正请业务层人工更新。
- **幂等**：重复执行不会重复加列/索引/表，也不会覆盖已回填的正确值；但 DDL 会隐式提交，请先备份、在维护窗口执行。
- **授权判定**：脚本无法用 `information_schema` 判断 `GRANT OPTION`（该视图不列 GRANT OPTION 行），改用“当前账号能否看到 `att_app` 的授权行”判定：`att_admin` 看不到 → 输出 `GRANT STEP: SKIPPED` 并在校验里显示 `MIGRATION GRANT CHECKS: SKIPPED`；管理员能看到 → 执行 GRANT，输出 `GRANT STEP: executed`，校验为 `PASS (2/2)`。权威权限校验始终是 `db/tests/check_grants.sh`（以 `att_app` 身份实连）。
- **失败/回滚**：回填段包在事务里；DDL 部分失败后可按迁移文件头注释回滚（DROP 新表/索引/列，会丢失新增数据）。`check_migration.sh` 会从旧结构夹具重建并验证整条路径。

## 3. 账号与登录

### 3.1 数据库账号

| 账号 | 口令（开发默认） | 权限 |
|---|---|---|
| `att_admin` | `AttendanceAdmin_2026!` | `attendance.*` 全部（仅迁移/初始化用） |
| `att_app` | `AttendanceApp_2026!` | 七表：`department/employee/account/work_calendar/attendance_request/overtime_request` 为 SELECT, INSERT, UPDATE；`punch` 仅 SELECT, INSERT；两视图 SELECT。**无 DELETE、无 DDL** |

两个账号均创建 `'…'@'localhost'` 与 `'…'@'127.0.0.1'`（socket 与 TCP 两种连接）。上面的口令是**本地演示默认值**，正式部署前必须更换；`00_database.sql` 使用 `CREATE USER IF NOT EXISTS`，已存在用户不会被改口令。

### 3.2 演示登录账号（业务层）

| 用户名 | 口令 | 身份 |
|---|---|---|
| `admin` | `Admin@12345` | 管理员，不绑定职工（`account.id=1`） |
| `e01` | `Emp@123456` | 职工 E01 林青（运营部，2026-06-08 入职，在职） |
| `e02` | `Emp@123456` | 职工 E02 周宁（运营部，2026-06-08 入职，在职） |
| `e03` | `Emp@123456` | 职工 E03 陈雨（研发部，2026-06-15 入职，在职） |
| `e04` | `Emp@123456` | 职工 E04 赵岑（运营部，2025-11-03 入职，2026-05-31 最后在职，**账号停用**） |

- 口令哈希由 `libsodium` 的 `crypto_pwhash_str` 生成并验证（Argon2id，`m=65536,t=2,p=1`，随机盐），只存编码串。
- 权限以数据库为准；演示登录口径若调整，需要同步更新密码哈希与本文。

## 4. 表、约束与视图

### 4.1 七张表

字段与 `docs/03` §2 完全一致（P0 新增 `account.must_change_password`、`account.temp_password_used`、`attendance_request.leave_type`、`attendance_request.group_id` 与 `overtime_request` 表；无额外业务字段）。主要强制约束（均由数据库执行）：

| 表 | 关键约束 |
|---|---|
| `department` | `name` 唯一；`name = TRIM(name)` 且去空格后非空 |
| `employee` | `employee_no` 唯一且 `= UPPER(TRIM(employee_no))` 非空；`name` 去空格非空；`last_work_date IS NULL OR last_work_date >= hire_date`；`department_id` 外键 RESTRICT |
| `account` | `username` 唯一且 `= LOWER(TRIM(username))` 非空；`employee_id` 唯一（允许 NULL）；角色绑定：`ADMIN` 必须无绑定、`EMPLOYEE` 必须绑定；`role IN ('ADMIN','EMPLOYEE')`；`enabled IN (0,1)` 默认 1；`must_change_password`、`temp_password_used` 均为 `TINYINT UNSIGNED NOT NULL DEFAULT 0` 且 `IN (0,1)`（P0）；`password_hash` 非空；`employee_id` 外键 RESTRICT |
| `work_calendar` | `work_date` 主键；`is_workday IN (0,1)`；`note` 为 NULL 或去空格后非空 |
| `punch` | 唯一 `(employee_id, work_date, direction)`；`direction IN ('IN','OUT')`；`work_date = DATE(punched_at)`；`employee_id`、`work_date` 外键 RESTRICT（**无日历行则不能打卡**） |
| `attendance_request` | `kind IN ('LEAVE','FIX_IN','FIX_OUT')`；`LEAVE` 禁止 `proposed_time`，`FIX_IN/FIX_OUT` 必须有落在 `00:00:00–23:59:59` 的 `proposed_time`；`reason` 去空格非空；`status IN ('PENDING','APPROVED','REJECTED','CANCELLED')` 默认 `PENDING`；处理字段一致性（见下）；`active_kind` 生成列 + 唯一 `(employee_id, work_date, active_kind)`；**P0**：`leave_type`（`LEAVE` 必须 `PERSONAL`/`SICK`/`ANNUAL`，`FIX_*` 必须 NULL，见 `ck_request_leave_type`）；`group_id` 可空（多日假同组一致由应用负责） |
| `overtime_request`（P0 新增） | `start_time < end_time` 且均在 `00:00:00–23:59:59`；`reason` 去空格非空；`status IN ('PENDING','APPROVED','REJECTED','CANCELLED')`；处理字段一致性（同 `attendance_request`，PENDING 全 NULL、终态须处理人/时间且 `handled_at >= submitted_at`、REJECTED 须非空意见）；`active_date` 生成列 + 唯一 `(employee_id, active_date)`：同人同日至多一条待审/已批；外键 `employee_id`/`work_date`→`work_calendar`/`handled_by`→`account` 均 RESTRICT |

`attendance_request` 状态/处理字段的 CHECK（显式判空，避免 UNKNOWN 放行）：

- `PENDING`：`handled_by`、`handled_at`、`comment` 必须全为 NULL。
- `APPROVED` / `REJECTED` / `CANCELLED`：`handled_by`、`handled_at` 非空，且 `handled_at >= submitted_at`；`REJECTED` 时 `comment` 非空且去空格后非空。
- `active_kind`：`status IN ('PENDING','APPROVED')` 时取 `kind`，其余状态为 NULL（`STORED` 生成列）。唯一键允许多个 NULL，因此驳回/撤回后可按规则重提；同时拦住同人同日同类型的重复活跃申请。

枚举/方向/角色/工号/用户名使用 `utf8mb4_0900_bin`（大小写敏感、**NO PAD**；CHECK 限定为 ASCII 枚举/规范化值，尾随空格不能借 PAD SPACE 比较蒙混过关）；其余文本列用 `utf8mb4_0900_ai_ci`。

**索引**：`department(name)`；`employee(employee_no)`、`employee(department_id,id)`；`account(username)`、`account(employee_id)`；`work_calendar` 主键；`punch` 唯一 `(employee_id,work_date,direction)` 与 `(work_date,employee_id)`；`attendance_request` 唯一 `(employee_id,work_date,active_kind)`、`(work_date,employee_id,status)`、`(status,submitted_at,id)`、`(employee_id,submitted_at,id)` 与 P0 的 `(group_id)`（`idx_request_group`）；`overtime_request` 唯一 `(employee_id,active_date)`、`(employee_id,work_date)`、`(work_date,employee_id)`、`(status,submitted_at,id)`。

P0 补充说明：

- `attendance_request.leave_type` 用 `utf8mb4_0900_bin`（大小写敏感、NO PAD），`FIX_*` 必须为 NULL 由 CHECK 显式判空（避免 UNKNOWN 放行）。
- `attendance_request.group_id` **故意不设非空/一致性 CHECK**：多日假按日一行、整组共享 `group_id`（=组内最小 id，单日假 `group_id=id`，补卡 NULL），首行插入取得自增 id 后再回填组内各行；组一致性由 T4 事务保证。历史数据回填：所有旧 `LEAVE` 视为单日假 → `group_id=id`。
- `overtime_request` 独立于 `attendance_request`（P0）；工作日/`start_time >= 18:00:00`/不晚于今天/在职等资格与时长核定由业务读取有效卡后计算，库只保证时间区间、状态一致性与同人同日唯一。`active_date` 仅在 PENDING/APPROVED 时 = `work_date`，驳回/撤回为 NULL 不占位，可重提。

### 4.2 视图（供后端读取，字段/类型已与 backend 对齐）

| 视图 | 列（顺序） | 说明 |
|---|---|---|
| `v_raw_day` | `employee_id BIGINT UNSIGNED`, `work_date DATE`, `raw_in TIME(0)`, `raw_out TIME(0)` | 按（职工, 日期）聚合 `punch`；缺失方向为 NULL；每人日最多一行 |
| `v_approved_day` | `employee_id BIGINT UNSIGNED`, `work_date DATE`, `is_leave TINYINT`(0/1), `fix_in TIME(0)`, `fix_out TIME(0)`, `leave_request_id BIGINT UNSIGNED`, `in_request_id BIGINT UNSIGNED`, `out_request_id BIGINT UNSIGNED`, `leave_type VARCHAR(8)`（P0 新增） | 只聚合 `status='APPROVED'` 的申请；无该类型时对应字段为 NULL；每人日最多一行；`leave_type` 仅在 `is_leave=1` 时非空（`PERSONAL`/`SICK`/`ANNUAL`），否则 NULL；多日假按日行展开（每行 `ATTENDANCE_REQUEST` 均含 `leave_type`） |

- 视图为 `SQL SECURITY INVOKER`；`att_app` 对基表也有 SELECT，读取视图无需额外 DEFINER 依赖。
- 月报驱动集合应是“在职职工 × 当月日历”，再 `LEFT JOIN` 两个视图；**不要把 `a.is_leave`/`status` 等右表条件写进外层 WHERE**，否则无卡/无申请人日会消失。`v_approved_day` 内部已过滤 APPROVED。
- 若同一人日同方向出现“原始卡 + 已批准补卡”，视图会如实给出两者，由后端按 R4 判定数据异常。
- P0 起 `v_approved_day` 列数由 8 增至 9（末尾追加 `leave_type`）；旧列顺序与语义不变，`SELECT *` 的消费方请改为显式列名。

## 5. 数据库与业务事务的分工（写给后端/联调）

### 5.1 数据库严格校验（违反即失败）

- 规范化值须由服务先处理再写库：部门名已 `TRIM`、工号已大写、用户名已小写；数据库**不会**替业务自动修正，违反会得到 `ERROR 3819`（CHECK）。由于枚举/工号/用户名列使用 NO PAD 排序规则，**尾随空格同样会被拒绝**。`employee.name` 可以含首尾空格（仅要求去空格非空）。
- `work_calendar.note` 只能存 NULL 或非空串：默认日历请写 NULL；人工调整必须写说明（业务层保证），不要写空串。
- `punch`：同一人日同方向重复 → `1062`；`work_date` 与 `punched_at` 日期不一致、无日历行 → `3819` / `1452`。
- `attendance_request`：PENDING 时三个处理字段必须 NULL；终态必须有处理人/处理时间且 `handled_at >= submitted_at`；REJECTED 无意见 → `3819`；同人同日同类型已有 PENDING/APPROVED → `1062`（`uq_request_active`）。
- `attendance_request`（P0）：`LEAVE` 缺 `leave_type` 或不是 `PERSONAL/SICK/ANNUAL`（大小写敏感、NO PAD，尾随空格也拒绝）→ `3819`（`ck_request_leave_type`）；`FIX_IN`/`FIX_OUT` 带 `leave_type` → `3819`；`group_id` 库不校验（组一致性由业务）。
- `overtime_request`（P0）：`start_time >= end_time` 或越界 → `3819`（`ck_overtime_time_range`）；`reason` 全空白 → `3819`；`status` 非法 → `3819`；PENDING 带处理字段、终态缺处理人/时间、`handled_at < submitted_at`、REJECTED 无意见 → `3819`；同人同日已有 PENDING/APPROVED 再插入 → `1062`（`uq_overtime_active`）；`employee_id`/`work_date`/`handled_by` 外键缺失 → `1452`（无日历行不能申请）。
- `account` 角色绑定、唯一绑定、`must_change_password`/`temp_password_used` 只接受 0/1（`3819`）、`employee.last_work_date` 合法性、外键缺失均由数据库拒绝；外键全部 `RESTRICT`，不会级联删除历史。
- 所有失败均不留下半成品（单表单语句失败不会产生部分行；多表原子性由事务保证）。

### 5.2 必须由业务事务保证（数据库只提供原料与兜底）

对照 `docs/02` 与 `docs/03` §4，以下无法只靠表约束表达，须在后端事务中完成：

- **R1**：入职/离职日包含关系、未来日、缺失日历拒绝、离职日限制、日历仅可调明天及以后、有活跃申请的日期禁止改休息、初始化只补缺不覆盖。
- **R2**：固定班次 09:00–18:00（后端版本化常量，不在库中）；仅今天在职工作日可打卡；已批假/待审假禁止打卡；先有 OUT 不得再 IN；同日 IN 必须早于 OUT；允许只打 OUT。
- **R3**：请假只能今天或未来在职工作日、当日无原始卡、无待审/已批申请；补卡只能已结束在职工作日、缺该方向有效依据、指定时间与其他方向先后关系；**LEAVE 与补卡互斥（库唯一键只拦同类型重复，不拦 LEAVE + FIX_OUT）**；已批准不能撤销；批准时按最新有效卡复算（排除本申请）；驳回/撤回只检查权限与 PENDING；`status` 迁移只能 `PENDING → 终态`（数据库不阻止对终态做再次 UPDATE，服务必须用 `WHERE id=? AND status='PENDING'` 并校验 `ROW_COUNT=1`）；处理人角色（批准/驳回必须是管理员账号，撤回必须是该职工绑定账号）由事务校验。
- **R4/R5**：日结果决策表、迟到/早退分钟（向上取整）、月报守恒与完整出勤率、截止日期等均在 C++ 统一计算；数据库不建汇总表、不设触发器。
- **加锁顺序**（`docs/03` §4）：账号 → 职工 → 日历日期 → 申请，多行按主键升序；写事务 `READ COMMITTED`。审批可先只读定位，加锁后必须重读状态；改日历只锁账号与日期。
- **账号与职工**：数据库允许“职工暂未建账号”（由 T1 建档事务保证最终至少一个）；管理账号不绑定职工，职工账号必须绑定。
- **`handled_by`**：外键指向 `account.id`；数据库不校验角色。职工撤回时由所属账号写入，管理员批准/驳回时由管理员账号写入。
- **`punch` 不可改**：运行账号只有 SELECT/INSERT；任何“补卡”只能通过 `attendance_request` 批准后由视图派生，不向 `punch` 写入。
- **R6 多日假**：`attendance_request` 按计入工作日一行、同组共享 `group_id`；插入首行取得自增 id 后回填整组（同一事务），组一致性、整组提交/审批/驳回/撤回、逻辑 id=`group_id`、非首行 id 404、≤31 自然日、起止不早于今天、可跨月、休息日不成行，均由 T4 事务保证；库只以 `ck_request_leave_type` 约束假种与补卡互斥。
- **R7 加班**：仅工作日、`start_time >= 18:00:00`、日期不晚于今天、在职、无同人同日待审/已批（唯一键兜底）；待审/已批加班**不改变**日结果、不改变守恒与完整出勤率。`verification_status`（`WAIT_VERIFY`/`VERIFIED`）、有效卡时段（`effective_in`/`effective_out`）与 `overtime_minutes`/`overtime_hours` 由读时按有效卡与批准时段重合秒数向上取整分钟计算，**库不存派生值**；仅 `APPROVED`+`VERIFIED` 且日期 ≤ 统计截止进入月报/导出。
- **R10 密码/临时密码**：`must_change_password`/`temp_password_used` 由登录、改密、重置事务维护；临时密码 12 位、登录一次即消耗（`temp_password_used=1` 后不再接受同一临时密码）、改密/重置撤销该账号全部会话、新密码 10–64 且不得同旧、重置仅职工账号，均在业务层校验；库只把标志限制为 0/1。

### 5.3 连接初始化（后端）

```sql
SET SESSION time_zone = '+08:00';
SET SESSION TRANSACTION ISOLATION LEVEL READ COMMITTED;
```

- 所有 DATETIME 都是北京时间字面值（`DATETIME(0)`，非 TIMESTAMP）；服务取时/存储前确保 +08:00。
- 客户端字符集 `utf8mb4`；预处理语句参数绑定；排序字段白名单。
- `att_app` 无法建临时表，验证脚本用 `att_admin` 或只读查询。

### 5.4 演示数据与测试时钟

- `seed/02_demo.sql` 严格对应 `docs/06` 基准月 **2026-06**（按内置 2026 节假日数据：6/19 端午休息，6/20–21 周末，其余周一至周五工作，共 21 个工作日；E03 6/15–6/30 共 11 个工作日）：E01 6/8、6/9 双卡，6/10 仅上班卡；6/10 `FIX_OUT 18:01` 待审；6/11 `LEAVE` 已批准（处理人 admin）；E02/E03 无卡无申请；E04 与 6 月无交集，不进入 6 月月报。
- `seed/03_demo_current_month_calendar.sql` 额外补齐**当前自然月**的日历（按 `data/holidays/2026.json`、`2027.json` 的节假日/调休规则，脚本内嵌与周末规则不同的特殊日期；其他年份回退周末规则；2026-12 无节假日/调休，工作日均为周一至周五，E01–E03 仍在职），供现场打卡演示；不影响 2026-06 的基准数字。
- `seed/04_perf_100x12.sql` 的 2026 全年日历同样按 2026 节假日规则生成（248 个工作日；见 `PERF.md`）。`seed/05_demo_2026_12.sql` 的 2026-12 在 2026 数据中没有节假日/调休记录，按周一至周五工作、周末休息即为正确默认值。
- `seed/05_demo_2026_12.sql`（P0 更新，只用于空库/演示库）：2026-12 含 102 条打卡（E01 33、E02 33、E03 36）、31 行日历（23 个工作日）；申请 10 条：`9101–9107`（9101/9103/9105/9107 补卡，9102/9104/9106 单日假，9106 假种 `SICK`，其余 `PERSONAL`）+ **新增 9201–9203**（E02 2026-12-29/12-30/12-31，`ANNUAL`，同组 `group_id=9201`，PENDING，整组计 1 条待审）；**新增加班 9301–9304**（9301 E01 12-09 18:00–19:00 APPROVED；9302 E01 12-10 18:30–21:00 APPROVED；9303 E02 12-23 18:30–20:00 PENDING；9304 E03 12-22 19:00–21:00 REJECTED）。2026-12 合计 4 条加班、待审假 2 条（单日 9106 + 多日组 9201）。`verify_seed_2026_12.sql` 校验 27 项。升级库中旧 `9106` 保持回填的 `PERSONAL`（见 §2.5），新种子对已存在主键 `INSERT IGNORE` 不会覆盖。
- 节假日数据更新时须同步 `seed/03`、`seed/04` 中内嵌的特殊日期（以及 `seed/02` 的 6 月特殊日），规则与年度更新步骤见 `data/holidays/README.md`。
- 注意：若后端按**真实当前时间**计算 2026-06 月报，6/13 之后到 6/30 也会成为已结束工作日，E01/E02 的应到天数会多于 `docs/06` 表格；要在 A01–A17 复现基准数字，需要后端测试时钟（如固定 2026-06-13 10:00:00，或等价截止 2026-06-12）。这是后端时钟口径，不是数据库缺数据。

## 6. 验证与证据

全部命令在 8.0.46 独立实例（本次 P0 复测：`127.0.0.1:3308`，数据目录 `/tmp/attendance-db-dev`；其他实例把 `MYSQL_PORT` 与实例路径换成实际值）上执行，当前结果：

```bash
MYSQL_PORT=3308 bash db/tests/run_all.sh
bash db/tests/check_migration.sh     # 自带独立实例 /tmp/attendance-migration-check : 3310
```

| 检查 | 脚本 | 结果 |
|---|---|---|
| 2026-06 基准月事实与视图输出（37 项，含 6/19 端午休息、P0 新列/新表/视图 9 列） | `tests/verify_seed.sql` | **ALL PASS: 37 checks** |
| 2026-12 演示事实（27 项：多日假组 9201–9203、加班 9301–9304、打卡 102、日历 31/23 工作日） | `tests/verify_seed_2026_12.sql` | **ALL PASS: 27 checks (2026-12)** |
| 约束/唯一键/外键/生成列（103 项，含 P0 假种/加班/账号标志正反例与尾随空格回归） | `tests/check_constraints.sh` | **103 通过，0 失败** |
| `att_app` 最小权限（19 项，含 `overtime_request` 的 SELECT/INSERT/UPDATE 允许与 DELETE 拒绝） | `tests/check_grants.sh` | **19 通过，0 失败** |
| 写事务语义（建档回滚、并发重复打卡、并发条件审批、并发重复加班 4 项） | `tests/check_write_tx.sh` | **4 通过，0 失败** |
| 旧库升级迁移（30 项：旧结构→回填→约束→授权→幂等→升级库种子/约束/权限） | `tests/check_migration.sh` | **30 通过，0 失败** |
| 执行计划（14 条代表性查询，含 Q10–Q14 加班/多日假） | `tests/explain.sql` | 见文件与 `PERF.md` |
| 100 人 × 12 个月月报取数 | `tests/load_perf.sh` + `PERF.md` | 20 次预热后第 19 次 **0.1468 s**（数据库取数，目标 < 1 s） |

说明：

- `verify_seed.sql` 与 `verify_seed_2026_12.sql` 需要 `att_admin`（使用临时表）；`run_all.sh` 仅在实际存在 `overtime_request` 表且 2026-12 申请 ≥10 行时运行 `verify_seed_2026_12.sql`，旧库未装 12 月种子时输出 SKIP，不报错。其余脚本可直接复跑到任意已初始化库。
- `check_write_tx.sh` 只在 `attendance` 演示库上创建 E96/E97 临时夹具并自动清理，依赖 2026-06 日历行；读写事务使用 `att_app`，清理使用 `att_admin`。T7 验证并发重复加班被 `uq_overtime_active` 拦截。
- `check_grants.sh` 验证运行账号可连接、可读写业务表（含 `overtime_request` 的 SELECT/INSERT/UPDATE）、可读两视图，并确认 UPDATE/DELETE `punch`、DELETE 业务表（含 `overtime_request`）、ALTER/DROP/CREATE/TABLE/VIEW、TRUNCATE 全部被拒。迁移后请务必以 `att_app` 身份跑该脚本确认授权已生效（`att_admin` 看不到他人授权，不能作为授权校验依据）。
- `check_migration.sh` 完全在独立实例（默认 3310）上用 `tests/fixtures/pre_20261229/` 旧脚本建“旧库”，不触碰共享或开发库；流程见文件头注释。
- Argon2id 哈希在写入种子前用 libsodium `crypto_pwhash_str_verify` 验证通过。
- 当前演示库在初始化后已执行人工 CONSTRAINT/权限/写事务检查；脚本可重复执行并回滚，不会改变演示数据（自增计数可能前进）。

## 7. 已知边界

- 系统 3306 实例的管理员凭据不可用；当前联调走 `/tmp/attendance-mysql` 独立实例（3307）。若 Human 提供 3306 管理员权限，直接对 3306 重跑 `db/init.sh`，脚本无需改动。
- 两视图按全表/全状态聚合后物化（MySQL 对含 GROUP BY 的视图会物化），月报每次会扫描全年 `punch`；在本项目 100 人 × 12 个月规模下约 0.15 s，满足目标。数据量显著增大时按 `docs/03` §3 的预案，把聚合改为先按月范围过滤再聚合；当前不为奇偶场景提前改写视图契约。
- 视图与表不含班次时间/完整出勤率等派生字段；班次是后端版本化常量，月报与日结果由后端同一套逻辑计算，数据库不重复实现 R2–R5。
- 已有数据环境的结构演进按 `db/migrations/` 增量脚本管理（P0：`20261229_p0_expansion.sql`），不通过清空业务库更新版本；空库初始化仍用 `init.sh`（`00`→`01`→`02`→`03`→`seed/01`）。
- P0 迁移对历史 `LEAVE` 统一回填 `leave_type=PERSONAL`、`group_id=id`，无法恢复旧数据的真实假种（旧表无此信息）；演示库升级后的 `9106` 与空库新种子的 `SICK` 不同属预期，业务层可人工修正。
- `attendance_request.group_id` 没有数据库级非空/组一致性 CHECK（见 §4.1），多日假整组语义、逻辑 id 与“非首行 id 404”完全由 T4 业务事务负责；`overtime_request` 的资格、核定与时长由读时计算，库只做时间区间/状态/唯一性兜底。
- 运行账号 `att_app` 只授 `overtime_request` 的 SELECT/INSERT/UPDATE（无 DELETE）；历史表权限不变。迁移脚本内的 GRANT 仅在执行账号能看见 `att_app` 授权（通常为 MySQL 管理员）时执行，`att_admin` 执行时请按 §2.5 补跑授权脚本。
