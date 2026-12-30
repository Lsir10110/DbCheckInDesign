# 出勤簿 Web 设计系统（DESIGN.md）

> 状态：生效（前端工作流阶段 1，2026-12-29）  
> 范围：`web/` 全部页面与业务组件；本轮重点覆盖 5 项 P0 扩展（多日假与假种、加班申请与核定、管理员数据工作台、Excel 月报导出、修改/重置密码）。  
> 维护：前端开发。阶段 4 验收由 qa-integration 独立完成；本文件不是验收记录，也不替代 `docs/04`、`docs/09` 的需求契约。

## 0. 结论摘要

- 本项目已经形成事实上的设计系统：暖纸色画布、墨色主操作、锈红品牌色（`--brand`）、六组状态色、Geist + Noto Sans SC、紧凑的 12/13px 正文、Lucide 图标和 Radix/shadcn 基础组件。**本轮不重新生成整套设计系统、不改 token、不新增运行时依赖。**
- 唯一 token 源是 `web/src/index.css`（`:root` 与 `@theme inline`）。本文件记录采用方式与增量约束，不复制第二份 token 文件。
- 未发现既有 `DESIGN.md`/`MASTER.md`/`design-system/`/`tokens.json`。`web/src/App.css` 是未引用的 Vite 模板遗留，**禁止作为规范来源**。
- 缺口集中在 4 类：**自绘 SVG 趋势图、管理员 5 项移动端导航、一次性临时密码展示、加班/多日假的卡片与审批展示**。处理方式见第 8 节；均为规则增量，不新增 UI 库、图表库、字体或 token。
- 图标一律使用 `lucide-react` 组件，**禁止用 emoji 或 勾、叉、箭头、星形等 Unicode 符号替代图标**。
- 本轮阶段 1 未修改任何业务页面/组件代码；只新增本文件。

## 1. 权威路径与优先级

| 层级 | 路径 | 角色 | 本轮处理 |
| --- | --- | --- | --- |
| 规范 | `web/DESIGN.md` | 采用方式、组合规则、视觉约束、缺口决定 | 新建（本文件） |
| Token | `web/src/index.css` | 唯一颜色/圆角/字体/缓动定义（`:root` 第 74 行起；`@theme inline` 第 9 行起） | 只读采用，不改 |
| 基础组件 | `web/src/components/ui/*`（28 个文件） | Radix + shadcn 封装；Button/Input/Dialog/Sheet/Tabs 等 | 只读采用；新页面不得整体换肤 |
| 常用业务组件 | `web/src/components/{app-shell,brand,page-header,metric-strip,status-pill,query-state,request-dialog,request-detail-sheet,day-detail-sheet,attendance-calendar,month-switcher}.tsx` | 既有页面视觉的标准样例 | 按需扩展；保持既有页面回归 |
| 页面样例 | `web/src/pages/{login,employee-today,employee-calendar,my-requests,approvals,report,base}.tsx` | 密度、文案、空/错/加载态的现成写法 | 复用 |
| 需求契约 | `docs/09`（已确认）、`docs/04`、`docs/06`（A01–A26） | 功能与页面要求 | 不修改 |
| 非规范 | `web/src/App.css`、`design-system/`（不存在）、`MASTER.md`（不存在） | — | 不采用；不生成 |

**优先级**：`docs/09`/`docs/04` 的功能约束 > 本文件与 token > 现有页面惯例 > 通用 UI 建议（ui-ux-pro-max 等）。发生冲突时以本文件第 8 节的决定为准，并在阶段 2 汇报中说明。

**不引入**：新的 UI 库、图表库（Recharts/Chart.js 等）、日期库、图标库、字体、暗色主题、DTCG token 文件、`design-system/` 目录。`ui-ux-pro-max` 仅用于缺口核对，其检索结果记录于第 8 节，**未使用 `--persist` 生成 MASTER/tokens**（避免覆盖既有事实规范）。

## 2. 阶段 1 检查记录（工作流第 1 节）

| 检查项 | 结论 | 证据 |
| --- | --- | --- |
| 是否已有 DESIGN.md / MASTER.md | 均无 | 全仓 `glob **/{DESIGN,MASTER}.md` 无命中；`web/` 下仅有 README 与本文件 |
| 是否已有 design-system / token 文件 | 无 | 无 `design-system/`、`*.tokens.json` |
| 实际 token 来源 | `web/src/index.css` | `@theme inline` 第 9 行；`:root` 第 74 行；`--brand` 第 111 行；`--status-normal` 第 115 行；`page-enter` 第 163 行；`prefers-reduced-motion` 第 187 行 |
| 是否存在多套冲突样式 | 无（`App.css` 未被引用） | `grep "App.css"` 在 `src/`、`index.html`、`vite.config.ts` 无命中；`main.tsx` 只 import `./index.css` |
| Tailwind / shadcn 配置 | Tailwind v4 + `radix-nova` + lucide | `components.json`（baseColor neutral、iconLibrary lucide）；`package.json`：tailwindcss ^4.3.5、radix-ui ^1.10.1、lucide-react ^1.96.0、react-router-dom ^7.18.8 |
| 基础组件清单 | 28 个 `components/ui` 组件 | alert-dialog、alert、avatar、badge、button、card、dialog、dropdown-menu、empty、field、input-group、input、label、progress、scroll-area、select、separator、sheet、skeleton、sonner、spinner、switch、table、tabs、textarea、toggle-group、toggle、tooltip |
| 图表能力 | 无图表库、无图表组件；`--chart-1..5` 仅定义未使用 | `package.json` 无图表依赖；`grep chart-` 只在 `index.css` |
| 图标体系 | 仅 lucide-react；装饰图标 `aria-hidden` | 全量 emoji 区段扫描 `src/**/*.tsx` 命中 0；`Spinner` 是本地封装的 `ui/spinner.tsx`，不是 lucide 图标 |
| 暗色主题 | 只有 `@custom-variant dark`，`:root` 之外无 `.dark` 取值 | `index.css` 仅一层 light 值；本轮不做暗色 |
| 现有字号/圆角使用频次 | 12px 最多（约 265 处）、13px 次之（37 处）；rounded-lg 41、rounded-2xl 22 | 说明 12/13/14 + 圆角 lg/xl/2xl 是事实密度；新增界面沿用 |
| 历史视觉证据 | 1280×900 桌面 + 390×844 移动已验收 | `docs/evidence/frontend-e2e.md`、`docs/evidence/frontend/desktop-*.png`、`mobile-390-*.png` |
| 当前工作树注意 | `web/src/pages/base.tsx` 已有未提交的密码显隐改动 | `git status`；阶段 2 修改该文件时保留该改动，不覆盖 |
| 现有 token 对比度 | 正文/次级文字/状态文字/图表色均达 AA；焦点环较低 | 见 3.6 实测表 |

## 3. Token 规范（采用既有值）

### 3.1 颜色

**唯一来源**：`web/src/index.css`。禁止在新代码里新增/改写颜色变量；禁止内联 hex 作为新样式（如 `bg-[#fbfaf7]`）。既有页面中的 `#fbfaf7`、`#f4f1ea`、`#f9f7f2` 属于历史写法，新增界面用对应 token 替代（见 8.12）。

#### 基础色

| Token | 值 | 用途 |
| --- | --- | --- |
| `--background` | `#fcfcfa` | 页面画布（暖白） |
| `--foreground` | `#18191b` | 正文、标题、主图标；趋势图主线 |
| `--card` / `--popover` | `#ffffff` | 卡片、对话框、抽屉、输入框底 |
| `--primary` | `#1c1d20` | 主按钮底（墨色） |
| `--primary-foreground` | `#fbfbf9` | 主按钮文字/图标 |
| `--secondary` | `#f3f1ec` | 次按钮、次级底色 |
| `--muted` | `#f3f1ec` | 弱底、代码块、骨架屏 |
| `--muted-foreground` | `#6b6963` | 说明、时间戳、坐标轴、占位 |
| `--accent` | `#f0eee8` | hover/选中浅底 |
| `--destructive` | `#b23b32` | 危险文字/图标；默认不铺满整块背景 |
| `--border` | `#e8e4dc` | 卡片描边、分割线 |
| `--input` | `#dbd6cd` | 输入框描边 |
| `--ring` | `#a39e94` | 焦点环；`focus-visible` 必须保留（见 3.6） |
| `--brand` | `#b4472f` | 品牌、当前激活、待审角标圆点、关键强调 |
| `--brand-soft` | `#f7ebe6` | 品牌浅底（选中态/强调底，配 `--brand` 文字） |
| `--paper` | `#f6f4ef` | 暖纸色装饰/纸感底 |

#### 侧栏色

| Token | 值 | 说明 |
| --- | --- | --- |
| `--sidebar` | `#f6f4ef` | 桌面侧栏、认证页画布（见 6.5） |
| `--sidebar-foreground` | `#48463f` | 侧栏正文 |
| `--sidebar-primary` / `--sidebar-primary-foreground` | `#1c1d20` / `#fbfbf9` | 侧栏主操作 |
| `--sidebar-accent` / `--sidebar-accent-foreground` | `#ebe8e1` / `#1c1d20` | 侧栏 hover |
| `--sidebar-border` | `#e6e2d9` | 侧栏描边 |
| `--sidebar-ring` | `#a39e94` | 侧栏焦点环 |

#### 状态色（语义固定，不得互换）

| 状态 | 文字/图标 | 浅底 | 语义 | 典型用途 |
| --- | --- | --- | --- | --- |
| normal | `--status-normal` `#2e6b52` | `--status-normal-soft` `#edf4ef` | 正常、完整、已通过、已核定 | 正常出勤、通过、已核定 |
| abnormal | `--status-abnormal` `#7a5808` | `--status-abnormal-soft` `#f8f2e1` | 异常、待审批、待核实、提醒 | 异常出勤、PENDING、WAIT_VERIFY |
| missing | `--status-missing` `#a34821` | `--status-missing-soft` `#faefe8` | 缺卡 | 缺上班卡/下班卡 |
| absent | `--status-absent` `#aa3d34` | `--status-absent-soft` `#f8ebe9` | 缺勤、已驳回、失败 | 缺勤、REJECTED、错误提示 |
| leave | `--status-leave` `#3c5d85` | `--status-leave-soft` `#edf2f8` | 请假 | 请假状态、假种标识 |
| rest | `--status-rest` `#6f6b63` | `--status-rest-soft` `#f4f2ee` | 休息、撤回、停用、中性 | 休息日、CANCELLED、停用 |

规则：

1. 状态色只能表达状态，不得当装饰色、图表数据线或普通按钮色。
2. 状态必须同时有文字（或图标 + 文字），**不得只靠颜色**；`StatusPill` 必须带 label。
3. 文字配浅底时用 `text-status-*` + `bg-status-*-soft`；描边用 `border-status-*/25` 或 `/20`（现有惯例）。不要用状态色做大面积背景。
4. 待审批数字角标用 `bg-status-abnormal-soft text-status-abnormal`；导航未读圆点用 `bg-brand`。

#### 数据色（预留）

