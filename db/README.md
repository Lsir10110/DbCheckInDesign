# 数据库交付说明（db/）

MySQL **8.0.16+**（实测 8.0.46）、InnoDB、`utf8mb4`、严格模式；库名 **`attendance`**。
表、约束、索引、视图与事务边界对照 `docs/03-数据库设计.md`；演示数据对照 `docs/06-验收与答辩.md` 基准月。

## 1. 目录

| 路径 | 作用 | 运行身份 |
|---|---|---|
| `00_database.sql` | 建 `attendance` 库、创建 `att_admin` 与 `att_app` 两个分离账号 | MySQL 管理员 |
| `01_schema.sql` | 六张业务表：CHECK、唯一键、外键、生成列 `active_kind`、索引 | `att_admin` |
| `02_views.sql` | 只读视图 `v_raw_day`、`v_approved_day`（`SQL SECURITY INVOKER`） | `att_admin` |
| `03_grants.sql` | 为 `att_app` 授最小权限（无 DDL、无 DELETE；`punch` 仅 SELECT/INSERT） | MySQL 管理员 |
| `seed/01_base.sql` | 基础数据：初始管理员账号（Argon2id） | `att_admin` |
| `seed/02_demo.sql` | 独立演示数据：2026-06 基准月（E01–E03）+ 已离职停用职工 E04 | `att_admin` |
| `seed/03_demo_current_month_calendar.sql` | 可选：按内置节假日规则补齐当前自然月日历（只补缺、不覆盖），供现场打卡 | `att_admin` |
| `seed/04_perf_100x12.sql` | A19 性能验证用：100 人 × 2026 全年，日历按 2026 节假日规则（248 个工作日；装入独立性能库） | `att_admin` |
| `seed/05_demo_2026_12.sql` | 可选：2026-12 仿真演示数据（当月打卡与申请，供真实时钟下的月历/月报演示） | `att_admin` |
| `init.sh` | 串起 00→01→02→03→seed/01；可加 `--demo`、`--reset` | 管理员 |
| `dev_instance.sh` | 本机无管理员凭据时，在 `/tmp` 启动独立 MySQL 实例（127.0.0.1:3307） | 当前 OS 用户 |
| `tests/` | 约束、种子、权限、写事务、执行计划与性能验证，见 §6 | — |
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

### 2.3 重建与数据安全

- `--reset` 会 `DROP DATABASE attendance`（以及 `load_perf.sh` 会 `DROP DATABASE attendance_perf`），**只允许用于独立测试库**，执行前确认没有正在写入的联调会话。
- 演示数据使用固定主键（`department` 1–3、`employee` 1–4、`account` 1–5 等），只能装入空库；非空库会因主键/唯一键冲突报错。
- 正式/已有数据的环境升级应使用增量脚本，不要用 `--reset`；当前首版为一次性建库脚本，后续结构变更按版本追加 `db/migrations/`。

### 2.4 A19 性能库

```bash
MYSQL_HOST=127.0.0.1 MYSQL_PORT=3307 \
  MYSQL_ADMIN_SOCKET=/tmp/attendance-mysql/run/mysqld.sock \
  bash db/tests/load_perf.sh
```

生成独立库 `attendance_perf`（100 人 × 2026 年 12 个月）；结果与计划见 `PERF.md`。不会改动 `attendance`。

## 3. 账号与登录

### 3.1 数据库账号

| 账号 | 口令（开发默认） | 权限 |
|---|---|---|
| `att_admin` | `AttendanceAdmin_2026!` | `attendance.*` 全部（仅迁移/初始化用） |
| `att_app` | `AttendanceApp_2026!` | 六表：`department/employee/account/work_calendar/attendance_request` 为 SELECT, INSERT, UPDATE；`punch` 仅 SELECT, INSERT；两视图 SELECT。**无 DELETE、无 DDL** |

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

### 4.1 六张表

字段与 `docs/03` §2 完全一致，除 `id` 自增外无额外业务字段。主要强制约束（均由数据库执行）：

