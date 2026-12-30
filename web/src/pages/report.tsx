import { useCallback, useEffect, useMemo, useRef, useState } from "react"
import { Link } from "react-router-dom"
import { toast } from "sonner"
import {
  ArrowUpRight,
  BarChart3,
  CalendarRange,
  ChevronRight,
  Download,
  Printer,
  RefreshCw,
  TriangleAlert,
} from "lucide-react"
import { cn } from "cn"
import { DayDetailSheet } from "@/components/day-detail-sheet"
import { MetricStrip } from "@/components/metric-strip"
import { MonthSwitcher } from "@/components/month-switcher"
import { PageHeader } from "@/components/page-header"
import { RequestDialog, type RequestPrefill } from "@/components/request-dialog"
import { StatusPill } from "@/components/status-pill"
import { Spinner } from "@/components/ui/spinner"
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip"
import { usePunchFlow } from "@/components/punch-confirm-dialog"
import { InlineError, LoadingBlock, QueryErrorBlock } from "@/components/query-state"
import { Button, buttonVariants } from "@/components/ui/button"
import {
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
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
  Table,
  TableBody,
  TableCell,
  TableFooter,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table"
import {
  ApiError,
  exportMonthlyReport,
  fetchAttendanceMonth,
  fetchDepartments,
  fetchMonthlyReport,
  toApiError,
} from "@/lib/api"
import {
  formatDateWithWeekday,
  formatMonth,
  formatPercent,
  formatTime,
  formatTimestamp,
  serverMonth,
  serverTime,
  shanghaiMonth,
} from "@/lib/date"
import { useSession } from "@/lib/session"
import { DAY_STATUS_META } from "@/lib/status"
import type { DayResult, ReportRow, ReportTotals } from "@/lib/types"
import { useQuery } from "@/lib/use-api"

type Metrics = ReportRow | ReportTotals

const EMPTY_TOTALS: ReportTotals = {
  work_days: 0,
  leave_days: 0,
  normal_days: 0,
  abnormal_days: 0,
  missing_days: 0,
  absent_days: 0,
  expected_days: 0,
  complete_days: 0,
  complete_rate: null,
  late_days: 0,
  early_days: 0,
  late_minutes: 0,
  early_minutes: 0,
  overtime_minutes: 0,
  overtime_hours: 0,
}

function Breakdown({
  metrics,
  className,
}: {
  metrics: Metrics
  className?: string
}) {
  const segments = [
    { label: "正常", value: metrics.normal_days, bar: "bg-status-normal" },
    { label: "异常", value: metrics.abnormal_days, bar: "bg-status-abnormal" },
    { label: "缺卡", value: metrics.missing_days, bar: "bg-status-missing" },
    { label: "缺勤", value: metrics.absent_days, bar: "bg-status-absent" },
    { label: "请假", value: metrics.leave_days, bar: "bg-status-leave" },
  ]
  const total = metrics.work_days

  return (
    <div className={className}>
      <div
        className="flex h-2.5 w-full overflow-hidden rounded-full bg-muted"
        role="img"
        aria-label={segments
          .map((segment) => `${segment.label} ${segment.value} 天`)
          .join("，")}
      >
        {total > 0 &&
          segments.map((segment) =>
            segment.value > 0 ? (
              <span
                key={segment.label}
                className={cn("h-full", segment.bar)}
                style={{ width: `${(segment.value / total) * 100}%` }}
              />
            ) : null,
          )}
      </div>
      <dl className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-2">
        {segments.map((segment) => (
          <div key={segment.label} className="flex items-center gap-1.5">
            <dt className="flex items-center gap-1.5 text-[12px] leading-4 text-muted-foreground">
              <span className={cn("size-1.5 rounded-full", segment.bar)} />
              {segment.label}
            </dt>
            <dd className="text-[12px] font-medium leading-4 tabular-nums text-foreground/85">
              {segment.value}
            </dd>
          </div>
        ))}
      </dl>
    </div>
  )
}

function daySummary(result: DayResult): string {
  if (result.day_status === "NORMAL" || result.day_status === "ABNORMAL") {
    const penalties: string[] = []
    if (result.late_minutes && result.late_minutes > 0) penalties.push(`迟到 ${result.late_minutes} 分`)
    if (result.early_minutes && result.early_minutes > 0) penalties.push(`早退 ${result.early_minutes} 分`)
    return `${formatTime(result.effective_in)}–${formatTime(result.effective_out)}${
      penalties.length ? ` · ${penalties.join(" / ")}` : ""
    }`
  }
  if (result.day_status === "MISSING") {
    const pendingFix =
      result.pending_kinds.includes("FIX_IN") || result.pending_kinds.includes("FIX_OUT")
    return `缺${result.missing_direction === "IN" ? "上班" : "下班"}卡${
      pendingFix ? " · 有补卡待审" : ""
    }`
  }
  if (result.day_status === "LEAVE") return "整日已准假"
  if (result.day_status === "ABSENT") return "无有效打卡记录"
  return ""
}

function MobileReportCard({
  name,
  meta,
  metrics,
  href,
  emphasis = false,
}: {
  name: string
  meta: string
  metrics: Metrics
  href?: string
  emphasis?: boolean
}) {
  const cells: Array<[string, string]> = [
    ["应出勤", `${metrics.expected_days} 天`],
    ["正常", `${metrics.normal_days} 天`],
    ["异常", `${metrics.abnormal_days} 天`],
    ["缺卡", `${metrics.missing_days} 天`],
    ["缺勤", `${metrics.absent_days} 天`],
    ["迟到 / 早退", `${metrics.late_days} / ${metrics.early_days}`],
    ["加班（小时）", metrics.overtime_hours.toFixed(2)],
  ]

  return (
    <article
      className={cn(
        "rounded-xl border bg-card p-4",
        emphasis && "border-foreground/15 bg-muted/35",
      )}
    >
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          {href ? (
            <Link
              to={href}
              className="inline-flex items-center gap-1 text-[13px] font-medium leading-5 text-foreground underline-offset-4 hover:underline"
            >
              {name}
              <ArrowUpRight className="size-3.5 text-muted-foreground" aria-hidden="true" />
            </Link>
          ) : (
            <p className="text-[13px] font-medium leading-5 text-foreground">{name}</p>
          )}
          <p className="mt-0.5 text-[12px] leading-4 text-muted-foreground">{meta}</p>
        </div>
        <div className="shrink-0 text-right">
          <p className="text-[22px] font-semibold leading-none tracking-[-0.04em] tabular-nums text-foreground">
            {formatPercent(metrics.complete_rate)}
          </p>
          <p className="mt-1 text-[12px] leading-4 text-muted-foreground">完整率</p>
        </div>
      </div>
      <dl className="mt-3 grid grid-cols-3 gap-x-3 gap-y-2.5 border-t pt-3 text-[12px]">
        {cells.map(([label, value]) => (
          <div key={label}>
            <dt className="leading-4 text-muted-foreground">{label}</dt>
            <dd className="mt-0.5 font-medium leading-4 tabular-nums text-foreground/90">
              {value}
            </dd>
          </div>
        ))}
      </dl>
    </article>
  )
}

export function ReportPage() {
  const { session, employee } = useSession()
  const isAdmin = session?.role === "ADMIN"
  const employeeId = employee?.id ?? session?.employeeId ?? ""
  const [month, setMonthRaw] = useState(shanghaiMonth)
  const monthTouched = useRef(false)
  const setMonth = useCallback((next: string) => {
    monthTouched.current = true
    setMonthRaw(next)
  }, [])
  const [department, setDepartment] = useState("ALL")
  const [selectedDate, setSelectedDate] = useState<string | null>(null)
  const [requestOpen, setRequestOpen] = useState(false)
  const [prefill, setPrefill] = useState<RequestPrefill | null>(null)
  const [exporting, setExporting] = useState(false)
  const [exportError, setExportError] = useState<ApiError | null>(null)

  const departmentsQuery = useQuery(() => fetchDepartments(), [isAdmin], isAdmin)
  const departments = departmentsQuery.data ?? []
  const reportQuery = useQuery(
    () =>
      fetchMonthlyReport({
        month,
        departmentId: isAdmin && department !== "ALL" ? department : undefined,
      }),
    [month, department, isAdmin],
  )
  const report = reportQuery.data
  const reportAsOf = reportQuery.asOf
  useEffect(() => {
    if (monthTouched.current || !reportAsOf) return
    const serverM = serverMonth(reportAsOf)
    if (serverM && serverM !== month) setMonthRaw(serverM)
  }, [reportAsOf, month])
  const cutoff = report?.cutoff_date ?? null
  const employeeRow = !report
    ? null
    : isAdmin
      ? null
      : (report.rows.find((row) => row.employee_id === employeeId) ??
        (report.rows.length === 1 ? report.rows[0] : null))
  const metrics: Metrics = isAdmin
    ? (report?.totals ?? EMPTY_TOTALS)
    : (employeeRow ?? report?.totals ?? EMPTY_TOTALS)
  const hasData = !!report && (isAdmin ? report.rows.length > 0 : employeeRow !== null)

  const attendanceQuery = useQuery(
    () => fetchAttendanceMonth(month),
    [month],
    !isAdmin && !!cutoff,
  )
  const dailyRows = useMemo(() => {
    if (isAdmin || !cutoff) return []
    return (attendanceQuery.data?.days ?? []).filter(
      (result) =>
        result.work_date <= cutoff &&
        ["NORMAL", "ABNORMAL", "MISSING", "ABSENT", "LEAVE"].includes(result.day_status),
    )
  }, [isAdmin, cutoff, attendanceQuery.data])

  const { requestPunch, punchDialog } = usePunchFlow({
    serverTime: serverTime(reportQuery.asOf ?? attendanceQuery.asOf),
    onSuccess: () => {
      reportQuery.reload()
      attendanceQuery.reload()
    },
  })

  const metricItems = [
    {
      label: "应出勤",
      value: `${metrics.expected_days} 天`,
      hint: "工作日 − 已批请假",
    },
    {
      label: "完整出勤",
      value: `${metrics.complete_days} 天`,
      hint: "正常 + 异常",
      tone: "normal" as const,
    },
    {
      label: "完整出勤率",
      value: formatPercent(metrics.complete_rate),
      hint: "完整出勤 ÷ 应出勤",
      tone: metrics.complete_rate === null ? ("muted" as const) : ("normal" as const),
    },
    {
      label: "迟到 / 早退",
      value: `${metrics.late_days} / ${metrics.early_days} 天`,
      hint: `迟到 ${metrics.late_minutes} 分 · 早退 ${metrics.early_minutes} 分`,
      tone:
        metrics.late_days + metrics.early_days > 0
          ? ("abnormal" as const)
          : ("default" as const),
    },
  ]

  async function handleExport() {
    if (exporting) return
    setExporting(true)
    setExportError(null)
    try {
      const file = await exportMonthlyReport({
        month,
        departmentId: isAdmin && department !== "ALL" ? department : undefined,
      })
      const url = URL.createObjectURL(file.blob)
      const link = document.createElement("a")
      link.href = url
      link.download = file.filename || `attendance-monthly-${month}.xlsx`
      document.body.appendChild(link)
      link.click()
      link.remove()
      window.setTimeout(() => URL.revokeObjectURL(url), 1000)
      toast.success("已导出 Excel")
    } catch (reason: unknown) {
      setExportError(toApiError(reason))
    } finally {
      setExporting(false)
    }
  }

  function openRequest(nextPrefill?: RequestPrefill) {
    setPrefill(nextPrefill ?? null)
    setRequestOpen(true)
  }

  const resetFilterAction =
    isAdmin && department !== "ALL" ? (
      <Button
        type="button"
        variant="outline"
        size="sm"
        className="h-9"
        onClick={() => setDepartment("ALL")}
      >
        查看全部部门
      </Button>
    ) : null

  return (
    <>
      <PageHeader
        title="月度报表"
        description="按固定班次 09:00–18:00 计算。完整出勤率 =（正常 + 异常）÷（工作日 − 已批请假），待审申请不计入。"
        actions={
          <>
            <MonthSwitcher month={month} onChange={setMonth} />
            <Tooltip>
              <TooltipTrigger asChild>
                <Button
                  type="button"
                  variant="outline"
                  className="h-9 px-3 text-[12px] max-sm:h-10 max-sm:w-10 max-sm:px-0"
                  disabled={!hasData}
                  aria-label="打印或另存为 PDF"
                  onClick={() => window.print()}
                >
                  <Printer className="size-3.5" aria-hidden="true" />
                  <span className="hidden sm:inline">打印 / PDF</span>
                </Button>
              </TooltipTrigger>
              <TooltipContent>打印或另存为 PDF</TooltipContent>
            </Tooltip>
            {isAdmin && (
              <Button
                type="button"
                className="h-9 min-w-[104px] px-3 text-[12px] max-sm:h-10"
                disabled={!hasData || exporting}
                aria-busy={exporting || undefined}
                onClick={() => {
                  void handleExport()
                }}
              >
                {exporting ? (
                  <>
                    <Spinner className="size-3.5" />
                    正在生成…
                  </>
                ) : (
                  <>
                    <Download className="size-3.5" aria-hidden="true" />
                    导出 Excel
                  </>
                )}
              </Button>
            )}
          </>
        }
      />

      <div className="mb-5 flex flex-col gap-3 rounded-xl border bg-card px-4 py-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
          {isAdmin && (
            <Select value={department} onValueChange={setDepartment}>
              <SelectTrigger className="h-9 w-[170px]" aria-label="按部门筛选">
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
          )}
          <p className="flex items-center gap-1.5 text-[12px] leading-5 text-muted-foreground">
            <CalendarRange className="size-3.5 shrink-0" aria-hidden="true" />
            统计截至
            <span className="font-medium text-foreground/80 tabular-nums">
              {cutoff ? formatDateWithWeekday(cutoff) : "—"}
            </span>
          </p>
        </div>
        <p className="text-[12px] leading-4 text-muted-foreground">
          {formatMonth(month)} · 生成于{" "}
          <span className="tabular-nums">
            {report ? formatTimestamp(report.as_of) : "—"}
          </span>
        </p>
      </div>

      {exportError && (
        <div
          role="status"
          aria-live="polite"
          className="mb-4 rounded-lg border border-status-absent/30 bg-status-absent-soft px-3.5 py-2.5 text-[12px] leading-5 text-status-absent"
        >
          <div className="flex items-start gap-2">
            <TriangleAlert className="mt-0.5 size-3.5 shrink-0" aria-hidden="true" />
            <div className="min-w-0 flex-1">
              <p>
                导出失败：
                {exportError.requestId
                  ? `${exportError.message}（请求编号 ${exportError.requestId}）`
                  : exportError.message}
              </p>
              {exportError.code === "CALENDAR_INCOMPLETE" &&
                exportError.missingDates.length > 0 && (
                  <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
                    <span>缺失日期：</span>
                    {exportError.missingDates.map((date) => (
                      <span
                        key={date}
                        className="rounded-md border border-status-absent/25 bg-card px-1.5 py-0.5 text-[12px] leading-4 tabular-nums"
                      >
                        {date}
                      </span>
                    ))}
                  </div>
                )}
              <div className="mt-1.5 flex flex-wrap items-center gap-2">
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  className="h-7 px-2 text-[12px] text-status-absent hover:bg-status-absent/10"
                  disabled={exporting}
                  onClick={() => {
                    void handleExport()
                  }}
                >
                  <RefreshCw className="size-3" aria-hidden="true" />
                  重试导出
                </Button>
                {exportError.code === "CALENDAR_INCOMPLETE" && (
                  <Link
                    to="/base?tab=calendar"
                    className={cn(
                      buttonVariants({ variant: "outline", size: "sm" }),
                      "h-7 px-2 text-[12px]",
                    )}
                  >
                    去基础资料补齐日历
                  </Link>
                )}
              </div>
            </div>
          </div>
        </div>
      )}

      {reportQuery.error && report && (
        <InlineError error={reportQuery.error} onRetry={reportQuery.reload} className="mb-4" />
      )}

      {reportQuery.loading && !report ? (
        <LoadingBlock label={`正在生成 ${formatMonth(month)} 月报…`} className="min-h-[260px]" />
      ) : reportQuery.error && !report ? (
        <QueryErrorBlock
          error={reportQuery.error}
          onRetry={reportQuery.reload}
          title="月度报表读取失败"
          actions={
            isAdmin && reportQuery.error.code === "CALENDAR_INCOMPLETE" ? (
              <Link
                to="/base?tab=calendar"
                className={cn(buttonVariants({ variant: "outline", size: "sm" }), "h-8 px-3 text-[12px]")}
              >
                去基础资料补齐日历
              </Link>
            ) : undefined
          }
        />
      ) : !report || !hasData ? (
        <Empty className="border border-dashed bg-card py-16">
          <EmptyHeader>
            <EmptyMedia variant="icon">
              <BarChart3 aria-hidden="true" />
            </EmptyMedia>
            <EmptyTitle>
              {isAdmin && department !== "ALL"
                ? "该部门本月没有可统计的人员"
                : "当前范围没有月报数据"}
            </EmptyTitle>
            <EmptyDescription>
              {isAdmin
                ? "请调整部门筛选，或查看全部部门；若该月日历未初始化，请先在基础资料补齐。"
                : "本月可能尚未初始化工作日历，或你不在该月在职区间内。"}
            </EmptyDescription>
          </EmptyHeader>
          {resetFilterAction && (
            <EmptyContent>{resetFilterAction}</EmptyContent>
          )}
        </Empty>
      ) : (
        <>
          <MetricStrip
            items={
              isAdmin
                ? metricItems
                : [
                    ...metricItems,
                    {
                      label: "加班（小时）",
                      value: metrics.overtime_hours.toFixed(2),
                      hint: "已批准且已核定",
                    },
                  ]
            }
          />

          {!isAdmin && (
            <p className="mt-2 px-1 text-[12px] leading-5 text-muted-foreground">
              加班（小时）仅统计已批准且已核定的加班；待核实、待审批、已驳回、已撤回不计入。
            </p>
          )}

          {isAdmin ? (
            <>
              <section className="mt-5 rounded-2xl border bg-card p-4 sm:p-5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h2 className="text-[14px] font-semibold tracking-[-0.02em]">
                      全员出勤构成
                    </h2>
                    <p className="mt-1 text-[12px] leading-4 text-muted-foreground">
                      {department === "ALL"
                        ? `全部 ${report.rows.length} 人`
                        : `${departments.find((item) => item.id === department)?.name ?? "当前部门"} · ${report.rows.length} 人`}{" "}
                      · 工作日合计 {report.totals.work_days} 天
                    </p>
                  </div>
                </div>
                <Breakdown metrics={report.totals} className="mt-4" />
              </section>

              <section className="mt-5 overflow-hidden rounded-2xl border bg-card">
                <div className="flex flex-wrap items-center justify-between gap-2 border-b px-4 py-4 sm:px-5">
                  <div>
                    <h2 className="text-[14px] font-semibold tracking-[-0.02em]">
                      员工明细
                    </h2>
                    <p className="mt-1 text-[12px] leading-4 text-muted-foreground">
                      点击员工姓名查看其当月月历；缺卡与缺勤分开统计。
                    </p>
                  </div>
                  <p className="text-[12px] leading-4 text-muted-foreground">
                    共 {report.rows.length} 人
                  </p>
                </div>

                <div className="hidden px-3 xl:block">
                  <Table className="min-w-[920px] text-[12px]">
                    <TableHeader>
                      <TableRow className="hover:bg-transparent">
                        <TableHead className="h-10 pl-2 text-[12px] font-medium text-muted-foreground">
                          员工
                        </TableHead>
                        <TableHead className="h-10 text-right text-[12px] font-medium text-muted-foreground">
                          应出勤
                        </TableHead>
                        <TableHead className="h-10 text-right text-[12px] font-medium text-muted-foreground">
                          正常
                        </TableHead>
                        <TableHead className="h-10 text-right text-[12px] font-medium text-muted-foreground">
                          异常
                        </TableHead>
                        <TableHead className="h-10 text-right text-[12px] font-medium text-muted-foreground">
                          缺卡
                        </TableHead>
                        <TableHead className="h-10 text-right text-[12px] font-medium text-muted-foreground">
                          缺勤
                        </TableHead>
                        <TableHead className="h-10 text-right text-[12px] font-medium text-muted-foreground">
                          完整
                        </TableHead>
                        <TableHead className="h-10 text-right text-[12px] font-medium text-muted-foreground">
                          完整率
                        </TableHead>
                        <TableHead className="h-10 pr-2 text-right text-[12px] font-medium text-muted-foreground">
                          迟到 / 早退
                        </TableHead>
                        <TableHead className="h-10 pr-2 text-right text-[12px] font-medium text-muted-foreground">
                          加班（小时）
                        </TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {report.rows.map((row) => (
                        <TableRow key={row.employee_id} className="hover:bg-muted/35">
                          <TableCell className="py-3 pl-2">
                            <Link
                              to={`/calendar?employee=${row.employee_id}`}
                              className="inline-flex items-center gap-1 text-[13px] font-medium leading-5 text-foreground underline-offset-4 hover:underline"
                            >
                              {row.name}
                              <ArrowUpRight
                                className="size-3.5 text-muted-foreground"
                                aria-hidden="true"
                              />
                            </Link>
                            <p className="mt-0.5 text-[12px] leading-4 text-muted-foreground">
                              {row.employee_no} · {row.department_name}
                            </p>
                          </TableCell>
                          <TableCell className="text-right tabular-nums">
                            {row.expected_days}
                          </TableCell>
                          <TableCell className="text-right tabular-nums">
                            {row.normal_days}
                          </TableCell>
                          <TableCell className="text-right tabular-nums">
                            {row.abnormal_days}
                          </TableCell>
                          <TableCell className="text-right tabular-nums">
                            {row.missing_days}
                          </TableCell>
                          <TableCell className="text-right tabular-nums">
                            {row.absent_days}
                          </TableCell>
                          <TableCell className="text-right font-medium tabular-nums">
                            {row.complete_days}
                          </TableCell>
                          <TableCell className="text-right font-medium tabular-nums">
                            {formatPercent(row.complete_rate)}
                          </TableCell>
                          <TableCell className="pr-2 text-right tabular-nums text-muted-foreground">
                            {row.late_days} / {row.early_days}
                          </TableCell>
                          <TableCell className="pr-2 text-right tabular-nums">
                            {row.overtime_hours.toFixed(2)}
                          </TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                    <TableFooter>
                      <TableRow className="hover:bg-transparent">
                        <TableCell className="py-3 pl-2 font-medium">
                          合计 · {report.rows.length} 人
                        </TableCell>
                        <TableCell className="text-right font-medium tabular-nums">
                          {report.totals.expected_days}
                        </TableCell>
                        <TableCell className="text-right font-medium tabular-nums">
                          {report.totals.normal_days}
                        </TableCell>
                        <TableCell className="text-right font-medium tabular-nums">
                          {report.totals.abnormal_days}
                        </TableCell>
                        <TableCell className="text-right font-medium tabular-nums">
                          {report.totals.missing_days}
                        </TableCell>
                        <TableCell className="text-right font-medium tabular-nums">
                          {report.totals.absent_days}
                        </TableCell>
                        <TableCell className="text-right font-medium tabular-nums">
                          {report.totals.complete_days}
                        </TableCell>
                        <TableCell className="text-right font-medium tabular-nums">
                          {formatPercent(report.totals.complete_rate)}
                        </TableCell>
                        <TableCell className="pr-2 text-right font-medium tabular-nums">
                          {report.totals.late_days} / {report.totals.early_days}
                        </TableCell>
                        <TableCell className="pr-2 text-right font-medium tabular-nums">
                          {report.totals.overtime_hours.toFixed(2)}
                        </TableCell>
                      </TableRow>
                    </TableFooter>
                  </Table>
                </div>

                <div className="space-y-3 p-4 xl:hidden">
                  {report.rows.map((row) => (
                    <MobileReportCard
                      key={row.employee_id}
                      name={row.name}
                      meta={`${row.employee_no} · ${row.department_name}`}
                      metrics={row}
                      href={`/calendar?employee=${row.employee_id}`}
                    />
                  ))}
                  <MobileReportCard
                    name={`合计 · ${report.rows.length} 人`}
                    meta="全部选中部门"
                    metrics={report.totals}
                    emphasis
                  />
                </div>

                <p className="border-t px-4 py-3 text-[12px] leading-5 text-muted-foreground sm:px-5">
                  加班（小时）仅统计已批准且已核定的加班；待核实、待审批、已驳回、已撤回不计入。
                </p>
              </section>
            </>
          ) : (
            <div className="mt-5 grid gap-5 lg:grid-cols-[minmax(0,1fr)_310px]">
              <section className="min-w-0 overflow-hidden rounded-2xl border bg-card">
                <div className="flex flex-wrap items-center justify-between gap-2 border-b px-4 py-4 sm:px-5">
                  <div>
                    <h2 className="text-[14px] font-semibold tracking-[-0.02em]">
                      每日明细
                    </h2>
                    <p className="mt-1 text-[12px] leading-4 text-muted-foreground">
                      仅统计已结束的工作日；点开任意一天查看卡片与判定依据。
                    </p>
                  </div>
                  <p className="text-[12px] leading-4 text-muted-foreground tabular-nums">
                    {dailyRows.length} 天
                  </p>
                </div>
                {attendanceQuery.error && dailyRows.length > 0 && (
                  <div className="p-4 pb-0">
                    <InlineError error={attendanceQuery.error} onRetry={attendanceQuery.reload} />
                  </div>
                )}
                {attendanceQuery.loading && dailyRows.length === 0 ? (
                  <LoadingBlock label="正在读取每日明细…" className="m-4" />
                ) : attendanceQuery.error && dailyRows.length === 0 ? (
                  <QueryErrorBlock
                    error={attendanceQuery.error}
                    onRetry={attendanceQuery.reload}
                    title="每日明细读取失败"
                    className="m-4"
                  />
                ) : dailyRows.length > 0 ? (
                  <div className="divide-y">
                    {dailyRows.map((result) => (
                      <button
                        key={result.work_date}
                        type="button"
                        onClick={() => setSelectedDate(result.work_date)}
                        className="grid w-full grid-cols-[82px_minmax(0,1fr)_auto] items-center gap-3 px-4 py-3.5 text-left transition-[background-color,scale] duration-150 ease-out-strong hover:bg-muted/35 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring active:scale-[0.998] sm:grid-cols-[112px_minmax(0,1fr)_auto] sm:px-5"
                      >
                        <span className="text-[12px] font-medium leading-5 tabular-nums text-foreground">
                          {formatDateWithWeekday(result.work_date)}
                        </span>
                        <span className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
                          <StatusPill meta={DAY_STATUS_META[result.day_status]} />
                          <span className="truncate text-[12px] leading-4 tabular-nums text-muted-foreground">
                            {daySummary(result)}
                          </span>
                        </span>
                        <ChevronRight
                          className="size-4 text-muted-foreground"
                          aria-hidden="true"
                        />
                      </button>
                    ))}
                  </div>
                ) : (
                  <p className="px-4 py-10 text-center text-[12px] leading-5 text-muted-foreground">
                    本月暂无已结束的工作日明细。
                  </p>
                )}
              </section>

              <aside className="min-w-0 space-y-5">
                <section className="rounded-2xl border bg-card p-4 sm:p-5">
                  <h2 className="text-[13px] font-semibold tracking-[-0.01em]">
                    出勤构成
                  </h2>
                  <p className="mt-1 text-[12px] leading-4 text-muted-foreground">
                    工作日合计 {metrics.work_days} 天，其中已准假 {metrics.leave_days} 天。
                  </p>
                  <Breakdown metrics={metrics} className="mt-4" />
                </section>

                <div className="rounded-2xl border border-dashed bg-muted/35 p-4">
                  <p className="text-[12px] font-medium text-foreground/80">
                    统计口径
                  </p>
                  <ul className="mt-2 space-y-1.5 text-[12px] leading-5 text-muted-foreground">
                    <li>应出勤 = 工作日 − 整日已准假。</li>
                    <li>完整出勤 = 正常 + 异常（上下班卡齐全）。</li>
                    <li>缺卡、缺勤不进入完整出勤，列入待处理。</li>
                    <li>应出勤为 0 时，完整率显示为 —。</li>
                  </ul>
                </div>
              </aside>
            </div>
          )}
        </>
      )}

      {!isAdmin && (
        <>
          <RequestDialog
            open={requestOpen}
            onOpenChange={setRequestOpen}
            currentMonth={serverMonth(reportQuery.asOf ?? attendanceQuery.asOf)}
            prefill={prefill}
            onSubmitted={() => {
              attendanceQuery.reload()
              reportQuery.reload()
            }}
          />
          <DayDetailSheet
            open={selectedDate !== null}
            onOpenChange={(open) => {
              if (!open) setSelectedDate(null)
            }}
            workDate={selectedDate}
            canAct
            onPunch={(direction) => {
              setSelectedDate(null)
              requestPunch(direction)
            }}
            onApply={(nextPrefill) => {
              setSelectedDate(null)
              openRequest(nextPrefill)
            }}
          />
          {punchDialog}
        </>
      )}
    </>
  )
}
