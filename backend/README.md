# 职工考勤系统 — 后端服务（C++17）

按 [docs/04 页面与接口](../docs/04-页面与接口.md)（含末尾“响应结构补充”）、[docs/02 考勤判定规则](../docs/02-考勤判定规则.md) 与 [docs/03 数据库设计](../docs/03-数据库设计.md) 实现的后端服务：
单进程 HTTP 服务，提供 `/api/v1`，同时同源托管前端构建产物 `web/dist`。

## 1. 构建

环境（本机实测）：Ubuntu 22.04、g++ 11.4.0、MySQL 8.0.46（mysqlclient 8.0.46）、OpenSSL 3.0.2、
libargon2（运行时库 `libargon2.so.1`，版本 `0~20171227`）、GNU Make 4.3。未使用 CMake（本机未安装）。

```bash
make -C backend              # 生成 backend/build/attendance-server 与 backend/build/hash_password
make -C backend clean
```

构建使用 `-MMD -MP` 生成 `build/*.d` 并在 Makefile 末尾 `-include`，修改任一头文件后 `make` 会自动重编所有包含它的对象；
若跨机器/工具链迁移或怀疑对象残留，用 `make -C backend clean && make -C backend` 做一次干净构建。

依赖：
- 编译期头文件：`mysql/mysql.h`（libmysqlclient-dev）、`openssl/rand.h`（libssl-dev）；
  `cpp-httplib 0.18.7` 与 `nlohmann/json 3.11.3` 已放在 `backend/third_party/`；`argon2.h` 一并内置。
- 链接库：`-lmysqlclient -lcrypto` 与 `/lib/x86_64-linux-gnu/libargon2.so.1`（Makefile 自动探测；
  已安装 libargon2 开发包时退回 `-largon2`）。

生成口令哈希（用于种子数据或新增账号）：

```bash
printf '你的口令\n' | backend/build/hash_password        # 或 backend/build/hash_password '口令'
```

## 2. 模块划分（`backend/src/`）

| 模块 | 职责 |
|---|---|
| `util.*` / `config.*` | 北京时间/日期/字符串/随机与常量时间比较；环境变量配置与测试时钟 |
| `holidays.*` | 离线年度节假日数据（`data/holidays/YYYY.json`）读取与校验；日历初始化的默认判定（docs/02 R1） |
| `db.*` | MySQL 连接、预处理语句（全部参数绑定）、结果读取、事务与只读快照回滚 |
| `password.*` | libargon2 的 Argon2id 编码与校验 |
| `model.*` / `rules.*` | DTO 与 JSON 映射；**R1–R7 唯一判定实现**（月历、日详情、审批、多日假、加班核定，月报与导出共用同一统计） |
| `session.*` | 进程内会话（30 分钟闲置失效、CSRF 令牌、受限会话；重启即失效） |
| `xlsx.*` | 无第三方依赖的最小 OOXML `.xlsx` 生成器（月报导出） |
| `api.hpp` / `api_*.cpp` | HTTP 与业务编排：`api_common`（解析/鉴权/快照/错误）、`api_auth`（会话、密码/重置、部门、职工）、`api_calendar`（日历、打卡）、`api_requests`（多日假与补卡申请/整组审批）、`api_attendance`（月历、日详情、月报与导出）、`api_overtime`（加班申请/审批）、`api_dashboard`（管理员工作台） |
| `server.cpp` / `main.cpp` | 路由注册、静态资源与 SPA 回退、安全响应头、访问日志；启动与监听 |
| `tools/hash_password.cpp` | Argon2id 哈希命令行工具 |

SQL 只出现在 `api_*.cpp` 的数据访问处；HTTP 层不拼 SQL，业务判定集中在 `rules.*`，避免页面/接口各算一套。

## 3. 配置（环境变量）

| 变量 | 默认 | 说明 |
|---|---|---|
| `ATTENDANCE_BIND` | `127.0.0.1` | 监听地址 |
| `ATTENDANCE_PORT` | `8080` | 监听端口 |
| `ATTENDANCE_DB_HOST` / `ATTENDANCE_DB_PORT` | `127.0.0.1` / `3306` | MySQL 地址 |
| `ATTENDANCE_DB_NAME` / `ATTENDANCE_DB_USER` | `attendance` / `att_app` | 库名与运行账号（`att_app` 最小权限） |
| `ATTENDANCE_DB_PASSWORD` | 空 | 运行账号口令 |
| `ATTENDANCE_WEB_ROOT` | `web/dist` | 静态资源目录；不存在时 API 仍可用，前端返回 404 |
| `ATTENDANCE_HOLIDAY_DIR` | `data/holidays` | 日历初始化使用的年度节假日数据目录（相对启动工作目录）；目录/年份文件缺失或解析失败时该年回退周末规则并记 `[warn]` |
| `ATTENDANCE_ENV` | `prod` | `prod` / `test`；仅 `test` 接受测试时钟与时钟文件 |
| `ATTENDANCE_TEST_NOW` | 空 | `test` 环境固定时间，`YYYY-MM-DDTHH:MM:SS+08:00` |
| `ATTENDANCE_TEST_NOW_FILE` | 空 | 每次请求读取该文件的时间（可运行时改时，无需重启；内容 `REAL` 切回系统时钟） |
| `ATTENDANCE_COOKIE_SECURE` | `0` | 置 `1` 给会话 Cookie 加 `Secure`（HTTPS 部署） |
| `ATTENDANCE_SESSION_IDLE_MINUTES` | `30` | 会话闲置分钟数 |