| Token | 值 | 本轮用法 |
| --- | --- | --- |
| `--chart-1` | `#2e6b52` | 预留给未来多系列图表；本轮不用 |
| `--chart-2` | `#987018` | 预留；不得当文字色（白底 4.50，仅下限） |
| `--chart-3` | `#b4532a` | 预留 |
| `--chart-4` | `#aa3d34` | 预留 |
| `--chart-5` | `#3c5d85` | 预留 |

本轮趋势图为单系列，用 `--foreground` 墨线（原因见 8.2），避免与状态色语义冲突。不得新增 `--chart-6` 或自定义数据色。

#### 既有页面构成色（只读背景，不新增使用）

`#f2eee5`（登录左栏）、`#f9f7f2`（旧登录画布/加载画布）、`#f4f1ea`（审批头像底）、`#fbfaf7`（旧 hover/错误底）。新增界面一律改用 `bg-muted`/`bg-accent`/`bg-sidebar`/`bg-card`；如必须与紧邻旧组件衔接，用相近 token 而非再写 hex。

**暗色**：只有 light token；本轮不实现暗色模式、不新增 `.dark` 值。

### 3.2 字体与字号

- 字体栈（`index.css:10`）：`'Geist Variable'`, `'Noto Sans SC Variable'`, `'PingFang SC'`, `'Microsoft YaHei'`, sans-serif；标题同栈（`--font-heading: var(--font-sans)`）。不新增字体、不引入 display/serif 字体。
- **唯一例外**：临时密码展示使用 Tailwind 内置 `font-mono`（系统等宽栈，不新增字体文件/不新增 token），只为避免 `l`/`1`、`O`/`0` 混淆（见 6.5.3）。
- 数字使用 `tabular-nums`（KPI、图表数值、表格、日期时间、计数），避免跳动。
- 不斜体；新增界面不使用 11px 及以下字号（坐标轴最小 12px）。字重仅 400/500/600，无 700。

| 角色 | 字号/行高 | 字重/字距 | 用途 |
| --- | --- | --- | --- |
| 页面标题 | 26px，`sm:` 30px，leading ~1.15 | 600 / -0.035em | `PageHeader`（沿用） |
| 区块/面板标题 | 14–15px，leading 5–6 | 600 / -0.01em | “近七天出勤率”、异常名单标题 |
| 弹层标题 | 18px，leading 6 | 600 / -0.02em | Dialog/Sheet 标题（沿用 RequestDialog） |
| 卡片标题 | 13–14px | 500–600 | 申请卡片、员工姓名、结果卡 |
| 正文/描述 | 13–14px，leading 5–6 | 400，muted 用 `text-muted-foreground` | 页面描述、说明段落 |
| 表单输入 | 沿用 `ui/input`：移动端 16px、`md:` 14px | 400 | 防止 iOS 聚焦缩放；不要覆盖为 12px |
| 次级信息 | 12px，leading 4–5 | 400–500 | 时间、提示、表头、坐标轴、标签、按钮小号 |
| 指标数字 | 25px（移动端可 24px），leading 1 | 600 / -0.04em | KPI 主数字、完整率、时长；`tabular-nums` |
| 图表数据点标签 | 12px | 500–600 | 数值/异常人口播与 tooltip |

长文本：理由/说明用 `line-clamp-2`（卡片）或完整换行（详情）；不在按钮内折行。中文标点/间隔号用 `·`（如“请假 · 事假”）。

### 3.3 间距、布局与触控

- 4px 基准；新增小组件优先 `gap-1.5 / 2 / 3 / 4`、`p-3 / 4 / 5`。
- 页面容器（沿用 AppShell）：`max-w-[1220px]`、`px-4 sm:px-6 lg:px-10`、`pt-6 lg:pt-9`、`pb-28 lg:pb-12`（底部导航让位）。新增页面不得自行加大外层宽度。
- 区块间距：移动端 16px、桌面 20–24px；面板内边距 `p-4 sm:p-5`；卡片内元素 `gap-3`；表单字段 `gap-5`，字段内部 `gap-2`。
- 表格：表头 `h-10`、单元格 `py-3`，首列 `pl-2`、末列 `pr-2`；数值列右对齐（沿用 `report.tsx`）。
- 工具栏：`rounded-xl border bg-card px-4 py-3`，控件高 `h-9`，小号文字 12px（沿用月度报表）。
- 断点：`sm 640`、`md 768`、`lg 1024`（侧栏从 lg 出现）；验收宽度 375、390、768、1024、1280、1440。390 是 A24 必测。
- 触控：项目既有移动端主按钮基线为 **40px**（`h-10`，登录/申请对话框），底部导航整格 **64px**。新增界面沿用该基线，不全局“加大所有按钮”；图表数据点等小元素须提供至少 44×44 的不可见热区（见 6.2.4）。这是与通用 44px 建议的有意偏差，登记在 8.7。

### 3.4 圆角与层次

`--radius = 0.625rem (10px)`；`sm 6 / md 8 / lg 10 / xl 14 / 2xl 18 / 3xl 22 / 4xl 26`（`index.css:62` 起）。

| 用途 | 圆角 |
| --- | --- |
| 按钮/输入/Select/标签页触发器 | `rounded-lg`（10） |
| 状态 pill、类型 chip、计数角标 | `rounded-md`（8）；头像/圆点 `rounded-full` |
| KPI 卡、工具栏、明细块、报告卡 | `rounded-xl`（14） |
| 内容面板、表格容器、申请卡、登录卡 | `rounded-2xl`（18） |
| Dialog / AlertDialog / Sheet 面板 | 默认 `rounded-xl`；Sheet 由方向决定，不覆盖圆角 |

- **层次靠描边与底色**：`border-border + bg-card` 是主要分层；阴影只用现有极轻值（`shadow-[0_1px_2px_rgba(28,29,32,0.05)]`）。不新造大阴影、玻璃拟态、渐变按钮；页面背景不加装饰性渐变（登录页既有径向光晕保持不变）。
- 新代码不使用 `rounded-[Npx]` 任意值（现有品牌方块 `rounded-[10px]` 保持）。

### 3.5 动效边界

阶段 3（emil-design-eng）负责动效实现；阶段 1 先固定边界：

| 场景 | 时长/缓动 | 说明 |
| --- | --- | --- |
| 页面进入 | 220ms `--ease-out-strong`，opacity + 4px 上移（`.page-enter`，`index.css:163`） | 沿用，不叠加错峰/弹跳 |
| hover/按下/展开 | 150ms `--ease-out-strong`；按钮 `active:scale-[.97]` | 现有 Button 已内置 |
| Dialog / Sheet 开合 | 100ms / 200ms（shadcn 默认） | 不做长动画 |
| 数据加载 | Spinner/骨架；不整页闪烁 | 加载完成后不加数字滚动动画 |
| 图表 | 无入场动画、无常驻循环；选中态点放大 150ms | 首帧直接呈现，避免“先空后画”造成数据假象；refetch 不重播 |
| 降级 | `prefers-reduced-motion: reduce` 下时长 0.01ms | 已全局处理（`index.css:187`）；新组件必须沿用 CSS 过渡，不用 JS 强制动画 |

不做：视差、粒子、彩带、连续脉冲（除 Spinner）、自动轮播、hover 才显示关键信息。所有交互信息在键盘 focus/触屏 tap 下同样可见（见第 7 节）。

### 3.6 对比度实测与焦点环

以 body 15px、card `#ffffff`、bg `#fcfcfa` 计算：

| 组合 | 对比度 | 判定 |
| --- | --- | --- |
| foreground / bg、/ card | 17.13 / 17.59 | AAA |
| muted-foreground / bg、/ card、/ muted | 5.34 / 5.49 / 4.86 | AA |
| sidebar-foreground / sidebar | 8.59 | AAA |
| brand / bg、/ card | 5.26 / 5.41 | AA |
| primary-foreground / primary | 16.27 | AAA |
| destructive / card | 5.89 | AA |
| status 文字 / 对应 soft 底 | normal 5.62、abnormal 5.82、missing 5.30、absent 5.27、leave 6.03、rest 4.74 | AA |
| status 文字 / card | 6.29 / 6.51 / 5.99 / 6.13 / 6.78 / 5.30 | AA |
| chart-1..5 / card | 6.29 / 4.50 / 4.99 / 6.13 / 6.78 | AA（chart-2 仅下限） |
| border / card、input / card | 1.27 / 1.45 | 仅装饰/控件边界，不承载文字 |
| ring / card | **2.67**（非文本 3:1 未达） | 既有实现；不得移除焦点样式 |

**焦点环**：现有实现为 `focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50`。环本身对白底仅 2.67:1，属于既有可访问性缺口，但**本轮不静默改全局 token**。要求：

1. 所有新增交互元素必须保留/添加 `focus-visible` 样式，不得设 `outline: none` 后无替代。
2. 新增界面如需更稳的键盘可见性，可在局部用 `focus-visible:ring-2 focus-visible:ring-foreground focus-visible:ring-offset-2 focus-visible:ring-offset-background`（局部类，不改 token）。
3. 若阶段 4 将其判为 P1，在阶段 2 按上述局部方式修复并报告，不改 `--ring` 默认值。

## 4. 组件规范

**总原则**：先组合 `components/ui` 与业务组件，再新建复合组件；不整体重写基础组件外观。新增复合组件放在 `web/src/components/`，新页面放 `web/src/pages/`，保持现有命名风格（kebab-case）。

### 4.1 基础控件

| 控件 | 规则 |
| --- | --- |
| `Button` | 主操作 `default`（墨底白字，一个视区最多 1 个）；次操作 `outline`（`border-border bg-background`）；轻操作 `ghost`；危险操作 `destructive`（浅红底红字）用于删除/驳回类；`link` 仅正文链接。页面级按钮用 `h-9 px-3 text-[12px]`（沿用报表/审批）；行内/次要 `h-8 px-3 text-[12px]`；表单/对话框主次按钮 `h-10 sm:h-9`（沿用 RequestDialog）；图标按钮 `size-8`（移动端可 40px 命中区）。按钮内图标 `size-3.5`，文字与图标 `gap-1.5`。 |
| `Input` / `Textarea` | 高度 `h-10 sm:h-9`、`bg-card`、`text-[13px]`（沿用 base/申请表单）；移动端由组件默认 16px 防缩放；错误态 `aria-invalid` + `border-status-absent/40`，不要仅变红。密码显隐按钮 40×40 命中区、`aria-label` `aria-pressed`（沿用登录页）。 |
| `Select` | 仅用现有 Radix `Select`；触发器与 Input 同高；选项文本 13px；无搜索需求时不引入 Combobox。 |
| `Field` | 标签使用 `FieldLabel`；帮助 12px `text-muted-foreground`；错误 12px 用 `FormError`/字段错误文本，并 `aria-describedby` 关联；必填不靠红色星号单独表达（在标签旁文字/说明）。 |
| `Tabs` | 页面内二级页签：沿用 base 样式 `TabsList className="h-9 w-fit p-1"` + 触发器 `px-3 text-[12px]`（移动端可横向滚动）。 |
| `ToggleGroup` | 筛选/视图切换：项 `h-8 px-3 text-[12px]`，选中态实心墨色 `data-[state=on]:bg-foreground data-[state=on]:text-background`（沿用 my-requests）。 |
| `Dialog` | 申请/表单类 `sm:max-w-[520px]`，密码类 `sm:max-w-[440px]`，确认类实际 `AlertDialog` 默认 `max-w-sm`；`max-h-[calc(100dvh-2rem)] overflow-y-auto`；标题 18px；表单 `gap-5`；底部按钮右对齐 `gap-2`，移动端 40px 高。 |
| `Sheet` | 日详情 `sm:max-w-[500px]`，异常名单 `sm:max-w-[460px]`，移动端全宽；`p-0 gap-0` 自管内边距；关闭按钮 `X` 沿用，必须有 `aria-label`（组件内置）。 |
| `AlertDialog` | 仅用于不可撤销确认；本轮的密码重置因有“确认 → 结果”两步，改用普通 `Dialog` 状态切换（见 8.9）。 |
| `DropdownMenu` | 移动端账户菜单 `w-52`；删除类项放分隔线后并用 destructive 色。 |
| `Empty` / `Skeleton` / `Spinner` | 空态 `Empty` 虚线白卡 `py-16`；KPI/卡片加载用 `Skeleton`，大区块用 `LoadingBlock`；按钮内加载用 `Spinner`；不使用 emoji。 |
| `Toaster` | 仅成功类轻提示（提交成功、已复制、已导出）；失败一律就近内联提示，不靠 toast 传达可恢复错误。`top-center`、`duration 3200` 沿用。 |
| `Table` | 桌面表用现有 `Table`（内含横向滚动容器）；移动端改卡片列表；表头 12px muted，数值右对齐 `tabular-nums`，行 hover `bg-muted/40` 或现有 `bg-[#fbfaf7]`（旧样式不扩散）。 |
| `Tooltip` | 仅图标按钮或无文字的缩写作补充，不承载唯一信息；触屏不依赖 hover。 |