| 表 | 关键约束 |
|---|---|
| `department` | `name` 唯一；`name = TRIM(name)` 且去空格后非空 |
| `employee` | `employee_no` 唯一且 `= UPPER(TRIM(employee_no))` 非空；`name` 去空格非空；`last_work_date IS NULL OR last_work_date >= hire_date`；`department_id` 外键 RESTRICT |
| `account` | `username` 唯一且 `= LOWER(TRIM(username))` 非空；`employee_id` 唯一（允许 NULL）；角色绑定：`ADMIN` 必须无绑定、`EMPLOYEE` 必须绑定；`role IN ('ADMIN','EMPLOYEE')`；`enabled IN (0,1)` 默认 1；`password_hash` 非空；`employee_id` 外键 RESTRICT |
| `work_calendar` | `work_date` 主键；`is_workday IN (0,1)`；`note` 为 NULL 或去空格后非空 |
| `punch` | 唯一 `(employee_id, work_date, direction)`；`direction IN ('IN','OUT')`；`work_date = DATE(punched_at)`；`employee_id`、`work_date` 外键 RESTRICT（**无日历行则不能打卡**） |
| `attendance_request` | `kind IN ('LEAVE','FIX_IN','FIX_OUT')`；`LEAVE` 禁止 `proposed_time`，`FIX_IN/FIX_OUT` 必须有落在 `00:00:00–23:59:59` 的 `proposed_time`；`reason` 去空格非空；`status IN ('PENDING','APPROVED','REJECTED','CANCELLED')` 默认 `PENDING`；处理字段一致性（见下）；`active_kind` 生成列 + 唯一 `(employee_id, work_date, active_kind)` |

`attendance_request` 状态/处理字段的 CHECK（显式判空，避免 UNKNOWN 放行）：

- `PENDING`：`handled_by`、`handled_at`、`comment` 必须全为 NULL。
- `APPROVED` / `REJECTED` / `CANCELLED`：`handled_by`、`handled_at` 非空，且 `handled_at >= submitted_at`；`REJECTED` 时 `comment` 非空且去空格后非空。
- `active_kind`：`status IN ('PENDING','APPROVED')` 时取 `kind`，其余状态为 NULL（`STORED` 生成列）。唯一键允许多个 NULL，因此驳回/撤回后可按规则重提；同时拦住同人同日同类型的重复活跃申请。

枚举/方向/角色/工号/用户名使用 `utf8mb4_0900_bin`（大小写敏感、**NO PAD**；CHECK 限定为 ASCII 枚举/规范化值，尾随空格不能借 PAD SPACE 比较蒙混过关）；其余文本列用 `utf8mb4_0900_ai_ci`。

**索引**：`department(name)`；`employee(employee_no)`、`employee(department_id,id)`；`account(username)`、`account(employee_id)`；`work_calendar` 主键；`punch` 唯一 `(employee_id,work_date,direction)` 与 `(work_date,employee_id)`；`attendance_request` 唯一 `(employee_id,work_date,active_kind)`、`(work_date,employee_id,status)`、`(status,submitted_at,id)`、`(employee_id,submitted_at,id)`。

### 4.2 视图（供后端读取，字段/类型已与 backend 对齐）

| 视图 | 列（顺序） | 说明 |
|---|---|---|
| `v_raw_day` | `employee_id BIGINT UNSIGNED`, `work_date DATE`, `raw_in TIME(0)`, `raw_out TIME(0)` | 按（职工, 日期）聚合 `punch`；缺失方向为 NULL；每人日最多一行 |
| `v_approved_day` | `employee_id BIGINT UNSIGNED`, `work_date DATE`, `is_leave TINYINT`(0/1), `fix_in TIME(0)`, `fix_out TIME(0)`, `leave_request_id BIGINT UNSIGNED`, `in_request_id BIGINT UNSIGNED`, `out_request_id BIGINT UNSIGNED` | 只聚合 `status='APPROVED'` 的申请；无该类型时对应字段为 NULL；每人日最多一行 |

- 视图为 `SQL SECURITY INVOKER`；`att_app` 对基表也有 SELECT，读取视图无需额外 DEFINER 依赖。
- 月报驱动集合应是“在职职工 × 当月日历”，再 `LEFT JOIN` 两个视图；**不要把 `a.is_leave`/`status` 等右表条件写进外层 WHERE**，否则无卡/无申请人日会消失。`v_approved_day` 内部已过滤 APPROVED。
- 若同一人日同方向出现“原始卡 + 已批准补卡”，视图会如实给出两者，由后端按 R4 判定数据异常。

## 5. 数据库与业务事务的分工（写给后端/联调）

### 5.1 数据库严格校验（违反即失败）

