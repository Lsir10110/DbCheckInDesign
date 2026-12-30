# 阶段 4 设计评审与审计报告（A22–A26 前端 / P0 扩展）

*Reviewed in one pass instead of two independent reviews, because this delegated run can't start helper agents.*

- 评审对象：`web/`（`web/dist` 由最终源码重建于 2026-12-30 03:58:55；`web/src` 无晚于 dist 的修改）
- 评审时间：2026-12-30（UTC+8）；最终验收运行 03:59–04:08
- 评审范围：admin `/dashboard` `/approvals` `/reports` `/base`、employee `/today` `/requests` `/report`、`/change-password`、登录与各弹层；375 / 768 / 1024 / 1440 宽度
- 方法：impeccable critique（委派内联，Assessment A）+ audit（`detect` 扫描、`measure align/optical`、Playwright 无障碍/对比度探针、53 张截图逐页评审）；不修改实现
- 证据：最终运行 `../20261230-t9-final/`（`SUMMARY.txt` ALL PASS；`stage4/` 53 张截图与 `stage4-results.json`；`09b-stage4.log` 17/17）；本目录探针与扫描结果
- 结论：**通过阶段 4 门禁**——无 P0/P1；2 个 P2、4 个 P3 记录为下一轮改进项，不阻塞本轮验收。评审期间发现并已关闭的 P1 见文末“已关闭缺陷”。

## 一、设计评审（critique）

### The short version

这套考勤管理界面有明确的“出勤簿”气质：暖纸底色、赤陶主色、克制的中文排版和大号数字，使“今日出勤、待审、月报”这类高频数据一眼可读；组件、状态词与弹窗模式统一，键盘、减少动效与读屏基础属性都能工作。主要问题集中在**移动端审批队列的重复计数**和**多日假审批弹窗的层级与折叠**：信息重复占掉了首屏或把决策按钮推到折叠以下。整体是“Good”，不是“Excellent”——它高效、克制，但审批这个最关键的场景还可以更安静、更果断。

### Does it feel made for this product?

是。月报的“完整出勤率 / 应到 / 缺卡 / 请假 / 加班（小时）”、逐日冲突检查、加班“待核实”、一次性临时密码重置与强制改密页，都是考勤业务特有的语义，而不是通用后台模板。暖纸底 + 赤陶强调色、数字的等宽排版、底部 5/3 项移动导航贯穿所有页面，产品身份清晰且可识别。

### 自动化扫描

- `impeccable detect --json web/src` → `[]`（exit 0）；`http://127.0.0.1:18181/login` 在 1440x900 与 390x844 两个视口均 `[]`。`measure align` 在登录页 1440x900（38 元素 / 32 组）与 390x844（22 元素 / 16 组）均 0 findings；`measure optical` 1440x900（34 元素 / 8 组）0 findings。原始输出见 `detect-web-src.json`、`detect-login-1440.json`、`detect-login-390.json`、`measure-align-login-*.txt`、`measure-optical-login-1440.txt`。
- 限制：`detect` 的 URL 扫描没有登录态，只能扫登录页；登录后的页面用阶段 4 的 53 张截图与 Playwright 探针评审。CLI 未跑 live overlay（委派运行跳过 overlay/快照）。
- 误报：自定义无障碍探针把 `#new-department-name` 报为“无标签输入”，人工核对 `web/src/pages/base.tsx:174` 的 `FieldLabel htmlFor` 关联后确认为探针误报，不计入问题。

### What's working

- **数据层级清楚，数字优先。** 工作台 4 张 KPI 卡、近 7 天折线、异常入口与月报指标都以数字为主角，副标题用一句话交代口径（“按固定班次 09:00–18:00 统计。数据以服务端时间为准，待审申请不计入已出勤。”）；月报首屏同理。
- **错误预防与恢复流程完整。** 加班/请假提交前的日期与冲突校验、多日假的逐日冲突检查、审批只读提示、重置密码的两步一次性展示、强制改密页的安全提示彼此一致；阶段 4 的 17 项（含临时密码不落 URL/存储/控制台、旧会话撤销）全部通过。
- **状态词与可访问性基础扎实。** 待审批/已批准·待核实/已撤回、缺卡/缺勤/请假等状态都有文字而非只靠颜色；主流程 Tab 可完成（登录 → 趋势点 → 查看异常 → Esc），焦点环可见，`prefers-reduced-motion` 下全局过渡被抑制（实测 0.15 s → 0.00001 s），375 底部导航分别为 5 项（管理员）与 3 项（员工）。

