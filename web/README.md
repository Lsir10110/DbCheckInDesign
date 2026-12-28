# web/ — 职工考勤前端（已接入 `/api/v1`）

React 19 + TypeScript + Vite。页面视觉与交互沿用已验收版本，本阶段只把本地示例数据替换为后端真实接口数据（见 `docs/evidence/frontend-e2e.md`）。

## 构建与运行

```bash
cd web
npm install          # 或 npm ci
npm run build        # tsc -b && vite build → 产出 web/dist，由后端同源托管
npm run lint         # oxlint（当前 0 error，仅有非阻断 warning）
```

- **生产/联调入口**：由后端在 `http://127.0.0.1:8080` 同源托管 `web/dist`，浏览器直接访问该地址即可；`web/dist` 已在 `.gitignore` 中，不留源码仓库。
- **开发模式**：`npm run dev` 在 `0.0.0.0:5188` 启动 Vite，并把 `/api` 代理到 `http://127.0.0.1:8080`（`changeOrigin: false`，保留 Host 以通过服务端同源校验）。目标地址可用 `VITE_API_PROXY_TARGET` 覆盖。
- 前端只使用相对路径 `/api/v1/...`，不读取任何数据库凭据。

## 接入结构

| 文件 | 职责 |
|---|---|
| `src/lib/api.ts` | fetch 客户端：`credentials: "include"`、`X-CSRF-Token`、`{data, as_of}` 解包、`ApiError` 归一化（`code/message/field/request_id/missing_dates`）、snake_case ↔ 界面模型字段映射、全部接口函数 |
| `src/lib/session.tsx` | `GET/POST/DELETE /session` 会话管理；`401 SESSION_EXPIRED` 统一清会话、提示并回到 `/login`；`loading` 状态供路由守卫等待 |
| `src/lib/use-api.ts` | `useQuery`（依赖切换时清空旧数据；同一依赖下 reload 失败保留旧数据并给错误）、`useAction`（写操作防重复提交）、`useDebouncedValue`、`useMidnightRefresh`（午夜重拉）、申请变更广播 |
| `src/components/query-state.tsx` | 加载块、错误块（含 `missing_dates` 展示与重试）、内联错误、表单错误 |
| `src/lib/types.ts` | 界面模型（`DayResult`/`ReportRow` 等沿用接口字段名；`Employee`/`RequestRecord` 等由 API 映射为界面 camelCase） |
| `src/pages/*.tsx`、`src/components/*.tsx` | 登录、今日与月历、我的申请、基础资料、审批队列、月度报表、员工月历六个入口全部改走真实接口 |

已移除的演示层：`src/lib/data.ts`、`src/lib/demo.ts` 与 `DEMO_*` 常量（全仓无残留引用）。

## 关键约定

- 所有业务日期/时间以接口返回的 `as_of` 为准；默认月份跟随服务端 `as_of`（浏览器时钟仅用于初始占位与午夜定时器）。
- 下拉选项（可申请日期、状态等）来自服务端 `allowed_actions` / 接口字段，前端不重新实现 R1–R5 判定，也不自行计算月报。
- 待审申请不改变日结果；审批对话框只展示“当前日详情 + 拟申请时间”，不计算或伪造批准后的结果。
- 写操作进行中按钮禁用并带同步 ref 防重；并发冲突/已处理/日历缺失等 409 统一刷新现状并展示服务端消息与请求编号。
- 列表区分加载、空数据、缺日历（展示 `missing_dates`）与请求失败；失败时保留上一次成功数据并提示。

## 后端依赖

后端服务与数据库启动方式见 `backend/README.md`、`db/README.md`；联调与验收使用的测试账号、口令见 `db/README.md` §3。测试时钟通过 `ATTENDANCE_ENV=test` + `ATTENDANCE_TEST_NOW_FILE` 设置（仅测试环境）。
