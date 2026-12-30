# 验收测试套件（acceptance/）

独立于开发负责人的全量验收与回归验证，覆盖 `docs/06` 的 A01–A26（A01–A21 回归 + 2026-12-29 P0 扩展 A22–A26）与 `docs/02`–`docs/04` 契约。
最近一次正式记录见 [docs/07-验收记录.md](../docs/07-验收记录.md)（2026-12-30 P0 扩展验收，§7），本次证据在
`acceptance/evidence/20261230-t9-final/`。
A22–A26 的服务端/数据层证据由 `run_acceptance.sh` 第 8c 步生成，前端阶段 4 证据由第 9b 步生成（见下文
“A22–A26 扩展验收”“2026-12-30 P0 最终验收结果”与“证据目录内容”）；设计评审/审计报告见
`acceptance/evidence/20261230-t9-review/REPORT.md`。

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
- 需要：`g++`/`make`、本机 `mysqld`（MySQL 8）、`mysql` 客户端、Python 3、Node 24、Playwright 1.66（2026-12-30 实测
  使用 pnpm 全局目录 `/home/lsir/.local/share/pnpm/global/5/node_modules/playwright` 与 Chromium 1259；脚本按候选
  路径动态加载）。headless Chromium 需要系统库：运行脚本对第 9、9b 步自动设置 `LD_LIBRARY_PATH`
  （默认 `/home/lsir/.local/share/oj-playwright/usr/lib/x86_64-linux-gnu`，可用 `PLAYWRIGHT_LIBS` 覆盖）；手工运行需自行设置。
- 依赖的版本与二进制哈希、`web/dist` 构建时间写入每次运行的 `SUMMARY.txt`。

### 可调环境变量

| 变量 | 默认 | 说明 |
|---|---|---|
| `ACC_EVIDENCE_DIR` | `acceptance/evidence/<时间戳>` | 证据目录 |
| `ACC_DB_DIR` / `ACC_DB_PORT` | `/tmp/att-acceptance-mysql` / `3317` | 私有 MySQL 数据目录与端口 |
| `ACC_API_PORT` / `ACC_PERF_PORT` / `ACC_IDLE_PORT` / `ACC_HOLIDAY_PORT` | `18181` / `18182` / `18183` / `18184` | 私有后端端口（`18184` 仅用于 A21 节假日目录覆盖补充） |
| `ACC_KEEP_RUNNING` | `0` | `1` 时结束时保留私有服务与 MySQL |
| `ACC_DB_PASSWORD` / `ACC_DB_ADMIN_PASSWORD` | 演示库默认值（见 `db/README.md` §3） | 仅用于隔离实例 |
| `PLAYWRIGHT_LIBS` | `/home/lsir/.local/share/oj-playwright/usr/lib/x86_64-linux-gnu` | 第 9、9b 步为 headless Chromium 追加的 `LD_LIBRARY_PATH`（`:...` 前置）；Firefox/Safari 等不在本轮范围 |

## 套件组成

