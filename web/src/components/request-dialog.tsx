import { useEffect, useMemo, useRef, useState, type FormEvent } from "react"
import { CalendarRange, Clock3, Info, Send } from "lucide-react"
import { Link } from "react-router-dom"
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
import { Spinner } from "@/components/ui/spinner"
import { Input } from "@/components/ui/input"
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import { Textarea } from "@/components/ui/textarea"
import { cn } from "@/lib/utils"
import {
  ApiError,
  createRequest,
  fetchAttendanceMonth,
  toApiError,
} from "@/lib/api"
import {
  addDays,
  formatDate,
  formatMonth,
  inclusiveDays,
  monthOf,
  normalizeTimeInput,
  serverToday,
  shanghaiMonth,
  shiftMonth,
  weekdayName,
} from "@/lib/date"
import {
  DAY_STATUS_META,
  LEAVE_TYPE_META,
  LEAVE_TYPE_ORDER,
  REQUEST_KIND_META,
} from "@/lib/status"
import type { DayResult, LeaveType, RequestKind } from "@/lib/types"
import { useQuery } from "@/lib/use-api"

export interface RequestPrefill {
  workDate?: string
  kind?: RequestKind
  proposedTime?: string
}

type FieldKey =
  | "leaveType"
  | "startDate"
  | "endDate"
  | "workDate"
  | "proposedTime"
  | "reason"
type FieldErrors = Partial<Record<FieldKey, string>>

function defaultProposedTime(kind: RequestKind): string {
  if (kind === "FIX_IN") return "09:00"
  if (kind === "FIX_OUT") return "18:00"
  return ""
}

function mapFieldError(field: string | null): FieldKey | null {
  switch (field) {
    case "leave_type":
    case "leaveType":
      return "leaveType"
    case "start_date":
    case "startDate":
      return "startDate"
    case "end_date":
    case "endDate":
      return "endDate"
    case "work_date":
    case "workDate":
      return "workDate"
    case "proposed_time":
    case "proposedTime":
      return "proposedTime"
    case "reason":
      return "reason"
    default:
      return null
  }
}

interface LeaveCalendarState {
  key: string
  days: DayResult[] | null
  loading: boolean
  error: ApiError | null
}

const EMPTY_LEAVE_CALENDAR: LeaveCalendarState = {
  key: "",
  days: null,
  loading: false,
  error: null,
}