示例见 [`config/attendance.env.example`](config/attendance.env.example)。安装脚本不内置口令，部署时由环境注入。

## 4. 启动

先初始化数据库（见 `db/README.md`；本地演示库在独立 MySQL 实例 `127.0.0.1:3307`）：

```bash
# 本地演示/联调：共享库 3307 + 测试时钟（冻结在 2026-06-13，用于 docs/06 基准月）
cd /home/lsir/数据库课程设计
printf '2026-06-13T10:00:00+08:00\n' > /tmp/attendance-test-clock
ATTENDANCE_ENV=test ATTENDANCE_TEST_NOW_FILE=/tmp/attendance-test-clock \
ATTENDANCE_PORT=8080 ATTENDANCE_DB_PORT=3307 \
ATTENDANCE_DB_USER=att_app ATTENDANCE_DB_PASSWORD='AttendanceApp_2026!' \
ATTENDANCE_WEB_ROOT=web/dist ./backend/build/attendance-server

# 正式/现场演示（真实系统时钟，仅用 ATTENDANCE_ENV 缺省值）
ATTENDANCE_PORT=8080 ATTENDANCE_DB_PORT=3307 \
ATTENDANCE_DB_USER=att_app ATTENDANCE_DB_PASSWORD='AttendanceApp_2026!' \
ATTENDANCE_WEB_ROOT=web/dist ./backend/build/attendance-server
```

- 测试时钟**只在 `ATTENDANCE_ENV=test` 生效**，不提供任何 HTTP 改时入口；`prod` 下忽略相关变量并告警。
- 浏览器访问 `http://127.0.0.1:8080/`；静态资源 + SPA 回退由本服务托管。API 前缀 `/api/v1`。
- 前端开发时 Vite 代理 `/api` → `http://127.0.0.1:8080` 且保持 Host/Origin 同源（`changeOrigin: false`）。
- 单进程内保存会话：重启后需重新登录（数据库业务数据不丢失）。已关闭 `SO_REUSEPORT`，同一端口只允许一个实例。
- HTTPS 由反向代理终止时设置 `ATTENDANCE_COOKIE_SECURE=1`，并保持 Host 与 Origin 同源。

## 5. 接口与安全约定（实现口径）

- 成功：`{"data": ..., "as_of": "YYYY-MM-DDTHH:MM:SS+08:00"}`；错误：`{"code", "message", "field"?, "request_id", ...}`。
  缺日历 `409 CALENDAR_INCOMPLETE` 带 `missing_dates`；日期冲突 `409 REQUEST_CONFLICT` 可带 `conflict_dates`。
  `POST /punches` 返回 `{id, work_date, direction, punched_at, day}`；`POST /calendar/init` 幂等返回 200。
  完整形状见 docs/04 末尾“响应结构补充”。
- 会话 Cookie `attendance_session`（HttpOnly、SameSite=Lax、HTTPS 可 Secure）；非 GET 请求必须同源（Origin/Referer 对 Host），
  登录后的写请求还必须带 `X-CSRF-Token`；会话闲置 30 分钟失效、退出/禁用立即失效、重新启用不恢复旧会话；每次请求复核账号启用状态。
- 职工只能看本人；管理员查询个人月历/日详情必须传 `employee_id`；职工传 `employee_id`/`department_id` 返回 403。
- P0 扩展（docs/09，口径见 docs/04、docs/02 R6–R10）：`POST /session/password` 修改本人密码；管理员
  `POST /employees/{employee_id}/password-reset` 生成 12 位临时密码（仅响应体返回一次、`Cache-Control: no-store`、不写日志）；
  临时密码按方案 A 成功登录一次即消耗且不设过期，`GET/POST /session` 带 `must_change_password`；受限会话仅放行
  `GET /session`、`POST /session/password`、`DELETE /session`，其余接口返回 `403 PASSWORD_CHANGE_REQUIRED`。
  `POST /requests` 的 LEAVE 为多日假请求体 `{kind,leave_type,start_date,end_date,reason}`（按日行共享 `group_id`，
  逻辑 id=组首行 id，整组审批/撤回；FIX 保持原请求体、单条且响应 `group_id`=自身 id）；`POST/GET /overtime-requests`
  与 `/cancel`、`/review` 实现加班申请、撤回与核定（仅工作日、18:00 后、当天仅一条有效申请；读时核定有效卡）；
  管理员 `/dashboard/summary|trend|abnormal`；管理员 `GET /reports/monthly/export` 输出真正的 `.xlsx`
  （工作表“月报”，8 列 + 合计行；仅 APPROVED+VERIFIED 加班计入月报/导出）。