| 文件 | 职责 |
|---|---|
| `run_acceptance.sh` | 编排：`make clean && make` 构建 → 初始化私有 MySQL + 演示库 → `db/tests/run_all.sh` → 装载 100×12 性能库 + EXPLAIN → 启动私有服务 → API 验收（A01–A21）→ A21 节假日目录覆盖补充（另起 18184）→ A01 重启 → A19 性能 → 会话闲置 → **8c P0 扩展（重装演示库 + 装载 `seed/05_demo_2026_12.sql` → `db_expansion_check.py` → `expansion_acceptance.py`）** → 重置演示库后 UI 验收（A20）→ 重置并装载 `seed/05` 后阶段 4 UI 验收（A22–A26/工作流第 4 阶段）→ 汇总 |
| `api_acceptance.py` | A01–A21 服务端/数据库侧全量回归断言（契约/分页、全月已批假 D=0、并发打卡/审批、失败回滚、权限、日志敏感值；A21 覆盖 2027-01、2026-10、2099-01 周末回退与重复初始化保留人工调整）。已按 P0 契约更新：LEAVE 多日假请求体与 201 完整 `RequestRecord`、`group_id`/`end_date`/`work_dates`/`days`/`leave_type`、`month` 过滤、日/月结果 `leave_type`、月报 `overtime_minutes`/`overtime_hours`、登录/会话 `must_change_password` |
| `expansion_acceptance.py` | **A22–A26 新增验收**（隔离 API + 数据库断言，证据 JSON）：A24 管理员工作台 → A25 Excel 月报导出 → A23 加班与核定 → A22 多日假与假种 → A26 密码修改/重置；含时钟顺序、并发、原子性、月报联动、xlsx 结构与错误 JSON、会话撤销、临时密码一次性等 |
| `db_expansion_check.py` | **数据层与迁移演练**：`overtime_request`/`attendance_request`/`account`/视图/索引/CHECK/FK/生成列/`att_app` 授权核对；`seed_05` 演示事实；约束负向测试（事务内回滚）；用旧结构夹具 + 旧演示数据在临时库 `attendance_mig_qa` 执行 `db/migrations/20261229_p0_expansion.sql` 两次（幂等）验证回填与 `MIGRATION CORE CHECKS: PASS`。仅传 `--mysql-socket` 时执行迁移演练 |
| `xlsx_expect.py` | 纯标准库 xlsx 解析器（`zipfile` + `xml.etree`）：共享字符串、数字/公式/内联字符串、`numFmt`，供 A25 校验工作表名/单元格/数字格式；`--self-test` 可独立自检 |
| `holiday_dir_check.py` | A21 补充 9 项：`ATTENDANCE_HOLIDAY_DIR` 覆盖（2030-01 自定义休息/补班）、损坏年份文件（2031-01）整年回退与 `[warn]` 日志 |
| `restart_check.py` | A01：重启前后旧 Cookie 失效、数据与日详情保持不变 |
| `perf_acceptance.py` | A19：100 人 × 12 个月，预热 5 次后 HTTP 全员月报 20 次，升序第 19 个 ≤ 1 秒 |
| `session_idle_check.py` | 会话闲置过期（令 `ATTENDANCE_SESSION_IDLE_MINUTES=1`，等待 65 秒验证 401；等价默认 30 分钟逻辑） |
| `ui_acceptance.cjs` | A20 与主要页面浏览器端到端（独立 headless Chromium，2026-12-30 为 37 项）：登录/错误口令、管理员落地 `/dashboard` 后导航至审批队列/月度报表/基础资料、今日与月历、日详情、我的申请、我的月报、刷新/后退、断网错误与恢复、双击打卡仅一条、早退二次确认、审批对话框批准、月报 75.00%/33.33%、基础资料三页签、员工月历、禁用账号旧会话回登录页、390px 各页无横向溢出、无未捕获 JS 异常；截图存 `ui/` |
| `ui_p0_acceptance.cjs` | **工作流第 4 阶段 / P0 前端验收（2026-12-30 新增，17 项）**：fresh `seed/01+02+05` + 时钟 2026-12-28、未初始化 2026-11 下，管理员 `/dashboard` 基线/异常名单、月报导出下载、审批合并筛选（待审 6 → 加班 1/请假与补卡 5/全部 6）、审批 9303 加班与 9201 多日年假、重置 E02 临时密码（一次性、不泄露）、临时密码登录强制改密（受限会话 403 → 改密 → 旧/临时密码失效）、员工 E01 新建/撤回单日年假与加班（默认日期 2026-12-28、无 2026-11 请求）、员工月报加班列、账户菜单改密、375/768/1024/1440 无横向溢出、375 底部导航 5/3 项、键盘（登录与趋势点 → 异常 → Esc）、reduced-motion（0.15s → 0.00001s）、无未预期 console/失败请求/HTTP≥400；截图 53 张、导出样本与结果 JSON 存 `stage4/` |

> `api_acceptance.py` 会在私有演示库上按时钟顺序制造数据（新增部门/人员/申请、删除再补一天日历等），
> 只能用于隔离实例；不要指向共享 `3307`。UI 验收前脚本会再执行一次
> `db/dev_instance.sh init --reset --demo` 恢复干净演示库。

## A22–A26 扩展验收（2026-12-29 P0，docs/09 第 10 节冻结口径）

