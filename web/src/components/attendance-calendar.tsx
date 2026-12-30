import {
  buildMonthGrid,
  formatDateWithWeekday,
  formatTime,
  WEEKDAY_LABELS,
} from "@/lib/date"
import {
  DAY_STATUS_META,
  DAY_STATUS_ORDER,
  leaveTypeLabel,
} from "@/lib/status"
import type { DayResult } from "@/lib/types"
import { cn } from "cn"

function DayEvidence({ result }: { result: DayResult }) {
  const status = result.day_status

  if (status === "NORMAL" || status === "ABNORMAL") {
    const penalties: string[] = []
    if (result.late_minutes && result.late_minutes > 0) {
      penalties.push(`迟到 ${result.late_minutes} 分`)
    }
    if (result.early_minutes && result.early_minutes > 0) {
      penalties.push(`早退 ${result.early_minutes} 分`)
    }
    return (
      <>
        <p className="text-[12px] leading-4 text-muted-foreground tabular-nums">
          {formatTime(result.effective_in)}–{formatTime(result.effective_out)}
        </p>
        {penalties.length > 0 && (
          <p className="text-[12px] font-medium leading-4 text-status-abnormal">
            {penalties.join(" · ")}
          </p>
        )}
      </>
    )
  }

  if (status === "MISSING") {
    const direction = result.missing_direction
    const pendingFix = result.pending_kinds.includes(
      direction === "IN" ? "FIX_IN" : "FIX_OUT",
    )
    const recorded = result.effective_in ?? result.effective_out
    return (
      <>
        <p className="text-[12px] leading-4 text-muted-foreground tabular-nums">
          缺{direction === "IN" ? "上班" : "下班"}卡
          {recorded ? ` · 已有 ${formatTime(recorded)}` : ""}
        </p>
        {pendingFix && (
          <p className="text-[12px] font-medium leading-4 text-status-missing">
            补卡待审
          </p>
        )}
      </>
    )
  }

  if (status === "ABSENT") {
    return (
      <p className="text-[12px] leading-4 text-muted-foreground">
        无原始打卡记录
      </p>
    )
  }

  if (status === "LEAVE") {
    return (
      <p className="text-[12px] leading-4 text-muted-foreground">
        整日已准假
      </p>
    )
  }

  if (status === "TODAY") {
    const pendingLeave = result.pending_kinds.includes("LEAVE")
    return (
      <p className="text-[12px] leading-4 text-muted-foreground tabular-nums">
        {result.effective_in
          ? result.effective_out
            ? `${formatTime(result.effective_in)}–${formatTime(result.effective_out)}`
            : `上班 ${formatTime(result.effective_in)} · 待下班`
          : pendingLeave
            ? "请假待审"
            : "尚未打卡"}
      </p>
    )
  }

  if (status === "FUTURE") {
    const pendingLeave = result.pending_kinds.includes("LEAVE")
    if (result.leave_approved) {
      return (
        <p className="text-[12px] leading-4 text-status-leave">请假已批准</p>
      )
    }
    if (pendingLeave) {
      return (
        <p className="text-[12px] leading-4 text-status-abnormal">请假待审</p>
      )
    }
  }

  return null
}

function describeCell(result: DayResult): string {
  const meta = DAY_STATUS_META[result.day_status]
  const segments = [formatDateWithWeekday(result.work_date), meta.label]
  if (result.day_status === "LEAVE" && result.leave_type) {
    segments.push(leaveTypeLabel(result.leave_type))
  }
  if (result.effective_in) {
    segments.push(`上班 ${formatTime(result.effective_in)}`)
  }
  if (result.effective_out) {
    segments.push(`下班 ${formatTime(result.effective_out)}`)
  }
  if (result.late_minutes) segments.push(`迟到 ${result.late_minutes} 分钟`)
  if (result.early_minutes) segments.push(`早退 ${result.early_minutes} 分钟`)
  if (result.pending_kinds.length > 0) segments.push("有待审申请")
  return segments.join("，")
}

export function AttendanceLegend({ className }: { className?: string }) {
  const legendStatuses = ["NORMAL", "ABNORMAL", "MISSING", "ABSENT", "LEAVE", "REST"] as const
  const ordered = DAY_STATUS_ORDER.filter((status) =>
    legendStatuses.includes(status as (typeof legendStatuses)[number]),
  )
  return (
    <div
      className={cn(
        "flex flex-wrap items-center gap-x-4 gap-y-2 text-[12px] text-muted-foreground",
        className,
      )}
    >
      {ordered.map((status) => {
        const meta = DAY_STATUS_META[status]
        return (
          <span key={status} className="inline-flex items-center gap-1.5">
            <span className={cn("size-1.5 rounded-full", meta.dot)} />
            {meta.label}
          </span>
        )
      })}
    </div>
  )
}