- 规范化值须由服务先处理再写库：部门名已 `TRIM`、工号已大写、用户名已小写；数据库**不会**替业务自动修正，违反会得到 `ERROR 3819`（CHECK）。由于枚举/工号/用户名列使用 NO PAD 排序规则，**尾随空格同样会被拒绝**。`employee.name` 可以含首尾空格（仅要求去空格非空）。
- `work_calendar.note` 只能存 NULL 或非空串：默认日历请写 NULL；人工调整必须写说明（业务层保证），不要写空串。
- `punch`：同一人日同方向重复 → `1062`；`work_date` 与 `punched_at` 日期不一致、无日历行 → `3819` / `1452`。
- `attendance_request`：PENDING 时三个处理字段必须 NULL；终态必须有处理人/处理时间且 `handled_at >= submitted_at`；REJECTED 无意见 → `3819`；同人同日同类型已有 PENDING/APPROVED → `1062`（`uq_request_active`）。
- `account` 角色绑定、唯一绑定、`employee.last_work_date` 合法性、外键缺失均由数据库拒绝；外键全部 `RESTRICT`，不会级联删除历史。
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
- 节假日数据更新时须同步 `seed/03`、`seed/04` 中内嵌的特殊日期（以及 `seed/02` 的 6 月特殊日），规则与年度更新步骤见 `data/holidays/README.md`。
- 注意：若后端按**真实当前时间**计算 2026-06 月报，6/13 之后到 6/30 也会成为已结束工作日，E01/E02 的应到天数会多于 `docs/06` 表格；要在 A01–A17 复现基准数字，需要后端测试时钟（如固定 2026-06-13 10:00:00，或等价截止 2026-06-12）。这是后端时钟口径，不是数据库缺数据。

## 6. 验证与证据

全部命令在 8.0.46 独立实例（`127.0.0.1:3307`）上执行，当前结果：

```bash
MYSQL_PORT=3307 bash db/tests/run_all.sh
```

| 检查 | 脚本 | 结果 |
|---|---|---|
| 基准月事实与视图输出（30 项，含 6/19 端午休息） | `tests/verify_seed.sql` | **ALL PASS: 30 checks** |
| 约束/唯一键/外键/生成列（63 项，含正反例与尾随空格回归） | `tests/check_constraints.sh` | **63 通过，0 失败** |
| `att_app` 最小权限（16 项） | `tests/check_grants.sh` | **16 通过，0 失败** |
| 写事务语义（建档回滚、并发重复打卡、并发条件审批 3 项） | `tests/check_write_tx.sh` | **3 通过，0 失败** |
| 执行计划（9 条代表性查询） | `tests/explain.sql` | 见文件与 `PERF.md` |
| 100 人 × 12 个月月报取数 | `tests/load_perf.sh` + `PERF.md` | 20 次预热后第 19 次 **0.1425 s**（数据库取数，目标 < 1 s） |

说明：

- `verify_seed.sql` 需要 `att_admin`（使用临时表）；其余脚本可直接复跑到任意已初始化库。
- `check_write_tx.sh` 只在 `attendance` 演示库上创建 E96/E97 临时夹具并自动清理，依赖 2026-06 日历行；读写事务使用 `att_app`，清理使用 `att_admin`。
- `check_grants.sh` 验证运行账号可连接、可读写业务表、可读两视图，并确认 UPDATE/DELETE `punch`、DELETE 业务表、ALTER/DROP/CREATE/TABLE/VIEW、TRUNCATE 全部被拒。
- Argon2id 哈希在写入种子前用 libsodium `crypto_pwhash_str_verify` 验证通过。
- 当前演示库在初始化后已执行人工 CONSTRAINT/权限/写事务检查；脚本可重复执行并回滚，不会改变演示数据（自增计数可能前进）。

## 7. 已知边界

- 系统 3306 实例的管理员凭据不可用；当前联调走 `/tmp/attendance-mysql` 独立实例（3307）。若 Human 提供 3306 管理员权限，直接对 3306 重跑 `db/init.sh`，脚本无需改动。
- 两视图按全表/全状态聚合后物化（MySQL 对含 GROUP BY 的视图会物化），月报每次会扫描全年 `punch`；在本项目 100 人 × 12 个月规模下约 0.15 s，满足目标。数据量显著增大时按 `docs/03` §3 的预案，把聚合改为先按月范围过滤再聚合；当前不为奇偶场景提前改写视图契约。
- 视图与表不含班次时间/完整出勤率等派生字段；班次是后端版本化常量，月报与日结果由后端同一套逻辑计算，数据库不重复实现 R2–R5。
- 初始版本为一次性全量建库脚本（空库）；已有数据环境的结构演进后续按增量迁移管理，不通过清空业务库更新版本。
