import type { ReactNode } from "react"
import { RotateCcw, TriangleAlert } from "lucide-react"
import { cn } from "cn"
import { Button } from "@/components/ui/button"
import { Spinner } from "@/components/ui/spinner"
import { describeError, type ApiError } from "@/lib/api"

export function LoadingBlock({
  label = "正在加载…",
  className,
}: {
  label?: string
  className?: string
}) {
  return (
    <div
      role="status"
      className={cn(
        "flex min-h-[120px] flex-col items-center justify-center gap-2 rounded-xl border border-dashed bg-[#fbfaf7] px-4 py-10 text-[12px] leading-5 text-muted-foreground",
        className,
      )}
    >
      <Spinner className="size-4 text-muted-foreground" />
      <span>{label}</span>
    </div>
  )
}

export function QueryErrorBlock({
  error,
  onRetry,
  title = "请求失败",
  actions,
  className,
}: {
  error: ApiError
  onRetry?: () => void
  title?: string
  actions?: ReactNode
  className?: string
}) {
  const incomplete = error.code === "CALENDAR_INCOMPLETE"
  return (
    <div
      role="alert"
      className={cn(
        "flex flex-col items-center gap-3 rounded-xl border border-dashed border-status-abnormal/40 bg-status-abnormal-soft/50 px-4 py-8 text-center",
        className,
      )}
    >
      <span className="flex size-9 items-center justify-center rounded-full border bg-card text-status-abnormal">
        <TriangleAlert className="size-4" aria-hidden="true" />
      </span>
      <div className="space-y-1">
        <p className="text-[13px] font-medium leading-5 text-foreground">
          {incomplete ? "工作日历未补齐" : title}
        </p>
        <p className="text-[12px] leading-5 text-muted-foreground">{describeError(error)}</p>
      </div>
      {error.missingDates.length > 0 && (
        <ul className="flex max-w-full flex-wrap justify-center gap-1.5" aria-label="缺失日历日期">
          {error.missingDates.map((date) => (
            <li
              key={date}
              className="rounded-md border bg-card px-1.5 py-0.5 text-[12px] leading-4 tabular-nums text-foreground/80"
            >
              {date}
            </li>
          ))}
        </ul>
      )}
      {(onRetry || actions) && (
        <div className="flex flex-wrap items-center justify-center gap-2">
          {onRetry && (
            <Button type="button" variant="outline" size="sm" className="h-8 px-3 text-[12px]" onClick={onRetry}>
              <RotateCcw className="size-3.5" aria-hidden="true" />
              重试
            </Button>
          )}
          {actions}
        </div>
      )}
    </div>
  )
}

export function InlineError({
  error,
  onRetry,
  className,
}: {
  error: ApiError
  onRetry?: () => void
  className?: string
}) {
  return (
    <div
      role="alert"
      className={cn(
        "flex flex-wrap items-center justify-between gap-2 rounded-lg border border-status-abnormal/30 bg-status-abnormal-soft px-3 py-2 text-[12px] leading-5 text-status-abnormal",
        className,
      )}
    >
      <span className="flex min-w-0 items-start gap-1.5">
        <TriangleAlert className="mt-0.5 size-3.5 shrink-0" aria-hidden="true" />
        <span className="min-w-0 break-words">{describeError(error)}（当前显示的是上一次成功结果）</span>
      </span>
      {onRetry && (
        <button
          type="button"
          onClick={onRetry}
          className="shrink-0 rounded-md border border-current/30 bg-card px-2 py-0.5 text-[12px] font-medium text-status-abnormal hover:bg-white"
        >
          重试
        </button>
      )}
    </div>
  )
}

/** 表单内错误提示（含请求编号、缺失日历日期与冲突日期）。 */
export function FormError({ error }: { error: ApiError | null }) {
  if (!error) return null
  return (
    <div
      role="alert"
      className="space-y-2 rounded-lg border border-status-absent/30 bg-status-absent-soft px-3 py-2 text-[12px] leading-5 text-status-absent"
    >
      <p>{describeError(error)}</p>
      {error.conflictDates.length > 0 && (
        <div className="space-y-1">
          <p className="font-medium">冲突日期</p>
          <ul className="flex flex-wrap gap-1.5" aria-label="冲突日期">
            {error.conflictDates.map((date) => (
              <li
                key={date}
                className="rounded-md border border-status-absent/25 bg-card px-1.5 py-0.5 leading-4 tabular-nums"
              >
                {date}
              </li>
            ))}
          </ul>
        </div>
      )}
      {error.missingDates.length > 0 && (
        <div className="space-y-1">
          <p className="font-medium">缺失日历日期</p>
          <ul className="flex flex-wrap gap-1.5" aria-label="缺失日历日期">
            {error.missingDates.map((date) => (
              <li
                key={date}
                className="rounded-md border border-status-absent/25 bg-card px-1.5 py-0.5 leading-4 tabular-nums"
              >
                {date}
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  )
}