第 8c 步重置演示库后装载 `db/seed/05_demo_2026_12.sql`（10 条申请、4 条加班、102 条 12 月打卡、账户两标志全 0），
时钟先置 `2026-12-28T10:00:00+08:00`，再按 **A24 → A25 → A23 → A22 → A26** 顺序执行；各段自行切换并恢复时钟。

| A 编号 | 需求 | 自动化位置 | 关键验收点（摘要） |
|---|---|---|---|
| **A22** | 多日假与假种 | `expansion_acceptance.py::a22_leave`；`api_acceptance.py` 回归；`db_expansion_check.py` D19–D26/D37–D39/D41 | 6/18–6/22 病假跨周末 → 仅 6/18、6/22 两行同组（group_id=首行 id）；201 返回完整 `RequestRecord`；`GET /requests` 按逻辑组一条、分页按组；6/23 整组批准、组内第二行 id 审批/撤回 404；驳回/撤回/重提；6/25–6/26 注入冲突卡后批准整组 409 `REQUEST_CONFLICT`（`conflict_dates`）并保持两行 PENDING；并发提交仅一组落库；跨月 12/30–1/4（E03，含元旦）批准前后 12 月 E03 77.27→85.00、1 月 0.00→null；月/日 `leave_type`；`NOT_EMPLOYED`/`NOT_WORKDAY`/`CALENDAR_INCOMPLETE`/`INVALID_FIELD`；待审假阻止打卡与 6/22 改休息（409） |
| **A23** | 加班申请与核定 | `expansion_acceptance.py::a23_overtime`；`db_expansion_check.py` D03–D08/D23/D29–D36/D42 | seed 4 条加班（9301 已批已核 4 分钟/0.07h；9302 已批待核；9303 待审；9304 已驳回）；`POST` 仅工作日、18:00 起、≤今天、同员工同日唯一、驳回/撤回可重提；E03 提交 12/23 18:00–18:02 待审→撤回→重提→驳回→重提→批准，12/24 0 分钟；批准后日状态不变、月报仅 `overtime_minutes`/`overtime_hours` 变化、E03 合计 6 分钟/0.10h；批准 E01 9101 补下班 18:05 后 9302 自动重核为 VERIFIED、18:05/0 分钟；时钟拨 12/22 验证已批/待审加班日期改休息 409（12/23 明天及以后）；预约/状态/错误字段 |
| **A24** | 管理员数据工作台 | `expansion_acceptance.py::a24_dashboard` | 12/28 汇总（应到 3/已打 2/请假 0/待审 6：假 2、补 3、加班 1；补卡含 `seed/02` #1 E01 6/10 FIX_OUT，R8 不按日期过滤）；趋势 12/21–12/27（出勤率 100/33.33/100/100/100，12/25 异常 1、周末 null）；异常列表 12/22（E02 ABSENT、E03 MISSING IN）与 12/25（E02 晚 15 早 5）；部门 1/2/999 过滤；权限 401/403；休息日/缺日历 409；`as_of`；错误日期 422；与 12 月系基线一致 |
| **A25** | Excel 月报导出 | `expansion_acceptance.py::a25_export`；`xlsx_expect.py` | 管理员下载真正 `.xlsx`（Content-Type/Disposition、可解析）；工作表“月报”，8 列“职工号/姓名/部门/应到/迟到/早退/请假/加班小时”，表头说明与统计截止 2026-12-27、生成时间；数据 E01/E02/E03 与月报逐列一致、合计行 55/7/4/2/0.07、H 列 0.00 格式；部门 1/2/999；2027-02 缺日历 409 `CALENDAR_INCOMPLETE`（28 天）后 `calendar/init` → 导出成功且 E2 为 `统计截止：—（尚无已结束日期）`；非管理员 403、匿名 401、month 非法错误 JSON；导出不改变月报 |
| **A26** | 修改/重置密码 | `expansion_acceptance.py::a26_password`；`api_acceptance.py` 回归 | 改密错误路径（旧密码错 422 `INVALID_OLD_PASSWORD`、10–64/不得同旧、缺 CSRF 403）；改密成功撤销本账号全部会话、清 Cookie、旧密码 401、新密码登录 `must_change_password=false`；管理员重置 e02 → 12 位含大小写数字临时密码、仅三字段、`Cache-Control: no-store`、旧会话/旧密码失效、DB 标志 1,0；受限会话仅允许 `GET/POST/DELETE /session` 与 `POST /session/password`（业务接口 403 `PASSWORD_CHANGE_REQUIRED`）；方案 A 一次消耗（登录后退出→再登录 401，DB 1,1；重置后新临时密码可再登录）；停用 e04 重置后仍 401；管理员改本人密码；`GET /employees`/日志/`password_hash` 不泄露临时密码；不存在账号 401 |

