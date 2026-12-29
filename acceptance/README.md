# 验收测试套件（acceptance/）

独立于开发负责人的全量验收与回归验证，覆盖 `docs/06` 的 A01–A21（含 2026-12-29 日历初始化节假日规则复验）与 `docs/02`–`docs/04` 契约。
最近一次正式记录见 [docs/07-验收记录.md](../docs/07-验收记录.md)，本次证据在 `acceptance/evidence/20261229-calendar/`。

## 一键运行

```bash
cd /home/lsir/数据库课程设计
bash acceptance/run_acceptance.sh
```

运行结束后：
- 终端与 `SUMMARY.txt` 给出每一步 PASS/FAIL；**全部 PASS 时退出码为 0**。
- 证据写入 `acceptance/evidence/<时间戳>/`（可用 `ACC_EVIDENCE_DIR=...` 指定目录）。

### 环境与隔离

- 完全使用**私有隔离环境**：独立 MySQL 数据目录 `/tmp/att-acceptance-mysql`（端口 `3317`）、私有后端端口
  `18181`（API 验收）、`18182`（A19 性能）、`18183`（会话闲置，`ATTENDANCE_SESSION_IDLE_MINUTES=1`）。
  不触碰团队共享的 `3307` / `8080`。
- 脚本默认在结束时停止上述私有服务与私有 MySQL（`ACC_KEEP_RUNNING=1` 可保留现场）。
- 需要：`g++`/`make`、本机 `mysqld`（MySQL 8）、`mysql` 客户端、Python 3、Node（全局 `playwright-cli`
  自带的 `playwright`/Chromium，脚本通过绝对路径引用）。
- 依赖的版本与二进制哈希、`web/dist` 构建时间写入每次运行的 `SUMMARY.txt`。

### 可调环境变量

| 变量 | 默认 | 说明 |
|---|---|---|
| `ACC_EVIDENCE_DIR` | `acceptance/evidence/<时间戳>` | 证据目录 |
| `ACC_DB_DIR` / `ACC_DB_PORT` | `/tmp/att-acceptance-mysql` / `3317` | 私有 MySQL 数据目录与端口 |
| `ACC_API_PORT` / `ACC_PERF_PORT` / `ACC_IDLE_PORT` / `ACC_HOLIDAY_PORT` | `18181` / `18182` / `18183` / `18184` | 私有后端端口（`18184` 仅用于 A21 节假日目录覆盖补充） |
| `ACC_KEEP_RUNNING` | `0` | `1` 时结束时保留私有服务与 MySQL |
| `ACC_DB_PASSWORD` / `ACC_DB_ADMIN_PASSWORD` | 演示库默认值（见 `db/README.md` §3） | 仅用于隔离实例 |

## 套件组成

| 文件 | 职责 |
|---|---|
| `run_acceptance.sh` | 编排：`make clean && make` 构建 → 初始化私有 MySQL + 演示库 → `db/tests/run_all.sh` → 装载 100×12 性能库 + EXPLAIN → 启动私有服务 → API 验收 → A21 节假日目录覆盖补充（另起 18184）→ A01 重启 → A19 性能 → 会话闲置 → 重置演示库后 UI 验收 → 汇总 |
| `api_acceptance.py` | A02–A18 与 A21 服务端/数据库侧 **222** 项断言（含契约/分页、全月已批假 D=0、并发打卡/审批、失败回滚、权限、日志敏感值；A21 覆盖 2027-01、2026-10、2099-01 周末回退与重复初始化保留人工调整），输出 JSON |
| `holiday_dir_check.py` | A21 补充 9 项：`ATTENDANCE_HOLIDAY_DIR` 覆盖（2030-01 自定义休息/补班）、损坏年份文件（2031-01）整年回退与 `[warn]` 日志 |
| `restart_check.py` | A01：重启前后旧 Cookie 失效、数据与日详情保持不变 |
| `perf_acceptance.py` | A19：100 人 × 12 个月，预热 5 次后 HTTP 全员月报 20 次，升序第 19 个 ≤ 1 秒 |
| `session_idle_check.py` | 会话闲置过期（令 `ATTENDANCE_SESSION_IDLE_MINUTES=1`，等待 65 秒验证 401；等价默认 30 分钟逻辑） |
| `ui_acceptance.cjs` | A20 与六页面浏览器端到端（独立 headless Chromium）：登录/错误口令、今日与月历、日详情、我的申请、我的月报、刷新/后退、断网错误与恢复、双击打卡仅一条、早退二次确认、审批对话框批准、月报 75.00%/33.33%、基础资料三页签、员工月历、禁用账号旧会话回登录页、390px 各页无横向溢出、无未捕获 JS 异常；截图存 `ui/` |