- 错误码：`INVALID_FIELD`（400/422）、`INVALID_TIME_ORDER`、`NOT_WORKDAY`、`DATE_OUT_OF_RANGE`、`NOT_EMPLOYED`、
  `INVALID_OLD_PASSWORD`、`SESSION_EXPIRED`、`INVALID_CREDENTIALS`、`FORBIDDEN`、`PASSWORD_CHANGE_REQUIRED`、`NOT_FOUND`、
  `DUPLICATE_PUNCH`、`REQUEST_CONFLICT`、`ALREADY_HANDLED`、`CALENDAR_INCOMPLETE`、`DUPLICATE_DEPARTMENT`、
  `DUPLICATE_EMPLOYEE_NO`、`DUPLICATE_USERNAME`、`DATA_INCONSISTENT`、`DB_UNAVAILABLE`。
- 文本输入去空白/按数据字典限长；工号转大写、用户名转小写、部门名与原值落库前规范；口令 10–64 字符，仅以 Argon2id 存储。
- 所有 SQL 值使用预处理参数绑定；访问日志只记录方法、路径、状态码，不记录请求体、Cookie、令牌、口令、申请理由。
- 事务与锁顺序（`account → employee → calendar date → request`；写事务 READ COMMITTED，审批后以 `status='PENDING'` 条件更新并校验影响行数）；
  月报/月历/日详情使用只读一致性快照（REPEATABLE READ）。
- 日历初始化（`POST /calendar/init`）：按 docs/02 R1 逐日取默认值——年度数据有记录按 `isOffDay`（放假日休息、调休补班日工作），无记录按周一至周五工作/周末休息，年份文件缺失或无法解析时整年回退周末规则并在 stderr 记 `[warn]`；自动写入行 `note=NULL`，只补缺、不覆盖已有行；不缓存数据文件，替换 `data/holidays/` 后无需重启。
- 构造细节：数据库连接每次请求独立建立、`SET time_zone='+08:00'`、`utf8mb4`、`READ COMMITTED`；启动时探测数据库，失败只告警不退出（请求返回 503 `DB_UNAVAILABLE`）。

## 6. 测试与验证

- 节假日初始化自测：`backend/tests/holiday_test.py`（对应 docs/06 A21 的后端部分：2027-01、2026-10、无数据年份 2099-01、重复初始化保留人工调整/只补缺；36 项断言）。用法同 api_test，额外要求测试月份未初始化（或提供 `ATTENDANCE_TEST_DB_*` 由脚本清理）。
- 自动化 API 自测：`backend/tests/api_test.py`（Python 3，标准库），覆盖 docs/06 A02–A18、A22、A26 的主要接口/规则路径和并发/边界（416 项断言）。
  详见 [VERIFICATION.md](VERIFICATION.md)。它要求：服务以 `ATTENDANCE_ENV=test` + `ATTENDANCE_TEST_NOW_FILE` 启动，目标库为刚执行过 `db/init.sh --reset --demo` 的演示库，且脚本与控制端共用同一 `ATTENDANCE_BASE_URL`、`ATTENDANCE_CLOCK_FILE`（可选提供 `ATTENDANCE_TEST_DB_*` 以执行“缺一天日历”用例）。
- P0 加班/工作台/Excel 导出自测：`backend/tests/api_test_p0.py`（590 项断言，覆盖 docs/06 A23–A25）。在 `db/init.sh --reset --demo` 后导入 `db/seed/05_demo_2026_12.sql`、测试时钟设为 `2026-12-28T10:00:00+08:00`；环境变量用法同 `api_test.py`（`ATTENDANCE_TEST_DB_*` 用于缺日历复核用例，未提供时对应子用例跳过）。
- A19 端到端性能（100 人 × 12 月数据，`attendance_perf`）：同数据集上 HTTP 月报 20 次，升序第 19 个 **0.4976 s**（中位 0.2069 s），目标 ≤ 1 s。详见 VERIFICATION.md。
- 数据库层（建库、约束、视图、权限、写事务、EXPLAIN）由 `db/` 交付并自验（`db/README.md`、`db/PERF.md`）。
- 浏览器端到端（A20 与六页面接入）由前端 `web/` 与联调验收负责。

## 7. 已知边界

- 单账号仅一个会话？不限制：同一账号可多会话，但禁用会清空该账号全部会话；会话不跨进程（单实例部署）。
- 固定班次 09:00–18:00 为常量（`rules.hpp`），按 docs/03 要求，改班次前应先引入按日期生效的规则表。
- 待核实加班（`WAIT_VERIFY`）与未批准申请不计入月报/导出的加班时长；月报统计截止日之后的加班也不计入。
- 不实现 CSV 导出等 P1；不实现历史时点回放与封账。
- 演示口令/数据库账号口令见 `db/README.md`（仅本地演示；正式部署必须更换并通过环境变量注入）。