**单独运行**（需先有隔离库与 8c 数据准备，切忌指向共享 3307）：

```bash
python3 acceptance/db_expansion_check.py --mysql-port 3317 \
  --mysql-socket /tmp/att-acceptance-mysql/run/mysqld.sock \
  --mysql-password 'AttendanceAdmin_2026!' --out /tmp/db-expansion.json
python3 acceptance/expansion_acceptance.py --base http://127.0.0.1:18181 \
  --clock-file /tmp/att-acceptance-clock/clock --mysql-port 3317 \
  --mysql-password 'AttendanceAdmin_2026!' --server-log /tmp/expansion-server.log \
  --out /tmp/expansion.json
```

阶段 4 单独运行（前提：fresh `seed/01+02+05`、时钟 2026-12-28T10:00、API 在 18181，且**未初始化 2026-11**；
脚本不负责建库/起服务，完整可复现流程以 `run_acceptance.sh` 第 9b 步为准）：

```bash
mkdir -p /tmp/stage4-manual
ACC_BASE=http://127.0.0.1:18181 ACC_STAGE4_DIR=/tmp/stage4-manual \
LD_LIBRARY_PATH=/home/lsir/.local/share/oj-playwright/usr/lib/x86_64-linux-gnu \
node acceptance/ui_p0_acceptance.cjs
```

### 2026-12-30 P0 最终验收结果（本次）

- 全量 `bash acceptance/run_acceptance.sh`（03:59–04:08，UTC+8）：**RESULT: ALL PASS**，退出码 0。证据
  `acceptance/evidence/20261230-t9-final/`：API A01–A21 **228/228**、A21 目录补充 **9/9**、A01 重启、A19 p19
  **0.0588 s**（≤1 s；min 0.0286 / median 0.0351 / max 0.1077）、会话闲置 **6/6**、数据库扩展与迁移演练
  **65/65**、A22–A26 API **259/259**、A20 **37/37**、阶段 4 **17/17**；`SUMMARY.txt` 为 `RESULT: ALL PASS`。
- 后端干净构建（`make clean && make`），`attendance-server` sha256 前 16 位 `d2a60d37a784f44c`；`web/dist`
  由最终源码重建于 2026-12-30 03:58:55（`web/src` 晚于 dist 的修改 0；构建日志 `00-web-build.log`）。
- 阶段 4（第 9b 步，fresh `seed/01+02+05` + 时钟 2026-12-28T10:00，**未初始化 2026-11**）：管理员落地
  `/dashboard`，KPI/待审 6（假 2/补 3/加班 1）、趋势 12/22 → 异常名单 → 日详情、导出真实 .xlsx 并用
  `xlsx_expect.py` 校验、审批合并筛选（待审 6/加班 1/请假与补卡 5/全部 6）、审批 9303 加班（VERIFIED 0 分钟）与
  9201 多日年假、重置 E02 一次性 12 位临时密码并验证旧会话撤销与强制改密、员工新建/撤回单日年假与加班、员工月报
  加班 0.07 小时、账户菜单改密；375/768/1024/1440 无横向溢出、375 底部导航 5/3 项、键盘登录与趋势点 → 异常 → Esc、
  reduced-motion、无未预期 console/网络错误。53 张截图、导出样本、`stage4-results.json` 在 `stage4/`。