> `api_acceptance.py` 会在私有演示库上按时钟顺序制造数据（新增部门/人员/申请、删除再补一天日历等），
> 只能用于隔离实例；不要指向共享 `3307`。UI 验收前脚本会再执行一次
> `db/dev_instance.sh init --reset --demo` 恢复干净演示库。

## 证据目录内容

| 文件 | 内容 |
|---|---|
| `SUMMARY.txt` | 环境、版本/哈希、各步骤 PASS/FAIL、总结果 |
| `01-build.log` | `make -C backend` 输出 |
| `02-db-init.log` | 私有实例初始化 + 演示数据（空库重建） |
| `03-db-tests.log` | 种子/视图 30、约束 63、权限 16、写事务 3 |
| `04-perf-load.log` / `04-explain-perf.txt` | 100×12 性能数据装载、`db/tests/explain.sql` 执行计划 |
| `05-server-*.log` | 私有后端服务的访问日志（用于 A18 敏感值检查） |
| `06-api-acceptance.log` / `06-api-results.json` | 222 项 API 断言逐条结果与按 A 编号汇总（含 A21） |
| `06b-holiday-dir.log` / `06b-holiday-dir.json` | A21 补充：节假日目录覆盖与损坏文件回退（9 项） |
| `07-a01-restart.log` / `07-restart-state.json` | A01 重启测试 |
| `08-perf-acceptance.log` / `08-perf-results.json` | A19 原始 20 次耗时与统计 |
| `10-session-idle.log` / `10-session-idle.json` | 会话闲置检查 |
| `09-ui-acceptance.log` / `09-ui-results.json` / `ui/*.png` | A20 逐条结果与桌面/移动端截图（19 张） |

## 已知口径与限制

- **测试时钟**：脚本用 `ATTENDANCE_ENV=test` + `ATTENDANCE_TEST_NOW_FILE` 控制时间；正式运行不设置这两个变量。
- **月报缺日历**：按 R1“月报不得静默跳过”，月报对所选月份在职交集内的**整月**做完整性检查；未来月未初始化
  日历也返回 409 `CALENDAR_INCOMPLETE`（补齐后若尚无已结束日期，`cutoff_date` 为 null、比率为 null）。
- **A19 数值**：在无并发负载的私有环境实测（见 `SUMMARY.txt`）；有共享负载时仍满足 ≤1 秒（`backend/VERIFICATION.md`）。2026-12-29 起性能库按 2026 节假日规则为 248 个工作日（48,826 punch / 516 已批申请）。
- **A21 与验证细节**：2026-06-19 为端午节休息，旧用例中以 6/19 为工作日的日期已改用 6/17、6/23；验收脚本固定先 `make clean` 再构建，避免头文件变更后的旧对象污染被验二进制。
- **会话闲置**：默认 30 分钟，验收以 1 分钟配置等待 65 秒验证同一判定逻辑，不实际等待 30 分钟。
- **A20** 用独立 headless Chromium 与前端联调用的手动浏览器会话互不干扰；脚本验证的是接入正确性，
  不重复前端已交付的视觉验收。
