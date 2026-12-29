# 内置节假日数据

本目录是工作日历初始化使用的**离线内置**中国法定节假日与调休数据，按年份一个 JSON 文件（`YYYY.json`）。系统不实时请求在线日历服务。

## 来源与许可

- 上游项目：[NateScarlet/holiday-cn](https://github.com/NateScarlet/holiday-cn)（MIT License）。
- 数据依据：国务院办公厅每年发布的节假日安排通知，原始公告链接记录在每个文件的 `papers` 字段中。
- 当前已包含：`2026.json`、`2027.json`（从上游 `master` 分支原样复制，未手工改数据）。
- 下载镜像：`https://cdn.jsdelivr.net/gh/NateScarlet/holiday-cn@master/YYYY.json`（`raw.githubusercontent.com` 在开发机网络下有时超时）。

## 文件格式

```json
{
  "year": 2027,
  "papers": ["https://www.gov.cn/...通知链接"],
  "days": [
    { "name": "元旦", "date": "2027-01-01", "isOffDay": true },
    { "name": "春节", "date": "2027-01-31", "isOffDay": false }
  ]
}
```

- `days[].date`：`YYYY-MM-DD`。
- `days[].isOffDay`：`true` = 法定放假日（初始化设为休息）；`false` = 调休上班日（初始化设为工作日）。
- 未出现在 `days` 中的日期按周一至周五工作、周末休息。

## 规则（契约以 [docs/02-考勤判定规则.md](../../docs/02-考勤判定规则.md) 为准）

初始化某月日历（`POST /api/v1/calendar/init` 或等价初始化脚本）时按以下优先级决定默认值：

1. 该日期在年度数据中有记录：`isOffDay=true` → 休息（`is_workday=0`）；`isOffDay=false` → 工作（`is_workday=1`）。
2. 该日期无记录：周一至周五工作、周末休息。
3. 该年份文件缺失或无法解析：该年整年按第 2 条回退（兼容旧行为），并记录警告日志。

约束：

- 自动初始化写入的行 `note` 为 `NULL`；人工调整仍要求非空说明。
- 重复初始化只补缺，不覆盖已有行（含人工调整）。
- 节假日数据更新**不会自动改写**已存在的日历行；已生成的行只能由管理员按 R1 规则调整明天及以后日期。
- 后端默认从启动工作目录下的 `data/holidays/` 读取，可用环境变量 `ATTENDANCE_HOLIDAY_DIR` 覆盖。
- 数据库种子脚本如果自行生成日历，也必须遵循同一套规则（见 `db/seed/` 与 `docs/08`）。

## 年度更新步骤

1. 国务院办公厅发布新一年度放假安排后，下载对应年份文件：`curl -fsS https://cdn.jsdelivr.net/gh/NateScarlet/holiday-cn@master/2028.json -o data/holidays/2028.json`。
2. 用 `python3 -m json.tool data/holidays/2028.json > /dev/null` 校验格式，并确认 `year`、`papers` 与 `days` 正常。
3. 更新本 README 的“当前已包含”列表；如数据库种子中硬编码了节假日日期，同步更新（或改为读取本目录）。
4. 重启后端（若实现采用缓存）并按 `docs/06` 的 A21 用例回归初始化行为；无需改动表结构。

## 注意

- 未来某年数据尚缺时，初始化该年仍会按周一至周五回退生成；待数据补齐后，已生成的行不会被“只补缺”的初始化覆盖，需要管理员在可调整范围内人工校正。
- 本目录只影响日历初始化的默认值；运行时判定、月报、补卡等仍只读取数据库 `work_calendar`。
