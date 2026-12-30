# 2026-12-29 t13 A24 待审批基线（5→6）资产自检

本目录是任务 t13（按主管对 R8 的裁定把 A24 待审批基线由 5 改为 6）的自检记录，**不是正式验收**。
完整 A22–A26 与 A01–A21 回归、UI 验收在联调验收任务（第 8c 步及之后）执行，以该次生成的 `08c-*` 证据为准。

## 变更

- `acceptance/expansion_acceptance.py`
  - 第 269 行：全体 12/28 summary 期望 `pending_approvals=6`、`pending_breakdown={leave:2, fix:3, overtime:1}`。
  - 第 388/392/393 行：休息日 12/26 summary 期望 `pending_approvals=6`、`pending_breakdown={leave:2, fix:3, overtime:1}`，标签注明含 `seed/02` #1 补卡。
  - 部门 2 仍为 1（leave0/fix1/overtime0，第 333–334 行）；不存在部门仍为 0（第 362–363 行），均不变。
- `acceptance/README.md` 第 66 行：A24 摘要更新为“待审 6：假 2、补 3、加班 1”，并注明补卡含 `seed/02` #1、R8 不按日期过滤。
- `acceptance/evidence/20261229-t3-assets/README.md`：补充“口径说明”，声明该目录 mock 自检生成于 t12 修订前，
  日志中的“待审仍 5”与 `fix:2` 为历史快照，不改写原始日志，当前断言以本任务更新为准。

## 口径来源（静态核对，无 DB/实现改动）

fresh `seed/01` + `seed/02` + `seed/05`、时钟 2026-12-28 10:00 下：

- 请假待审逻辑组 2：9104（PERSONAL）、9201 组（ANNUAL，3 行按组计 1）；
- 补卡待审 3：`seed/02` #1（E01 2026-06-10 FIX_OUT）、9101（FIX_OUT）、9107（FIX_IN）；
- 加班待审 1：9303（E02 2026-12-23 18:30–20:00）；
- 合计 `pending_approvals=6`，`pending_breakdown={leave:2, fix:3, overtime:1}`。

种子文件行号：`db/seed/02_demo.sql:75`；`db/seed/05_demo_2026_12.sql:144,147,150,151-153,162`。

## 自检（见 `selfcheck.log`）

- `python3 -m py_compile acceptance/expansion_acceptance.py` → PASS。
- AST 读取 A24 `exp` 字面量 → `6 {'leave': 2, 'fix': 3, 'overtime': 1}'`；休息日断言同行值 → PASS。
- 检索当前资产（`expansion_acceptance.py`、`README.md`）无 `pending_approvals=5` / `fix:2` / `待审 5` 残留。
- `git diff --check -- acceptance` → PASS。
- 未执行：实际 API 第 8c 步（实现验收）、Playwright/UI、数据库实例启动；不触碰共享 3307/8080。