### 4.2 业务模式（直接复用）

- **PageHeader**：`h1 26/30px` + 描述 13–14px muted + 右侧操作 `flex flex-wrap gap-2`。仪表盘/我的申请/审批/报表均使用。
- **MetricStrip 单元格**：`label 12px muted + icon size-3.5`、`value 25px semibold tracking-[-0.04em] tabular-nums`、`hint 12px muted`。新工作台 KPI 卡沿用同一排版（见 6.2.2）。
- **StatusPill**：`h-5 rounded-md border px-1.5 text-[12px] font-medium` + 图标 `size-3`；颜色只能取状态表。
- **类型 chip**：`h-5 rounded-md border bg-muted/40 px-1.5 text-[12px]` + 图标；**不随状态变色**。
- **查询状态（`query-state.tsx`）**：首次加载 `LoadingBlock`；无数据失败 `QueryErrorBlock`（带 `CALENDAR_INCOMPLETE` 的 `missing_dates` 与“去基础资料补齐日历”入口）；有数据再失败 `InlineError`（保留旧数据）；表单失败 `FormError`；验证错误就近字段显示。**所有新页面必须实现这四态**。
- **错误对象**：`Error` 携带 `code/message/field/request_id/missing_dates/conflict_dates`（按 `lib/api` 既有封装）；500 显示 `request_id`；403 `PASSWORD_CHANGE_REQUIRED` 由会话层统一跳 `/change-password`，页面不各自处理。
- **申请卡**：`rounded-2xl border bg-card p-4 sm:p-5`；图标瓦片 `size-10 rounded-xl border bg-muted/40`；标题 14px medium；元信息 12px；理由块 `rounded-lg bg-muted/35 px-3.5 py-3 text-[12px] leading-6`；底部虚线分隔；操作 `ghost` 带 `ChevronRight`（沿用 my-requests）。
- **审批行**：桌面 `grid-cols-[38px_1fr_auto]`；头像 `size-9 rounded-full bg-muted`；姓名 13px medium；元信息 12px；右侧状态与操作（沿用 approvals）。
- **日期时间格式**：日期 `12月22日 · 周二`（`formatDateWithWeekday`），区间 `12月7日–12月11日`，月份 `2026年12月`，时间 `18:30`，时间戳 `12月29日 10:00`；百分比两位小数（`formatPercent`，null → `—`）；小时两位小数（`0.07`、`0.00`）。使用 `lib/date` 现有函数，不新造格式。
- **文案**：短句、中文全角标点；按钮动宾结构（“导出 Excel”“申请加班”“确认重置”）；确认弹层说明后果；不使用感叹号与营销语；不出现 emoji。

### 4.3 状态 / 类型映射的扩展

现有 `lib/status.ts` 的 `DAY_STATUS_META`、`REQUEST_STATUS_META`、`REQUEST_KIND_META` 保持视觉结构；本轮新增/调整：

| 映射 | 键 | 标签 | 图标（lucide） | 视觉 |
| --- | --- | --- | --- | --- |
| `REQUEST_KIND_META`（调整） | `LEAVE` | **请假**（原“整日假”，多日后不再准确） | `CalendarMinus` | 类型 chip，中性色 |
| 同上 | `FIX_IN` / `FIX_OUT` | 补上班卡 / 补下班卡 | `LogIn` / `LogOut` | 中性色 |
| 同上（新增） | `OVERTIME` | 加班 | `Timer` | 中性色；仅前端合并列表使用，不改变 `/requests` 的 kind 枚举 |
| `REQUEST_STATUS_META` | `PENDING` / `APPROVED` / `REJECTED` / `CANCELLED` | 待审批 / 已通过 / 已驳回 / 已撤回 | `Clock3` / `CircleCheck` / `CircleX` / `Undo2` | abnormal / normal / absent / rest 的 soft 底 |
| `OVERTIME_VERIFICATION_META`（新增） | `WAIT_VERIFY` | 待核实 | `Hourglass` | `status-abnormal` + soft；只用于加班核定 |
| 同上 | `VERIFIED` | 已核定 | `BadgeCheck` | `status-normal` + soft |
| `LEAVE_TYPE_META`（新增，展示映射） | `PERSONAL` / `SICK` / `ANNUAL` | 事假 / 病假 / 年假 | 无图标（纯文字） | 作为标题/标签文字；**不新增三套颜色**，不单靠颜色区分假种 |
| 卡片标题格式 | — | `请假 · 事假`、`加班 · 18:30–21:00` | — | 14px medium；假种写在标题中 |

说明：加班审批状态仍用 `REQUEST_STATUS_META`；仅在 `status === APPROVED` 时显示核定 pill（`verification_status` 非空）。多日假卡片/详情显示“N 个工作日”。

## 5. 图标规范

- **来源**：仅 `lucide-react`（^1.96.0）。不引入第二套图标库（ui-ux-pro-max 推荐 Phosphor 的条目被否决），不下载 SVG、不使用 `public/icons.svg` 作为新图标来源。
- **导入**：具名导入（`import { Download } from "lucide-react"`）；不整包导入；图标通过 `className="size-*"` 设尺寸。
- **尺寸**：正文/标签 `size-3.5`（14px）；按钮内 `size-3.5`–`size-4`；导航桌面 `size-4`；移动底栏 `size-[21px]`（沿用）；弹层标题图标 `size-[18px]`；空/错状态 `size-5`–`size-6`；品牌标 `size-[18px]`。
- **描边**：默认 2；未激活导航/次级图标可用 1.9；状态 pill 内 `strokeWidth={2.25}`（沿用）。
- **可访问性**：
  - 装饰图标（旁边已有可见文字）必须 `aria-hidden="true"`。
  - 仅图标按钮必须有 `aria-label`（例如“复制临时密码”“显示新密码”“关闭导出错误”），可选 `Tooltip` 作视觉补充；有 `aria-pressed` 的开关（密码显隐）保留状态。
  - 图标不得单独承载唯一状态，必须配文字（见 3.1 规则）。
- **禁止**：任何 emoji、勾/叉/箭头/星形/乘号等文字符号充当图标、CSS 伪元素画“图标”、emoji 作项目符号。文本中的 `·`、`–`、`—` 属于标点，不属于图标；文档里的流程箭头（→）仅为行文简写，不得进入 UI 作为图标。
- **本轮新增图标清单**（均已确认存在于 lucide 1.96）：`LayoutDashboard`、`Download`、`Printer`、`Timer`、`Hourglass`、`BadgeCheck`、`KeyRound`、`RefreshCw`、`Copy`、`Check`、`ShieldCheck`、`ListFilter`、`LockKeyhole`、`History`、`ArrowLeft`、`ChevronRight`、`X`；沿用 `CalendarDays`、`CalendarMinus`、`CalendarRange`、`Clock3`、`Inbox`、`BarChart3`、`Building2`、`ClipboardList`、`LogIn`、`LogOut`、`Plus`、`Send`、`Eye`、`EyeOff`、`TriangleAlert`、`CircleCheck`、`CircleX`、`Undo2`、`Pencil`、`Spinner`（本地组件）。
- 图标与文字间距 `gap-1.5`；图标不参与文字基线抖动（`shrink-0`）。

## 6. 本轮 5 项功能的 UI 规范

> 功能/接口/错误码以 `docs/09`、`docs/04` 为准；以下只规定视觉、布局、状态与交互呈现。所有新界面必须同时通过 375/390/768/1024/1280 宽度检查（第 7 节）。

### 6.1 导航、落地页与角色

- **落地**：登录成功或 `GET /session` 已登录时，管理员默认 `/dashboard`，职工 `/today`；`must_change_password=true` 时先 `/change-password`；根路径 `*` 重定向用同一规则。更新 `homePathForRole`、`RequireRole` 的默认回跳。
- **管理台桌面侧栏**（`lg+`，`app-shell.tsx`）顺序：**工作台（`LayoutDashboard`，`/dashboard`）**、审批队列（`Inbox`，待审角标）、月度报表（`BarChart3`）、基础资料（`Building2`）、员工月历（`CalendarDays`）。导航项样式不变；工作台是唯一新增项，位于“管理台”分组标题之后第一项。
- **管理台移动端底栏**：4 项改为 **5 项**，复用现有 `shortLabel` 机制：工作 / 审批 / 报表 / 资料 / 月历；`grid-cols-5`、`px-1`（`h-16` 整格可点、标签 12px 单行不换行、不省略）；审批项角标仍为 `brand` 圆点，`sr-only` 文案含待审批数（两类合计）。隐藏条件仍为 `lg:hidden`；底部 `env(safe-area-inset-bottom)` 保留。`app-shell` 的旧 `grid-cols-4 / grid-cols-3` 分支删除，改 5 项。
- **职工导航不变**：今日/申请/月报三项；不新增加班导航（加班在我的申请页签内）。
- **待审批角标**：桌面侧栏与移动底栏的数值必须包含普通申请与加班两类待审批（分别取两类接口的 `total` 求和；不得用当前列表长度推断）。接口失败时保留上次成功角标，不显示 0。角标样式不变。
- **受限会话**：`must_change_password=true` 时**不渲染 AppShell**（不显示侧栏、底栏、业务导航），只渲染 `/change-password` 独立页；该页仅提供改密表单与“退出登录”。若路由守卫发现业务路由访问立即重定向到 `/change-password`。这解决 `docs/04`“受限会话账户区仅保留修改密码与退出”与“独立页不显示主导航”的表面冲突（见 8.8）。
- **登录页文案**：把“管理员登录后进入审批队列”改为“**管理员登录后进入工作台，职工登录后进入今日与月历**”；补充小字：“使用临时密码首次登录时，需要先设置新密码。”其他登录页结构、密码显隐、错误提示不变。