- 设计评审/审计：**无 P0/P1**；记录 2 个 P2、4 个 P3（多日假审批弹窗重复摘要/操作栏折叠以下、审批与“我的申请”
  移动首屏信息密度、标签页 23px 目标、审批类型计数口径、TSX 硬编码色），详见
  `acceptance/evidence/20261230-t9-review/REPORT.md`；阶段 4 门禁通过。
- 验收中关闭的缺陷：**t15（P1）** 加班申请弹窗打开即请求未初始化的上月 2026-11，fresh 环境被阻断；frontend-dev
  修复为只请求当前月、其他月份按需加载且失败不阻断后，t9 在 fresh 环境复测无 2026-11 请求/409、无 console error，
  默认日期 2026-12-28、提交可用，并完成真实提交/撤回（详见 `t9-review/REPORT.md` 文末）。
- 本轮修正的测试假设（非产品缺陷）：A05 加班联动需在提交待审加班后把时钟拨回（见下文“时钟”）；A22 跨月 12 月
  E03 期望修正为批准前 77.27%、批准后 85.00%；A24 `on_leave_by_type` 改为字段比较；A20 适配新管理员落地
  `/dashboard` 与“申请请假”文案；阶段 4 脚本对可见文本定位使用 `.filter({visible:true})`，键盘流程增加
  Shift+Tab 到“查看异常职工名单”按钮。

### 历史基线状态（2026-12-29，t3 交付时；实现合入前记录）

- 本任务只交付**可执行测试资产**；t3 完成时后端/前端 P0 实现仍在并行推进。`db_expansion_check.py` 可先在
  已含新结构的隔离库上自检；`expansion_acceptance.py` 的 A22–A26 端点/字段（`/session/password`、
  `/employees/{id}/password-reset`、`/overtime-requests*`、`/dashboard/*`、`/reports/monthly/export`、
  `must_change_password`、`leave_type`、`overtime_minutes` 等）在旧实现上会按预期失败，**不得据旧实现的
  失败把 A22–A26 记成通过**，也不得据失败把契约判为测试错误。实现合入后以第 8c 步真实日志/JSON 为准。
- 测试主机当前日期 2026-12-29、隔离库 `seed/03` 仅补当前自然月（12 月），因此 A22 的 6 月、2027-01 日历
  需由用例自行 `calendar/init`；A25 的 2027-02 缺日历场景也在用例内显式初始化。
- t3 资产自检快照见 `acceptance/evidence/20261229-t3-assets/`：`db_expansion_check.py` 在全新隔离库 65/65 通过；
  `expansion_acceptance.py` 对最小桩 API 运行 237 项（26 通过、211 项按预期失败、无运行期异常），仅证明脚本可执行，
  不是实现验收结论。A05 已补充“离职日早于待审加班 → 409 并带冲突日”的联动断言。
- **A24 待审批基线（2026-12-29 t13，按主管对 R8 的裁定）**：fresh `seed/01+02+05`、时钟 2026-12-28 10:00 下
  全体 `pending_approvals=6`（`pending_breakdown={leave:2, fix:3, overtime:1}`；补卡 3 = `seed/02` #1 E01 6/10
  FIX_OUT + 9101 + 9107）；部门 2 仍为 1（leave0/fix1/overtime0），不存在部门仍为 0，休息日 summary 仍为 6。
  原 5 口径已从当前断言与 README 清除；历史 mock 自检快照保留不改写，见
  `acceptance/evidence/20261229-t13-a24-baseline/`。

### A22–A26 断言与实现注意事项

- **时钟**：A22 起始 `2026-06-13`（6/18 转 6/18、6/23 转 6/23、12/28 转 12/28、2027-01-05 再回 6/13）；
  A23 全程 `2026-12-28`，仅“加班日期改休息”在 `2026-12-22` 对 12/23（明天）执行以免先命中日期范围校验；
  A24/A25 在 `2026-12-28`，A24 缺日历场景拨到 `2027-01-05`；A26 起始 `2026-06-13`。
