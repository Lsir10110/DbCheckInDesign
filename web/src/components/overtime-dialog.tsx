import { useEffect, useRef, useState, type FormEvent } from "react"
import { Link } from "react-router-dom"
import { Hourglass, RotateCcw, Timer } from "lucide-react"
import { toast } from "sonner"
import { FormError } from "@/components/query-state"
import { Button, buttonVariants } from "@/components/ui/button"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { Field, FieldDescription, FieldLabel } from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import { Spinner } from "@/components/ui/spinner"
import { Textarea } from "@/components/ui/textarea"
import {
  ApiError,
  createOvertimeRequest,
  fetchAttendanceMonth,
  fetchOvertimeRequests,
  toApiError,
} from "@/lib/api"
import {
  normalizeTimeInput,
  serverToday,
  shanghaiMonth,
  timeToSeconds,
} from "@/lib/date"
import type { DayResult, OvertimeRecord } from "@/lib/types"
import { emitRequestsChanged } from "@/lib/use-api"

const DEFAULT_START = "18:30"
const DEFAULT_END = "21:00"
const OVERTIME_START_SECONDS = 18 * 3600
const TIME_PATTERN = /^([01]\d|2[0-3]):[0-5]\d(:[0-5]\d)?$/

type FieldKey = "date" | "startTime" | "endTime" | "reason"
type FieldErrors = Partial<Record<FieldKey, string>>

interface MonthBundle {
  days: DayResult[]
  overtimes: OvertimeRecord[]
}

interface ExtraMonthError {
  month: string
  error: ApiError
}

async function fetchMonthBundle(month: string): Promise<{ bundle: MonthBundle; asOf: string }> {
  const [attendance, overtime] = await Promise.all([
    fetchAttendanceMonth(month),
    fetchOvertimeRequests({ month, page: 1, size: 100 }),
  ])
  return {
    bundle: {
      days: attendance.data.days,
      overtimes: overtime.data.items,
    },
    asOf: attendance.asOf || overtime.asOf || "",
  }
}

function mapFieldError(field: string | null): FieldKey | null {
  switch (field) {
    case "work_date":
    case "workDate":
    case "date":
      return "date"
    case "start_time":
    case "startTime":
      return "startTime"
    case "end_time":
    case "endTime":
      return "endTime"
    case "reason":
      return "reason"
    default:
      return null
  }
}

function occupiesDay(record: OvertimeRecord): boolean {
  return record.status === "PENDING" || record.status === "APPROVED"
}

/**
 * 加班申请对话框。
 * - 打开时只读取服务端当前月份，不预取上一个月：只有用户手选其他月份的日期时才按需读取该月；
 * - 可选日期完全由服务端数据决定：在职工作日（非 REST/OUTSIDE）且不晚于服务端今天，
 *   且当天没有待审/已批准加班；当前月缺日历会阻断并给出补齐入口，其他月份读取失败只影响该日期；
 * - 默认值只从本月最近可申请的在职工作日得出，本月没有则留空并提示，而不是硬编码今天；
 * - 提交前仍以服务端校验为准，错误就地映射到字段。
 */