### 6.2 管理员工作台 `/dashboard`

#### 6.2.1 结构与顺序

`PageHeader`（标题“工作台”；描述“按固定班次 09:00–18:00 统计。数据以服务端时间为准，待审申请不计入已出勤。”）→ 工具栏 → 四张 KPI 卡 → “近七天出勤率”面板。异常名单不占页面区块，由图表/数据点打开右侧 Sheet。

**工具栏**（紧接页眉，`rounded-xl border bg-card px-4 py-3`，沿用月度报表）：

- 左：部门 `Select`（全部部门 + 现有部门，`h-9 w-[170px]`，复用 `fetchDepartments`）。
- 中：“刷新”`Button variant="outline"`（`RefreshCw` + 文字，`h-9 px-3 text-[12px]`）；请求中图标 `animate-spin` 且按钮禁用，`aria-label="刷新工作台数据"`。
- 右：“数据截至 {as_of 格式化为 12月28日 10:00}”（`Clock3` 图标 3.5 + 12px muted）；`as_of` 取最近一次成功响应顶层字段，**不用浏览器时间**。移动端自动换行，`as_of` 独占一行左对齐。
- 页面上额外状态：`!summary.is_workday` 时在工具栏下方或 KPI 上方显示 `StatusPill` 风格提示“今日休息”（rest 色，配 `Coffee` 或 `CalendarClock` 图标），卡片数值仍按接口（0）显示，但每张今日卡 `hint` 改为“今日休息”，避免把“应到 0”误读为异常。

#### 6.2.2 KPI 卡

四张独立卡：`grid grid-cols-2 gap-3 lg:grid-cols-4`；卡片 `rounded-xl border bg-card p-4 sm:p-5`（沿用 MetricStrip 单元格视觉，但拆为四张卡以满足“四张指标卡”）。排版：上行 `label 12px muted + icon size-3.5`，中间 `value 25px semibold tracking-[-0.04em] tabular-nums`，下行 `hint 12px muted`。值为 0 也正常显示，不用“—”（仅休息日 hint 说明，见上）。

| 卡片 | 图标 | 值 | hint / 交互 |
| --- | --- | --- | --- |
| 今日应到 | `CalendarDays` | `expected_today` | “在职工作日” |
| 已打上班卡 | `LogIn` | `{punched_in_today} / {expected_today}`（数字部分仍用 25px，`tabular-nums`） | “已打上班卡 / 应到”或“打卡人数” |
| 请假人数 | `CalendarMinus` | `on_leave_today` | “事假 0 · 病假 0 · 年假 0”（按 `on_leave_by_type`） |
| 待审批申请 | `Inbox` | `pending_approvals` | “请假 2 · 补卡 2 · 加班 1”（`pending_breakdown`）；整卡为 `<Link to="/approvals">` |

- “待审批”整卡可点：hover `bg-accent/60`、`focus-visible` 清晰、点按后去 `/approvals`；卡内不再嵌套其他按钮。右上角放 `ChevronRight` 3.5 muted。
- 加载：首次 `Skeleton` 4 个 `h-[92px] rounded-xl`，避免布局跳动；刷新失败且有旧数据：顶部 `InlineError` + 保留旧卡与 as_of；无数据失败：`QueryErrorBlock`（`CALENDAR_INCOMPLETE` 给“去基础资料补齐日历”按钮 → `/base?tab=calendar`，按钮沿用 outline sm；其他错误给重试）。
- 四卡数据来自 `GET /dashboard/summary`；部门切换与图表、异常名单共用同一 `department_id` 状态。

#### 6.2.3 近七天折线图（自绘 SVG，不引入图表库）

面板：`rounded-2xl border bg-card p-4 sm:p-5`；标题行 `h2 14–15px semibold` “近七天出勤率”，右侧 12px muted “{from}–{to}”（格式化为 `12月21日–12月27日`）；标题下 12px muted 口径说明“完整出勤率 =（正常 + 异常）÷ 应到；点击数据点查看当日异常人数。”；标题行右侧可放 12px 口径“休息日断线”。

**坐标系与绘制**

- 绘图区高度：桌面 220px、移动 200px；上下预留：上方 28px 给点旁标签，下方 36px 给日期与休息日标记；左侧 36px 给 y 轴刻度。
- Y 轴固定 0–100%，仅画 0%、50%、100% 三条水平网格线：1px `border` 色，无竖向网格、无边框 box；刻度标签 12px `muted-foreground`、`tabular-nums`，右对齐。**不得 autoscale 放大波动**，不得出现 100% 以上或 0% 以下刻度。
- X 轴为 7 个自然日（`from`–`to` 升序）：标签 `M/D`（如 `12/21`）12px muted，居中对齐；休息日日期下方加 12px muted “休”（纯文本，不用颜色单独承载）；点下方不显示异常数（避免拥挤与误触）。
- 折线：单系列，**`--foreground` 墨色 2px**（非状态色/非 chart-2），`stroke-linecap/linejoin=round`，无面积填充、无渐变；数据点：半径 3px，`fill=card`、`stroke=foreground` 1.5px；单点孤立时仍画点。
- **null 语义**：休息日（`is_workday=false`）与 `complete_rate=null`（无分母）一律**不画点、不参与连线**；相邻非空点跨过 null 时**不直接相连**（路径在 null 处断开），不得以 0% 或 100% 代替。`expected=0` 的 tooltip/文案显示“无应到人员 · —”，不是 0%。
- 激活点：选中点半径 4.5px，`fill=brand`、`stroke=card` 2px（与墨线和状态色可区分）；默认选中最晚的“非空”日期（通常为昨天）；无任何非空点时无选中。
- 文字不随 SVG 缩放变形：坐标按实际容器宽度计算（或使用 HTML 标签），轴/点标签保持 12px；不使用 `preserveAspectRatio="none"` 拉伸文字。

**数据点交互与信息呈现**

每个非空点是一个真实可聚焦的 `button`（SVG 内 `<button>` 可用 `foreignObject` 或绝对定位覆盖层；若实现困难，用透明 HTML 按钮层覆盖在点上），可点区域至少 **44×44px**（不可见热区，可见点仍 3px）；`aria-label="12月22日，周二，出勤率 33.33%，异常 2 人"`。键盘左右方向键可在 7 个日期间移动选中（roving tabindex 或全部 tabbable 均可，需说明），Enter/Space 选中；焦点样式必须可见（局部 `focus-visible` 轮廓，见 3.6）。

- **点旁浮动标签**（桌面 hover/focus 时，`aria-hidden` 的视觉补充）：`bg-popover border rounded-md px-1.5 py-0.5 text-[12px] shadow`，内容 `33.33% · 异常 2 人`；null 点则 `休息日` 或 `—`；位置在点上方 10px，左右不超出面板。
- **选中详情条**（所有宽度常驻，位于绘图区上方、预留固定高度 32px，避免布局跳动）：左 `12月22日 · 周二` 12px muted；中 `33.33%` 14px semibold `tabular-nums`；右 `异常 2 人` 为**文字按钮**（`status-abnormal` 字色，`ChevronRight` 3px，`h-8 px-2 rounded-md hover:bg-status-abnormal-soft`，移动端热区至少 44×44 用伪元素/内边距扩大）——点击打开异常名单；`异常 0 人` 为 12px muted 普通文本不可点；null 点显示 `休息日` / `无应到人员 · —`，不显示异常按钮。该按钮是异常名单的主入口，`aria-label="查看 12月22日 异常职工名单，共 2 人"`。
- **数据明细回退**：面板底部放原生 `<details>`：“数据明细”（12px muted，按钮式摘要，`summary` 可键盘操作），展开为 4 列小表（日期/星期/出勤率/异常人数）12px、表头 muted、数值 `tabular-nums`，null 显示 `—`、休息日整行显示“休息日”。同时图表 `<figure>` 提供 `aria-label` 摘要（含 7 天日期、出勤率、异常数）；`<svg>` 设 `role="img"` + 相同摘要或对读屏隐藏装饰层。**禁止只有 hover 才能获得的信息**。
- 移动端（<sm）：不显示 hover 浮动标签；tap 数据点 → 更新选中详情条；详情条与点热区是唯一入口。x 轴 7 个 `12/21` 标签 12px 在 375px 内不换行、不重叠（按容器计算间距，不缩小字号）。
- **全为空**：7 点均 null 时保留坐标轴与 7 个日期，不画线；在详情条或面板内显示 12px muted “近七天均为休息日或无可统计的工作日”。不显示 0% 折线。
- 加载/刷新失败/缺日历：首次 `LoadingBlock`（`min-h-[260px]`）；有旧数据刷新失败 → 面板顶部 `InlineError` + 保留旧折线；无数据失败 → `QueryErrorBlock`（缺日历给 `missing_dates` 与 `/base?tab=calendar` 入口）；`CALENDAR_INCOMPLETE` 缺哪个日期都在错误块中列出（chips 12px，自动换行）。
- 部门切换：三块数据（summary/trend）使用同一 `department_id` 且独立查询；切部门时整组重新请求；旧响应不得覆盖新部门结果（按 `useQuery` 既有 key 机制，别在组件内手写竞态状态）。切换期间保留旧数据并显示小加载标记（如工具栏刷新图标旋转或面板 `aria-busy`），不闪空白。

#### 6.2.4 异常名单 Sheet 与日详情衔接

- 入口：选中详情条的“异常 N 人”按钮。打开 `Sheet`（右侧，`w-full sm:max-w-[460px]`，`p-0 gap-0`），保持工作台状态与滚动位置；关闭后回到工作台。
- 头部（`p-5 pb-4 border-b`）：标题 18px semibold `异常职工名单`；副行 12px muted：`12月22日 · 周二` + 部门（全部部门/部门名）；右侧统计 `共 N 人`（14px medium `tabular-nums`）。若 `total=0`（理论上按钮不可点，但接口异常时）显示 `Empty` 文案“当日无异常职工”。
- 列表：每行是整行按钮/链接式行（`min-h-[56px]`、`px-5 py-3`、`border-b border-border last:border-0`、hover `bg-accent/50`、focus-visible）；内容：头像（首字，`size-9 rounded-full bg-muted`，沿用审批头像）+ 姓名 13px medium/工号 12px muted + 部门 12px muted（移动端可换到第二行）+ `StatusPill`（ABNORMAL/MISSING/ABSENT）+ 原因行 12px（“迟到 5 分 · 早退 10 分” / “缺上班卡” / “缺勤” 等，来自 `reasons`；无则隐藏），最右 `ChevronRight` 3.5 muted。触屏整行可点。
- 点击行：打开现有 `DayDetailSheet`（员工 + 当日），**叠在名单之上**（名单保持打开、状态不丢）；关闭日详情后回到名单；名单自身关闭后回到工作台。若嵌套 Sheet 的焦点管理在阶段 2 实测有问题，则改为关闭名单后打开日详情，并在阶段 2 汇报说明（二选一，但不得新造详情页；日详情必须复用 `DayDetailSheet`）。日期为当日 `date`，部门沿用当前筛选。
- 状态：加载中 `Skeleton` 行（不是整页 Spinner）；失败 `QueryErrorBlock` 紧凑版 + 重试；缺日历显示 `missing_dates` + 去日历入口。接口返回 `DATE_OUT_OF_RANGE`/`INVALID_FIELD` 时显示标准错误信息（工作台只请求已结束日期，正常不会发生）。
- 移动端：Sheet 全屏宽，标题与列表 `px-4`；行内容允许姓名/部门折两行，不横向溢出；关闭按钮 40×40。