- **A05 与加班联动的时钟回拨（测试专用）**：A05 先在时钟 2026-06-23 为 E93 提交 6/23 待审加班，然后拨回
  2026-06-13 再登记 `last_work_date=2026-06-22`，以构造“最后在职日早于已申请加班日”的 409（按 R1 最后在职日
  不得早于今天、R7 加班日不得晚于今天，正常前进时钟下该条件不可达；只有测试时钟能构造）。冲突验证后必须先拨回
  2026-06-23 撤回该加班，否则 `handled_at < submitted_at` 触发 `ck_overtime_handling`，撤回返回
  500 `DATA_INCONSISTENT`；撤回成功后再拨回 6/13 继续后续用例。`docs/06` A05/A22 的“离职与加班联动”因此只覆盖
  API 防御路径，未覆盖真实时间线。
- **管理员显示名**：`handler_name` 按既有约定为管理员登录名 `admin`（职工为姓名“周宁”等），契约文字“管理员”按实现约定解读。
- **R7 与 docs/06 A23 示例**：docs/02 R7 的校验顺序为“日期格式→今天及以后→日历存在”，故样例 `2027-01-05` 会先返回
  `422 DATE_OUT_OF_RANGE`；用例区分“未来缺日历日期”与“通过删除已有 12/26 日历行构造的纯缺日历”，不把
  2027-01-05 的 `CALENDAR_INCOMPLETE` 当作硬断言（详见 docs/07 与测试注释待确认项）。
- **A26 防御性 409**：重置非职工/管理账号的 `409 REQUEST_CONFLICT` 受 `ck_account_role_binding` 约束无法构造
  （ADMIN 必须无 employee_id），路径上实际返回 404/403；用例不伪造该断言，记入未覆盖项。
- **数据清理**：`expansion_acceptance.py` 只通过 API 与事务性 SQL 操作隔离库；注入的冲突卡会立即删除，
  A22 的重复/冲突提交不落库，A23 的撤回/驳回/重提保留为预期演示数据。运行 8c 后由第 9 步重置演示库并跑
  A20（6 月演示库），再由第 9b 步重置并装载 `seed/05` 跑阶段 4；9b 结束时演示库停留在阶段 4 修改后的 seed05 状态。
- **迁移演练**：`db_expansion_check.py` 仅当 `--mysql-socket` 指定时执行，临时库固定 `attendance_mig_qa`
  （若主库重名则加 `_mig`），finally 中删除（`--keep-migration-db` 可保留）；不使用主库、不 `--reset` 共享库。

## 证据目录内容

| 文件 | 内容 |
|---|---|
| `SUMMARY.txt` | 环境、版本/哈希、各步骤 PASS/FAIL、总结果 |
| `01-build.log` | `make -C backend` 输出 |
| `02-db-init.log` | 私有实例初始化 + 演示数据（空库重建） |
| `03-db-tests.log` | 种子/视图 37、约束 103、权限 19、写事务 4（`verify_seed_2026_12` 27 未装 seed/05 时 SKIP；终验 `SUMMARY.txt` 中该步骤的摘要文本为旧口径，以本日志为准） |
| `04-perf-load.log` / `04-explain-perf.txt` | 100×12 性能数据装载、`db/tests/explain.sql` 执行计划 |
| `05-server-*.log` | 私有后端服务的访问日志（用于 A18 敏感值检查） |
| `06-api-acceptance.log` / `06-api-results.json` | API 断言逐条结果与按 A 编号汇总（含 A21 与 A05 加班联动；断言数量以日志 `total=` 为准） |
| `06b-holiday-dir.log` / `06b-holiday-dir.json` | A21 补充：节假日目录覆盖与损坏文件回退（9 项） |
| `07-a01-restart.log` / `07-restart-state.json` | A01 重启测试 |
| `08-perf-acceptance.log` / `08-perf-results.json` | A19 原始 20 次耗时与统计 |
| `08c-expansion-db-init.log` | 8c 隔离库重建 + `seed/05_demo_2026_12.sql` 装载日志 |
| `08c-db-expansion.log` / `08c-db-expansion.json` | 8c 主库数据层/约束/授权 + 迁移演练（首次/幂等）逐条结果 |
| `08c-server-api-expansion.log` | 8c 私有后端访问日志（A26 敏感值泄露检查也读取它） |
| `08c-expansion-acceptance.log` / `08c-expansion-results.json` | 8c A22–A26 逐条结果（含失败项；按用例分组） |
| `10-session-idle.log` / `10-session-idle.json` | 会话闲置检查 |
| `09-ui-acceptance.log` / `09-ui-results.json` / `ui/*.png` | A20 逐条结果与桌面/移动端截图（19 张） |
| `00-web-build.log` | 验收前由验收人执行的 `npm run build`（`tsc -b && vite build`）输出；保证 dist 与最终源码一致 |
| `09b-stage4-db-init.log` / `09b-server-stage4.log` | 9b 重置演示库 + 装载 `seed/05`，以及阶段 4 私有服务日志 |
| `09b-stage4.log` / `stage4/stage4-results.json` / `stage4/*.png` / `stage4/export-attendance-monthly-2026-12.xlsx` | 阶段 4 的 17 项结果、53 张截图与导出样本 |

