import { useCallback, useEffect, useMemo, useRef, useState } from "react"
import { Link } from "react-router-dom"
import {
  ArrowUpRight,
  CalendarDays,
  CalendarMinus,
  Clock3,
  LogIn,
  LogOut,
} from "lucide-react"
import { cn } from "cn"
import { AttendanceCalendar, AttendanceLegend } from "@/components/attendance-calendar"
import { DayDetailSheet } from "@/components/day-detail-sheet"
import { MonthSwitcher } from "@/components/month-switcher"
import { PageHeader } from "@/components/page-header"
import { RequestDialog, type RequestPrefill } from "@/components/request-dialog"
import { StatusPill } from "@/components/status-pill"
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
  fetchAttendanceDay,
  fetchAttendanceMonth,
  fetchMonthlyReport,
  fetchRequests,
} from "@/lib/api"
import {
  SHIFT_END,
  SHIFT_START,
  formatDate,
  formatDateWithWeekday,
  formatMonth,
  formatPercent,
  formatTime,
  lateMinutesFor,
  serverMonth,
  serverTime,
  serverToday,
  shanghaiMonth,
  timeToSeconds,
  weekdayName,
} from "@/lib/date"
import { useSession } from "@/lib/session"
import { DAY_STATUS_META } from "@/lib/status"
import type { DayResult } from "@/lib/types"
import { useMidnightRefresh, useQuery } from "@/lib/use-api"

function evidenceText(result: DayResult): string {
  if (result.day_status === "NORMAL" || result.day_status === "ABNORMAL") {
    return `${formatTime(result.effective_in)}–${formatTime(result.effective_out)}`
  }
  if (result.day_status === "MISSING") {
    return `缺${result.missing_direction === "IN" ? "上班" : "下班"}卡`
  }
  if (result.day_status === "LEAVE") return "整日已准假"
  if (result.day_status === "ABSENT") return "无打卡记录"
  if (result.day_status === "TODAY") {
    return result.effective_in ? `上班 ${formatTime(result.effective_in)}` : "尚未打卡"
  }
  return ""
}

function PunchCard({
  label,
  time,
  standard,
  source,
  icon: Icon,
}: {
  label: string
  time: string | null
  standard: string
  source: "RAW" | "FIX" | null
  icon: typeof LogIn
}) {
  return (
    <div className="px-4 py-4">
      <p className="flex items-center gap-1.5 text-[12px] font-medium leading-4 text-muted-foreground">
        <Icon className="size-3.5" aria-hidden="true" />
        {label}
      </p>
      <div className="mt-2.5 flex flex-wrap items-baseline gap-x-2 gap-y-1">
        <span
          className={cn(
            "text-[28px] font-semibold leading-none tracking-[-0.04em] tabular-nums",
            time ? "text-foreground" : "text-muted-foreground",
          )}
        >
          {time ? formatTime(time) : "—"}
        </span>
        {time && source === "FIX" && (
          <span className="rounded border bg-muted/45 px-1.5 py-0.5 text-[12px] leading-4 text-muted-foreground">
            已批准补卡
          </span>
        )}
      </div>
      <p className="mt-2 text-[12px] leading-4 text-muted-foreground">
        {time
          ? source === "FIX"
            ? "来自已通过的补卡申请"
            : "原始打卡"
          : `尚未打卡 · 标准 ${standard}`}
      </p>
    </div>
  )
}

interface LastPunch {
  workDate: string
  direction: "IN" | "OUT"
  time: string
}

function deriveLastPunch(days: DayResult[], today: string): LastPunch | null {
  let last: LastPunch | null = null
  for (const day of days) {
    if (day.work_date > today) continue
    if (day.raw_in) last = { workDate: day.work_date, direction: "IN", time: day.raw_in }
    if (day.raw_out) last = { workDate: day.work_date, direction: "OUT", time: day.raw_out }
  }
  return last
}