#### 6.2.5 工作台验收对照（A24）

| 要求 | 视觉/交互落点 |
| --- | --- |
| 管理员落地 `/dashboard`，首项导航 | 6.1；`homePathForRole` 与侧栏/底栏 |
| 四卡与部门筛选、刷新、as_of | 6.2.1–6.2.2 |
| 七天折线、休息日断点、无分母“—”、点旁/选中显示 `xx.xx%` 与 `异常 N 人` | 6.2.3 |
| 点击异常人数 → 名单 → 日详情 | 6.2.4 |
| 缺日历缺失日期 + 去基础资料 | 6.2.2/6.2.3 的错误块；链接 `/base?tab=calendar`（见 8.10） |
| 390 可读可点、底栏 5 项 | 第 7 节、6.1 |

### 6.3 多日假、加班与合并审批

#### 6.3.1 “我的申请”二级页签

- 页眉下方、内容之前放 `Tabs`（`h-9 w-fit p-1`，触发器 `px-3 text-[12px]`，沿用 base）：**请假与补卡** / **加班**。默认“请假与补卡”。页签切换只改本地 tab 状态并保留当前筛选（或按类别重置为该类默认，二者择一并在实现中固定）；URL 不要求 query（可加 `?tab=overtime` 但非必须）。
- 页签下“请假与补卡”保持现有 `MetricStrip` 四格、状态筛选、日/月筛选、列表与新建入口，文案随 `LEAVE` 标签改“请假”。
- “加班”页签：**不显示四格 KPI**（接口无聚合口径，避免用分页数据伪造“全部”统计）；内容为一行筛选 + 列表：
  - 左：状态 `ToggleGroup`（全部/待审批/已通过/已驳回/已撤回），样式同现有 my-requests（`h-8 px-3 text-[12px]`，选中实心墨色）；
  - 右：时间 `ToggleGroup`（全部/本月，传 `month=服务器当前月` 或省略）；两组在移动端允许横向滚动（`overflow-x-auto scrollbar-none`）或换行，不裁切文字、不造成页面横向溢出；
  - 交互沿用现有 `useQuery` 四态；切换筛选时保留旧列表 + 小型加载标记。
- 页眉右侧主按钮随页签切换：请假与补卡 → “新建申请”（`Plus`）；加班 → “**申请加班**”（`Plus` 或 `Timer`，用 `Plus` 保持既有按钮一致）。

#### 6.3.2 请假申请对话框（扩展现有 RequestDialog）

- 仍用 `Dialog` `sm:max-w-[520px]`，标题“新建申请”，图标瓦片、18px 标题、表单 `gap-5`、底部按钮 `h-10 sm:h-9` 全部沿用；不改基础组件。
- 类型 `Select` 保留“请假/补上班卡/补下班卡”。选择请假时：
  - **请假类型** `Select`：事假/病假/年假（空态占位“请选择请假类型”，必填）；
  - **开始日期**、**结束日期**：两个日期字段并排 `sm:grid-cols-2`，移动端上下堆叠；默认均为所点日期或今天；使用现有 `Input` 样式的原生 `type="date"`（不引入日期库/日期选择器），>31 天或早于今天由字段错误/服务端错误提示；
  - 隐藏补卡时间；理由 `Textarea` 保留；
  - 表单内实时提示（12px muted，位于日期下方）：“共 N 个工作日（已扣除休息日）”。N 必须来自服务端日历数据（现有月历查询/工作日历接口；缺日历则显示“工作日历未补齐，暂无法计算”并阻止提交/提示先去补齐）；不得在前端自造节假日规则；
  - 字段错误：空假种/空日期/超范围/理由空等就近显示；`conflict_dates` 用 `FormError` 区域内的 12px 警示块（`border-status-abnormal/25 bg-status-abnormal-soft text-status-abnormal`，`TriangleAlert` 图标 + “以下日期已有有效申请：”+ 日期 chips 自动换行）；后端 `INVALID_FIELD`/`DATE_OUT_OF_RANGE` 按 `field` 落位；
  - 补卡字段与现有完全一致（日期 + 时间 + 理由），不回归。
- 提交按钮：空闲“提交申请”；提交中禁用 + `Spinner` 文案“正在提交…”；成功后 toast“已提交{类型}申请 #{id}”并刷新当前页签列表（沿用“写操作防重”约定，禁用期间不可重复提交）。失败保留表单内容。
- 选择请假时卡片后续展示假种与区间；旧单日 `LEAVE` 的展示见 6.3.6。

#### 6.3.3 加班申请对话框（新组件）

- 复用申请对话框全套外观：`Dialog` `sm:max-w-[520px]`；标题“申请加班”，标题图标 `Timer`；表单 `gap-5`；底部按钮 `h-10 sm:h-9`（取消/提交）；无新组件风格。
- 字段（顺序）：
  1. **加班日期**：默认今天；`Select`（日期选项来自服务端允许的工作日：当前月 `GET /attendance/month` 的允许申请日期，或与请假一致的日期数据源；只能选在职工作日、不晚于今天、≥18:00 开始），若当天不可申请则空态并提示；
  2. **开始时间 / 结束时间**：并排 `sm:grid-cols-2`，默认 18:30 / 21:00（或空）；用 `Input` 样式的原生 `type="time"`（`step=60`，开始 `min="18:00"`），不引入时间选择库；字段标签“开始时间（不早于 18:00）”“结束时间”；若服务端返回时间格式错误，落位到对应字段；
  3. **事由**：`Textarea`，必填 + 角色计数/提示 12px muted（沿用请假理由样式）；
  4. **说明条**：`rounded-lg border bg-muted/35 px-3.5 py-3 text-[12px] leading-5 text-muted-foreground`，`Hourglass` 图标 3.5 + “批准后按实际打卡时段与批准时段重合计算；缺卡将标记为待核实。”；不新造提示色。
- 错误：`REQUEST_CONFLICT`（同日已有待审/已批加班）→ 日期字段下提示“该日期已有待审批或已批准的加班申请”，同时可给日期置错；`NOT_WORKDAY` → 日期错误；`DATE_OUT_OF_RANGE` → 日期错误；`INVALID_FIELD` 按 `field`（`start_time`/`end_time`/`reason`/`work_date`）落位；`CALENDAR_INCOMPLETE` → 表单顶部 `FormError`（列缺失日期 + 去基础资料按钮）；`NOT_EMPLOYED` → 顶部错误。
- 提交：空闲“提交申请”（或“提交加班申请”）；禁用 + `Spinner` “正在提交…”；成功 toast“已提交加班申请 #{id}”，关闭并刷新加班列表/相关月报；失败保留输入。提交前前端只做基础校验（结束晚于开始、>=18:00、理由非空），最终以服务端为准。

#### 6.3.4 “我的申请”加班卡片与详情

- 卡片沿用申请卡（`rounded-2xl border bg-card p-4 sm:p-5`）：
  - 图标瓦片 `Timer`；标题 14px medium：`加班 · 12月17日 · 18:30–21:00`；副行 12px muted：`#12 · 提交于 12月17日 21:10`；右上 `StatusPill`（审批状态）；`APPROVED` 时旁边再加核定 pill（待核实/已核定，见 4.3）。
  - 理由块与现有申请卡同款 `bg-muted/35` 引用样式。
  - 信息行（12px，`Clock3` 图标）：`加班时段 18:30–21:00`；已核定显示 `加班时长 1.50 小时（90 分钟）`；待核实显示 `待核实：有效打卡后自动核定`（或接口 effective 缺卡时说明“当日缺下班卡，暂无法核定”，依据 `effective_in/effective_out` 是否为 null，不臆测）。
  - 审批信息：处理人/时间/意见按现有卡片 footer 结构展示（`加分隔线`）；待审批时右/下方提供 **撤回**（沿用现有撤回入口与二次确认/错误处理；成功后刷新列表并 toast“已撤回”）；已处理展示状态与意见。
  - 操作：`查看详情` ghost + `ChevronRight`（沿用）。
- 详情：复用现有右侧 `Sheet`（`sm:max-w-[500px]`）的版式与分区：头部（类型/状态/编号/提交时间）→ 员工与日期/时段 → 理由 → 核定信息区（仅已批准：核定状态 pill、有效上班卡、有效下班卡、加班分钟/小时；待核实展示原因，不显示 0 分钟误导；有效卡为空显示 `—` 或“缺卡”）→ 审批意见 → 信息时间线（提交/处理）。不新建第二种详情抽屉风格。
- 状态：加班页签加载/空/失败遵循 4.2；空态 `Empty`：“暂无加班申请”，副文案“仅工作日 18:00 后可申请，批准后按有效打卡核定。”；加载 `LoadingBlock`；失败 `QueryErrorBlock` + 重试（`CALENDAR_INCOMPLETE` 带缺失日期与补齐入口）。

#### 6.3.5 审批队列合并与类型筛选

- 顶部保留现有标题/视图切换（待我处理/已处理/全部，沿用现有 `ToggleGroup` 与计数方式）；下方新增一行类型筛选 `ToggleGroup`：**全部 / 请假 / 补卡 / 加班**（`h-8 px-3 text-[12px]`，选中实心墨色；无计数）。移动端可横向滚动/换行；`aria-label="申请类型筛选"`。
- 数据：请求列表与加班列表分别拉取，前端按 `submitted_at` 倒序合并；筛选：视图 → 类型（请假=LEAVE；补卡=FIX_IN+FIX_OUT；加班=overtime）→ 状态；列表只展示最新 100 条（沿用“仅显示最新 100 条”提示；合并后超过 100 时显示一次，写在列表上方 12px muted）。分页/超过 100 的行为沿用审批页既有口径，不在前端伪造总数。
- 卡片：
  - 请假/补卡：沿用现有 RequestRow 布局；请假类型改用“请假 · 事假”标题/类型 chip “请假”；多日假显示 `12月7日–12月11日`（副行 12px）与 `5 个工作日`；不拆成多张卡；单日/补卡不变。
  - 加班：与请求行同一 anatomy（头像、姓名、类型 chip `加班`、状态 pill、核定 pill、日期时段、提交时间、理由 1–2 行、处理信息、右侧“审阅/查看”按钮）。多日假与加班卡都沿用行分隔（`border-b`/`divide-y`），不新增卡片套卡片。