阶段 4 的设计评审/审计报告不随每次运行生成，当前版本保存在
`acceptance/evidence/20261230-t9-review/REPORT.md`，原始扫描/探针输出在同目录。

## 已知口径与限制

- **测试时钟**：脚本用 `ATTENDANCE_ENV=test` + `ATTENDANCE_TEST_NOW_FILE` 控制时间；正式运行不设置这两个变量。
- **月报缺日历**：按 R1“月报不得静默跳过”，月报对所选月份在职交集内的**整月**做完整性检查；未来月未初始化
  日历也返回 409 `CALENDAR_INCOMPLETE`（补齐后若尚无已结束日期，`cutoff_date` 为 null、比率为 null）。
- **A19 数值**：在无并发负载的私有环境实测（见 `SUMMARY.txt`）；有共享负载时仍满足 ≤1 秒（`backend/VERIFICATION.md`）。2026-12-29 起性能库按 2026 节假日规则为 248 个工作日（48,826 punch / 516 已批申请）。
- **A21 与验证细节**：2026-06-19 为端午节休息，旧用例中以 6/19 为工作日的日期已改用 6/17、6/23；验收脚本固定先 `make clean` 再构建，避免头文件变更后的旧对象污染被验二进制。
- **会话闲置**：默认 30 分钟，验收以 1 分钟配置等待 65 秒验证同一判定逻辑，不实际等待 30 分钟。
- **A20** 用独立 headless Chromium 与前端联调用的手动浏览器会话互不干扰；脚本验证的是接入正确性。
  2026-12-30 起 A20 适配管理员落地 `/dashboard`、合并审批队列的新导航（37 项）；视觉/响应式/键盘/减少动效由第 9b 步
  阶段 4 与 `acceptance/evidence/20261230-t9-review/REPORT.md` 覆盖，不在 A20 重复。
- **A22–A26 基线**：实现未合入前这些用例预期为红（见上文“历史基线状态”）；`db_expansion_check.py`
  的旧结构夹具（`db/tests/fixtures/pre_20261229/`）只用于迁移演练，不代表当前 `db/` 脚本。
- **A22–A26 未覆盖项（截至 2026-12-30）**：A26 的 `409` 防御路径（DB 约束无法构造，路径实际返回 404/403）；
  Excel 在真实 Office/WPS 中的打开/打印效果（仅用标准库解析校验结构/内容，不计算公式结果）；真实读屏器播报、
  200% 缩放/文字缩放、真实手机触控手势、Firefox/Safari 跨浏览器（阶段 4 使用 headless Chromium viewport 模拟）；
  批量审批（本轮无此需求）。前端 `must_change_password` 重定向/受限导航、工作台图表与异常名单、响应式与键盘路径
  已由第 9b 步阶段 4 覆盖；设计评审/审计无 P0/P1，P2/P3 改进项见
  `acceptance/evidence/20261230-t9-review/REPORT.md`。deps 中无 openpyxl/LibreOffice，故 `xlsx_expect.py`
  只校验包结构、共享字符串/数字/布尔、公式文本与数字格式。
- **工作台/A22–A26 时间口径**：A24 的 `as_of`/`generated_at` 仅校验存在（或格式），不绑定具体实现格式；
  A25 `G2` 仅校验 `生成时间：YYYY-MM-DD HH:mm:ss` 格式（不固定时区字符串）。
