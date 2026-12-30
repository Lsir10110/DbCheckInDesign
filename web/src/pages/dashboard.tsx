import { useState, type ReactNode } from "react"
import { Link } from "react-router-dom"
import {
  CalendarClock,
  CalendarDays,
  CalendarMinus,
  ChevronRight,
  Clock3,
  Inbox,
  LogIn,
  RefreshCw,
} from "lucide-react"
import { cn } from "@/lib/utils"
import { DashboardTrendChart } from "@/components/dashboard-trend-chart"
import { DayDetailSheet } from "@/components/day-detail-sheet"
import { PageHeader } from "@/components/page-header"
import { InlineError, LoadingBlock, QueryErrorBlock } from "@/components/query-state"
import { StatusPill } from "@/components/status-pill"
import { Button, buttonVariants } from "@/components/ui/button"
import {
  Empty,
  EmptyHeader,
  EmptyTitle,
} from "@/components/ui/empty"
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet"
import { Skeleton } from "@/components/ui/skeleton"
import {
  fetchDashboardAbnormal,
  fetchDashboardSummary,
  fetchDashboardTrend,
  fetchDepartments,
  type ApiError,
} from "@/lib/api"
import {
  formatDateRange,
  formatDateWithWeekday,
  formatTimestamp,
} from "@/lib/date"
import { DAY_STATUS_META } from "@/lib/status"
import type {
  DashboardAbnormal,
  DashboardAbnormalItem,
  Employee,
} from "@/lib/types"
import { useQuery } from "@/lib/use-api"

function calendarFixLink(error: ApiError | null): ReactNode | undefined {
  if (!error || error.code !== "CALENDAR_INCOMPLETE") return undefined
  return (
    <Link
      to="/base?tab=calendar"
      className={buttonVariants({
        variant: "outline",
        size: "sm",
        className: "h-8 px-3 text-[12px]",
      })}
    >
      去基础资料补齐日历
    </Link>
  )
}

function abnormalEvidence(item: DashboardAbnormalItem): string {
  if (item.reasons.length > 0) return item.reasons.join(" · ")
  if (item.dayStatus === "ABNORMAL") {
    const parts: string[] = []
    if (item.lateMinutes) parts.push(`迟到 ${item.lateMinutes} 分`)
    if (item.earlyMinutes) parts.push(`早退 ${item.earlyMinutes} 分`)
    return parts.length > 0 ? parts.join(" · ") : "打卡时间异常"
  }
  if (item.dayStatus === "MISSING") {
    if (item.missingDirection === "IN") return "缺上班卡"
    if (item.missingDirection === "OUT") return "缺下班卡"
    return "缺卡"
  }
  return "缺勤"
}

function AbnormalRowSkeleton() {
  return (
    <div
      className="flex min-h-[56px] items-center gap-3 border-b border-border px-4 py-3 last:border-b-0 sm:px-5"
      aria-hidden="true"
    >
      <Skeleton className="size-9 shrink-0 rounded-full" />
      <div className="min-w-0 flex-1 space-y-2">
        <Skeleton className="h-3 w-28 rounded" />
        <Skeleton className="h-3 w-40 rounded" />
      </div>
      <Skeleton className="h-5 w-12 rounded-md" />
    </div>
  )
}

