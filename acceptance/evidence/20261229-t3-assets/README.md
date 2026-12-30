# 2026-12-29 t3 测试资产自检（非正式验收）

本目录是任务 t3（验收矩阵与可执行测试资产）编写期间的自检证据，**不是对 P0 扩展实现的正式验收**。
正式验收以 `acceptance/run_acceptance.sh` 第 8c 步在实际实现上生成的 `08c-*` 证据为准。

环境：本机隔离实例 `127.0.0.1:3417`（数据目录 `/tmp/att-qa-db`，非共享 3307/8080；`db/dev_instance.sh init --reset --demo`
后装载 `db/seed/05_demo_2026_12.sql`）；测试脚本只读/事务性操作该隔离库；运行结束后实例已停止。

| 文件 | 内容 | 结果 |
|---|---|---|
| `selfcheck.log` | `bash -n`、`py_compile`、`xlsx_expect.py --self-test` | 全部 OK |
| `db-expansion.log` / `db-expansion.json` | `db_expansion_check.py` 在含新结构的全新隔离库上的自检 + 迁移演练（临时库 `attendance_mig_qa`，结束后删除） | `total=65 passed=65 failed=0` |
| `expansion-mock.log` / `expansion-mock.json` | `expansion_acceptance.py` 对 `/tmp/mock_api.py`（仅 POST/DELETE `/session`、POST `/session/password` 返回 200，其余 404 的最小桩）运行，用于验证脚本无运行期异常并能走完全部 237 项断言 | `total=237 passed=26 failed=211`（无 Traceback；211 项失败是桩未实现 A22–A26 新接口的预期基线，非实现验收结论） |

## 复现命令

```bash
cd /home/lsir/数据库课程设计
ATTENDANCE_DEV_DIR=/tmp/att-qa-db ATTENDANCE_DEV_PORT=3417 bash db/dev_instance.sh init --reset --demo
mysql --socket=/tmp/att-qa-db/run/mysqld.sock -uroot -D attendance < db/seed/05_demo_2026_12.sql
python3 acceptance/db_expansion_check.py --mysql-port 3417 \
  --mysql-socket /tmp/att-qa-db/run/mysqld.sock --mysql-password 'AttendanceAdmin_2026!' \
  --out /tmp/t3-db-expansion.json
# 桩 API（示例，临时文件，不在仓库内）
python3 /tmp/mock_api.py &   # 监听 127.0.0.1:19281
printf '2026-12-28T10:00:00+08:00\n' > /tmp/t3-clock
python3 acceptance/expansion_acceptance.py --base http://127.0.0.1:19281 \
  --clock-file /tmp/t3-clock --mysql-port 3417 --mysql-password 'AttendanceAdmin_2026!' \
  --out /tmp/t3-expansion-mock.json
```

## 口径说明（2026-12-29 晚补充）

- 本目录的 mock 自检运行于 t12 修订之前，日志/JSON 中 A24 休息日标签仍写“待审仍 5”，且当时断言
  `pending_approvals=5, pending_breakdown={leave:2, fix:2, overtime:1}`。按主管 t12 裁定（新鲜
  `seed/01+02+05`、时钟 2026-12-28 10:00），当前基线为 **6**（leave 2、fix 3、overtime 1，多出的补卡为
  `seed/02` #1）；`acceptance/expansion_acceptance.py` 与 `acceptance/README.md` 已更新。本目录日志作为历史
  自检快照保留不改写，不代表当前断言值；正式验收以第 8c 步新生成证据为准。

## 结论边界

- 证据只说明：测试资产语法正确、可执行，DB 检查在契约数据层上可全绿，扩展脚本在接口缺失时按预期失败且不崩溃。
- 不能据此说明 A22–A26 的实现通过；实现合入后需重新执行第 8c 步并以其真实结果更新 `docs/07-验收记录.md`。