export function RequestDialog({
  open,
  onOpenChange,
  currentMonth,
  prefill,
  onSubmitted,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  /** 服务端当前月份（YYYY-MM）；缺省时退回浏览器所在的北京时间月份。 */
  currentMonth?: string
  prefill?: RequestPrefill | null
  onSubmitted?: () => void
}) {
  const [kind, setKind] = useState<RequestKind>("LEAVE")
  const [leaveType, setLeaveType] = useState<LeaveType | "">("")
  const [startDate, setStartDate] = useState("")
  const [endDate, setEndDate] = useState("")
  const [workDate, setWorkDate] = useState("")
  const [proposedTime, setProposedTime] = useState("")
  const [reason, setReason] = useState("")
  const [errors, setErrors] = useState<FieldErrors>({})
  const [formError, setFormError] = useState<ApiError | null>(null)
  const [submitting, setSubmitting] = useState(false)
  const [leaveCalendar, setLeaveCalendar] =
    useState<LeaveCalendarState>(EMPTY_LEAVE_CALENDAR)
  const submittingRef = useRef(false)
  const leaveInitRef = useRef(false)
  const onSubmittedRef = useRef(onSubmitted)
  onSubmittedRef.current = onSubmitted

  const baseMonth = currentMonth || shanghaiMonth()
  const prefillMonth = prefill?.workDate ? prefill.workDate.slice(0, 7) : null
  const secondMonth = prefillMonth && prefillMonth !== baseMonth ? prefillMonth : null

  const baseQuery = useQuery(
    () => fetchAttendanceMonth(baseMonth),
    [baseMonth, open],
    open,
  )
  const extraQuery = useQuery(
    () => fetchAttendanceMonth(secondMonth ?? baseMonth),
    [secondMonth, open],
    open && !!secondMonth,
  )

  const optionsLoading = baseQuery.loading || (!!secondMonth && extraQuery.loading)
  const optionsError = baseQuery.error ?? (secondMonth ? extraQuery.error : null)
  const today = baseQuery.asOf ? serverToday(baseQuery.asOf) : ""

  const allDays = useMemo(() => {
    const merged = new Map<string, DayResult>()
    for (const day of baseQuery.data?.days ?? []) merged.set(day.work_date, day)
    if (secondMonth) {
      for (const day of extraQuery.data?.days ?? []) merged.set(day.work_date, day)
    }
    return Array.from(merged.values())
  }, [baseQuery.data, extraQuery.data, secondMonth])

  const dateOptions = useMemo(() => {
    if (kind === "LEAVE") return []
    const action =
      kind === "FIX_IN"
        ? "APPLY_FIX_IN"
        : "APPLY_FIX_OUT"
    return allDays
      .filter((day) => day.allowed_actions.includes(action))
      .sort((a, b) => b.work_date.localeCompare(a.work_date))
      .map((day) => ({
        value: day.work_date,
        label: `${formatDate(day.work_date)} · ${weekdayName(day.work_date)} · ${
          DAY_STATUS_META[day.day_status].label
        }`,
      }))
  }, [allDays, kind])

  const prefillKind = prefill?.kind
  const prefillWorkDate = prefill?.workDate
  const prefillProposedTime = prefill?.proposedTime

  useEffect(() => {
    if (!open) return
    const nextKind: RequestKind = prefillKind ?? "LEAVE"
    setKind(nextKind)
    setLeaveType("")
    setStartDate("")
    setEndDate("")
    setWorkDate(prefillWorkDate ?? "")
    setProposedTime(
      nextKind === "LEAVE"
        ? ""
        : (prefillProposedTime ?? defaultProposedTime(nextKind)),
    )
    setReason("")
    setErrors({})
    setFormError(null)
    setLeaveCalendar(EMPTY_LEAVE_CALENDAR)
    leaveInitRef.current = false
  }, [open, prefillKind, prefillWorkDate, prefillProposedTime])

  // 请假默认日期：所点日期（不早于今天）或服务端今天；所点日期来自服务端月历。
  useEffect(() => {
    if (!open || kind !== "LEAVE" || leaveInitRef.current) return
    if (optionsLoading) return
    if (baseQuery.asOf) {
      const serverNow = serverToday(baseQuery.asOf)
      const seed =
        prefillWorkDate && prefillWorkDate >= serverNow ? prefillWorkDate : serverNow
      setStartDate(seed)
      setEndDate(seed)
      leaveInitRef.current = true
    } else if (baseQuery.error) {
      leaveInitRef.current = true
    }
  }, [
    open,
    kind,
    optionsLoading,
    baseQuery.asOf,
    baseQuery.error,
    prefillWorkDate,
  ])

  // 补卡：日期选项加载完成后，确保当前选择落在可选集合内。
  useEffect(() => {
    if (!open || kind === "LEAVE" || optionsLoading) return
    if (dateOptions.length === 0) {
      if (workDate !== "") setWorkDate("")
      return
    }
    if (!dateOptions.some((option) => option.value === workDate)) {
      setWorkDate(dateOptions[0].value)
    }
  }, [open, kind, optionsLoading, dateOptions, workDate])

  const rangeStartError = (() => {
    if (kind !== "LEAVE" || !startDate) return undefined
    if (today && startDate < today) return "开始日期不能早于今天"
    return undefined
  })()
  const rangeEndError = (() => {
    if (kind !== "LEAVE" || !startDate || !endDate) return undefined
    if (endDate < startDate) return "结束日期不能早于开始日期"
    if (inclusiveDays(startDate, endDate) > 31)
      return "请假跨度不能超过 31 个自然日（含首尾）"
    return undefined
  })()
  const startError = errors.startDate ?? rangeStartError
  const endError = errors.endDate ?? rangeEndError

  const leaveRangeReady =
    kind === "LEAVE" &&
    !!startDate &&
    !!endDate &&
    !rangeStartError &&
    !rangeEndError
  const leaveKey = leaveRangeReady ? `${startDate}|${endDate}` : ""
  const calendarCurrent = leaveKey !== "" && leaveCalendar.key === leaveKey
  const calendarDays = calendarCurrent ? leaveCalendar.days : null
  const calendarError = calendarCurrent ? leaveCalendar.error : null
  const calendarLoading =
    kind === "LEAVE" &&
    leaveKey !== "" &&
    (!calendarCurrent || leaveCalendar.loading)

  // 方案：按服务端月历统计所选范围内的工作日（休息日跳过、范围必须在职）。
  useEffect(() => {
    if (!leaveRangeReady) {
      setLeaveCalendar((current) =>
        current.key === "" && !current.loading && current.days === null && !current.error
          ? current
          : EMPTY_LEAVE_CALENDAR,
      )
      return
    }
    const months: string[] = []
    let cursor = monthOf(startDate)
    const lastMonth = monthOf(endDate)
    while (cursor <= lastMonth && months.length < 4) {
      months.push(cursor)
      cursor = shiftMonth(cursor, 1)
    }
    let cancelled = false
    setLeaveCalendar({ key: leaveKey, days: null, loading: true, error: null })
    Promise.all(months.map((month) => fetchAttendanceMonth(month)))
      .then((results) => {
        if (cancelled) return
        setLeaveCalendar({
          key: leaveKey,
          days: results.flatMap((result) => result.data.days),
          loading: false,
          error: null,
        })
      })
      .catch((reasonValue: unknown) => {
        if (cancelled) return
        setLeaveCalendar({
          key: leaveKey,
          days: null,
          loading: false,
          error: toApiError(reasonValue),
        })
      })
    return () => {
      cancelled = true
    }
  }, [leaveRangeReady, leaveKey, startDate, endDate])

  const leaveSummary = useMemo(() => {
    if (!leaveRangeReady || !calendarDays) return null
    const byDate = new Map(calendarDays.map((day) => [day.work_date, day]))
    const span = inclusiveDays(startDate, endDate)
    let workdays = 0
    let incomplete = false
    let cursor = startDate
    for (let index = 0; index < span; index += 1) {
      const day = byDate.get(cursor)
      if (!day) {
        incomplete = true
        break
      }
      if (day.day_status !== "REST" && day.day_status !== "OUTSIDE") workdays += 1
      cursor = addDays(cursor, 1)
    }
    return { workdays, incomplete }
  }, [leaveRangeReady, calendarDays, startDate, endDate])

  const workdayCount =
    leaveSummary && !leaveSummary.incomplete ? leaveSummary.workdays : null
  const leaveReady =
    kind === "LEAVE" &&
    leaveKey !== "" &&
    calendarCurrent &&
    !leaveCalendar.loading &&
    !calendarError &&
    workdayCount !== null
  const leaveBlocked =
    kind === "LEAVE" &&
    (!startDate ||
      !endDate ||
      !!rangeStartError ||
      !!rangeEndError ||
      !leaveReady ||
      workdayCount === 0)

  const selectedKind = REQUEST_KIND_META[kind]
  const KindIcon = selectedKind.icon
  const hasNoDateOptions =
    kind !== "LEAVE" && dateOptions.length === 0 && !optionsLoading
  const disabled =
    submitting ||
    (kind === "LEAVE" ? leaveBlocked : optionsLoading || hasNoDateOptions)

  function clearFieldError(field: FieldKey) {
    setErrors((current) => ({ ...current, [field]: undefined }))
    setFormError(null)
  }

  function handleKindChange(value: string) {
    const nextKind = value as RequestKind
    leaveInitRef.current = false
    setKind(nextKind)
    setErrors({})
    setFormError(null)
    setLeaveCalendar(EMPTY_LEAVE_CALENDAR)
    if (nextKind === "LEAVE") {
      setLeaveType("")
      setStartDate("")
      setEndDate("")
      setWorkDate("")
      setProposedTime("")
    } else {
      setWorkDate("")
      setProposedTime(defaultProposedTime(nextKind))
    }
  }

  function handleStartDateChange(value: string) {
    setStartDate(value)
    setErrors((current) => ({
      ...current,
      startDate: undefined,
      endDate: undefined,
    }))
    setFormError(null)
    if (value && endDate && (endDate < value || inclusiveDays(value, endDate) > 31)) {
      setEndDate(value)
    }
  }

  function handleEndDateChange(value: string) {
    setEndDate(value)
    setErrors((current) => ({ ...current, endDate: undefined }))
    setFormError(null)
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (submittingRef.current) return
    const nextErrors: FieldErrors = {}
    const trimmedReason = reason.trim()
    if (!trimmedReason) nextErrors.reason = "请填写申请原因"
    else if (trimmedReason.length > 300) nextErrors.reason = "申请原因不能超过 300 字"

    if (kind === "LEAVE") {
      if (!leaveType) nextErrors.leaveType = "请选择请假类型"
      if (!startDate) nextErrors.startDate = "请选择开始日期"
      else if (today && startDate < today) nextErrors.startDate = "开始日期不能早于今天"
      if (!endDate) nextErrors.endDate = "请选择结束日期"
      else if (startDate && endDate < startDate) nextErrors.endDate = "结束日期不能早于开始日期"
      else if (startDate && inclusiveDays(startDate, endDate) > 31)
        nextErrors.endDate = "请假跨度不能超过 31 个自然日（含首尾）"
      if (!nextErrors.startDate && !nextErrors.endDate) {
        if (leaveBlocked || calendarLoading) {
          nextErrors.endDate = "工作日历尚未就绪，请稍后再提交或调整日期"
        } else if (workdayCount === 0) {
          nextErrors.endDate = "所选范围内至少需要包含一个工作日"
        } else if (!leaveReady) {
          nextErrors.endDate = "工作日历数据不完整，暂时无法确认工作日"
        }
      }
    } else {
      const time = normalizeTimeInput(proposedTime)
      if (!workDate) nextErrors.workDate = "请选择申请日期"
      if (!/^([01]\d|2[0-3]):[0-5]\d(:[0-5]\d)?$/.test(time)) {
        nextErrors.proposedTime = "请填写正确的补卡时间（时:分）"
      }
    }
    if (Object.keys(nextErrors).length > 0) {
      setErrors(nextErrors)
      return
    }
    if (kind === "LEAVE" && !leaveType) return

    submittingRef.current = true
    setSubmitting(true)
    setErrors({})
    setFormError(null)
    try {
      if (kind === "LEAVE") {
        if (!leaveType) return
        const result = await createRequest({
          kind: "LEAVE",
          leaveType,
          startDate,
          endDate,
          reason: trimmedReason,
        })
        toast.success(`已提交${selectedKind.label}申请 #${result.data.id}`)
      } else {
        const result = await createRequest({
          kind,
          workDate,
          proposedTime: normalizeTimeInput(proposedTime),
          reason: trimmedReason,
        })
        toast.success(`已提交${selectedKind.label}申请 #${result.data.id}`)
      }
      onOpenChange(false)
      onSubmittedRef.current?.()
    } catch (reasonValue: unknown) {
      const apiError = toApiError(reasonValue)
      const field =
        apiError.code === "REQUEST_CONFLICT" || apiError.code === "CALENDAR_INCOMPLETE"
          ? null
          : mapFieldError(apiError.field)
      if (field) setErrors({ [field]: apiError.message } as FieldErrors)
      else setFormError(apiError)
    } finally {
      submittingRef.current = false
      setSubmitting(false)
    }
  }

  const fixEmptyMessage =
    prefillMonth && prefillMonth !== baseMonth
      ? `${formatMonth(prefillMonth)} 与 ${formatMonth(baseMonth)} 暂无可补卡的日期或方向。`
      : `${formatMonth(baseMonth)} 暂无可补卡的日期或方向。`

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[calc(100dvh-2rem)] gap-4 overflow-y-auto sm:max-w-[520px]">
        <DialogHeader className="gap-2 pr-8">
          <DialogTitle className="flex items-center gap-2 text-[18px] font-semibold tracking-[-0.02em]">
            <span className="flex size-8 items-center justify-center rounded-lg border bg-muted/50 text-muted-foreground">
              <KindIcon className="size-4" aria-hidden="true" />
            </span>
            新建申请
          </DialogTitle>
          <DialogDescription className="text-[13px] leading-5">
            请假按整组提交，工作日以服务端日历为准；补卡按单日申请。资格与冲突由服务端校验。
          </DialogDescription>
        </DialogHeader>

        <form onSubmit={handleSubmit} noValidate className="grid gap-5">
          <Field>
            <FieldLabel htmlFor="request-kind">申请类型</FieldLabel>
            <Select value={kind} onValueChange={handleKindChange}>
              <SelectTrigger
                id="request-kind"
                className="h-10 w-full sm:h-9 sm:max-w-[220px]"
              >
                <SelectValue placeholder="选择类型" />
              </SelectTrigger>
              <SelectContent position="popper" align="start">
                <SelectGroup>
                  {(Object.keys(REQUEST_KIND_META) as RequestKind[]).map((kindOption) => (
                    <SelectItem key={kindOption} value={kindOption}>
                      {REQUEST_KIND_META[kindOption].label}
                    </SelectItem>
                  ))}
                </SelectGroup>
              </SelectContent>
            </Select>
          </Field>

          {kind === "LEAVE" && (
            <>
              <Field data-invalid={!!errors.leaveType}>
                <FieldLabel htmlFor="leave-type">请假类型</FieldLabel>
                <Select
                  value={leaveType}
                  onValueChange={(value) => {
                    setLeaveType(value as LeaveType)
                    clearFieldError("leaveType")
                  }}
                >
                  <SelectTrigger
                    id="leave-type"
                    className="h-10 w-full sm:h-9 sm:max-w-[220px]"
                    aria-invalid={!!errors.leaveType || undefined}
                    aria-describedby={errors.leaveType ? "leave-type-error" : undefined}
                  >
                    <SelectValue placeholder="请选择请假类型" />
                  </SelectTrigger>
                  <SelectContent position="popper" align="start">
                    <SelectGroup>
                      {LEAVE_TYPE_ORDER.map((type) => (
                        <SelectItem key={type} value={type}>
                          {LEAVE_TYPE_META[type].label}
                        </SelectItem>
                      ))}
                    </SelectGroup>
                  </SelectContent>
                </Select>
                {errors.leaveType && (
                  <p
                    id="leave-type-error"
                    role="alert"
                    className="text-[12px] leading-5 text-destructive"
                  >
                    {errors.leaveType}
                  </p>
                )}
              </Field>

              <Field data-invalid={!!startError || !!endError}>
                <FieldLabel id="leave-dates-label">请假日期</FieldLabel>
                <div
                  role="group"
                  aria-labelledby="leave-dates-label"
                  className="grid gap-3 sm:grid-cols-2"
                >
                  <div className="grid content-start gap-1.5">
                    <FieldLabel
                      htmlFor="leave-start"
                      className="text-[12px] leading-5 font-normal text-muted-foreground"
                    >
                      开始日期
                    </FieldLabel>
                    <Input
                      id="leave-start"
                      type="date"
                      value={startDate}
                      min={today || undefined}
                      onChange={(event) => handleStartDateChange(event.target.value)}
                      className="h-10 bg-card text-[13px] tabular-nums sm:h-9"
                      aria-invalid={!!startError || undefined}
                      aria-describedby={startError ? "leave-start-error" : "leave-date-help"}
                    />
                    {startError && (
                      <p
                        id="leave-start-error"
                        role="alert"
                        className="text-[12px] leading-5 text-destructive"
                      >
                        {startError}
                      </p>
                    )}
                  </div>
                  <div className="grid content-start gap-1.5">
                    <FieldLabel
                      htmlFor="leave-end"
                      className="text-[12px] leading-5 font-normal text-muted-foreground"
                    >
                      结束日期
                    </FieldLabel>
                    <Input
                      id="leave-end"
                      type="date"
                      value={endDate}
                      min={startDate || today || undefined}
                      max={startDate ? addDays(startDate, 30) : undefined}
                      onChange={(event) => handleEndDateChange(event.target.value)}
                      className="h-10 bg-card text-[13px] tabular-nums sm:h-9"
                      aria-invalid={!!endError || undefined}
                      aria-describedby={endError ? "leave-end-error" : "leave-date-help"}
                    />
                    {endError && (
                      <p
                        id="leave-end-error"
                        role="alert"
                        className="text-[12px] leading-5 text-destructive"
                      >
                        {endError}
                      </p>
                    )}
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-[12px] leading-5">
                  {calendarLoading ? (
                    <span className="text-muted-foreground" role="status">
                      正在按服务端工作日历计算工作日…
                    </span>
                  ) : workdayCount !== null ? (
                    <span
                      role="status"
                      className={
                        workdayCount > 0
                          ? "font-medium text-foreground"
                          : "font-medium text-status-missing"
                      }
                    >
                      {workdayCount > 0
                        ? `共 ${workdayCount} 个工作日（已扣除休息日）`
                        : "共 0 个工作日：所选范围内没有工作日，请调整日期。"}
                    </span>
                  ) : !startDate || !endDate ? (
                    <span className="text-muted-foreground">
                      选择开始与结束日期后，将按服务端工作日历计算工作日。
                    </span>
                  ) : !rangeStartError && !rangeEndError && !calendarError ? (
                    <span className="text-status-missing">
                      工作日历数据不完整，暂时无法确认工作日。
                    </span>
                  ) : null}
                </div>

                {calendarError && (
                  <div className="space-y-1">
                    <p className="text-[12px] leading-5 text-status-absent">
                      无法读取所选日期的工作日历，请调整日期或联系管理员补齐日历：
                    </p>
                    <FormError error={calendarError} />
                    {calendarError.code === "CALENDAR_INCOMPLETE" && (
                      <Link
                        to="/base?tab=calendar"
                        className={cn(buttonVariants({ variant: "outline", size: "sm" }), "h-8 px-3 text-[12px]")}
                      >
                        <CalendarRange className="size-3.5" aria-hidden="true" />
                        去补齐工作日历
                      </Link>
                    )}
                  </div>
                )}

                <FieldDescription
                  id="leave-date-help"
                  className="text-[12px] leading-5"
                >
                  开始日期不早于今天；自然日跨度不超过 31 天（含首尾），可跨月；休息日自动跳过，范围内至少包含 1 个工作日。
                </FieldDescription>
              </Field>
            </>
          )}

          {kind !== "LEAVE" && (
            <>
              <Field data-invalid={!!errors.workDate}>
                <FieldLabel htmlFor="request-date">补卡日期</FieldLabel>
                <Select
                  value={workDate || undefined}
                  onValueChange={(value) => {
                    setWorkDate(value)
                    clearFieldError("workDate")
                  }}
                  disabled={hasNoDateOptions || optionsLoading}
                >
                  <SelectTrigger
                    id="request-date"
                    className="h-10 w-full sm:h-9 sm:max-w-[320px]"
                    aria-invalid={!!errors.workDate || undefined}
                    aria-describedby={
                      errors.workDate
                        ? "request-date-error"
                        : optionsError || hasNoDateOptions
                          ? "request-date-help"
                          : undefined
                    }
                  >
                    <SelectValue
                      placeholder={optionsLoading ? "正在读取可选日期…" : "选择日期"}
                    />
                  </SelectTrigger>
                  <SelectContent position="popper" align="start">
                    <SelectGroup>
                      {dateOptions.map((option) => (
                        <SelectItem key={option.value} value={option.value}>
                          {option.label}
                        </SelectItem>
                      ))}
                    </SelectGroup>
                  </SelectContent>
                </Select>
                {optionsError ? (
                  <p
                    id="request-date-help"
                    className="text-[12px] leading-5 text-status-absent"
                  >
                    无法读取可选日期：{optionsError.message}
                  </p>
                ) : hasNoDateOptions ? (
                  <p
                    id="request-date-help"
                    className="text-[12px] leading-5 text-status-missing"
                  >
                    {fixEmptyMessage}
                  </p>
                ) : (
                  <FieldDescription
                    id="request-date-help"
                    className="text-[12px] leading-5"
                  >
                    可选日期由服务端按规则计算：补卡为已结束且缺该方向有效卡的工作日；已有原始卡不可补。
                  </FieldDescription>
                )}
                {errors.workDate && (
                  <p
                    id="request-date-error"
                    role="alert"
                    className="text-[12px] leading-5 text-destructive"
                  >
                    {errors.workDate}
                  </p>
                )}
              </Field>

              <Field data-invalid={!!errors.proposedTime}>
                <FieldLabel htmlFor="request-time">
                  <span className="inline-flex items-center gap-1.5">
                    <Clock3 className="size-3.5 text-muted-foreground" aria-hidden="true" />
                    补卡时间
                  </span>
                </FieldLabel>
                <Input
                  id="request-time"
                  type="time"
                  step={60}
                  value={proposedTime.slice(0, 5)}
                  onChange={(event) => {
                    setProposedTime(event.target.value)
                    clearFieldError("proposedTime")
                  }}
                  className="h-10 tabular-nums sm:h-9 sm:max-w-[200px]"
                  aria-invalid={!!errors.proposedTime || undefined}
                  aria-describedby={
                    errors.proposedTime ? "request-time-error" : "request-time-help"
                  }
                />
                {!errors.proposedTime && (
                  <FieldDescription id="request-time-help" className="text-[12px] leading-5">
                    补上班卡时间须早于已有下班卡，补下班卡时间须晚于已有上班卡；冲突由服务端复核。
                  </FieldDescription>
                )}
                {errors.proposedTime && (
                  <p
                    id="request-time-error"
                    role="alert"
                    className="text-[12px] leading-5 text-destructive"
                  >
                    {errors.proposedTime}
                  </p>
                )}
              </Field>
            </>
          )}

          <Field data-invalid={!!errors.reason}>
            <FieldLabel htmlFor="request-reason">
              <span className="inline-flex items-center gap-1.5">
                <Info className="size-3.5 text-muted-foreground" aria-hidden="true" />
                申请原因
              </span>
            </FieldLabel>
            <Textarea
              id="request-reason"
              rows={3}
              maxLength={300}
              value={reason}
              onChange={(event) => {
                setReason(event.target.value)
                clearFieldError("reason")
              }}
              placeholder={
                kind === "LEAVE"
                  ? "例如：家中有事，需请假两天。"
                  : "例如：6 月 12 日到岗后忘记打卡，申请补录。"
              }
              className="min-h-[96px] resize-y text-[13px] leading-6 sm:text-sm"
              aria-invalid={!!errors.reason || undefined}
              aria-describedby={errors.reason ? "request-reason-error" : undefined}
            />
            <div className="flex items-start justify-between gap-3">
              <p className="text-[12px] leading-5 text-muted-foreground">
                最多 300 字，请说明具体原因。
              </p>
              <span className="shrink-0 text-[12px] text-muted-foreground tabular-nums">
                {reason.length}/300
              </span>
            </div>
            {errors.reason && (
              <p
                id="request-reason-error"
                role="alert"
                className="text-[12px] leading-5 text-destructive"
              >
                {errors.reason}
              </p>
            )}
          </Field>

          <FormError error={formError} />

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
            <Button
              type="submit"
              className="h-10 sm:h-9"
              disabled={disabled}
              aria-busy={submitting || undefined}
            >
              {submitting ? (
                <Spinner className="size-3.5" aria-hidden="true" />
              ) : (
                <Send className="size-3.5" aria-hidden="true" />
              )}
              {submitting ? "正在提交…" : "提交申请"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