export function AttendanceCalendar({
  month,
  results,
  onSelect,
  className,
}: {
  month: string
  results: DayResult[]
  onSelect: (result: DayResult) => void
  className?: string
}) {
  const resultByDate = new Map(results.map((result) => [result.work_date, result]))
  const cells = buildMonthGrid(month)

  return (
    <div className={cn("space-y-3", className)}>
      <div className="overflow-hidden bg-border">
        <div className="grid grid-cols-7 gap-px">
          {WEEKDAY_LABELS.map((label, index) => (
            <div
              key={label}
              className={cn(
                "bg-[#f8f6f1] px-1 py-2 text-center text-[12px] font-medium",
                index >= 5 ? "text-muted-foreground" : "text-muted-foreground",
              )}
            >
              {label}
            </div>
          ))}
          {cells.map((date, index) => {
            if (!date) {
              return (
                <div
                  key={`empty-${index}`}
                  aria-hidden="true"
                  className="min-h-[62px] bg-[#faf9f6] sm:min-h-[106px]"
                />
              )
            }
            const result = resultByDate.get(date)
            if (!result) {
              return (
                <div
                  key={date}
                  className="min-h-[62px] bg-card sm:min-h-[106px]"
                  aria-label={`${date} 暂无数据`}
                />
              )
            }
            const meta = DAY_STATUS_META[result.day_status]
            const Icon = meta.icon
            const isToday = result.day_status === "TODAY"
            const isMuted =
              result.day_status === "REST" ||
              result.day_status === "OUTSIDE" ||
              result.day_status === "FUTURE"
            const pending = result.pending_kinds.length > 0
            return (
              <button
                key={date}
                type="button"
                onClick={() => onSelect(result)}
                aria-label={describeCell(result)}
                className={cn(
                  "group relative flex min-h-[62px] flex-col justify-between bg-card p-1.5 text-left transition-colors duration-150 ease-out-strong hover:bg-[#faf8f3] focus-visible:z-10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring sm:min-h-[106px] sm:p-3",
                  isToday &&
                    "bg-[#fbf8f2] shadow-[inset_0_0_0_1.5px_var(--foreground)] hover:bg-[#fbf8f2]",
                )}
              >
                <div className="flex w-full items-start justify-between gap-1">
                  <span
                    className={cn(
                      "text-[13px] font-medium leading-none tabular-nums sm:text-[15px]",
                      isMuted ? "text-muted-foreground" : "text-foreground",
                    )}
                  >
                    {Number(date.slice(-2))}
                  </span>
                  <span className="flex items-center gap-1">
                    {pending && (
                      <span
                        className="size-1.5 rounded-full bg-status-abnormal sm:hidden"
                        aria-hidden="true"
                      />
                    )}
                    {isToday && (
                      <span className="hidden text-[12px] font-medium leading-none text-brand sm:inline">
                        今天
                      </span>
                    )}
                  </span>
                </div>

                <div className="mt-1 hidden flex-col gap-1 sm:flex">
                  <div className="flex items-center gap-1.5">
                    <Icon
                      className={cn("size-3.5 shrink-0", meta.text)}
                      strokeWidth={2.25}
                      aria-hidden="true"
                    />
                    <span
                      className={cn(
                        "text-[12px] font-medium leading-none",
                        meta.text,
                      )}
                    >
                      {result.day_status === "LEAVE" && result.leave_type
                        ? leaveTypeLabel(result.leave_type)
                        : meta.label}
                    </span>
                    {pending && (
                      <span
                        className="size-1.5 rounded-full bg-status-abnormal"
                        aria-hidden="true"
                      />
                    )}
                  </div>
                  <DayEvidence result={result} />
                </div>

                <div className="mt-auto flex w-full items-end justify-between sm:hidden">
                  <Icon
                    className={cn("size-4", meta.text)}
                    strokeWidth={2.25}
                    aria-hidden="true"
                  />
                  {isToday && (
                    <span
                      className="size-1.5 rounded-full bg-brand"
                      aria-hidden="true"
                    />
                  )}
                </div>
              </button>
            )
          })}
        </div>
      </div>
    </div>
  )
}