- “审阅”按钮只出现在 PENDING（两类一致）；非待审显示 outline“查看”。顶部待审批角标/计数包含两类之和（`/requests` 与 `/overtime-requests` 各自 pending total 求和）。
- **多日假审批对话框**（扩展现有 RequestDetailSheet 批复区）：头部同现有；新增“逐日工作日”块（`rounded-lg border bg-muted/30 p-3.5`）：标题 12px medium“该申请的逐日工作日（{N} 天）”，日期 chips（`h-6 rounded-md border bg-card px-2 text-[12px] tabular-nums`，如 `12-07 周一`）自动换行；批准前如发现冲突，`REQUEST_CONFLICT` 的 `conflict_dates` 用 `FormError` 警示块逐日标出（`12-08 已有有效申请`），并给“刷新现状”按钮重新读取；不关闭对话框、不展示未生效的批准结果。整组批准/驳回针对逻辑 id（`group_id`），按钮与现有相同。
- **加班审批对话框**（复用 Sheet 或 Dialog，视觉同 RequestDetailSheet）：员工、日期、时段、事由、提交时间；核定区：`WAIT_VERIFY` 或 `VERIFIED` pill；有效上班卡/有效下班卡（`effective_in`/`effective_out`，空则显示“—（缺卡）”）；已核定显示分钟与小时（`90 分钟 · 1.50 小时`），待核实显示“待核实：缺有效打卡记录，暂不计入加班时长”；说明“批准后按有效卡与批准时段重合计算，仅已核定计入月报”。意见 `Textarea` + 批准（主）/驳回（次/危险，按现有审批按钮角色与校验：驳回意见必填）；提交中禁用防重；`ALREADY_HANDLED` → “该申请已被处理”，提示刷新；`REQUEST_CONFLICT` 不适用；成功后 toast + 关闭 + 刷新列表与角标。可在需要时复用 `fetchDay` 展示原始卡，但不得新增接口/新详情页。
- 并发/过期：任何审批 409 均保留对话框并显示标准错误，提供“刷新现状”；不把失败当作成功刷新。
- 审批队列加载/空/失败沿用现有四态；切换类型筛选保留旧数据/局部加载，不闪空。

#### 6.3.6 日详情与月历的假种标签

- `DayDetailSheet`：申请时间线中，请假项标题显示 `请假 · 事假`（或病假/年假），元信息行显示 `12月7日–12月11日 · 5 个工作日`（单日则 `12月7日 · 1 个工作日`）；`LEAVE` 类型图标仍为 `CalendarMinus`；状态 pill 不变。不改变现有信息顺序（日期与工作安排 → 原始卡 → 有效卡及来源 → 判定依据/分钟 → 申请时间线）。
- 月历/日期格：请假日的短标签用假种两字替换“请假”：`事假` / `病假` / `年假`（2 字，与原标签等宽，不溢出；沿用 leave 状态色与 `CalendarMinus`）；`aria-label` 内含假种与区间（如“事假，12月7日至12月11日”）；多日假不逐日展示范围（空间不足），区间在日详情/悬停 title 中可见。旧数据缺失 `leave_type` 时回退“请假”。
- 可选：日详情中若当日有已批加班，按 `docs/09` 显示 `加班 18:30–21:00（已核定 1.50 小时 / 待核实）`，样式用信息行（`Timer` 图标 3.5 + 12px），不改变日状态、不加颜色状态。阶段 2 可做。

### 6.4 月度报表加班列与 Excel 导出

#### 6.4.1 页眉操作区

- `PageHeader` actions 顺序：`MonthSwitcher`（既有）→“打印 / PDF”→（仅管理员）“导出 Excel”。不改变月报正文与筛选行为。
- “打印 / PDF”：`Button variant="outline"`，**`Printer` 图标**，desktop 显示文字“打印 / PDF”，`<sm` 仅图标（`size-10` 按钮，`aria-label="打印或另存为 PDF"` + Tooltip），避免 375 宽度下三个控件溢出；保留 `window.print()` 行为。在 `docs/06`/旧证据里旧按钮名为“导出”，本轮更名以与 Excel 导出区分（见 8.13）。
- “导出 Excel”（仅管理员，`isAdmin`）：`Button`（主操作，墨底白字，每页唯一主按钮）`Download` 图标 + 文字“导出 Excel”；`<sm` 仍保留文字（验收需要可识别按钮）。空闲 `h-9 px-3 text-[12px]`；**生成中**：禁用、`aria-busy="true"`、`Spinner` + “正在生成…”，并预留 `min-w-[104px]` 防止按钮宽度跳动。职工不渲染此按钮（“打印 / PDF”仍保留）。
- 点击：当前 `month` + `department_id` 调用导出；成功按 blob 下载，文件名取 `Content-Disposition`，解析不到则 `attendance-monthly-YYYY-MM.xlsx`；toast 成功“已导出 Excel”。下载触发不得清除/重置页面数据；按钮状态只影响自己。
- 失败：**不清空报表**，在工具栏下方显示导出专用内联错误（`InlineError` 风格或等价警示块，`rounded-lg border border-status-absent/30 bg-status-absent-soft px-3.5 py-2.5 text-[12px]`，`TriangleAlert` 图标）：
  - 错误文本 `导出失败：{message}`；500 追加 `request_id`（12px，等宽可选 `font-mono` 只为此 ID？否——使用既有 12px 常规体 + `tabular-nums`，不加 mono）；提供“重试导出” ghost/inline 按钮；
  - `CALENDAR_INCOMPLETE`：列出 `missing_dates`（12px chips）并给链接/按钮“去基础资料补齐日历” → `/base?tab=calendar`；
  - 403/401 等标准错误直接显示 message（403 非管理员不会触发按钮，但接口仍可能）；
  - 错误持续到下次导出或离开页面；`aria-live="polite"` 宣告。不得只弹 toast 后消失。

#### 6.4.2 加班（小时）列与合计

- 桌面表在现有最后一列“迟到 / 早退”之后新增 **“加班（小时）”**（右对齐，表头 `pr-2`；原“迟到 / 早退”改 `pr-2`→无需，仅新末列 `pr-2`）：值 `overtime_hours.toFixed(2)`（由服务端提供的两位数值格式化，0 显示 `0.00`，不做“—”处理）；合计行同列显示合计。数字 12px `tabular-nums`，右对齐。员工自己的月报同样显示该列与合计（不显示导出按钮）。
- 保持 10 列在桌面可用：使用现有 `ui/table` 的横向滚动容器，**不得使页面出现横向滚动**；在 lg 以下的窄桌面允许表格区域内滚动；不缩小字号到 11px。
- 移动端 `MobileReportCard`：在现有一组指标后追加第 7 项“加班（小时）”；保持 `grid-cols-3` 与既有字号/间距，最后一行允许自然留白；合计不单独在每张卡展示（列表底部/既有合计展示处增加？员工明细卡上方已有总计区——在移动端总计区同步补“加班（小时）”，保持与桌面合计一致）。如现有移动端没有总计区，则在卡片列表上方以 12px muted 显示“合计 · 加班 x.xx 小时”或不额外新增；不得遗漏合计口径验收。阶段 2 优先在现有“合计”呈现处补该指标，无则加一行紧凑合计。
- 口径说明（必做）：表格/移动端卡片下方加 12px muted 说明“加班（小时）仅统计已批准且已核定的加班；待核实、待审批、已驳回、已撤回不计入。”；不放在 `Table` 内，避免复制/导出语义混乱；与屏幕合计一致。
- 空值/加载/错误：沿用月报现有四态；新增列不引入新错误路径；导出失败不触碰这些状态。

### 6.5 修改密码、强制改密与管理员重置

#### 6.5.1 新密码规则（UI 呈现）

- 新密码 10–64 字符；不得与原密码相同；两次输入一致（前端校验）。输入框 `autocomplete="new-password"`，原密码 `current-password`；不显示密码强度条、不新增规则图标，仅用 12px muted 帮助文字“10–64 个字符，不能与原密码相同”。
- 表单错误：`INVALID_OLD_PASSWORD`（422，`field=old_password`）→ 原密码字段下“原密码不正确”；`INVALID_FIELD`（`field=new_password`）→ 新密码字段下展示服务端 message；其他错误在表单顶部 `FormError`（含 request_id 如适用）；仅 401 未登录 → 会话层回登录页。错误文本 12px `text-destructive` 或 `status-absent`，并 `aria-describedby`/`aria-live`。
- 成功后：**清空本地 session、跳转 `/login`**，toast“密码已修改，请重新登录”；重新登录使用新密码。改密成功不得停留旧会话页。
- 三个密码字段均可显隐：复用登录页 `Eye/EyeOff` 图标按钮（`aria-label="显示新密码"/"隐藏新密码"`，`aria-pressed`，40×40 命中区，right 内嵌）；不复用则违规。

#### 6.5.2 `/change-password` 独立页（强制/首次登录与直接访问）

- 路由独立于 `AppShell`，**不显示侧栏、底栏、主导航**。页面结构：
  - 画布 `min-h-dvh bg-sidebar`（与登录页暖纸色同色温；不使用未登记 hex）；内容列 `mx-auto flex min-h-dvh w-full max-w-[440px] flex-col justify-center px-4 py-10`；
  - 顶部 `Brand`（沿用品牌方块 + 字标，靠左，`mb-6`）；
  - 卡片 `rounded-2xl border bg-card p-6 sm:p-8`；标签/输入/错误沿用 `Field`；标题 26px semibold tracking -0.035em（强制时标题“修改密码”，副标题按场景）：
    - 强制/临时密码（`must_change_password=true`）：标题“修改密码”；描述 13px muted“当前使用的是管理员发放的临时密码，请先设置自己的密码，再继续使用系统。”；顶部警示条 `rounded-lg border border-status-abnormal/25 bg-status-abnormal-soft px-3.5 py-2.5 text-[12px] text-status-abnormal` + `ShieldCheck`/`LockKeyhole` 图标 3.5：“修改完成前无法访问其他功能；修改后该账号在所有设备上的会话都将失效。”
    - 非强制直接访问：描述“修改后需要重新登录，所有设备上的登录会话都会失效。”，不显示警示条（若允许直接访问；主要入口仍是账户对话框）。
  - 字段：原密码 / 新密码 / 确认新密码；新密码帮助文字；提交按钮 `Button` 全宽 `h-10`（沿用登录按钮高度）`LockKeyhole` 图标 + “修改密码并重新登录”；提交中禁用 + `Spinner` “正在修改…”；CSP/防重沿用现有。
  - 次操作：下方 `ghost` 全宽 `h-10` 按钮，`LogOut` 图标 + “退出登录”（调用 `DELETE /session` 后回 `/login`；受限会话可用）；与提交按钮间距 `gap-3`。
  - 页脚 12px muted：“修改成功后，需要使用新密码重新登录。” 居中或左对齐，与卡片保持 16px 距离。
- 移动端（375/390）：单列全宽、`px-4`、卡片不溢出，输入不用横向滚动，键盘弹出后按钮可达（页面正常滚动）；不出现横向滚动条。
- 行为：登录返回 `must_change_password=true` → 客户端直接 `navigate("/change-password", {replace:true})`，**不先渲染 AppShell、不闪现业务导航**；受限会话期间任何业务请求的 403 `PASSWORD_CHANGE_REQUIRED` 也重定向该页（全局会话层处理）；成功改密后清 session → `/login`。刷新该页时 `GET /session` 仍返回受限标志 → 留在该页。
- 独立页不给“返回工作台/首页”入口（受限会话无其他可用功能，避免死链）。

#### 6.5.3 账户区“修改密码”对话框

