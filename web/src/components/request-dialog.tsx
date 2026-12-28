import { useEffect, useMemo, useRef, useState, type FormEvent } from "react"
import { Clock3, Info, Send } from "lucide-react"
import { toast } from "sonner"
import { FormError } from "@/components/query-state"
import { Button } from "@/components/ui/button"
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
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import { Textarea } from "@/components/ui/textarea"
import {
  ApiError,
  createRequest,
  fetchAttendanceMonth,
  toApiError,
} from "@/lib/api"
import {
  formatDate,
  formatMonth,
  normalizeTimeInput,
  shanghaiMonth,
  weekdayName,
} from "@/lib/date"
import { DAY_STATUS_META, REQUEST_KIND_META } from "@/lib/status"
import type { DayResult, RequestKind } from "@/lib/types"
import { useQuery } from "@/lib/use-api"

export interface RequestPrefill {
  workDate?: string
  kind?: RequestKind
  proposedTime?: string
}

type FieldKey = "workDate" | "proposedTime" | "reason"
type FieldErrors = Partial<Record<FieldKey, string>>

function defaultProposedTime(kind: RequestKind): string {
  if (kind === "FIX_IN") return "09:00"
  if (kind === "FIX_OUT") return "18:00"
  return ""
}

function mapFieldError(field: string | null): FieldKey | null {
  if (field === "work_date" || field === "workDate") return "workDate"
  if (field === "proposed_time" || field === "proposedTime") return "proposedTime"
  if (field === "reason") return "reason"
  return null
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
  const [workDate, setWorkDate] = useState("")
  const [proposedTime, setProposedTime] = useState("")
  const [reason, setReason] = useState("")
  const [errors, setErrors] = useState<FieldErrors>({})
  const [formError, setFormError] = useState<ApiError | null>(null)
  const [submitting, setSubmitting] = useState(false)
  const submittingRef = useRef(false)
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

  const allDays = useMemo(() => {
    const merged = new Map<string, DayResult>()
    for (const day of baseQuery.data?.days ?? []) merged.set(day.work_date, day)
    if (secondMonth) {
      for (const day of extraQuery.data?.days ?? []) merged.set(day.work_date, day)
    }
    return Array.from(merged.values())
  }, [baseQuery.data, extraQuery.data, secondMonth])

  const dateOptions = useMemo(() => {
    const action = kind === "LEAVE" ? "APPLY_LEAVE" : kind === "FIX_IN" ? "APPLY_FIX_IN" : "APPLY_FIX_OUT"
    const direction = kind === "LEAVE" ? 1 : -1
    return allDays
      .filter((day) => day.allowed_actions.includes(action))
      .sort((a, b) => direction * a.work_date.localeCompare(b.work_date))
      .map((day) => ({
        value: day.work_date,
        label: `${formatDate(day.work_date)} · ${weekdayName(day.work_date)}${
          kind === "LEAVE" ? "" : ` · ${DAY_STATUS_META[day.day_status].label}`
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
    setWorkDate(prefillWorkDate ?? "")
    setProposedTime(
      nextKind === "LEAVE" ? "" : (prefillProposedTime ?? defaultProposedTime(nextKind)),
    )
    setReason("")
    setErrors({})
    setFormError(null)
  }, [open, prefillKind, prefillWorkDate, prefillProposedTime])

  // 日期选项加载完成后，确保当前选择落在可选集合内。
  useEffect(() => {
    if (!open || optionsLoading) return
    if (dateOptions.length === 0) {
      if (workDate !== "") setWorkDate("")
      return
    }
    if (!dateOptions.some((option) => option.value === workDate)) {
      setWorkDate(dateOptions[0].value)
    }
  }, [open, optionsLoading, dateOptions, workDate])

  const selectedKind = REQUEST_KIND_META[kind]
  const KindIcon = selectedKind.icon
  const hasNoDateOptions = dateOptions.length === 0 && !optionsLoading
  const disabled = submitting || optionsLoading || hasNoDateOptions

  function handleKindChange(value: string) {
    const nextKind = value as RequestKind
    setKind(nextKind)
    setErrors({})
    setFormError(null)
    setWorkDate("")
    setProposedTime(nextKind === "LEAVE" ? "" : defaultProposedTime(nextKind))
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (submittingRef.current) return
    const nextErrors: FieldErrors = {}
    const trimmedReason = reason.trim()
    const time = normalizeTimeInput(proposedTime)
    if (!workDate) nextErrors.workDate = "请选择申请日期"
    if (!trimmedReason) nextErrors.reason = "请填写申请原因"
    else if (trimmedReason.length > 300) nextErrors.reason = "申请原因不能超过 300 字"
    if (kind !== "LEAVE") {
      if (!/^([01]\d|2[0-3]):[0-5]\d(:[0-5]\d)?$/.test(time)) {
        nextErrors.proposedTime = "请填写正确的补卡时间（时:分）"
      }
    }
    if (Object.keys(nextErrors).length > 0) {
      setErrors(nextErrors)
      return
    }

    submittingRef.current = true
    setSubmitting(true)
    setErrors({})
    setFormError(null)
    try {
      const result = await createRequest({
        workDate,
        kind,
        proposedTime: kind === "LEAVE" ? undefined : time,
        reason: trimmedReason,
      })
      toast.success(`已提交${selectedKind.label}申请 #${result.data.id}`)
      onOpenChange(false)
      onSubmittedRef.current?.()
    } catch (reasonValue: unknown) {
      const apiError = toApiError(reasonValue)
      const field = mapFieldError(apiError.field)
      if (field) setErrors({ [field]: apiError.message } as FieldErrors)
      else setFormError(apiError)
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
              <KindIcon className="size-4" aria-hidden="true" />
            </span>
            新建申请
          </DialogTitle>
          <DialogDescription className="text-[13px] leading-5">
            选择申请类型，填写日期、时间与原因。提交后由服务端校验资格与冲突。
          </DialogDescription>
        </DialogHeader>

        <form onSubmit={handleSubmit} noValidate className="grid gap-5">
          <Field data-invalid={!!errors.workDate}>
            <FieldLabel htmlFor="request-date">申请类型与日期</FieldLabel>
            <div className="grid gap-2 sm:grid-cols-[1fr_1.35fr]">
              <Select value={kind} onValueChange={handleKindChange}>
                <SelectTrigger className="h-10 w-full sm:h-9" aria-label="申请类型">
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
              <Select
                value={workDate || undefined}
                onValueChange={(value) => {
                  setWorkDate(value)
                  setErrors((current) => ({ ...current, workDate: undefined }))
                }}
                disabled={hasNoDateOptions || optionsLoading}
              >
                <SelectTrigger
                  id="request-date"
                  className="h-10 w-full sm:h-9"
                  aria-label="申请日期"
                  aria-invalid={!!errors.workDate || undefined}
                  aria-describedby={errors.workDate ? "request-date-error" : undefined}
                >
                  <SelectValue placeholder={optionsLoading ? "正在读取可选日期…" : "选择日期"} />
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
            </div>
            {optionsError ? (
              <p className="text-[12px] leading-5 text-status-absent">
                无法读取可选日期：{optionsError.message}
              </p>
            ) : hasNoDateOptions ? (
              <p className="text-[12px] leading-5 text-status-missing">
                {kind === "LEAVE"
                  ? `${formatMonth(baseMonth)}暂无可申请整日假的日期。`
                  : prefillMonth && prefillMonth !== baseMonth
                    ? `${formatMonth(prefillMonth)} 与 ${formatMonth(baseMonth)} 暂无可补卡的日期或方向。`
                    : `${formatMonth(baseMonth)}暂无可补卡的日期或方向。`}
              </p>
            ) : (
              <FieldDescription className="text-[12px] leading-5">
                可选日期由服务端按规则计算：整日假为今天或未来的工作日，补卡为已结束且缺该方向有效卡的工作日。
              </FieldDescription>
            )}
            {errors.workDate && (
              <p id="request-date-error" role="alert" className="text-[12px] leading-5 text-destructive">
                {errors.workDate}
              </p>
            )}
          </Field>

          {kind !== "LEAVE" && (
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
                  setErrors((current) => ({ ...current, proposedTime: undefined }))
                  setFormError(null)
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
                <p id="request-time-error" role="alert" className="text-[12px] leading-5 text-destructive">
                  {errors.proposedTime}
                </p>
              )}
            </Field>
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
                setErrors((current) => ({ ...current, reason: undefined }))
                setFormError(null)
              }}
              placeholder={
                kind === "LEAVE"
                  ? "例如：6 月 16 日身体不适，需请假一天。"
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
              <p id="request-reason-error" role="alert" className="text-[12px] leading-5 text-destructive">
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
            <Button type="submit" className="h-10 sm:h-9" disabled={disabled}>
              <Send className="size-3.5" aria-hidden="true" />
              {submitting ? "正在提交…" : "提交申请"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