export function OvertimeDialog({
  open,
  onOpenChange,
  currentMonth,
  onSubmitted,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  /** 服务端当前月份（YYYY-MM）；缺省时退回浏览器所在的北京时间月份。 */
  currentMonth?: string
  onSubmitted?: () => void
}) {
  const [date, setDate] = useState("")
  const [startTime, setStartTime] = useState(DEFAULT_START)
  const [endTime, setEndTime] = useState(DEFAULT_END)
  const [reason, setReason] = useState("")
  const [errors, setErrors] = useState<FieldErrors>({})
  const [formError, setFormError] = useState<ApiError | null>(null)
  const [submitting, setSubmitting] = useState(false)
  const [bundles, setBundles] = useState<Record<string, MonthBundle>>({})
  const [baseLoading, setBaseLoading] = useState(false)
  const [baseError, setBaseError] = useState<ApiError | null>(null)
  const [extraLoading, setExtraLoading] = useState(false)
  const [extraError, setExtraError] = useState<ExtraMonthError | null>(null)
  const [baseTick, setBaseTick] = useState(0)
  const [extraTick, setExtraTick] = useState(0)
  const [serverNow, setServerNow] = useState("")
  const [dateSeeded, setDateSeeded] = useState(false)
  const submittingRef = useRef(false)
  const onSubmittedRef = useRef(onSubmitted)
  onSubmittedRef.current = onSubmitted

  const baseMonth = currentMonth || shanghaiMonth()
  const selectedMonth = date ? date.slice(0, 7) : ""
  const extraMonth = selectedMonth && selectedMonth !== baseMonth ? selectedMonth : ""
  const today = serverNow ? serverToday(serverNow) : ""

  // 当前月：打开对话框时唯一的自动请求；失败会阻断提交，并保留重试与补齐入口。
  useEffect(() => {
    if (!open) {
      setBundles({})
      setBaseError(null)
      setBaseLoading(false)
      setExtraError(null)
      setExtraLoading(false)
      setServerNow("")
      return
    }
    let cancelled = false
    setBaseLoading(true)
    setBaseError(null)
    fetchMonthBundle(baseMonth)
      .then(({ bundle, asOf }) => {
        if (cancelled) return
        setBundles((current) => ({ ...current, [baseMonth]: bundle }))
        if (asOf) setServerNow(asOf)
        setBaseLoading(false)
      })
      .catch((reasonValue: unknown) => {
        if (cancelled) return
        setBaseError(toApiError(reasonValue))
        setBaseLoading(false)
      })
    return () => {
      cancelled = true
    }
  }, [open, baseMonth, baseTick])

  // 其他月份：仅当用户手选了非当前月的日期时按需读取；失败只影响该日期，不阻断本月其他选择。
  useEffect(() => {
    if (!open || !extraMonth) {
      setExtraLoading(false)
      setExtraError(null)
      return
    }
    let cancelled = false
    setExtraLoading(true)
    setExtraError(null)
    fetchMonthBundle(extraMonth)
      .then(({ bundle }) => {
        if (cancelled) return
        setBundles((current) => ({ ...current, [extraMonth]: bundle }))
        setExtraLoading(false)
      })
      .catch((reasonValue: unknown) => {
        if (cancelled) return
        setExtraError({ month: extraMonth, error: toApiError(reasonValue) })
        setExtraLoading(false)
      })
    return () => {
      cancelled = true
    }
  }, [open, extraMonth, extraTick])

  useEffect(() => {
    setDate("")
    setStartTime(DEFAULT_START)
    setEndTime(DEFAULT_END)
    setReason("")
    setErrors({})
    setFormError(null)
    setDateSeeded(false)
  }, [open])

  const baseBundle = bundles[baseMonth]
  const baseReady = !baseLoading && !baseError && !!baseBundle
  const selectedBundle = selectedMonth ? bundles[selectedMonth] : undefined
  const selectedExtraError =
    extraMonth && extraError?.month === extraMonth ? extraError.error : null

  // 本月数据就绪后，默认日期只看本月：最近可申请的在职工作日；本月没有则留空。
  useEffect(() => {
    if (!open || dateSeeded) return
    if (baseLoading || baseError || !serverNow) return
    const bundle = bundles[baseMonth]
    if (!bundle) return
    const serverDate = serverToday(serverNow)
    const candidates = bundle.days
      .filter(
        (day) =>
          day.work_date <= serverDate &&
          day.day_status !== "REST" &&
          day.day_status !== "OUTSIDE",
      )
      .sort((a, b) => b.work_date.localeCompare(a.work_date))
    let chosen = ""
    for (const day of candidates) {
      if (
        !bundle.overtimes.some(
          (record) => record.workDate === day.work_date && occupiesDay(record),
        )
      ) {
        chosen = day.work_date
        break
      }
    }
    setDate(chosen)
    setDateSeeded(true)
  }, [open, dateSeeded, baseLoading, baseError, bundles, serverNow, baseMonth])

  const extraPending =
    !!extraMonth && (extraLoading || (!selectedBundle && !selectedExtraError))
  const dateChecking = !!date && !baseError && (baseLoading || !baseReady || extraPending)

  const dateIssue = (() => {
    if (!date || baseError) return null
    if (baseLoading || !baseReady || dateChecking) return null
    if (extraMonth && selectedExtraError) {
      return selectedExtraError.code === "CALENDAR_INCOMPLETE"
        ? "所选日期所在月份的工作日历尚未补齐，无法申请加班"
        : "所选日期所在月份的可选日期读取失败，请重试"
    }
    if (!selectedBundle) return null
    if (today && date > today) return "加班日期不能晚于今天"
    const day = selectedBundle.days.find((item) => item.work_date === date)
    if (!day) return "该日期缺少工作日历，无法申请加班"
    if (day.day_status === "REST" || day.day_status === "OUTSIDE") {
      return "仅在职工作日可以申请加班"
    }
    if (selectedBundle.overtimes.some((record) => record.workDate === date && occupiesDay(record))) {
      return "该日期已有待审或已批准的加班申请，不能重复提交"
    }
    return null
  })()

  const startIssue = (() => {
    if (errors.startTime) return errors.startTime
    if (!startTime) return undefined
    const value = normalizeTimeInput(startTime)
    if (!TIME_PATTERN.test(value)) return "请填写正确的开始时间（时:分）"
    if (timeToSeconds(value) < OVERTIME_START_SECONDS) return "加班开始时间不得早于 18:00"
    return undefined
  })()
  const endIssue = (() => {
    if (errors.endTime) return errors.endTime
    if (!endTime) return undefined
    const value = normalizeTimeInput(endTime)
    if (!TIME_PATTERN.test(value)) return "请填写正确的结束时间（时:分）"
    const startValue = normalizeTimeInput(startTime)
    if (startTime && TIME_PATTERN.test(startValue) && timeToSeconds(value) <= timeToSeconds(startValue)) {
      return "结束时间必须晚于开始时间"
    }
    return undefined
  })()

  const dateError = errors.date ?? dateIssue ?? undefined
  const disabled =
    submitting ||
    !date ||
    baseLoading ||
    !!baseError ||
    !baseReady ||
    dateChecking ||
    !!dateIssue ||
    !!startIssue ||
    !!endIssue

  function clearFieldError(field: FieldKey) {
    setErrors((current) => ({ ...current, [field]: undefined }))
    setFormError(null)
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (submittingRef.current) return
    const nextErrors: FieldErrors = {}
    const trimmedReason = reason.trim()
    if (!date) nextErrors.date = "请选择加班日期"
    else if (baseLoading || baseError)
      nextErrors.date = baseError
        ? "本月可选日期读取失败，请重试"
        : "正在读取本月可选日期，请稍后重试"
    else if (dateChecking) nextErrors.date = "正在核对加班日期资格，请稍后重试"
    else if (dateIssue) nextErrors.date = dateIssue

    const startValue = normalizeTimeInput(startTime)
    const endValue = normalizeTimeInput(endTime)
    const startValid = TIME_PATTERN.test(startValue)
    const endValid = TIME_PATTERN.test(endValue)
    if (!startTime) nextErrors.startTime = "请填写开始时间"
    else if (!startValid) nextErrors.startTime = "请填写正确的开始时间（时:分）"
    else if (timeToSeconds(startValue) < OVERTIME_START_SECONDS)
      nextErrors.startTime = "加班开始时间不得早于 18:00"
    if (!endTime) nextErrors.endTime = "请填写结束时间"
    else if (!endValid) nextErrors.endTime = "请填写正确的结束时间（时:分）"
    else if (startValid && timeToSeconds(endValue) <= timeToSeconds(startValue))
      nextErrors.endTime = "结束时间必须晚于开始时间"
    if (!trimmedReason) nextErrors.reason = "请填写加班事由"
    else if (trimmedReason.length > 300) nextErrors.reason = "加班事由不能超过 300 字"

    if (Object.keys(nextErrors).length > 0) {
      setErrors(nextErrors)
      return
    }

    submittingRef.current = true
    setSubmitting(true)
    setErrors({})
    setFormError(null)
    try {
      const result = await createOvertimeRequest({
        workDate: date,
        startTime: startValue,
        endTime: endValue,
        reason: trimmedReason,
      })
      toast.success(`已提交加班申请 #${result.data.id}`)
      emitRequestsChanged()
      onOpenChange(false)
      onSubmittedRef.current?.()
    } catch (reasonValue: unknown) {
      const apiError = toApiError(reasonValue)
      if (apiError.code === "REQUEST_CONFLICT") {
        setErrors({ date: "该日期已有待审批或已批准的加班申请" })
        setBaseTick((value) => value + 1)
        if (extraMonth) setExtraTick((value) => value + 1)
      } else if (apiError.code === "NOT_WORKDAY") {
        setErrors({ date: "仅在职工作日可以申请加班" })
      } else if (apiError.code === "DATE_OUT_OF_RANGE") {
        setErrors({ date: apiError.message })
      } else {
        const field = mapFieldError(apiError.field)
        if (field) setErrors({ [field]: apiError.message } as FieldErrors)
        else setFormError(apiError)
      }
    } finally {
      submittingRef.current = false
      setSubmitting(false)
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[calc(100dvh-2rem)] gap-4 overflow-y-auto sm:max-w-[520px]">
        <DialogHeader className="gap-2 pr-8">
          <DialogTitle className="flex items-center gap-2 text-[18px] font-semibold tracking-[-0.02em]">
            <span className="flex size-8 items-center justify-center rounded-lg border bg-muted/50 text-muted-foreground">
              <Timer className="size-4" aria-hidden="true" />
            </span>
            申请加班
          </DialogTitle>
          <DialogDescription className="text-[13px] leading-5">
            仅可选择在职工作日且不晚于今天；批准后按实际有效打卡时段与批准时段的重合计算时长。
          </DialogDescription>
        </DialogHeader>

        <form onSubmit={handleSubmit} noValidate className="grid gap-5">
          {formError && (
            <div className="space-y-2">
              <FormError error={formError} />
              {formError.code === "CALENDAR_INCOMPLETE" && (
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
              )}
            </div>
          )}

          {baseError && (
            <div className="space-y-2">
              <FormError error={baseError} />
              <div className="flex flex-wrap items-center gap-2">
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  className="h-8 px-3 text-[12px]"
                  onClick={() => setBaseTick((value) => value + 1)}
                >
                  <RotateCcw className="size-3.5" aria-hidden="true" />
                  重新读取可选日期
                </Button>
                {baseError.code === "CALENDAR_INCOMPLETE" && (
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
                )}
              </div>
            </div>
          )}

          {extraMonth && selectedExtraError && (
            <div className="space-y-2">
              <FormError error={selectedExtraError} />
              <div className="flex flex-wrap items-center gap-2">
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  className="h-8 px-3 text-[12px]"
                  onClick={() => setExtraTick((value) => value + 1)}
                >
                  <RotateCcw className="size-3.5" aria-hidden="true" />
                  重试读取该月可选日期
                </Button>
                {selectedExtraError.code === "CALENDAR_INCOMPLETE" && (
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
                )}
              </div>
            </div>
          )}

          <Field data-invalid={!!dateError}>
            <FieldLabel htmlFor="overtime-date">加班日期</FieldLabel>
            <Input
              id="overtime-date"
              type="date"
              value={date}
              max={today || undefined}
              disabled={baseLoading || !!baseError}
              onChange={(event) => {
                setDate(event.target.value)
                clearFieldError("date")
              }}
              className="h-10 w-full bg-card text-[13px] tabular-nums sm:h-9 sm:max-w-[220px]"
              aria-invalid={!!dateError || undefined}
              aria-describedby={dateError ? "overtime-date-error" : "overtime-date-help"}
            />
            {dateError && (
              <p
                id="overtime-date-error"
                role="alert"
                className="text-[12px] leading-5 text-destructive"
              >
                {dateError}
              </p>
            )}
            {!dateError && (
              <div id="overtime-date-help" className="space-y-1 text-[12px] leading-5 text-muted-foreground">
                <p>
                  可选日期由服务端判断：在职工作日、不晚于今天，且当天没有待审或已批准的加班申请。
                </p>
                {dateChecking && <p role="status">正在核对加班日期资格…</p>}
                {dateSeeded && !date && !dateChecking && !baseError && (
                  <p className="text-status-missing">
                    本月暂无可申请的加班日期；可手动选择更早的在职工作日（选择其他月份时将按需读取该月工作日历），或检查工作日历是否已补齐。
                  </p>
                )}
              </div>
            )}
          </Field>

          <Field data-invalid={!!startIssue || !!endIssue}>
            <FieldLabel id="overtime-time-label">加班时段</FieldLabel>
            <div
              role="group"
              aria-labelledby="overtime-time-label"
              className="grid gap-3 sm:grid-cols-2"
            >
              <div className="grid content-start gap-1.5">
                <FieldLabel
                  htmlFor="overtime-start"
                  className="text-[12px] leading-5 font-normal text-muted-foreground"
                >
                  开始时间（不早于 18:00）
                </FieldLabel>
                <Input
                  id="overtime-start"
                  type="time"
                  step={60}
                  min="18:00"
                  value={startTime}
                  onChange={(event) => {
                    setStartTime(event.target.value)
                    clearFieldError("startTime")
                  }}
                  className="h-10 w-full bg-card tabular-nums sm:h-9"
                  aria-invalid={!!startIssue || undefined}
                  aria-describedby={startIssue ? "overtime-start-error" : "overtime-time-help"}
                />
                {startIssue && (
                  <p
                    id="overtime-start-error"
                    role="alert"
                    className="text-[12px] leading-5 text-destructive"
                  >
                    {startIssue}
                  </p>
                )}
              </div>
              <div className="grid content-start gap-1.5">
                <FieldLabel
                  htmlFor="overtime-end"
                  className="text-[12px] leading-5 font-normal text-muted-foreground"
                >
                  结束时间
                </FieldLabel>
                <Input
                  id="overtime-end"
                  type="time"
                  step={60}
                  min={startTime || "18:00"}
                  value={endTime}
                  onChange={(event) => {
                    setEndTime(event.target.value)
                    clearFieldError("endTime")
                  }}
                  className="h-10 w-full bg-card tabular-nums sm:h-9"
                  aria-invalid={!!endIssue || undefined}
                  aria-describedby={endIssue ? "overtime-end-error" : "overtime-time-help"}
                />
                {endIssue && (
                  <p
                    id="overtime-end-error"
                    role="alert"
                    className="text-[12px] leading-5 text-destructive"
                  >
                    {endIssue}
                  </p>
                )}
              </div>
            </div>
            <FieldDescription id="overtime-time-help" className="text-[12px] leading-5">
              开始时间不得早于 18:00，结束时间须晚于开始时间，且均在当天内。
            </FieldDescription>
          </Field>

          <Field data-invalid={!!errors.reason}>
            <FieldLabel htmlFor="overtime-reason">加班事由</FieldLabel>
            <Textarea
              id="overtime-reason"
              rows={3}
              maxLength={300}
              value={reason}
              onChange={(event) => {
                setReason(event.target.value)
                clearFieldError("reason")
              }}
              placeholder="例如：项目上线，需延长工作至 21:00。"
              className="min-h-[96px] resize-y text-[13px] leading-6 sm:text-sm"
              aria-invalid={!!errors.reason || undefined}
              aria-describedby={errors.reason ? "overtime-reason-error" : undefined}
            />
            <div className="flex items-start justify-between gap-3">
              <p className="text-[12px] leading-5 text-muted-foreground">
                最多 300 字，请说明具体事由。
              </p>
              <span className="shrink-0 text-[12px] text-muted-foreground tabular-nums">
                {reason.length}/300
              </span>
            </div>
            {errors.reason && (
              <p
                id="overtime-reason-error"
                role="alert"
                className="text-[12px] leading-5 text-destructive"
              >
                {errors.reason}
              </p>
            )}
          </Field>

          <div className="flex items-start gap-2 rounded-lg border bg-muted/35 px-3.5 py-3 text-[12px] leading-5 text-muted-foreground">
            <Hourglass className="mt-0.5 size-3.5 shrink-0" aria-hidden="true" />
            <p>
              批准后按实际打卡时段与批准时段重合计算；缺卡将标记为待核实。
            </p>
          </div>

          <DialogFooter className="gap-2">
            <Button
              type="button"
              variant="outline"
              className="h-10 sm:h-9"
              onClick={() => onOpenChange(false)}
              disabled={submitting}
            >
              取消
            </Button>
            <Button type="submit" className="h-10 sm:h-9" disabled={disabled} aria-busy={submitting || undefined}>
              {submitting && <Spinner className="size-3.5" />}
              {submitting ? "正在提交…" : "提交申请"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