- 桌面侧栏底部账户卡与移动端右上角下拉菜单都新增 **“修改密码”**（`KeyRound` 图标）。
  - 桌面账户卡操作区改为两列等宽 `grid grid-cols-2 gap-1`：`ghost h-8 flex-1 px-2 text-[12px]`，按钮“修改密码”（`KeyRound`）与“退出登录”（`LogOut`）；空间不足时可仅图标 + aria-label，但 232px 侧栏下两个短文案可容纳。受限会话不渲染 AppShell（见 6.5.2）。
  - 移动端 `DropdownMenu`：账户信息下 `separator` 之前加“修改密码”项（`KeyRound`），其后保留退出；样式沿用菜单项。
- 对话框 `Dialog` `sm:max-w-[440px]`，标题“修改密码” + `KeyRound` 图标（沿用标题 18px）；描述 12–13px muted“修改后所有设备上的登录会话都会失效，需要重新登录。”；三字段与 6.5.1 相同；底部“取消”（outline）+“确认修改”（primary）`h-10 sm:h-9`；提交中禁用 + `Spinner`。
- 成功：关闭对话框，清 session，toast“密码已修改，请重新登录”，跳 `/login`。失败：字段/顶部错误保留在对话框内，不清空其他字段（原密码错误仅清空原密码或保持？保持输入不清空，聚焦原密码更友好；不写死到密码管理器以外地方）。

#### 6.5.4 基础资料 → 人员：重置密码

- **入口**：仅 `EMPLOYEE` 账号的行显示“重置密码”。桌面“操作”列在“编辑”后加 `Button variant="outline" h-8 px-3 text-[12px]`（`KeyRound` 图标 + 文字，或纯文字若宽度紧张；视觉与编辑按钮同款）；移动端员工卡片操作区同样增加。不放进“编辑”表单内（避免未保存编辑触发重置）；不使用 `DropdownMenu` 隐藏（可发现性）。
- **两步同一 Dialog**（不用 AlertDialog，因为需在成功后就地展示一次性密码；见 8.9）：`Dialog` `sm:max-w-[440px]`，标题“重置密码” + 图标；第一步：
  - 内容：副标题/正文“重置 {姓名}（{工号}）的登录密码。”；警示条 `rounded-lg border border-status-abnormal/25 bg-status-abnormal-soft px-3.5 py-2.5 text-[12px] text-status-abnormal` + `TriangleAlert`：“**请确认已核实职工身份；重置后该账号原有登录会话全部失效。**”（文案按 docs 原文）；补充 12px muted：“系统将生成一次性临时密码，仅在下一步显示一次；职工首次登录后必须先修改密码。”；若该职工账号为停用状态，追加 12px muted “该账号当前为停用状态，重置不会恢复启用，需另行启用。”；
  - 底部：取消（outline，`disabled=pending`）+ “确认重置”（primary，`disabled=pending`，pending 时 `Spinner` + “正在重置…”）。
  - 关闭按钮在 pending 时禁用（防止请求悬空）；点遮罩/Esc 关闭仅非 pending 时允许。
- 第二步（同一 Dialog 就地切换，不叠加新弹层）：
  - 标题“临时密码已生成”；正文 13px：“请将以下临时密码安全告知 {姓名}（{工号}）。关闭后将无法再次查看。”；
  - **临时密码框**：`rounded-lg border border-border bg-muted px-4 py-3.5 font-mono text-[17px] sm:text-[18px] font-semibold tracking-[0.08em] tabular-nums break-all select-all text-center`；不显示旧密码/哈希，不写入 toast/console/URL；旁边或下方“复制”`Button variant="outline" h-9`（`Copy` 图标 + 文字“复制”；成功后按钮短暂显示 `Check` + “已复制”，2 秒恢复，`aria-live="polite"`；复制失败显示 12px 错误“复制失败，请手动选择复制”）；
  - 警示条：`TriangleAlert` + “仅显示这一次，关闭后不可再查看。请通过安全方式告知职工。”；
  - 底部：“完成”（primary，关闭弹层）；（不再提供“重新生成”，需要则重新走第一步）。
  - 关闭/完成/遮罩关闭：清空密码 state（后续不可再取）；不回显；如需再次重置必须重新确认（新密码覆盖旧临时密码）。
- 错误：确认步骤失败而不在成功状态时，在对话框正文顶部显示 `FormError`（含标准 message/request_id）；保持第一步与按钮可重试；成功拿到临时密码后才切第二步，若显示前失败/关闭绝不显示半成品。非 EMPLOYEE/已不存在等标准错误按 message 显示；本操作不改变行上的编辑状态。
- 列表刷新：重置不改员工资料，必要时无需刷新员工列表；会话失效由后端执行。成功 toast 可选但**不得包含密码**（建议不弹 toast，弹层内已充分）。

### 6.6 登录页补充

- 仅改文案与落地逻辑（6.1），不改左右分栏、品牌视觉与错误/加载态。登录按钮 `h-10 w-full` 已有；密码显隐复用。
- 新增提示（12px muted，位于表单说明处）：“使用临时密码登录后，需先设置新密码。”；不得泄露账号是否存在/冻结等。
- `must_change_password=true` 的会话落地 `/change-password`；否则管理员 `/dashboard`、职工 `/today`。根路径 `*` 同规则。

## 7. 响应式、可访问性与质量门槛

### 7.1 必测宽度

| 宽度 | 重点检查 |
| --- | --- |
| 375/390 | 页面无横向滚动（`document.documentElement.scrollWidth === innerWidth`）；管理端底栏 5 标签不换行不省略、整格 64px、审批圆点可见；工作台 KPI 2×2、图表 7 日期不重叠、异常详情条不跳动、Sheet 全宽、点/行可点；月报页眉操作不溢出（打印收为图标）；密码页/重置弹窗不溢出，键盘不遮提交（可滚动）；加班表单上下堆叠；审批类型筛选可横向滚动 |
| 768 | 平板布局：仍为移动底栏（<lg）；KPI 2 列；表格可滚动或卡片切换点沿用现有 md 断点；对话框居中有 1rem 边距 |
| 1024 | 侧栏出现；KPI 4 列；10 列月报可在表格容器内滚动、页面不横向滚动；折线可读 |
| 1280 | 历史视觉基线：侧栏 232px + 内容 1220 居中；四卡一行；异常 Sheet 460px 不遮关键信息 |
| 1440 | 最大宽度内居中，不拉伸表格与图表；留白一致 |

### 7.2 键盘与读屏

- 所有交互元素（数据点、异常人数按钮、卡片链接、复制、密码显隐、页签、筛选、弹层按钮）可 Tab 到达且有可见焦点；Tab 顺序符合视觉顺序；弹层焦点陷阱与关闭后返回触发元素沿用 Radix。
- 图标按钮有 `aria-label`；装饰图标 `aria-hidden`；纯图标不承载唯一信息。
- 图表：`<figure>` + `aria-label` 摘要；可交互点有日期/出勤率/异常数完整 `aria-label`；选中状态用 `aria-pressed` 或 `aria-current` 表示；“异常 N 人”按钮的可访问名包含人数与日期；数据明细 `<details>` 可键盘展开。
- 表单：每个输入有关联 `label`/`htmlFor`；错误通过 `aria-describedby` 和 `aria-invalid` 关联；提交后焦点落到首个无效字段或错误摘要（弹层）；`aria-live="polite"` 用于异步成功/复制/改密错误；`role="alert"` 仅用于强错误。
- 状态不只靠颜色；休息日用文字“休”、异常人数用文字；verification 有待核实/已核定文字。
- 密码字段：`autocomplete` 正确；显隐按钮 `aria-pressed`；错误不泄露密码值；临时密码 `select-all` 可被键盘选中。
- 表格有 `TableHeader`/可访问表头（沿用 shadcn）；移动端卡片化时每项有 label-value 结构（`dl` 或等价的可见 label）。

### 7.3 动效与减少动态

- 所有新增过渡只能使用 CSS `transition`/现有 keyframes；不得 JS 动画库；避免 autoplay、循环（除加载 spinner）。
- 图表选中/加载/骨架遵守 `prefers-reduced-motion`（全局 0.01ms）；spinner 是状态指示，可保留但不要整页旋转影子。
- hover 效果在触屏上不承载信息（见 6.2.3、7.2）。

## 8. 缺口与增量决定（含 ui-ux-pro-max 核对结论）

> ui-ux-pro-max 仅作定向检索，未写文件。以下为检索到的相关条目与最终取舍；通用库推荐（Recharts/Chart.js、Phosphor 图标）一律不采用，因为项目已有图标体系且禁止新增依赖。