### Worth fixing (2)

**F1｜多日假审批弹窗把同一个请假范围说了三遍，决策按钮被推到折叠以下**
在 1440x960 下，弹窗顶部已有“日期 12月29日–12月31日 / 请假范围 共 3 个工作日”，下方又完整重复一个“整组请假范围与计入工作日 / 12月29日–12月31日”面板及两段说明；“通过/驳回”在 DialogFooter，位于 `max-h-[min(92dvh,760px)]` 的可滚动区底部，首屏看不到。评审截图 `../20261230-t9-final/stage4/1440-approvals-multiday-review.png` 中，可见区域止于“逐日冲突检查”的加载项，底部栏未出现。这不是阻断（可滚动，阶段 4 通过），但审批是管理员风险最高的动作，应当减少重复、把决策固定在可见处。详见审计 F1。

**F2｜移动端审批首屏几乎被“计数”和指标占满，队列第一条在折叠以下**
375x900 下依次出现：标题+副标题、“待审批 4”胶囊、4 格指标条（“队列中待审批 4 条 / 今日提交 4 条 / 累计通过 9 条 / 累计驳回 1 条”）、状态筛选（待审批 4 / 已处理 12 / 全部 16）、类型筛选（全部类型 4 / 请休假与补卡 4 / 加班 0）；同一批数字出现三到四次，第一条申请从约 y=590 才开始。截图 `../20261230-t9-final/stage4/375-admin-approvals.png`。建议移动端合并为一个计数和一行筛选，把次要指标折叠。详见审计 F2。

### Polish (4)

- **F3｜“全部类型”的数字其实随状态范围变化。** 待审批范围下显示“全部类型 4”，但全体 16 条；切到“已处理”又变成 12。`web/src/pages/approvals.tsx:1252-1270`；建议文案标清“本范围全部类型”或改为全局计数。
- **F4｜标签页触发器高 23px，略低于 24px 目标尺寸基线。** `web/src/components/ui/tabs.tsx` 的 `h-[calc(100%-1px)]`；在“部门/人员/工作日历”和“请假与补卡/加班”两处实测均为 23px（`a11y-probe.json`）。WCAG 2.2 SC 2.5.8 的间距例外可能适用，但直接 `min-h-6` 更稳妥。
- **F5｜新页面仍有 43 处 TSX 硬编码十六进制颜色。** 集中在 `web/src/pages/base.tsx:162,186,449,820`（`#f4f1ea`、`#fbfaf7`）及日历页；token 体系存在，但新代码未完全复用；深色模式未定义色值且不在本轮范围。建议映射到语义 token 或补齐品牌 surface token。
- **F6｜移动端“我的申请”筛选区占了近半屏。** 标题+CTA+页签 + 5 个状态 chip + 2 个时间 chip + “当前显示 3 条”之后，第一张卡片从约 y=495 开始（`../20261230-t9-final/stage4/375-employee-requests.png`）；建议默认只显示“全部/待审批/已通过”，其余收进“更多筛选”。详见审计 F3–F6。

### How different visitors fare

- **经常处理审批的管理员（Alex）：** 工作台、异常名单和导出很快；但多日假审阅与移动端队列需要多一次滚动，且没有批量审批或审批快捷键，重复处理 5–10 条申请时效率受限。
- **依赖键盘/读屏的用户（Sam）：** 登录 → 趋势点 → 查看异常 → Esc 的键盘路径通过，焦点环可见；主要扣分是 23px 的标签页目标尺寸；读屏的实时状态播报（toast/加载/错误）尚未用真实读屏器验证。
- **单手使用手机、随时被打断的员工（Casey）：** 底部 3/5 项导航在拇指区，强制改密页和一次性临时密码清晰；但“我的申请”的筛选条较密，审批首屏需要滑动才能看到待办。

### Design health: 30 of 40, good