export function EmployeeTodayPage() {
  const { employee, session } = useSession()
  const employeeId = employee?.id ?? session?.employeeId ?? ""
  const [month, setMonthRaw] = useState(shanghaiMonth)
  const monthTouched = useRef(false)
  const setMonth = useCallback((next: string) => {
    monthTouched.current = true
    setMonthRaw(next)
  }, [])
  const [selectedDate, setSelectedDate] = useState<string | null>(null)
  const [requestOpen, setRequestOpen] = useState(false)
  const [prefill, setPrefill] = useState<RequestPrefill | null>(null)

  const monthQuery = useQuery(() => fetchAttendanceMonth(month), [month])
  const asOf = monthQuery.asOf
  const currentMonth = serverMonth(asOf)
  const todayDate = serverToday(asOf)

  const todayQuery = useQuery(() => fetchAttendanceDay(todayDate), [todayDate])
  const effectiveAsOf = monthQuery.asOf ?? todayQuery.asOf
  const serverTodayValue = serverToday(effectiveAsOf)
  const serverTimeValue = serverTime(effectiveAsOf)

  // 默认月份跟随服务端 as_of（测试时钟或跨时区时，浏览器本地月可能与服务端不同）。
  useEffect(() => {
    if (monthTouched.current || !effectiveAsOf) return
    const serverM = serverMonth(effectiveAsOf)
    if (serverM && serverM !== month) setMonthRaw(serverM)
  }, [effectiveAsOf, month])

  const currentMonthQuery = useQuery(
    () => fetchAttendanceMonth(currentMonth),
    [currentMonth],
    month !== currentMonth,
  )
  const currentMonthDays =
    month === currentMonth
      ? (monthQuery.data?.days ?? [])
      : (currentMonthQuery.data?.days ?? [])

  const reportQuery = useQuery(
    () => fetchMonthlyReport({ month: currentMonth }),
    [currentMonth],
  )
  const pendingQuery = useQuery(
    () => fetchRequests({ status: "PENDING", page: 1, size: 1 }),
    [],
  )

  function refreshAll() {
    monthQuery.reload()
    if (month !== currentMonth) currentMonthQuery.reload()
    todayQuery.reload()
    reportQuery.reload()
    pendingQuery.reload()
  }

  useMidnightRefresh(() => {
    if (month === currentMonth) setMonth(shanghaiMonth())
    refreshAll()
  })

  const today = todayQuery.data
  const todayMeta = today ? DAY_STATUS_META[today.day_status] : null
  const report = reportQuery.data
  const row = report?.rows.find((item) => item.employee_id === employeeId) ?? null
  const lastPunch = useMemo(
    () => deriveLastPunch(currentMonthDays, serverTodayValue),
    [currentMonthDays, serverTodayValue],
  )
  const pendingCount = pendingQuery.data?.total ?? 0

  const monthResults = monthQuery.data?.days ?? []
  const recentDays = useMemo(
    () =>
      currentMonthDays
        .filter(
          (result) =>
            result.work_date <= serverTodayValue &&
            result.day_status !== "REST" &&
            result.day_status !== "OUTSIDE" &&
            result.day_status !== "FUTURE",
        )
        .slice(-5)
        .reverse(),
    [currentMonthDays, serverTodayValue],
  )

  const { requestPunch, punchDialog } = usePunchFlow({
    serverTime: serverTimeValue,
    onSuccess: refreshAll,
  })

  const canPunchIn = today?.allowed_actions.includes("PUNCH_IN") ?? false
  const canPunchOut = today?.allowed_actions.includes("PUNCH_OUT") ?? false
  const canApplyLeave = today?.allowed_actions.includes("APPLY_LEAVE") ?? false
  const hasActions = canPunchIn || canPunchOut || canApplyLeave
  const displayName = employee?.name ?? session?.name ?? session?.username ?? "员工"

  let todayTitle = "今天还没打卡，从一张上班卡开始。"
  if (today) {
    if (today.day_status === "OUTSIDE") todayTitle = "当前日期不在在职区间内。"
    else if (today.day_status === "REST") todayTitle = "今天休息，不用打卡。"
    else if (today.day_status === "LEAVE") todayTitle = "今天已准假，无需打卡。"
    else if (today.effective_in && today.effective_out) todayTitle = "今天的卡已经齐了。"
    else if (today.effective_in) todayTitle = "上班卡已记下，下班别忘记。"
  }

  const shiftStart = timeToSeconds(SHIFT_START)
  const shiftEnd = timeToSeconds(SHIFT_END)
  const nowSeconds = serverTimeValue ? timeToSeconds(serverTimeValue) : 0
  const clockPercent = serverTimeValue
    ? Math.min(100, Math.max(0, ((nowSeconds - shiftStart) / (shiftEnd - shiftStart)) * 100))
    : 0
  const expectedLate = serverTimeValue ? lateMinutesFor(serverTimeValue) : 0
  const showExpectedLate =
    expectedLate > 0 && canPunchIn && !!today && !today.effective_in

  function openRequest(nextPrefill?: RequestPrefill) {
    setPrefill(nextPrefill ?? null)
    setRequestOpen(true)
  }

  const todayReason = today
    ? (today.effective_in ? (today.reasons[1] ?? today.reasons[0]) : today.reasons[0]) ?? ""
    : ""

  return (
    <>
      <PageHeader
        title={`上午好，${displayName}。`}
        description={
          <>
            固定班次 {formatTime(SHIFT_START)}–{formatTime(SHIFT_END)}。先处理今天，再回看这个月的每一笔记录。
          </>
        }
        actions={
          <Link
            to="/requests"
            className={cn(
              buttonVariants({ variant: "outline", size: "sm" }),
              "h-9 px-3 text-[12px]",
            )}
          >
            我的申请
            <ArrowUpRight className="size-3.5" aria-hidden="true" />
          </Link>
        }
      />

      {todayQuery.error && today && (
        <InlineError error={todayQuery.error} onRetry={todayQuery.reload} className="mb-4" />
      )}

      {!today && todayQuery.loading && (
        <LoadingBlock label="正在读取今日考勤…" className="min-h-[220px]" />
      )}
      {!today && todayQuery.error && (
        <QueryErrorBlock error={todayQuery.error} onRetry={todayQuery.reload} title="今日考勤读取失败" />
      )}

      {today && todayMeta && (
        <section className="relative overflow-hidden rounded-2xl border bg-card p-5 shadow-[0_20px_60px_-46px_rgba(28,29,32,0.45)] sm:p-7">
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-y-0 right-0 w-1/2 bg-[radial-gradient(75%_100%_at_100%_0%,rgba(180,71,47,0.08),transparent_65%)]"
          />
          <div className="relative flex flex-col gap-7 lg:flex-row lg:items-stretch lg:justify-between">
            <div className="flex min-w-0 flex-1 flex-col justify-between">
              <div>
                <div className="flex flex-wrap items-center gap-2.5">
                  <span className="text-[12px] font-medium leading-4 tracking-[0.07em] text-muted-foreground">
                    今日
                  </span>
                  <StatusPill meta={todayMeta} />
                </div>
                <h2 className="mt-4 max-w-[16em] text-[29px] font-semibold leading-[1.14] tracking-[-0.04em] text-foreground sm:text-[37px]">
                  {todayTitle}
                </h2>
                <p className="mt-3 max-w-[38ch] text-[13px] leading-6 text-muted-foreground">
                  {todayReason}
                  {showExpectedLate
                    ? `。按当前服务器时间，若现在打上班卡将迟到 ${expectedLate} 分钟。`
                    : ""}
                </p>
              </div>

              <div className="mt-7 max-w-[440px]">
                <div className="flex items-center justify-between text-[12px] leading-4 text-muted-foreground tabular-nums">
                  <span>{formatTime(SHIFT_START)}</span>
                  <span>{formatTime(SHIFT_END)}</span>
                </div>
                <div className="relative mt-2 h-1.5 rounded-full bg-muted">
                  <div
                    className="absolute inset-y-0 left-0 rounded-full bg-foreground/80"
                    style={{ width: `${clockPercent}%` }}
                  />
                  <span
                    className="absolute top-1/2 size-3.5 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-background bg-brand shadow-[0_2px_5px_rgba(28,29,32,0.18)]"
                    style={{ left: `${clockPercent}%` }}
                    aria-hidden="true"
                  />
                </div>
                <div className="mt-2.5 flex flex-wrap items-center justify-between gap-x-3 gap-y-1 text-[12px] leading-4 text-muted-foreground">
                  <span className="tabular-nums">
                    服务器时间 {serverTimeValue ? serverTimeValue.slice(0, 5) : "—"}
                  </span>
                  <span>固定班次，未到 18:00 打下班卡会提示早退</span>
                </div>
                {lastPunch && (
                  <p className="mt-3 flex items-center gap-1.5 text-[12px] leading-4 text-muted-foreground">
                    <Clock3 className="size-3.5 shrink-0" aria-hidden="true" />
                    上次成功打卡：
                    <span className="tabular-nums">
                      {formatDateWithWeekday(lastPunch.workDate)}{" "}
                      {lastPunch.direction === "IN" ? "上班" : "下班"}{" "}
                      {formatTime(lastPunch.time)}
                    </span>
                  </p>
                )}
              </div>
            </div>

            <div className="flex w-full shrink-0 flex-col gap-3 lg:w-[420px]">
              <div className="grid divide-y divide-border border-y border-border sm:grid-cols-2 sm:divide-x sm:divide-y-0">
                <PunchCard
                  label="上班卡"
                  time={today.effective_in}
                  standard={formatTime(SHIFT_START)}
                  source={today.in_source}
                  icon={LogIn}
                />
                <PunchCard
                  label="下班卡"
                  time={today.effective_out}
                  standard={formatTime(SHIFT_END)}
                  source={today.out_source}
                  icon={LogOut}
                />
              </div>
              <div className="flex flex-wrap gap-2">
                {canPunchIn && (
                  <Button
                    type="button"
                    className="h-10 flex-1 sm:flex-none"
                    onClick={() => requestPunch("IN")}
                  >
                    <LogIn className="size-3.5" aria-hidden="true" />
                    打上班卡
                  </Button>
                )}
                {canApplyLeave && (
                  <Button
                    type="button"
                    variant="outline"
                    className="h-10 flex-1 sm:flex-none"
                    onClick={() =>
                      openRequest({ workDate: serverTodayValue, kind: "LEAVE" })
                    }
                  >
                    <CalendarMinus className="size-3.5" aria-hidden="true" />
                    申请请假
                  </Button>
                )}
                {canPunchOut && (
                  <Button
                    type="button"
                    variant="outline"
                    className="h-10 flex-1 sm:flex-none"
                    onClick={() => requestPunch("OUT")}
                  >
                    <LogOut className="size-3.5" aria-hidden="true" />
                    打下班卡
                  </Button>
                )}
                {!hasActions && (
                  <p className="text-[12px] leading-5 text-muted-foreground">
                    今天没有可执行的打卡或申请操作。
                  </p>
                )}
              </div>
              <p className="text-[12px] leading-5 text-muted-foreground">
                打卡提交后由服务端按当前时间与日历复核，并以返回结果为准。
              </p>
            </div>
          </div>
        </section>
      )}

      <div className="mt-6 grid gap-6 lg:grid-cols-[minmax(0,1fr)_300px] xl:gap-7">
        <section className="min-w-0 rounded-2xl border bg-card p-4 sm:p-5">
          <div className="mb-4 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <div>
              <h2 className="text-[15px] font-semibold tracking-[-0.02em] text-foreground">
                月度记录
              </h2>
              <p className="mt-1 text-[12px] leading-5 text-muted-foreground">
                点任意一天，查看原始卡、有效卡与判定依据。
              </p>
            </div>
            <MonthSwitcher
              month={month}
              onChange={setMonth}
              className="self-start sm:self-auto"
            />
          </div>
          <AttendanceLegend className="mb-3" />
          {monthQuery.error && monthResults.length > 0 && (
            <InlineError error={monthQuery.error} onRetry={monthQuery.reload} className="mb-3" />
          )}
          {monthQuery.loading && monthResults.length === 0 ? (
            <LoadingBlock label={`正在读取 ${formatMonth(month)} 的考勤…`} className="min-h-[260px]" />
          ) : monthQuery.error && monthResults.length === 0 ? (
            <QueryErrorBlock
              error={monthQuery.error}
              onRetry={monthQuery.reload}
              title={`${formatMonth(month)} 考勤读取失败`}
            />
          ) : monthResults.length > 0 ? (
            <AttendanceCalendar
              month={month}
              results={monthResults}
              onSelect={(result) => setSelectedDate(result.work_date)}
            />
          ) : (
            <Empty className="border border-dashed bg-[#fbfaf7] py-12">
              <EmptyHeader>
                <EmptyMedia variant="icon">
                  <CalendarDays aria-hidden="true" />
                </EmptyMedia>
                <EmptyTitle>{formatMonth(month)} 暂无考勤记录</EmptyTitle>
                <EmptyDescription>
                  该月可能尚未初始化工作日历，或尚无需要展示的日期。
                </EmptyDescription>
              </EmptyHeader>
              <EmptyContent>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  className="h-9"
                  onClick={() => setMonth(shanghaiMonth())}
                >
                  回到本月
                </Button>
              </EmptyContent>
            </Empty>
          )}
        </section>

        <aside className="min-w-0 space-y-5">
          <section className="rounded-2xl border bg-card p-4 sm:p-5">
            <div className="flex items-start justify-between gap-3">
              <div>
                <p className="text-[12px] font-medium leading-4 tracking-[0.06em] text-muted-foreground">
                  {formatMonth(currentMonth)} · 本月摘要
                </p>
                <p className="mt-2.5 text-[38px] font-semibold leading-none tracking-[-0.04em] tabular-nums">
                  {formatPercent(row?.complete_rate ?? null)}
                </p>
                <p className="mt-2 text-[12px] leading-5 text-muted-foreground">
                  完整出勤率
                </p>
              </div>
              <Link
                to="/report"
                className="inline-flex shrink-0 items-center gap-1 text-[12px] font-medium text-muted-foreground underline-offset-4 hover:text-foreground hover:underline"
              >
                月报
                <ArrowUpRight className="size-3.5" aria-hidden="true" />
              </Link>
            </div>
            {reportQuery.error && (
              <InlineError error={reportQuery.error} onRetry={reportQuery.reload} className="mt-3" />
            )}
            <div className="mt-4">
              <dl className="grid grid-cols-2 gap-x-5 gap-y-4">
                {[
                  {
                    label: "应出勤",
                    value: `${row?.expected_days ?? 0} 天`,
                    hint: "工作日 − 已批请假",
                    tone: "text-foreground",
                  },
                  {
                    label: "完整出勤",
                    value: `${row?.complete_days ?? 0} 天`,
                    hint: "正常 + 异常",
                    tone: "text-status-normal",
                  },
                  {
                    label: "迟到 / 早退",
                    value: `${row?.late_days ?? 0} / ${row?.early_days ?? 0}`,
                    hint: "按天计",
                    tone: "text-foreground",
                  },
                  {
                    label: "待审批",
                    value: `${pendingCount} 条`,
                    hint: "不改变当前结果",
                    tone: pendingCount > 0 ? "text-status-abnormal" : "text-muted-foreground",
                  },
                ].map((item) => (
                  <div key={item.label}>
                    <dt className="text-[12px] leading-4 text-muted-foreground">
                      {item.label}
                    </dt>
                    <dd
                      className={cn(
                        "mt-1.5 text-[19px] font-semibold leading-none tracking-[-0.03em] tabular-nums",
                        item.tone,
                      )}
                    >
                      {item.value}
                    </dd>
                    <p className="mt-1.5 text-[12px] leading-4 text-muted-foreground">
                      {item.hint}
                    </p>
                  </div>
                ))}
              </dl>
            </div>
            {pendingQuery.error && (
              <InlineError error={pendingQuery.error} onRetry={pendingQuery.reload} className="mt-3" />
            )}
            <p className="mt-3 text-[12px] leading-5 text-muted-foreground">
              完整出勤 = 正常 + 异常；待审申请尚未计入。
            </p>
          </section>

          <section className="overflow-hidden rounded-2xl border bg-card">
            <div className="flex items-center justify-between border-b px-4 py-3">
              <h2 className="text-[13px] font-semibold tracking-[-0.01em]">
                最近工作日
              </h2>
              <CalendarDays className="size-4 text-muted-foreground" aria-hidden="true" />
            </div>
            <div className="divide-y">
              {recentDays.map((result) => (
                <button
                  key={result.work_date}
                  type="button"
                  onClick={() => setSelectedDate(result.work_date)}
                  className="flex w-full items-center gap-3 px-4 py-3 text-left transition-[background-color,scale] duration-150 ease-out-strong hover:bg-[#faf8f3] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring active:scale-[0.995]"
                >
                  <span className="w-[70px] shrink-0 text-[12px] font-medium leading-5 tabular-nums">
                    {formatDate(result.work_date)}
                    <span className="ml-1.5 text-[12px] font-normal text-muted-foreground">
                      {weekdayName(result.work_date)}
                    </span>
                  </span>
                  <span className="min-w-0 flex-1 truncate text-[12px] leading-4 text-muted-foreground tabular-nums">
                    {evidenceText(result)}
                  </span>
                  <StatusPill
                    meta={DAY_STATUS_META[result.day_status]}
                    showIcon={false}
                  />
                </button>
              ))}
              {recentDays.length === 0 && (
                <p className="px-4 py-5 text-[12px] leading-5 text-muted-foreground">
                  本月还没有已结束的工作日记录。
                </p>
              )}
            </div>
          </section>

          <div className="rounded-2xl border border-dashed bg-[#fbfaf7] p-4">
            <p className="text-[12px] font-medium text-foreground/80">
              怎么读这份月历
            </p>
            <p className="mt-1.5 text-[12px] leading-5 text-muted-foreground">
              待审申请不会改变当天结果；请假获批后，该日按请假计算，不再要求打卡。
            </p>
          </div>
        </aside>
      </div>

      <RequestDialog
        open={requestOpen}
        onOpenChange={setRequestOpen}
        currentMonth={currentMonth}
        prefill={prefill}
        onSubmitted={refreshAll}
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
  )
}