| # | 缺口 / 问题 | 检索与依据 | 采用决定（增量） | 不做什么 |
| --- | --- | --- | --- | --- |
| 8.1 | 无 DESIGN.md/MASTER 可继承 | 全仓检索无结果；`App.css` 无引用 | 仅新增本 `web/DESIGN.md`；token 继续以 `src/index.css` 为准；把新增界面规则写在这里 | 不运行 `--persist` 生成 `design-system/`、MASTER、tokens.json；不覆盖既有 token；不复制第二份 hex 表到其它文件 |
| 8.2 | 无图表规范（工作台需折线） | ui-ux-pro-max：“Trend Over Time → Line Chart”；`<4` 点用 stat；`<1000` 点 SVG；颜色不可单靠 hue，需直接标注/数据表回退、键盘可达 | 自绘轻量 SVG（不引入图表库）；单系列墨色 2px、无面积/渐变；y 固定 0–100、三横线；选中点用 `brand`；`foreground` 与状态色区分；数据表 `<details>` 回退；点热区 44px。图表规范写入 6.2.3 | 不引入 Recharts/Chart.js/ApexCharts/Chart 组件库；不新增 chart token；不做动态 autoscale、面积堆叠、动画入场、多系列图例 |
| 8.3 | 折线 null/休息日/无分母处理无既有规则 | 定向检索 null/gap 无专门条目；`docs/04` 明确休息日 null、分母 0 为 null | 休息日与无分母：不画点、不连线、不以 0 代替；选中条/tooltip 显示“休息日”或“—”；全空给文字说明；不画 0% 折线 | 不把 null 填 0；不把休息日连成线；不显示 0% 当无分母 |
| 8.4 | 管理端移动底栏从 4→5 项 | 检索无 bottom-nav 专项；skill 规则“底部导航 ≤5”、Sticky Navigation 需留出内边距 | 沿用既有 `shortLabel`；`grid-cols-5`、工作/审批/报表/资料/月历、`h-16` 整格、12px 单行不省略；`px-1`；角标仍在审批；390 必测；主内容已有 `pb-28` 让位 | 不加第 6 项；不把“我的申请/加班”放底栏；不改成抽屉/汉堡；不改职工底栏 |
| 8.5 | 图标可访问性与来源 | skill 指引：装饰图标 `aria-hidden`；无文字按钮给 accessible name + state；推荐 Phosphor | 仅 Lucide；装饰 `aria-hidden`；图标按钮 `aria-label`，显隐带 `aria-pressed`；`Tooltip` 仅补充；本轮图标清单见第 5 节 | 不引入 Phosphor/第二套图标；不使用 emoji/字符；不用 CSS 画图标 |
| 8.6 | shadcn 图表方案（Chart 组件 + chartConfig） | 检索返回 Recharts 方案 | 拒绝该方案；只吸收“颜色/配置集中、语义组件”的原则，颜色全部走 token | 不安装 `chart` 组件；不引入 Recharts |
| 8.7 | 触控 44px 与项目 40px 基线冲突 | skill 规则触控 ≥44×44 | 新增界面沿用项目主按钮 40px 基线（与登录/对话框一致），底栏 64px；图表点、异常入口、图标按钮等小目标扩大不可见热区到 44px；行/卡片整行可点 | 不全局改大现有按钮；不把 44px 规则套到桌面密集表格行；不为图标按钮单独设 44px 视觉高度 |
| 8.8 | 受限会话“账户区只留改密/退出” vs “独立页不显示主导航” | `docs/04`/`docs/09` 两处表述 | 受限会话完全不渲染 AppShell；`/change-password` 独立页只提供改密表单 + 退出登录；无任何业务导航/账户卡 | 不渲染空壳侧栏/底栏；不提供返回工作台入口；不新建第二套导航 |
| 8.9 | 重置密码需“确认 → 就地展示一次性临时密码” | `docs/09` 5.4：同一对话框展示；现有 `AlertDialog` 适合纯确认，不适合状态切换 | 用 `Dialog` 两步状态（confirm → result），同一弹层；提交时禁用关闭；关闭即清空 state；结果中展示一次性临时密码 + 复制 + 警示；不弹成功 toast 携带密码 | 不用 AlertDialog 叠第二个 Dialog；不把临时密码放 toast/控制台/URL；不新增“再次查看”入口；不做可重开取回 |
| 8.10 | 缺日历入口原先只到 `/base`，未直达日历页签 | `report.tsx` 现状为 `Link to="/base"`；base 用本地 tab state，未读 URL | 本轮链接统一为 `/base?tab=calendar`；阶段 2 在 `base.tsx` 初始/参数变化时读取 `tab` 切到日历（保留默认 departments 与现有未提交的密码显隐改动）；错误块文案仍提示“基础资料 → 工作日历” | 不改路由结构；不新建日历页面；不把 base 改成 URL 全量状态机（仅此 query 参数） |
| 8.11 | 日期区间/时间输入无既有组件 | 项目无日期库/日期选择器；RequestDialog 仅日期 Select | 多日假用两个原生 `type="date"` + Input 样式；加班时间用原生 `type="time"`；工作日数量/可选日期来自服务端日历数据；不新增 date-fns/dayjs 或日历 UI 库 | 不引入 Flatpickr/React DayPicker；不在前端重算中国节假日；不用文本自由输入替代日期控件 |
| 8.12 | 既有硬编码 hex 与字号散落 | 频次：`bg-[#fbfaf7]` 29、`bg-[#f4f1ea]` 6、`text-[12px]` 265；`text-[11px]` 无 | 新增界面只用 token 与 3.2 字号阶梯；hover 用 `bg-accent`/`bg-muted`；hover 表格行用 `bg-muted/40`；旧 hex 不扩散 | 不顺手重构旧页面样式；不改全局 token 以“统一”；不新增任意 `rounded-[..]`、任意 hex |
| 8.13 | 报表旧“导出”按钮实为打印，新 Excel 导出重名 | 旧按钮 `导出` 调 `window.print()`；`docs/09` 要“导出 Excel” | 旧按钮更名“打印 / PDF”并换 `Printer` 图标（移动端仅图标，aria-label），仍为 outline；新 Excel 用主按钮“导出 Excel”`Download`，仅管理员；两者并存 | 不删除打印功能；不把打印按钮当导出 Excel；不给职工渲染 Excel 按钮 |
| 8.14 | 导出失败与页面错误共用/清除数据风险 | 契约要求失败不清空报表、显示 missing_dates/request_id；toast 太短 | 导出错误就地 `InlineError` 于工具栏下，保留报表与筛选；CALENDAR_INCOMPLETE 列缺失日期 + 补日历入口（`/base?tab=calendar`）；500 显示 request_id；给重试；`aria-live` | 不清空当前报表；不只靠 toast；不跳转错误页；不把失败当成功关闭 |
| 8.15 | 月报加列后的移动端/窄桌面布局 | 现有 9 列本已依赖 `ui/table` 容器滚动；移动卡片 6 项三列 | 桌面列追加在最后一列（与 Excel 的加班列同序），沿用右对齐 + `tabular-nums`；移动卡片追加第 7 项；表下加口径说明；合计处同步 | 不让页面横向溢出；不缩字号到 11px；不删减既有列/移动指标；不在卡片里折行数字 |
| 8.16 | 加班页签无聚合统计接口 | `docs/04` 仅有分页列表与状态/月份筛选，无 counts；需求未要求 KPI | 加班页签不显示四格 MetricStrip；仅状态/时间筛选；页面主按钮切为“申请加班”；下拉/计数不做假汇总 | 不新增统计接口；不用当前分页条数冒充“全部”统计；不把待审数从分页列表硬凑到角标（角标用 total 求和） |
| 8.17 | 多日假卡与逐日详情视觉无先例 | `docs/09` 要求整组一卡、逐日列表、冲突日期；现有卡是单日 | 复用申请卡/审批行 anatomy；标题“请假 · 事假”；日期区间 + “N 个工作日”；详情加“逐日工作日”chips；冲突日期用 abnormal soft 警示块与 `conflict_dates` chips；整组操作 | 不拆成 N 张卡；不新增第三种卡片组件；不在批准前预览“批准后”结果；不新建详情抽屉 |
| 8.18 | 加班核定与审批的视觉 | `OvertimeRecord` 含 `verification_status/effective_in/out/overtime_minutes/hours`；无既有映射 | 新增 `OVERTIME_VERIFICATION_META`（WAIT_VERIFY abnormal/待核实、VERIFIED normal/已核定）；详情/审批显示有效卡、minutes/hours；待核实不显示 0 分钟误导、不计入合计；批准按钮沿用现有审批风格 | 不为加班新增状态色；不新增接口；不在前端自行判断核定；不改变日状态/守恒展示 |
| 8.19 | 旧数据/旧单日 LEAVE 展示 | `docs/09` 旧 LEAVE 回填 PERSONAL；`LEAVE` kind 标签原“整日假”不再准确 | `REQUEST_KIND_META.LEAVE` 文案改“请假”（类型 chip 与标题），标题展示“请假 · 事假”；缺 `leave_type` 回退“请假”；`RequestRecord` 有 `start/end/work_dates` 时显示区间与天数，否则按 `work_date` 单日 | 不新建旧数据样式；不保留“整日假”文案；不在前端推断假种缺失时的具体类型 |
| 8.20 | 认证页风格与 token | 登录页用旧 hex 画布 `#f9f7f2`、左栏 `#f2eee5`；新 `/change-password` 无既有页 | 新页用 `bg-sidebar` 暖纸画布 + `rounded-2xl bg-card` + `Brand`；沿用 40px 主按钮、18px 弹层标题、12px 帮助文案；不做营销分栏/渐变 | 不复制旧 hex；不引入新字体/插画/图标集；不加“返回首页”；不显示主导航 |
| 8.21 | 焦点环对比度既有缺口 | 实测 ring/card 2.67:1；现有 Button/Input 焦点样式统一 | 保留全部焦点样式；新增小目标可用局部 `focus-visible:ring-2 ring-foreground ring-offset-2`；登记在 3.6；若阶段 4 判 P1，阶段 2 局部修复并报告 | 不改 `--ring` 全局值；不移除 outline/ring；不隐瞒该缺口 |
| 8.22 | 加号/箭头等符号习惯 | 项目现用 `→` 等文本符号较少；skill 要求图标统一 | 新增界面所有方向/动作使用 lucide 图标（`ChevronRight`、`ArrowLeft` 等）；正文只保留 `·`、`–`、`—` 标点；emoji 全禁 | 不允许“图标不够字符凑”；不引入 icon font；不用 emoji 做状态/空态插画 |

**增量文件结论**：本轮设计系统增量 = 本 `web/DESIGN.md`（规范与决定）。不生成 `MASTER.md`/`tokens.json`/`design-system/`；不修改 `index.css`；不新增任何依赖。若未来确需独立 token 产物，必须先读本文件并取得 captain 确认，再在 `web/design-system/` 下生成，不得覆盖既有。

## 9. 阶段 2 / 3 执行要求与验收映射

### 9.1 阶段 2（frontend-ui，design-taste-frontend）

必须做到：

1. 先读本文件与 `docs/04`、`docs/09` 相关段落；只改 `web/`，不触碰 `backend/`、`db/`、`acceptance/`、`docs/`。
2. 只使用第 3–6 节 token、组件、图标与规则；新增页面/组件按第 6 节落地；保留现有 `base.tsx` 未提交的密码显隐改动。
3. 四态完整：加载（骨架/LoadingBlock）、空（Empty）、无数据失败（QueryErrorBlock，含 missing_dates/补齐入口）、有数据刷新失败（InlineError 保留旧数据）；写操作防重、409 刷新现状、不预览未生效结果。
4. 用 `src/lib/date` 与 `status.ts` 的现有函数/映射；按第 6 节扩展映射；不新造日期格式化/状态颜色。
5. 验证：`npm run build`、`npm run lint`；本地预览用 `5188` + 独立后端 `18080`（如可用），不占用共享 8080，不触碰共享 3307；如无法联调，至少做静态构建与组件级核对，并在汇报中列明未联调项。
6. 交付证据：改动文件清单、构建/lint 结果、1280 与 390（至少工作台、加班页签、审批合并、月报导出、密码页/重置弹窗）截图与关键交互检查；待联调项列表。

### 9.2 阶段 3（frontend-motion，emil-design-eng）

- 只实现第 3.5 节允许的动效，不改变信息架构与 token；优先补齐：弹层开合、列表/页签切换的轻过渡、图表选中点、按钮 hover/active、复制反馈；不添加循环/入场数字动画；所有动效必须 reduced-motion 生效。

### 9.3 阶段 4（qa-integration 独立验收）对应关系

| 验收项 | 本文件对应 | 需在阶段 4 独立验证 |
| --- | --- | --- |
| A24 工作台 | 6.1、6.2、7.1 | 落地面包屑/导航、四卡数值、趋势 7 点断点/无分母、异常名单→日详情、390 底栏 5 项、管理员可达/职工被拒 |
| A25 月报导出 | 6.4、8.13、8.14 | 仅管理员按钮、加载禁用、失败保留报表与 missing_dates/request_id、加班列与合计、工作台/月报/导出处理一致 |
| A26 密码 | 6.5、8.8、8.9 | 强制改密不可绕过、登录落地、账户菜单、基础资料重置两步、一次性临时密码只显一次、复制、受限会话仅改密/退出 |
| A22/A23 接口与 UI 联动 | 6.3、4.3、8.17、8.18 | 多日假整组卡片/逐日/冲突、加班核定 pill/时长/待核实、审批类型筛选、角标含加班、撤回/重提 |
| A01–A21 回归 | 第 4.2 节复用与既有页面 | 既有视觉与交互回归（含密码显隐、月报打印、审批、日历）不由本轮设计变更破坏 |

## 10. 变更记录

| 日期 | 阶段 | 变更 |
| --- | --- | --- |
| 2026-12-29 | 前端阶段 1（t4） | 新建本设计系统文档；确认 token 路径；登记 5 项扩展的视觉/交互约束与 22 项缺口决定；未改业务代码与 token |