| 维度 | 分数 | 提高分数要修的项 |
|---|---|---|
| 1 你能知道发生了什么 | 3 | F2 重复计数；F3 类型计数口径 |
| 2 说的是用户的语言 | 3 | “待核实”“完整出勤率”等术语在少数页面缺少就地解释 |
| 3 可以撤销与退出 | 3 | 审批/驳回/撤回不可撤销，仅靠二次确认 |
| 4 一致 | 4 | — |
| 5 预防错误 | 4 | — |
| 6 不用记东西 | 3 | 审批时范围/规则在弹窗内保留，但摘要重复反而增加扫描 |
| 7 老手更快 | 2 | F1/F2；无批量审批与快捷键 |
| 8 没有多余内容 | 3 | F1 重复摘要；F2 重复指标 |
| 9 帮助从错误恢复 | 3 | 错误文案、重试与表单保留良好；个别后端错误仍需用户理解 |
| 10 需要时有帮助 | 2 | 仅有内联提示，无搜索帮助或帮助中心 |

认知负荷检查：8 项中 3 项不通过（单一焦点、视觉层级、最少选择），属“中等（尽快处理）”。

### Worth thinking about

- 对审批队列来说，唯一必须一直显示的数字是不是“待审批数”？其余指标能否只在桌面卡片区出现，移动端折叠进“更多”？
- 多日审批默认展示“范围 + 逐日结果”是否足够？当 3 天都没有冲突时，是否只显示“无冲突”一行，把逐日明细放进可展开区？
- “已批准·待核实”对员工意味着什么——是否需要在列表内直接说明“待下班卡核实后计入加班时长”，而不是让员工去月报里猜？
- 批量审批是否在本轮范围之外？如果将来加入，必须仍保留逐日冲突结果与整组原子性，不能让“批量”绕过审批规则。

> Not saved to Impeccable: 委派运行的 critique 规则要求跳过快照持久化；本次报告保存在验收证据目录 `acceptance/evidence/20261230-t9-review/`。

---

## 二、技术审计（audit）

### Audit Health Score

| # | 维度 | 分数 | 关键发现 |
|---|------|------|----------|
| 1 | Accessibility | 3 | 标签页目标 23px 低于 24px 基线（F4）；其余名称/标签/键盘/对比度通过（探针限制见文末） |
| 2 | Performance | 3 | 单包 759 KB JS + 271 KB CSS，dist 11 MB（字体 4.5 MB）；无第三方脚本，未见明显性能缺陷，未做运行时 profile |
| 3 | Theming | 3 | 语义 token 体系存在，但 TSX 仍有 43 处硬编码 hex（F5），无深色色板（不在范围） |
| 4 | Responsive Design | 3 | 375/768/1024/1440 无横向溢出，底栏 5/3 项；F4 目标尺寸、F2/F6 移动信息密度 |
| 5 | Implementation Integrity | 4 | `detect` 源码与登录页 0 findings；领域语义与状态模型自洽、非通用模板 |
| **Total** | | **16/20** | **Good**（无 P0/P1，评级不被封顶） |

**Implementation Integrity Verdict：PASS。** 工作流是围绕考勤事实构建的：多日假整组审批、逐日冲突预检、加班有效卡重合按秒向上取整后的“待核实”、月报口径与导出、一次性临时密码与强制改密页都能从界面直接读到；`detect` 源码/登录页、`measure align/optical` 登录页均未报实现反模式。未发现可替换为任何通用后台的“模板感”证据。

### Executive Summary

- Audit Health Score: **16/20（Good）**
- Total issues: **6**——P0 0 / P1 0 / P2 2（F1、F2）/ P3 4（F3–F6）
- Top issues：F1 多日假审批弹窗重复摘要、决策按钮在折叠以下；F2 移动端审批首屏重复计数挤压队列；F4 标签页触达目标 23px。
- Recommended next steps：下一轮先做 `/impeccable layout`（F1/F2）与 `/impeccable adapt`（F4/F6），再做 `/impeccable clarify`（F3）与 `/impeccable colorize`（F5），最后 `/impeccable polish`。本轮不修（验收只读），不阻塞交付。

### Detailed Findings by Severity