function AbnormalSheet({
  open,
  date,
  departmentId,
  departmentName,
  onOpenChange,
  onSelect,
}: {
  open: boolean
  date: string | null
  departmentId?: string
  departmentName: string
  onOpenChange: (open: boolean) => void
  onSelect: (item: DashboardAbnormalItem, date: string) => void
}) {
  const query = useQuery<DashboardAbnormal>(
    () => fetchDashboardAbnormal({ date: date ?? "", departmentId }),
    [date, departmentId],
    open && date !== null,
  )
  const data = query.data

  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent side="right" className="w-full gap-0 p-0 sm:max-w-[460px]">
        <SheetHeader className="border-b px-4 py-4 pr-12 sm:px-5">
          <div className="flex items-start justify-between gap-3">
            <div className="min-w-0">
              <SheetTitle className="text-[18px] font-semibold leading-6 tracking-[-0.02em]">
                异常职工名单
              </SheetTitle>
              <SheetDescription className="mt-1 text-[12px] leading-5 text-muted-foreground">
                {date ? formatDateWithWeekday(date) : "日期未知"} · {departmentName}
              </SheetDescription>
            </div>
            {data && (
              <span
                className="mt-0.5 shrink-0 text-[14px] font-medium leading-5 tabular-nums text-foreground"
                aria-live="polite"
              >
                共 {data.total} 人
              </span>
            )}
          </div>
        </SheetHeader>

        <div className="flex-1 overflow-y-auto">
          {query.error && data && (
            <div className="px-4 pt-4 sm:px-5">
              <InlineError error={query.error} onRetry={query.reload} />
            </div>
          )}

          {!data && !query.error && (
            <div role="status" aria-label="正在读取异常名单">
              {[0, 1, 2, 3].map((index) => (
                <AbnormalRowSkeleton key={index} />
              ))}
            </div>
          )}

          {!data && query.error && (
            <QueryErrorBlock
              error={query.error}
              onRetry={query.reload}
              title="异常名单读取失败"
              actions={calendarFixLink(query.error)}
              className="mx-4 my-4 py-6 sm:mx-5"
            />
          )}

          {data && (
            <>
              {data.items.length === 0 ? (
                <Empty className="border-0 py-12">
                  <EmptyHeader>
                    <EmptyTitle className="text-[13px]">当日无异常职工</EmptyTitle>
                  </EmptyHeader>
                </Empty>
              ) : (
                <ul>
                  {data.items.map((item) => {
                    const meta =
                      DAY_STATUS_META[item.dayStatus] ?? DAY_STATUS_META.ABNORMAL
                    const evidence = abnormalEvidence(item)
                    return (
                      <li key={item.employeeId} className="border-b border-border last:border-b-0">
                        <button
                          type="button"
                          onClick={() => {
                            if (date) onSelect(item, date)
                          }}
                          className="group flex min-h-[56px] w-full items-start gap-3 px-4 py-3 text-left outline-none transition-colors duration-150 ease-out-strong hover:bg-accent/50 focus-visible:bg-accent/60 focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-foreground sm:px-5"
                        >
                          <span
                            className="flex size-9 shrink-0 items-center justify-center rounded-full bg-muted text-[13px] font-medium text-foreground/85"
                            aria-hidden="true"
                          >
                            {item.name.slice(0, 1)}
                          </span>
                          <span className="min-w-0 flex-1">
                            <span className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
                              <span className="text-[13px] font-medium leading-5 text-foreground">
                                {item.name}
                              </span>
                              <span className="text-[12px] leading-5 text-muted-foreground">
                                {item.employeeNo}
                              </span>
                            </span>
                            <span className="block text-[12px] leading-5 text-muted-foreground">
                              {item.departmentName}
                            </span>
                            {evidence && (
                              <span className="mt-1 block text-[12px] leading-5 text-muted-foreground">
                                {evidence}
                              </span>
                            )}
                          </span>
                          <span className="flex shrink-0 items-center gap-1.5 pt-0.5">
                            <StatusPill meta={meta} />
                            <ChevronRight
                              className="size-3.5 text-muted-foreground transition-transform duration-150 ease-out-strong group-hover:translate-x-0.5"
                              aria-hidden="true"
                            />
                          </span>
                        </button>
                      </li>
                    )
                  })}
                </ul>
              )}
            </>
          )}
        </div>
      </SheetContent>
    </Sheet>
  )
}

const KPI_CARD_CLASS = "flex h-full flex-col rounded-xl border bg-card p-4 sm:p-5"
const KPI_LABEL_CLASS =
  "flex items-center gap-1.5 text-[12px] leading-4 font-medium text-muted-foreground"
const KPI_VALUE_CLASS =
  "mt-2 text-[25px] leading-8 font-semibold tracking-[-0.04em] tabular-nums"
const KPI_HINT_CLASS = "mt-1.5 text-[12px] leading-5 text-muted-foreground"
const KPI_ICON_CLASS = "size-3.5 shrink-0"

function KpiCard({
  label,
  icon: Icon,
  value,
  hint,
  tone = "default",
}: {
  label: string
  icon: typeof Inbox
  value: string
  hint: string
  tone?: "default" | "normal" | "abnormal" | "muted"
}) {
  return (
    <div className={KPI_CARD_CLASS}>
      <span className={KPI_LABEL_CLASS}>
        <Icon className={KPI_ICON_CLASS} aria-hidden="true" />
        {label}
      </span>
      <span
        className={cn(
          KPI_VALUE_CLASS,
          tone === "normal" && "text-status-normal",
          tone === "abnormal" && "text-status-abnormal",
          tone === "muted" && "text-muted-foreground",
        )}
      >
        {value}
      </span>
      <span className={KPI_HINT_CLASS}>{hint}</span>
    </div>
  )
}