| ID | 严重度 | 问题 | 位置 | 类别 | 影响 / 标准 | 建议 / 命令 |
|---|---|---|---|---|---|---|
| F1 | P2 | 多日假审批弹窗同一请假范围/规则重复；操作栏在可滚动弹窗底部，1440x960 首屏不可见 | `web/src/pages/approvals.tsx:462-490`（重复面板）、`:719`（`max-h-[min(92dvh,760px)] overflow-y-auto`）、`:788-820` / `:1047`（DialogFooter）；截图 `../20261230-t9-final/stage4/1440-approvals-multiday-review.png` | 设计 / 层级、认知负荷 | 管理员必须滚动才能找到通过/驳回；重复信息拖慢高风险决策。Nielsen #8；无 WCAG 违规 | 保留一处摘要，删除重复面板或折叠；DialogFooter 吸底或压缩内容；冲突明细默认折叠为“无冲突/查看明细”。`/impeccable layout` |
| F2 | P2 | 移动端审批队列首屏重复展示待审批数（胶囊/指标/状态页签/类型筛选），第一条申请在约 y=590 才出现 | `web/src/pages/approvals.tsx:1179-1199`（指标条）及页头/筛选；截图 `../20261230-t9-final/stage4/375-admin-approvals.png` | 设计 / 移动信息密度 | 每次进入都要滑动，主任务被计数与筛选挤到折叠下；Nielsen #1/#8；无 WCAG 违规 | 移动端合并为单一待审数；次要指标（累计通过/驳回）折叠或移到“数据明细”；筛选行合并为一行。`/impeccable layout` |
| F3 | P3 | “全部类型”计数随状态范围变化（待审批显示 4，全体 16；已处理显示 12） | `web/src/pages/approvals.tsx:1252-1270` | 文案 / 认知 | 容易被读成“全部申请共 4 条”；`viewRequests.length + viewOvertimes.length` 只在当前 scope 内求和 | 文案标注“本范围全部类型”，或显示全局数并另标范围。`/impeccable clarify` |
| F4 | P3 | 标签页触发器实测高 23px（< 24px） | `web/src/components/ui/tabs.tsx`（TabsTrigger `h-[calc(100%-1px)]`）；`web/src/pages/base.tsx`（部门/人员/工作日历）与 `web/src/pages/my-requests.tsx`（请假与补卡/加班）；探针 `a11y-probe.json` | Accessibility | 低于 WCAG 2.2 SC 2.5.8 的 24×24 基线；间距例外可能适用，但触控舒适度不足 | 给触发器加 `min-h-6`（24px）或增大 TabsList 高度并复测。`/impeccable adapt` |
| F5 | P3 | TSX 仍有 43 处硬编码十六进制颜色（集中在 base.tsx 的 18 处与日历 11 处） | 例：`web/src/pages/base.tsx:162,186,449,820`（`#f4f1ea`、`#fbfaf7`）；`employee-calendar.tsx` 6 处、`attendance-calendar.tsx` 5 处 | Theming | token 体系未完全复用，改主题/对比色需多处改动；当前浅色主题无直接可见缺陷 | 映射到 `--card`/`--muted`/`--background` 等语义 token，或在 `index.css` 补品牌 surface token；`/impeccable colorize` |
| F6 | P3 | 移动端“我的申请”筛选条（5 个状态 + 2 个时间 chip）占近半屏，首张卡片从约 y=495 开始 | `web/src/pages/my-requests.tsx:481`（待审批 chip 区）、`:535` / `:573`（筛选）；截图 `../20261230-t9-final/stage4/375-employee-requests.png` | 设计 / 移动信息密度 | 高频查“待审批”时总要多滚一屏；8 个选项同时可见，超过工作记忆建议 | 默认展示“全部/待审批/已通过”，其余收入“更多筛选”；时间筛选改为下拉。`/impeccable adapt` |

### Patterns & Systemic Issues

- **审批页的“计数重复”是一个模式，而不是单点：** F2（页头 + 指标 + 页签 + 类型筛选）与 F1（顶部卡片 + 整组范围面板）都表现为“同一事实说多遍”。建议在 `approvals.tsx` 建立唯一数据摘要区，各区域只引用不重复。
- **新页面（t7 之后）与旧 token 的接缝：** F5 的 43 处 hex 集中在后加的 `base.tsx` 与日历组件，而其他页面大多使用语义类；属于新代码未完全继承既有 token。
- **移动端首屏：** 移动端普遍把桌面 MetricStrip 原样搬来，导致 F2/F6 的信息密度问题；后续新页面应在 `<sm` 收敛指标与筛选。

### Positive Findings

- 设计 token（`web/src/index.css` 的 `:root`）与语义色类被大部分页面复用；主色/表面色/状态色在桌面上对比度稳定。
- 关键业务规则在界面内可见：多日假逐日冲突、加班有效卡口径、月报统计截止与待核实不计入口径、一次性临时密码提示。
- 动效克制且尊重减少动效偏好；键盘主路径与焦点环实测可用；所有截图页面无横向溢出。
- 状态反馈完整：加载、空态、错误、重试、成功 toast、确认对话框在一轮真实流程中均有出现（见 `09b-stage4.log` 17/17 与 `../20261230-t9-final/stage4/`）。