export function DashboardPage() {
  const [department, setDepartment] = useState("ALL")
  const [abnormalDate, setAbnormalDate] = useState<string | null>(null)
  const [abnormalOpen, setAbnormalOpen] = useState(false)
  const [detailTarget, setDetailTarget] = useState<{
    employee: Employee
    workDate: string
  } | null>(null)

  const departmentsQuery = useQuery(() => fetchDepartments(), [])
  const departmentId = department === "ALL" ? undefined : department
  const summaryQuery = useQuery(
    () => fetchDashboardSummary(departmentId),
    [departmentId],
    true,
    { keepPreviousData: true },
  )
  const trendQuery = useQuery(
    () => fetchDashboardTrend(departmentId),
    [departmentId],
    true,
    { keepPreviousData: true },
  )

  const summary = summaryQuery.data
  const trend = trendQuery.data
  const departments = departmentsQuery.data ?? []
  const departmentName =
    department === "ALL"
      ? "全部部门"
      : (departments.find((item) => item.id === department)?.name ?? "当前部门")
  const busy = summaryQuery.loading || trendQuery.loading
  const asOf = summaryQuery.asOf ?? trendQuery.asOf

  function reloadDashboard() {
    summaryQuery.reload()
    trendQuery.reload()
  }

  function handleDepartmentChange(value: string) {
    setDepartment(value)
    setAbnormalOpen(false)
    setAbnormalDate(null)
    setDetailTarget(null)
  }

  function handleOpenAbnormal(date: string) {
    setAbnormalDate(date)
    setAbnormalOpen(true)
  }

  function handleAbnormalSelect(item: DashboardAbnormalItem, date: string) {
    const employee: Employee = {
      id: item.employeeId,
      employeeNo: item.employeeNo,
      name: item.name,
      departmentId: item.departmentId,
      departmentName: item.departmentName,
      hireDate: "",
      lastWorkDate: null,
      username: "",
      enabled: true,
    }
    setDetailTarget({ employee, workDate: date })
  }

  const pending = summary?.pendingApprovals ?? 0
  const leaveBreakdown = summary
    ? `事假 ${summary.onLeaveByType.personal} · 病假 ${summary.onLeaveByType.sick} · 年假 ${summary.onLeaveByType.annual}`
    : ""
  const pendingBreakdown = summary
    ? `请假 ${summary.pendingBreakdown.leave} · 补卡 ${summary.pendingBreakdown.fix} · 加班 ${summary.pendingBreakdown.overtime}`
    : ""
  const rest = summary ? !summary.isWorkday : false

  return (
    <>
      <PageHeader
        title="工作台"
        description="按固定班次 09:00–18:00 统计。数据以服务端时间为准，待审申请不计入已出勤。"
      />

      <div className="mb-4 rounded-xl border bg-card px-4 py-3 md:mb-5">
        <div className="flex flex-wrap items-center gap-2">
          <Select value={department} onValueChange={handleDepartmentChange}>
            <SelectTrigger
              className="h-9 w-[170px] bg-card text-[13px]"
              aria-label="按部门筛选"
            >
              <SelectValue placeholder="全部部门" />
            </SelectTrigger>
            <SelectContent position="popper" align="start">
              <SelectGroup>
                <SelectItem value="ALL">全部部门</SelectItem>
                {departments.map((item) => (
                  <SelectItem key={item.id} value={item.id}>
                    {item.name}
                  </SelectItem>
                ))}
              </SelectGroup>
            </SelectContent>
          </Select>
          <Button
            type="button"
            variant="outline"
            className="h-9 bg-card px-3 text-[12px]"
            onClick={reloadDashboard}
            disabled={busy}
            aria-label="刷新工作台数据"
          >
            <RefreshCw
              className={cn("size-3.5", busy && "animate-spin")}
              aria-hidden="true"
            />
            刷新
          </Button>
          <span className="inline-flex w-full items-center gap-1.5 text-[12px] leading-5 text-muted-foreground sm:ml-auto sm:w-auto">
            <Clock3 className="size-3.5 shrink-0" aria-hidden="true" />
            {asOf ? `数据截至 ${formatTimestamp(asOf)}` : "数据截至 —"}
          </span>
        </div>
      </div>

      {!summary && !summaryQuery.error && (
        <section
          aria-label="今日出勤指标"
          aria-busy="true"
          className="grid grid-cols-2 gap-3 lg:grid-cols-4"
        >
          {[0, 1, 2, 3].map((index) => (
            <Skeleton key={index} className="h-[92px] rounded-xl" />
          ))}
        </section>
      )}

      {!summary && summaryQuery.error && (
        <QueryErrorBlock
          error={summaryQuery.error}
          onRetry={summaryQuery.reload}
          title="工作台数据读取失败"
          actions={calendarFixLink(summaryQuery.error)}
        />
      )}

      {summary && (
        <section
          aria-label="今日出勤指标"
          aria-busy={summaryQuery.loading}
          className="space-y-3"
        >
          {summaryQuery.error && (
            <InlineError error={summaryQuery.error} onRetry={summaryQuery.reload} />
          )}

          {rest && (
            <div>
              <span className="inline-flex h-5 items-center gap-1 rounded-md border border-status-rest/20 bg-status-rest-soft px-1.5 text-[12px] font-medium leading-none whitespace-nowrap text-status-rest">
                <CalendarClock className="size-3" strokeWidth={2.25} aria-hidden="true" />
                今日休息
              </span>
            </div>
          )}

          <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            <KpiCard
              label="今日应到"
              icon={CalendarDays}
              value={`${summary.expectedToday}`}
              hint={rest ? "今日休息" : "在职工作日"}
            />
            <KpiCard
              label="已打上班卡"
              icon={LogIn}
              value={`${summary.punchedInToday} / ${summary.expectedToday}`}
              hint={rest ? "今日休息" : "已打上班卡 / 应到"}
              tone="normal"
            />
            <KpiCard
              label="请假人数"
              icon={CalendarMinus}
              value={`${summary.onLeaveToday}`}
              hint={rest ? "今日休息" : leaveBreakdown}
            />
            <Link
              to="/approvals"
              aria-label={`查看待审批申请，共 ${pending} 条`}
              className="group block h-full rounded-xl outline-none focus-visible:ring-2 focus-visible:ring-foreground focus-visible:ring-offset-2 focus-visible:ring-offset-background"
            >
              <div
                className={cn(
                  KPI_CARD_CLASS,
                  "transition-colors duration-150 ease-out-strong group-hover:bg-accent/60 group-focus-visible:bg-accent/60",
                )}
              >
                <span className={KPI_LABEL_CLASS}>
                  <span className="flex items-center gap-1.5">
                    <Inbox className={KPI_ICON_CLASS} aria-hidden="true" />
                    待审批申请
                  </span>
                  <ChevronRight
                    className="ml-auto size-3.5 text-muted-foreground transition-transform duration-150 ease-out-strong group-hover:translate-x-0.5"
                    aria-hidden="true"
                  />
                </span>
                <span
                  className={cn(
                    KPI_VALUE_CLASS,
                    pending > 0 ? "text-status-abnormal" : "text-foreground",
                  )}
                >
                  {pending}
                </span>
                <span className={KPI_HINT_CLASS}>{pendingBreakdown}</span>
              </div>
            </Link>
          </div>
        </section>
      )}

      <section
        aria-labelledby="dashboard-trend-title"
        aria-busy={trendQuery.loading}
        className="mt-4 rounded-2xl border bg-card p-4 sm:p-5 md:mt-5"
      >
        <div className="mb-3 flex flex-wrap items-end justify-between gap-x-4 gap-y-1">
          <div>
            <h2
              id="dashboard-trend-title"
              className="text-[15px] font-semibold tracking-[-0.01em] text-foreground"
            >
              近七天出勤率
            </h2>
            <p className="mt-1 text-[12px] leading-5 text-muted-foreground">
              完整出勤率 =（正常 + 异常）÷ 应到；点击数据点查看当日异常人数。
            </p>
          </div>
          <span className="text-[12px] leading-5 tabular-nums text-muted-foreground">
            {trend ? formatDateRange(trend.from, trend.to) : "近 7 个自然日（截至昨天）"}
          </span>
        </div>

        {!trend && trendQuery.error && (
          <QueryErrorBlock
            error={trendQuery.error}
            onRetry={trendQuery.reload}
            title="近七天出勤率读取失败"
            actions={calendarFixLink(trendQuery.error)}
          />
        )}
        {!trend && !trendQuery.error && (
          <LoadingBlock
            label="正在读取近七天出勤率…"
            className="min-h-[260px]"
          />
        )}
        {trend && (
          <>
            {trendQuery.error && (
              <InlineError
                error={trendQuery.error}
                onRetry={trendQuery.reload}
                className="mb-3"
              />
            )}
            <DashboardTrendChart
              trend={trend}
              onOpenAbnormal={handleOpenAbnormal}
            />
          </>
        )}
      </section>

      <AbnormalSheet
        open={abnormalOpen}
        date={abnormalDate}
        departmentId={departmentId}
        departmentName={departmentName}
        onOpenChange={(open) => {
          if (!open) setAbnormalOpen(false)
        }}
        onSelect={handleAbnormalSelect}
      />

      <DayDetailSheet
        open={detailTarget !== null}
        onOpenChange={(open) => {
          if (!open) setDetailTarget(null)
        }}
        employeeId={detailTarget?.employee.id}
        employee={detailTarget?.employee ?? null}
        workDate={detailTarget?.workDate ?? null}
      />
    </>
  )
}