### Recommended Actions

1. **[P2] `/impeccable layout`**：F1（多日假审批弹窗摘要/吸底操作栏）与 F2（移动端审批首屏合并计数、折叠次要指标）。
2. **[P2] `/impeccable adapt`**：F4（标签页 24px 最小高度）与 F6（我的申请移动端筛选收敛）。
3. **[P3] `/impeccable clarify`**：F3（类型筛选计数口径文案）。
4. **[P3] `/impeccable colorize`**：F5（硬编码 hex 映射到 token）。
5. **`/impeccable polish`**：以上完成后做最终收口并复跑阶段 4。

### Evidence（本目录与最终运行）

- 最终运行：`../20261230-t9-final/SUMMARY.txt`（`RESULT: ALL PASS`；API 228/228、A21 9/9、DB 扩展 65/65、A22–A26 259/259、A20 37/37、阶段 4 17/17；A19 p19=0.0588 s；会话闲置 6/6）；`../20261230-t9-final/09b-stage4.log`；`../20261230-t9-final/stage4/stage4-results.json`；`../20261230-t9-final/stage4/export-attendance-monthly-2026-12.xlsx`；53 张截图。
- 自动化扫描原始输出：`detect-web-src.json`（`[]`）、`detect-login-1440.json`（`[]`）、`detect-login-390.json`（`[]`）、`measure-align-login-1440.txt`、`measure-align-login-390.txt`、`measure-optical-login-1440.txt`。
- 无障碍/对比度探针：`a11y_probe.cjs`、`a11y-probe.json`、`contrast_probe.cjs`、`contrast-probe.json`（探针覆盖 admin 4 路由 + employee 3 路由 × 1440/375；对比度 14 组合 0 失败，dashboard 覆盖样本 33 文本节点中检查 20、9 无 rect、4 opacity 跳过）。
- 评审截图样例：`../20261230-t9-final/stage4/1440-approvals-multiday-review.png`、`../20261230-t9-final/stage4/375-admin-approvals.png`、`../20261230-t9-final/stage4/375-employee-requests.png`、`../20261230-t9-final/stage4/1440-admin-dashboard.png`、`../20261230-t9-final/stage4/375-admin-reports.png`、`../20261230-t9-final/stage4/1440-base-temp-password-masked.png`、`../20261230-t9-final/stage4/1440-change-password-forced.png`。

### Coverage & limits

- 未做：真实读屏器（NVDA/VoiceOver）播报验证、200% 浏览器缩放/文字缩放、真实手机与触控手势（含 pinch/拖拽）、Firefox/Safari、深色模式（本轮未定义）、3G 慢网、批量审批；阶段 4 的触控/响应式结论来自 headless Chromium 的 viewport 模拟与合成点击。
- 自动化扫描只在登录页有 URL 结果；登录后的页面依据阶段 4 截图与 Playwright 探针，未使用 live overlay。
- 探针运行于 t15 修复后的同一源码构建（`web/dist` 03:19:48，`web/src` 无更新）；最终全量运行于 03:58:55 重新构建的同一源码上复测，阶段 4 17/17 通过；两步之间无前端源码变化。
- 无障碍探针的“无标签控件”为 `#new-department-name` 一处误报（已核对 `base.tsx:174` 的 `FieldLabel htmlFor`）；对比度探针样本覆盖有限（dashboard 20/33 文本节点），不等于全站全状态。
- 本轮评审只读，未修改 `web/` 任何文件；未跑 imprint/polish。

### 已关闭缺陷（验收过程中的 P1，不进入当前 findings）

- **t15（P1）：加班申请弹窗打开即强制请求上月日历，fresh seed 下因未初始化的 2026-11 被阻断。** 由 frontend-dev 修复为“只自动请求当前月；其他月份仅在手选该月日期时按需加载，失败不阻断当前月；当前月缺失仍显示 CALENDAR_INCOMPLETE/补齐”。t9 在 fresh `seed/01+02+05`、时钟 2026-12-28、未初始化 2026-11 下复测：弹窗无 2026-11 请求、无 409/console error，默认日期 2026-12-28，提交按钮可用并完成真实提交/撤回；阶段 4 17/17 通过（`../20261230-t9-final/stage4/`）。已关闭，不阻塞验收。
