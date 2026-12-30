import { useEffect, useMemo, useRef, useState } from "react"
import {
  ArrowRight,
  ChevronDown,
  CircleCheck,
  ClipboardCheck,
  Eye,
  Inbox,
  Timer,
  TriangleAlert,
} from "lucide-react"
import { toast } from "sonner"
import { MetricStrip } from "@/components/metric-strip"
import { OvertimeDetailSheet } from "@/components/overtime-detail-sheet"
import { PageHeader } from "@/components/page-header"
import { FormError, InlineError, LoadingBlock, QueryErrorBlock } from "@/components/query-state"
import { RequestDetailSheet } from "@/components/request-detail-sheet"
import { StatusPill } from "@/components/status-pill"
import { Field, FieldGroup, FieldLabel } from "@/components/ui/field"
import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import {
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/components/ui/empty"
import { Textarea } from "@/components/ui/textarea"
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group"
import {
  ApiError,
  fetchAttendanceDay,
  fetchOvertimeRequests,
  fetchRequests,
  reviewOvertimeRequest,
  reviewRequest,
  toApiError,
} from "@/lib/api"
import {
  formatDate,
  formatDateRange,
  formatDateWithWeekday,
  formatTime,
  formatTimestamp,
  serverToday,
} from "@/lib/date"
import { emitRequestsChanged, useQuery } from "@/lib/use-api"
import {
  DAY_STATUS_META,
  leaveTypeLabel,
  OVERTIME_KIND_META,
  OVERTIME_STATUS_META,
  OVERTIME_VERIFICATION_META,
  REQUEST_KIND_META,
  REQUEST_STATUS_META,
} from "@/lib/status"
import type { OvertimeRecord, RequestRecord, RequestStatus } from "@/lib/types"

type View = "pending" | "processed" | "all"
type TypeFilter = "ALL" | "REQUEST" | "OVERTIME"

function statusListForView(view: View): RequestStatus[] | undefined {
  if (view === "pending") return ["PENDING"]
  if (view === "processed") return ["APPROVED", "REJECTED", "CANCELLED"]
  return undefined
}

function requestKindLabel(request: RequestRecord): string {
  return request.kind === "LEAVE"
    ? `请假 · ${leaveTypeLabel(request.leaveType)}`
    : REQUEST_KIND_META[request.kind].label
}

function RequestRow({
  request,
  onReview,
  onView,
}: {
  request: RequestRecord
  onReview: (request: RequestRecord) => void
  onView: (request: RequestRecord) => void
}) {
  const kindMeta = REQUEST_KIND_META[request.kind]
  const statusMeta = REQUEST_STATUS_META[request.status]
  const KindIcon = kindMeta.icon
  const isPending = request.status === "PENDING"
  const multiDay = request.days > 1

  return (
    <article className="grid grid-cols-[38px_minmax(0,1fr)] gap-3 px-4 py-4 sm:grid-cols-[38px_minmax(0,1fr)_auto] sm:items-start sm:gap-4 sm:px-5">
      <span
        className="mt-0.5 flex size-9 items-center justify-center rounded-full bg-muted text-[12px] font-medium leading-none text-foreground/80"
        aria-hidden="true"
      >
        {request.employeeName.slice(0, 1)}
      </span>
      <div className="min-w-0">
        <div className="flex flex-wrap items-center gap-x-2 gap-y-1.5">
          <h2 className="text-[13px] font-medium leading-5 text-foreground">
            {request.employeeName}
          </h2>
          <span className="text-[12px] leading-4 text-muted-foreground">
            {request.employeeNo} · {request.departmentName}
          </span>
          <span className="inline-flex h-5 items-center gap-1 rounded-md border bg-muted/35 px-1.5 text-[12px] font-medium leading-none text-foreground/75">
            <KindIcon className="size-3" aria-hidden="true" />
            {requestKindLabel(request)}
          </span>
          <StatusPill meta={statusMeta} />
        </div>
        <div className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-[12px] leading-4 text-muted-foreground">
          <span className="font-medium text-foreground/75 tabular-nums">
            {multiDay
              ? formatDateRange(request.workDate, request.endDate)
              : formatDateWithWeekday(request.workDate)}
          </span>
          {request.kind === "LEAVE" ? (
            multiDay ? (
              <span className="tabular-nums">共 {request.days} 个工作日</span>
            ) : (
              <span>整日 · 09:00–18:00</span>
            )
          ) : (
            <span className="tabular-nums">
              补卡时间 {formatTime(request.proposedTime)}
            </span>
          )}
          <span className="tabular-nums">
            提交于 {formatTimestamp(request.submittedAt)}
          </span>
        </div>
        <p className="mt-2 line-clamp-2 text-[12px] leading-5 text-foreground/75">
          {request.reason}
        </p>
        {request.handlerName && request.handledAt && (
          <p className="mt-2 text-[12px] leading-4 text-muted-foreground">
            处理人：{request.handlerName} · {formatTimestamp(request.handledAt)}
            {request.reviewComment ? ` · 意见：${request.reviewComment}` : ""}
          </p>
        )}
      </div>
      <div className="col-start-2 mt-1 flex items-center gap-2 sm:col-start-auto sm:mt-0 sm:justify-end">
        {isPending ? (
          <Button
            type="button"
            size="sm"
            className="h-8 px-3 text-[12px]"
            onClick={() => onReview(request)}
          >
            审阅
            <ArrowRight className="size-3.5" aria-hidden="true" />
          </Button>
        ) : (
          <Button
            type="button"
            variant="outline"
            size="sm"
            className="h-8 px-3 text-[12px]"
            onClick={() => onView(request)}
          >
            <Eye className="size-3.5" aria-hidden="true" />
            查看
          </Button>
        )}
      </div>
    </article>
  )
}

function OvertimeRow({
  record,
  onReview,
  onView,
}: {
  record: OvertimeRecord
  onReview: (record: OvertimeRecord) => void
  onView: (record: OvertimeRecord) => void
}) {
  const statusMeta = OVERTIME_STATUS_META[record.status]
  const verifyMeta = record.verificationStatus
    ? OVERTIME_VERIFICATION_META[record.verificationStatus]
    : null
  const isPending = record.status === "PENDING"
  const verifiedHours =
    record.verificationStatus === "VERIFIED" && record.overtimeHours !== null
      ? record.overtimeHours.toFixed(2)
      : null

  return (
    <article className="grid grid-cols-[38px_minmax(0,1fr)] gap-3 px-4 py-4 sm:grid-cols-[38px_minmax(0,1fr)_auto] sm:items-start sm:gap-4 sm:px-5">
      <span
        className="mt-0.5 flex size-9 items-center justify-center rounded-full bg-muted text-[12px] font-medium leading-none text-foreground/80"
        aria-hidden="true"
      >
        {record.employeeName.slice(0, 1)}
      </span>
      <div className="min-w-0">
        <div className="flex flex-wrap items-center gap-x-2 gap-y-1.5">
          <h2 className="text-[13px] font-medium leading-5 text-foreground">
            {record.employeeName}
          </h2>
          <span className="text-[12px] leading-4 text-muted-foreground">
            {record.employeeNo} · {record.departmentName}
          </span>
          <span className="inline-flex h-5 items-center gap-1 rounded-md border bg-muted/35 px-1.5 text-[12px] font-medium leading-none text-foreground/75">
            <Timer className="size-3" aria-hidden="true" />
            {OVERTIME_KIND_META.label}
          </span>
          <StatusPill meta={statusMeta} />
          {verifyMeta && <StatusPill meta={verifyMeta} />}
        </div>
        <div className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-[12px] leading-4 text-muted-foreground">
          <span className="font-medium text-foreground/75 tabular-nums">
            {formatDateWithWeekday(record.workDate)}
          </span>
          <span className="tabular-nums">
            申请时段 {formatTime(record.startTime)}–{formatTime(record.endTime)}
          </span>
          {verifiedHours !== null && (
            <span className="tabular-nums text-status-normal">
              核定 {verifiedHours} 小时
            </span>
          )}
          <span className="tabular-nums">
            提交于 {formatTimestamp(record.submittedAt)}
          </span>
        </div>
        <p className="mt-2 line-clamp-2 text-[12px] leading-5 text-foreground/75">
          {record.reason}
        </p>
        {record.status === "APPROVED" &&
          record.verificationStatus === "WAIT_VERIFY" && (
            <p className="mt-2 text-[12px] leading-4 text-status-abnormal">
              有效卡未齐全，待核实：补齐有效卡后自动核定；待核实前不计入月报与导出。
            </p>
          )}
        {record.handlerName && record.handledAt && (
          <p className="mt-2 text-[12px] leading-4 text-muted-foreground">
            处理人：{record.handlerName} · {formatTimestamp(record.handledAt)}
            {record.reviewComment ? ` · 意见：${record.reviewComment}` : ""}
          </p>
        )}
      </div>
      <div className="col-start-2 mt-1 flex items-center gap-2 sm:col-start-auto sm:mt-0 sm:justify-end">
        {isPending ? (
          <Button
            type="button"
            size="sm"
            className="h-8 px-3 text-[12px]"
            onClick={() => onReview(record)}
          >
            审阅
            <ArrowRight className="size-3.5" aria-hidden="true" />
          </Button>
        ) : (
          <Button
            type="button"
            variant="outline"
            size="sm"
            className="h-8 px-3 text-[12px]"
            onClick={() => onView(record)}
          >
            <Eye className="size-3.5" aria-hidden="true" />
            查看
          </Button>
        )}
      </div>
    </article>
  )
}

function DailyConflictRow({
  request,
  date,
}: {
  request: RequestRecord
  date: string
}) {
  const dayQuery = useQuery(
    () => fetchAttendanceDay(date, request.employeeId),
    [request.id, date, request.employeeId],
  )
  const day = dayQuery.data
  const meta = day ? DAY_STATUS_META[day.day_status] : null
  const otherRequests = day
    ? day.requests.filter(
        (candidate) =>
          candidate.id !== request.id &&
          candidate.groupId !== request.groupId &&
          (candidate.status === "PENDING" || candidate.status === "APPROVED"),
      )
    : []
  const hasRawCard = !!day && (day.raw_in !== null || day.raw_out !== null)
  const outside = day?.day_status === "OUTSIDE"
  const restDay = day?.day_status === "REST"
  const suspicious = hasRawCard || otherRequests.length > 0 || outside || restDay

  return (
    <li
      className={
        suspicious
          ? "rounded-lg border border-status-abnormal/25 bg-status-abnormal-soft px-3 py-2.5"
          : "rounded-lg border bg-muted/25 px-3 py-2.5"
      }
    >
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
        <span className="text-[12px] font-medium leading-5 tabular-nums text-foreground/85">
          {formatDateWithWeekday(date)}
        </span>
        {meta && <StatusPill meta={meta} />}
        {suspicious && (
          <span className="inline-flex items-center gap-1 rounded-md border border-status-abnormal/25 bg-card/60 px-1.5 py-0.5 text-[12px] font-medium leading-4 text-status-abnormal">
            <TriangleAlert className="size-3 shrink-0" aria-hidden="true" />
            疑似冲突，以服务端复核为准
          </span>
        )}
      </div>

      {dayQuery.loading && !day ? (
        <p role="status" className="mt-1.5 text-[12px] leading-5 text-muted-foreground">
          正在读取当日详情…
        </p>
      ) : dayQuery.error && !day ? (
        <p role="alert" className="mt-1.5 text-[12px] leading-5 text-status-absent">
          {dayQuery.error.code === "CALENDAR_INCOMPLETE"
            ? `工作日历未补齐${
                dayQuery.error.missingDates.length > 0
                  ? `（${dayQuery.error.missingDates.join("、")}）`
                  : ""
              }，该日检查暂不可用。`
            : `读取当日详情失败：${dayQuery.error.message}`}
        </p>
      ) : day ? (
        <dl className="mt-2 grid grid-cols-[auto_minmax(0,1fr)] gap-x-2 gap-y-1 text-[12px] leading-5">
          <dt className="text-muted-foreground">原始上下班卡</dt>
          <dd className="tabular-nums text-foreground/80">
            {hasRawCard
              ? `上班 ${formatTime(day.raw_in)} · 下班 ${formatTime(day.raw_out)}`
              : "无原始打卡记录"}
          </dd>
          <dt className="text-muted-foreground">其他有效申请</dt>
          <dd className="min-w-0 text-foreground/80">
            {otherRequests.length === 0 ? (
              <span className="text-muted-foreground">无</span>
            ) : (
              <ul className="space-y-1">
                {otherRequests.map((candidate) => (
                  <li
                    key={candidate.id}
                    className="flex flex-wrap items-center gap-x-1.5 gap-y-0.5"
                  >
                    <span className="font-medium">{requestKindLabel(candidate)}</span>
                    <StatusPill meta={REQUEST_STATUS_META[candidate.status]} />
                    <span className="tabular-nums text-muted-foreground">
                      #{candidate.id}
                    </span>
                    <span className="text-muted-foreground">
                      {candidate.kind === "LEAVE"
                        ? candidate.days > 1
                          ? `${formatDateRange(candidate.workDate, candidate.endDate)}（共 ${candidate.days} 个工作日）`
                          : "整日"
                        : `拟补卡 ${formatTime(candidate.proposedTime)}`}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </dd>
          {outside && (
            <>
              <dt className="text-muted-foreground">人员状态</dt>
              <dd className="text-status-abnormal">服务端标注该员工当日非在职。</dd>
            </>
          )}
          {restDay && (
            <>
              <dt className="text-muted-foreground">工作日历</dt>
              <dd className="text-status-abnormal">该日当前不是工作日，请以服务端复核为准。</dd>
            </>
          )}
        </dl>
      ) : null}
    </li>
  )
}

/** 多日假审批的逐日冲突检查：只展示服务端事实并提示疑似冲突，不做最终判定。 */
function DailyConflictCheck({ request }: { request: RequestRecord }) {
  const [expanded, setExpanded] = useState(false)
  const panelId = `conflict-check-${request.id}`

  return (
    <div className="mt-3 rounded-lg border bg-card p-3">
      <button
        type="button"
        aria-expanded={expanded}
        aria-controls={panelId}
        onClick={() => setExpanded((value) => !value)}
        className="flex w-full items-center justify-between gap-3 rounded-md border border-transparent px-0.5 py-0.5 text-left focus-visible:border-ring focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
      >
        <span className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-0.5">
          <span className="text-[12px] font-medium leading-5 tracking-[0.02em] text-foreground/85">
            逐日冲突检查
          </span>
          <span className="text-[12px] leading-5 text-muted-foreground">
            共 {request.workDates.length} 个工作日
          </span>
        </span>
        <span className="inline-flex shrink-0 items-center gap-1 text-[12px] leading-5 text-muted-foreground">
          {expanded ? "收起" : "展开"}
          <ChevronDown
            className={`size-3.5 ${expanded ? "rotate-180" : ""}`}
            aria-hidden="true"
          />
        </span>
      </button>
      <div id={panelId} hidden={!expanded} className="mt-2">
        {expanded && (
          <>
            <ul className="space-y-2" aria-label="逐日冲突检查结果">
              {request.workDates.map((date) => (
                <DailyConflictRow key={date} request={request} date={date} />
              ))}
            </ul>
            <p className="mt-2 border-t border-dashed pt-2 text-[12px] leading-5 text-muted-foreground">
              此处仅汇总服务端当日事实供审批参考：原始上下班卡、覆盖该日的其他有效申请、非在职或非工作日等情况均会提示“疑似冲突”，最终是否可批准以服务端复核结果为准，冲突日期会随审批错误一并列出。读取失败时可收起后重新展开重试。
            </p>
          </>
        )}
      </div>
    </div>
  )
}

/** 审批对话框：展示当前日详情与申请拟议时间，不伪造批准后的结果。 */
function DayChange({ request }: { request: RequestRecord }) {
  const multiDay = request.kind === "LEAVE" && request.days > 1
  const dayQuery = useQuery(
    () => fetchAttendanceDay(request.workDate, request.employeeId),
    [request.id, request.workDate, request.employeeId],
    !multiDay,
  )
  const day = dayQuery.data
  const meta = day ? DAY_STATUS_META[day.day_status] : null
  const kindMeta = REQUEST_KIND_META[request.kind]
  const leaveTitle =
    request.kind === "LEAVE"
      ? `请假 · ${leaveTypeLabel(request.leaveType)}`
      : kindMeta.label

  if (multiDay) {
    return (
      <div className="rounded-xl border bg-muted/35 p-3.5">
        <div className="flex items-center justify-between gap-2">
          <p className="text-[12px] font-medium tracking-[0.02em] text-muted-foreground">
            整组请假范围与计入工作日
          </p>
          <p className="text-[12px] leading-4 text-muted-foreground tabular-nums">
            {formatDateRange(request.workDate, request.endDate)}
          </p>
        </div>

        <div className="mt-3">
          <p className="text-[12px] leading-4 text-muted-foreground">
            计入工作日（已跳过休息日 · 共 {request.days} 天）
          </p>
          <ul className="mt-2 flex flex-wrap gap-1.5" aria-label="计入工作日">
            {request.workDates.map((date) => (
              <li
                key={date}
                className="rounded-md border bg-card px-1.5 py-0.5 text-[12px] leading-5 tabular-nums text-foreground/80"
              >
                {formatDate(date)}
              </li>
            ))}
          </ul>
        </div>

        <div className="mt-3 flex flex-wrap items-center gap-1.5">
          <span className="inline-flex h-5 items-center gap-1 rounded-md border bg-card px-1.5 text-[12px] font-medium leading-none text-foreground/75">
            <kindMeta.icon className="size-3" aria-hidden="true" />
            {leaveTitle}
          </span>
          <span className="text-[12px] leading-5 text-muted-foreground">
            整组审批；批准后以上工作日统一按请假处理，不再要求打卡。
          </span>
        </div>

        <p className="mt-3 border-t border-dashed pt-3 text-[12px] leading-5 text-muted-foreground">
          批准后由服务端按最新有效卡重新判定并计入月报；任一日存在冲突时整组不会生效，提交时会在错误信息中列出冲突日期。尚未到来的日期不改变当前日结果，到该日也不计入应出勤天数。
        </p>

        <DailyConflictCheck request={request} />
      </div>
    )
  }

  return (
    <div className="rounded-xl border bg-muted/35 p-3.5">
      <div className="flex items-center justify-between gap-2">
        <p className="text-[12px] font-medium tracking-[0.02em] text-muted-foreground">
          当前日详情与拟议时间
        </p>
        <p className="text-[12px] leading-4 text-muted-foreground">
          {formatDateWithWeekday(request.workDate)}
        </p>
      </div>

      <div className="mt-3 grid grid-cols-[minmax(0,1fr)_20px_minmax(0,1fr)] items-start gap-2">
        <div className="min-w-0">
          <p className="text-[12px] leading-4 text-muted-foreground">当前日详情</p>
          {dayQuery.loading && !day ? (
            <p className="mt-2 text-[12px] leading-5 text-muted-foreground">正在读取…</p>
          ) : dayQuery.error && !day ? (
            <p role="alert" className="mt-2 text-[12px] leading-5 text-status-absent">
              {dayQuery.error.message}
            </p>
          ) : day && meta ? (
            <>
              <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
                <StatusPill meta={meta} />
              </div>
              <p className="mt-2 text-[12px] leading-5 text-foreground/70 tabular-nums">
                原始卡 {formatTime(day.raw_in)} / {formatTime(day.raw_out)}
                <br />
                有效卡 {formatTime(day.effective_in)} / {formatTime(day.effective_out)}
              </p>
              {day.reasons[0] && (
                <p className="mt-1.5 text-[12px] leading-5 text-muted-foreground">
                  {day.reasons[0]}
                </p>
              )}
            </>
          ) : null}
        </div>
        <ArrowRight
          className="mt-7 size-3.5 justify-self-center text-muted-foreground"
          aria-hidden="true"
        />
        <div className="min-w-0">
          <p className="text-[12px] leading-4 text-muted-foreground">本申请拟议</p>
          <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
            <span className="inline-flex h-5 items-center gap-1 rounded-md border bg-card px-1.5 text-[12px] font-medium leading-none text-foreground/75">
              <kindMeta.icon className="size-3" aria-hidden="true" />
              {leaveTitle}
            </span>
          </div>
          <p className="mt-2 text-[12px] leading-5 text-foreground/70 tabular-nums">
            {request.kind === "LEAVE"
              ? "整日 · 09:00–18:00"
              : `拟补卡时间 ${formatTime(request.proposedTime)}`}
          </p>
          <p className="mt-1.5 text-[12px] leading-5 text-muted-foreground">
            批准后由服务端按最新有效卡重新判定并计入月报；冲突时不会生效。
          </p>
        </div>
      </div>

      {request.kind === "LEAVE" && (
        <p className="mt-3 border-t border-dashed pt-3 text-[12px] leading-5 text-muted-foreground">
          请假（{leaveTypeLabel(request.leaveType)}）批准后该日按请假处理、不再要求打卡；尚未到来的日期不改变当前日结果，到该日也不计入应出勤天数。
        </p>
      )}
    </div>
  )
}

function CommentField({
  idPrefix,
  comment,
  onChange,
  disabled,
  error,
}: {
  idPrefix: string
  comment: string
  onChange: (value: string) => void
  disabled: boolean
  error: ApiError | null
}) {
  const commentId = `${idPrefix}-comment`
  const hintId = `${commentId}-hint`
  return (
    <FieldGroup>
      <Field>
        <FieldLabel htmlFor={commentId}>
          审批意见
          <span className="ml-1 text-[12px] font-normal text-muted-foreground">
            驳回时必填，通过时可选
          </span>
        </FieldLabel>
        <Textarea
          id={commentId}
          value={comment}
          onChange={(event) => onChange(event.target.value)}
          placeholder="填写审批意见或驳回原因…"
          aria-describedby={hintId}
          className="min-h-20 bg-card"
          maxLength={300}
          disabled={disabled}
        />
        <p id={hintId} className="text-[12px] leading-4 text-muted-foreground">
          点击“驳回”前需要先填写意见；通过时不强制填写。
        </p>
      </Field>
      {error && <FormError error={error} />}
    </FieldGroup>
  )
}

function ReviewDialog({
  request,
  open,
  onOpenChange,
  onReviewed,
}: {
  request: RequestRecord | null
  open: boolean
  onOpenChange: (open: boolean) => void
  onReviewed: () => void
}) {
  const [comment, setComment] = useState("")
  const [submitting, setSubmitting] = useState(false)
  const [error, setError] = useState<ApiError | null>(null)
  const submittingRef = useRef(false)
  const onReviewedRef = useRef(onReviewed)
  onReviewedRef.current = onReviewed
  const kindMeta = request ? REQUEST_KIND_META[request.kind] : null
  const KindIcon = kindMeta?.icon
  const multiDay = !!request && request.days > 1
  const leaveTitle = request
    ? request.kind === "LEAVE"
      ? `请假 · ${leaveTypeLabel(request.leaveType)}`
      : request.kind === "FIX_IN"
        ? "补上班卡"
        : "补下班卡"
    : ""

  useEffect(() => {
    if (!open) return
    setComment("")
    setError(null)
    setSubmitting(false)
    submittingRef.current = false
  }, [open, request?.id])

  function handleOpenChange(nextOpen: boolean) {
    if (submittingRef.current) return
    onOpenChange(nextOpen)
  }

  async function submit(decision: "APPROVED" | "REJECTED") {
    if (!request || submittingRef.current) return
    if (decision === "REJECTED" && !comment.trim()) {
      setError(
        new ApiError({
          status: 422,
          code: "INVALID_FIELD",
          message: "驳回必须填写审批意见",
        }),
      )
      return
    }
    submittingRef.current = true
    setSubmitting(true)
    setError(null)
    try {
      await reviewRequest(request.id, decision, comment.trim() || undefined)
      toast.success(
        decision === "APPROVED"
          ? `申请 #${request.id} 已通过并生效`
          : `申请 #${request.id} 已驳回`,
      )
      emitRequestsChanged()
      onReviewedRef.current()
      submittingRef.current = false
      onOpenChange(false)
    } catch (reason: unknown) {
      const apiError = toApiError(reason)
      const terminal =
        apiError.code === "ALREADY_HANDLED" ||
        apiError.code === "NOT_FOUND" ||
        apiError.code === "DATE_CHANGED"
      if (terminal) {
        // 并发下已被他人处理或申请已不存在：提示后关闭，并刷新列表。
        toast.error(
          apiError.code === "ALREADY_HANDLED"
            ? "该申请已被处理，列表已刷新"
            : "申请状态已变化，列表已刷新",
        )
        onReviewedRef.current()
        submittingRef.current = false
        setSubmitting(false)
        onOpenChange(false)
        return
      }
      setError(apiError)
      // 其他冲突/日历缺失也刷新列表，避免继续基于旧数据操作。
      if (apiError.code === "REQUEST_CONFLICT" || apiError.code === "CALENDAR_INCOMPLETE") {
        onReviewedRef.current()
      }
      submittingRef.current = false
      setSubmitting(false)
    }
  }

  if (!request || !kindMeta) return null

  return (
    <Dialog open={open} onOpenChange={handleOpenChange}>
      <DialogContent className="max-h-[min(92dvh,760px)] overflow-y-auto sm:max-w-lg">
        <DialogHeader>
          <DialogTitle className="text-[17px] tracking-[-0.02em]">
            审阅申请 #{request.id}
          </DialogTitle>
          <DialogDescription>
            批准后才会改变出勤结果；审批不会修改员工原始打卡记录。
          </DialogDescription>
        </DialogHeader>

        <div className="flex flex-wrap items-center gap-x-2 gap-y-1.5">
          <span className="text-[13px] font-medium text-foreground">
            {request.employeeName}
          </span>
          <span className="text-[12px] text-muted-foreground">
            {request.employeeNo} · {request.departmentName}
          </span>
          {KindIcon && (
            <span className="inline-flex h-5 items-center gap-1 rounded-md border bg-muted/35 px-1.5 text-[12px] font-medium leading-none text-foreground/75">
              <KindIcon className="size-3" aria-hidden="true" />
              {leaveTitle}
            </span>
          )}
        </div>

        <dl className="grid grid-cols-2 gap-x-4 gap-y-3 rounded-xl border bg-card p-3.5">
          <div>
            <dt className="text-[12px] leading-4 text-muted-foreground">日期</dt>
            <dd className="mt-0.5 text-[12px] font-medium leading-5 tabular-nums text-foreground">
              {multiDay
                ? formatDateRange(request.workDate, request.endDate)
                : formatDateWithWeekday(request.workDate)}
            </dd>
          </div>
          <div>
            <dt className="text-[12px] leading-4 text-muted-foreground">
              {request.kind === "LEAVE" ? "请假范围" : "补卡时间"}
            </dt>
            <dd className="mt-0.5 text-[12px] font-medium leading-5 tabular-nums text-foreground">
              {request.kind === "LEAVE"
                ? multiDay
                  ? `共 ${request.days} 个工作日`
                  : "整日 · 09:00–18:00"
                : formatTime(request.proposedTime)}
            </dd>
          </div>
          <div className="col-span-2">
            <dt className="text-[12px] leading-4 text-muted-foreground">申请原因</dt>
            <dd className="mt-1 whitespace-pre-wrap break-words text-[12px] leading-5 text-foreground/85">
              {request.reason}
            </dd>
          </div>
          <div className="col-span-2">
            <dt className="text-[12px] leading-4 text-muted-foreground">提交时间</dt>
            <dd className="mt-0.5 text-[12px] leading-5 tabular-nums text-foreground/80">
              {formatTimestamp(request.submittedAt)}
            </dd>
          </div>
        </dl>

        <DayChange request={request} />

        <CommentField
          idPrefix={`review-${request.id}`}
          comment={comment}
          onChange={(value) => {
            setComment(value)
            if (error) setError(null)
          }}
          disabled={submitting}
          error={error}
        />

        <DialogFooter className="-mx-4 -mb-4 flex-col-reverse gap-2 rounded-b-xl border-t bg-muted/35 px-4 py-3 sm:flex-row sm:justify-between">
          <p className="max-w-xs text-[12px] leading-4 text-muted-foreground">
            审批结果提交后不可修改；原始打卡记录不会被改写。
          </p>
          <div className="flex items-center justify-end gap-2">
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="h-8 px-3 text-[12px]"
              onClick={() => void submit("REJECTED")}
              disabled={!comment.trim() || submitting}
            >
              {submitting ? "处理中…" : "驳回"}
            </Button>
            <Button
              type="button"
              size="sm"
              className="h-8 px-3 text-[12px]"
              onClick={() => void submit("APPROVED")}
              disabled={submitting}
            >
              <CircleCheck className="size-3.5" aria-hidden="true" />
              {submitting ? "处理中…" : "通过并生效"}
            </Button>
          </div>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

function OvertimeReviewDialog({
  record,
  open,
  onOpenChange,
  onReviewed,
}: {
  record: OvertimeRecord | null
  open: boolean
  onOpenChange: (open: boolean) => void
  onReviewed: () => void
}) {
  const [comment, setComment] = useState("")
  const [submitting, setSubmitting] = useState(false)
  const [error, setError] = useState<ApiError | null>(null)
  const submittingRef = useRef(false)
  const onReviewedRef = useRef(onReviewed)
  onReviewedRef.current = onReviewed

  useEffect(() => {
    if (!open) return
    setComment("")
    setError(null)
    setSubmitting(false)
    submittingRef.current = false
  }, [open, record?.id])

  function handleOpenChange(nextOpen: boolean) {
    if (submittingRef.current) return
    onOpenChange(nextOpen)
  }

  async function submit(decision: "APPROVED" | "REJECTED") {
    if (!record || submittingRef.current) return
    if (decision === "REJECTED" && !comment.trim()) {
      setError(
        new ApiError({
          status: 422,
          code: "INVALID_FIELD",
          message: "驳回必须填写审批意见",
        }),
      )
      return
    }
    submittingRef.current = true
    setSubmitting(true)
    setError(null)
    try {
      await reviewOvertimeRequest(record.id, decision, comment.trim() || undefined)
      toast.success(
        decision === "APPROVED"
          ? `加班申请 #${record.id} 已批准`
          : `加班申请 #${record.id} 已驳回`,
      )
      emitRequestsChanged()
      onReviewedRef.current()
      submittingRef.current = false
      onOpenChange(false)
    } catch (reason: unknown) {
      const apiError = toApiError(reason)
      const terminal =
        apiError.code === "ALREADY_HANDLED" ||
        apiError.code === "NOT_FOUND" ||
        apiError.code === "DATE_CHANGED"
      if (terminal) {
        toast.error(
          apiError.code === "ALREADY_HANDLED"
            ? "该加班申请已被处理，列表已刷新"
            : "加班申请状态已变化，列表已刷新",
        )
        onReviewedRef.current()
        submittingRef.current = false
        setSubmitting(false)
        onOpenChange(false)
        return
      }
      setError(apiError)
      if (apiError.code === "REQUEST_CONFLICT" || apiError.code === "CALENDAR_INCOMPLETE") {
        onReviewedRef.current()
      }
      submittingRef.current = false
      setSubmitting(false)
    }
  }

  if (!record) return null

  const statusMeta = OVERTIME_STATUS_META[record.status]
  const verificationMeta = record.verificationStatus
    ? OVERTIME_VERIFICATION_META[record.verificationStatus]
    : null
  const cardsComplete = !!record.effectiveIn && !!record.effectiveOut

  return (
    <Dialog open={open} onOpenChange={handleOpenChange}>
      <DialogContent className="max-h-[min(92dvh,760px)] overflow-y-auto sm:max-w-lg">
        <DialogHeader>
          <DialogTitle className="text-[17px] tracking-[-0.02em]">
            审阅加班申请 #{record.id}
          </DialogTitle>
          <DialogDescription>
            批准后由服务端按有效卡与批准时段核定；审批不会修改员工原始打卡记录。
          </DialogDescription>
        </DialogHeader>

        <div className="flex flex-wrap items-center gap-x-2 gap-y-1.5">
          <span className="text-[13px] font-medium text-foreground">
            {record.employeeName}
          </span>
          <span className="text-[12px] text-muted-foreground">
            {record.employeeNo} · {record.departmentName}
          </span>
          <span className="inline-flex h-5 items-center gap-1 rounded-md border bg-muted/35 px-1.5 text-[12px] font-medium leading-none text-foreground/75">
            <Timer className="size-3" aria-hidden="true" />
            {OVERTIME_KIND_META.label}
          </span>
          <StatusPill meta={statusMeta} />
          {verificationMeta && <StatusPill meta={verificationMeta} />}
        </div>

        <dl className="grid grid-cols-2 gap-x-4 gap-y-3 rounded-xl border bg-card p-3.5">
          <div>
            <dt className="text-[12px] leading-4 text-muted-foreground">加班日期</dt>
            <dd className="mt-0.5 text-[12px] font-medium leading-5 tabular-nums text-foreground">
              {formatDateWithWeekday(record.workDate)}
            </dd>
          </div>
          <div>
            <dt className="text-[12px] leading-4 text-muted-foreground">申请时段</dt>
            <dd className="mt-0.5 text-[12px] font-medium leading-5 tabular-nums text-foreground">
              {formatTime(record.startTime)}–{formatTime(record.endTime)}
            </dd>
          </div>
          <div className="col-span-2">
            <dt className="text-[12px] leading-4 text-muted-foreground">申请事由</dt>
            <dd className="mt-1 whitespace-pre-wrap break-words text-[12px] leading-5 text-foreground/85">
              {record.reason}
            </dd>
          </div>
          <div className="col-span-2">
            <dt className="text-[12px] leading-4 text-muted-foreground">提交时间</dt>
            <dd className="mt-0.5 text-[12px] leading-5 tabular-nums text-foreground/80">
              {formatTimestamp(record.submittedAt)}
            </dd>
          </div>
        </dl>

        <div className="rounded-xl border bg-muted/35 p-3.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-[12px] font-medium tracking-[0.02em] text-muted-foreground">
              当前有效卡与核定口径
            </p>
            <p className="text-[12px] leading-4 text-muted-foreground">
              加班日 {formatDateWithWeekday(record.workDate)}
            </p>
          </div>

          <div className="mt-3 grid grid-cols-2 gap-2">
            <div className="min-w-0">
              <p className="text-[12px] leading-4 text-muted-foreground">当前有效上班卡</p>
              <p className="mt-1 text-[13px] font-medium leading-5 tabular-nums">
                {record.effectiveIn ? (
                  formatTime(record.effectiveIn)
                ) : (
                  <span className="text-status-missing">未打卡</span>
                )}
              </p>
            </div>
            <div className="min-w-0">
              <p className="text-[12px] leading-4 text-muted-foreground">当前有效下班卡</p>
              <p className="mt-1 text-[13px] font-medium leading-5 tabular-nums">
                {record.effectiveOut ? (
                  formatTime(record.effectiveOut)
                ) : (
                  <span className="text-status-missing">未打卡</span>
                )}
              </p>
            </div>
          </div>

          <p className="mt-3 border-t border-dashed pt-3 text-[12px] leading-5 text-muted-foreground">
            批准后按有效卡与批准时段的重合计算，不足一分钟向上取整；任一有效卡缺失时标记“待核实”，待核实与待审加班不计入月报与导出，补齐有效卡后自动重新核定。
            {!cardsComplete && (
              <span className="mt-1 block text-status-abnormal">
                当前有效卡不完整，通过后该申请将先标记为“待核实”，待补齐后再核定。
              </span>
            )}
          </p>
        </div>

        <CommentField
          idPrefix={`overtime-review-${record.id}`}
          comment={comment}
          onChange={(value) => {
            setComment(value)
            if (error) setError(null)
          }}
          disabled={submitting}
          error={error}
        />

        <DialogFooter className="-mx-4 -mb-4 flex-col-reverse gap-2 rounded-b-xl border-t bg-muted/35 px-4 py-3 sm:flex-row sm:justify-between">
          <p className="max-w-xs text-[12px] leading-4 text-muted-foreground">
            审批结果提交后不可修改；待审与待核实加班不计入月报与导出。
          </p>
          <div className="flex items-center justify-end gap-2">
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="h-8 px-3 text-[12px]"
              onClick={() => void submit("REJECTED")}
              disabled={!comment.trim() || submitting}
            >
              {submitting ? "处理中…" : "驳回"}
            </Button>
            <Button
              type="button"
              size="sm"
              className="h-8 px-3 text-[12px]"
              onClick={() => void submit("APPROVED")}
              disabled={submitting}
            >
              <CircleCheck className="size-3.5" aria-hidden="true" />
              {submitting ? "处理中…" : "通过并生效"}
            </Button>
          </div>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

export function ApprovalsPage() {
  const [view, setView] = useState<View>("pending")
  const [typeFilter, setTypeFilter] = useState<TypeFilter>("ALL")
  const [reviewing, setReviewing] = useState<RequestRecord | null>(null)
  const [reviewingOvertime, setReviewingOvertime] = useState<OvertimeRecord | null>(null)
  const [viewing, setViewing] = useState<RequestRecord | null>(null)
  const [viewingOvertime, setViewingOvertime] = useState<OvertimeRecord | null>(null)

  const requestsQuery = useQuery(() => fetchRequests({ page: 1, size: 100 }), [])
  const overtimeQuery = useQuery(() => fetchOvertimeRequests({ page: 1, size: 100 }), [])
  const allRequests = useMemo(() => requestsQuery.data?.items ?? [], [requestsQuery.data])
  const allOvertimes = useMemo(() => overtimeQuery.data?.items ?? [], [overtimeQuery.data])
  const totalCount =
    (requestsQuery.data?.total ?? allRequests.length) +
    (overtimeQuery.data?.total ?? allOvertimes.length)
  const today = serverToday(requestsQuery.asOf || overtimeQuery.asOf)

  const error = requestsQuery.error ?? overtimeQuery.error
  const loading = requestsQuery.loading || overtimeQuery.loading
  const combinedCount = allRequests.length + allOvertimes.length

  function reloadAll() {
    requestsQuery.reload()
    overtimeQuery.reload()
  }

  const requestPending = allRequests.filter((request) => request.status === "PENDING").length
  const overtimePending = allOvertimes.filter((record) => record.status === "PENDING").length
  const pendingCount = requestPending + overtimePending
  const approvedCount =
    allRequests.filter((request) => request.status === "APPROVED").length +
    allOvertimes.filter((record) => record.status === "APPROVED").length
  const rejectedCount =
    allRequests.filter((request) => request.status === "REJECTED").length +
    allOvertimes.filter((record) => record.status === "REJECTED").length
  const submittedToday =
    allRequests.filter((request) => request.submittedAt.startsWith(today)).length +
    allOvertimes.filter((record) => record.submittedAt.startsWith(today)).length

  const statusList = statusListForView(view)
  const viewRequests = statusList
    ? allRequests.filter((request) => statusList.includes(request.status))
    : allRequests
  const viewOvertimes = statusList
    ? allOvertimes.filter((record) => statusList.includes(record.status))
    : allOvertimes

  const scopedRequests = typeFilter === "OVERTIME" ? [] : viewRequests
  const scopedOvertimes = typeFilter === "REQUEST" ? [] : viewOvertimes
  const entries = [
    ...scopedRequests.map((request) => ({ type: "REQUEST" as const, request })),
    ...scopedOvertimes.map((record) => ({ type: "OVERTIME" as const, overtime: record })),
  ].sort((a, b) => {
    const aTime = a.type === "REQUEST" ? a.request.submittedAt : a.overtime.submittedAt
    const bTime = b.type === "REQUEST" ? b.request.submittedAt : b.overtime.submittedAt
    if (aTime !== bTime) return bTime.localeCompare(aTime)
    const aId = a.type === "REQUEST" ? a.request.id : a.overtime.id
    const bId = b.type === "REQUEST" ? b.request.id : b.overtime.id
    return bId.localeCompare(aId, undefined, { numeric: true })
  })

  function openReview(request: RequestRecord) {
    setReviewing(request)
    setViewing(null)
    setReviewingOvertime(null)
    setViewingOvertime(null)
  }

  function openOvertimeReview(record: OvertimeRecord) {
    setReviewingOvertime(record)
    setViewingOvertime(null)
    setReviewing(null)
    setViewing(null)
  }

  function viewRequest(request: RequestRecord) {
    setViewing(request)
    setReviewing(null)
    setReviewingOvertime(null)
    setViewingOvertime(null)
  }

  function viewOvertimeRecord(record: OvertimeRecord) {
    setViewingOvertime(record)
    setReviewingOvertime(null)
    setReviewing(null)
    setViewing(null)
  }

  function handleReviewed() {
    reloadAll()
  }

  return (
    <>
      <PageHeader
        title="审批队列"
        description="逐条处理请假、补卡与加班申请。批准后计入出勤与月报；驳回必须填写意见，原始打卡记录保持不变。"
        actions={
          <span className="inline-flex h-8 items-center gap-1.5 rounded-lg border bg-card px-2.5 text-[12px] font-medium text-muted-foreground">
            <ClipboardCheck className="size-3.5 text-foreground/70" aria-hidden="true" />
            待审批 <span className="tabular-nums text-foreground">{pendingCount}</span>
          </span>
        }
      />

      {error && combinedCount > 0 && (
        <InlineError error={error} onRetry={reloadAll} className="mb-4" />
      )}

      {loading && combinedCount === 0 ? (
        <LoadingBlock label="正在读取审批队列…" className="min-h-[260px]" />
      ) : error && combinedCount === 0 ? (
        <QueryErrorBlock
          error={error}
          onRetry={reloadAll}
          title="审批队列读取失败"
        />
      ) : (
        <>
          <MetricStrip
            items={[
              {
                label: "队列中待审批",
                value: `${pendingCount} 条`,
                hint: `请假与补卡 ${requestPending} · 加班 ${overtimePending}`,
                tone: pendingCount > 0 ? "abnormal" : "default",
              },
              {
                label: "今日提交",
                value: `${submittedToday} 条`,
                hint: today ? `服务器日期 ${today}` : "今日",
              },
              {
                label: "累计通过",
                value: `${approvedCount} 条`,
                hint: "请假、补卡与加班",
                tone: "normal",
              },
              {
                label: "累计驳回",
                value: `${rejectedCount} 条`,
                hint: "未改写原始卡",
              },
            ]}
          />

          <div className="mt-5 flex flex-col gap-3 xl:flex-row xl:items-center xl:justify-between">
            <div className="flex flex-wrap items-center gap-2">
              <ToggleGroup
                type="single"
                value={view}
                onValueChange={(value) => {
                  if (value) setView(value as View)
                }}
                variant="outline"
                size="sm"
                spacing={0}
                aria-label="申请范围"
                className="rounded-lg border bg-card p-0.5"
              >
                <ToggleGroupItem value="pending" className="h-8 px-3 text-[12px]">
                  待审批
                  <span className="ml-1 text-[12px] tabular-nums text-muted-foreground">
                    {pendingCount}
                  </span>
                </ToggleGroupItem>
                <ToggleGroupItem value="processed" className="h-8 px-3 text-[12px]">
                  已处理
                  <span className="ml-1 text-[12px] tabular-nums text-muted-foreground">
                    {combinedCount - pendingCount}
                  </span>
                </ToggleGroupItem>
                <ToggleGroupItem value="all" className="h-8 px-3 text-[12px]">
                  全部
                  <span className="ml-1 text-[12px] tabular-nums text-muted-foreground">
                    {combinedCount}
                  </span>
                </ToggleGroupItem>
              </ToggleGroup>

              <ToggleGroup
                type="single"
                value={typeFilter}
                onValueChange={(value) => {
                  if (value) setTypeFilter(value as TypeFilter)
                }}
                variant="outline"
                size="sm"
                spacing={0}
                aria-label="按申请类型筛选"
                className="rounded-lg border bg-card p-0.5"
              >
                <ToggleGroupItem value="ALL" className="h-8 px-3 text-[12px]">
                  全部类型
                  <span className="ml-1 text-[12px] tabular-nums text-muted-foreground">
                    {viewRequests.length + viewOvertimes.length}
                  </span>
                </ToggleGroupItem>
                <ToggleGroupItem value="REQUEST" className="h-8 px-3 text-[12px]">
                  请假与补卡
                  <span className="ml-1 text-[12px] tabular-nums text-muted-foreground">
                    {viewRequests.length}
                  </span>
                </ToggleGroupItem>
                <ToggleGroupItem value="OVERTIME" className="h-8 px-3 text-[12px]">
                  加班
                  <span className="ml-1 text-[12px] tabular-nums text-muted-foreground">
                    {viewOvertimes.length}
                  </span>
                </ToggleGroupItem>
              </ToggleGroup>
            </div>

            <p className="text-[12px] leading-4 text-muted-foreground">
              按提交时间倒序
              {totalCount > combinedCount
                ? ` · 仅显示最新 ${combinedCount} 条（共 ${totalCount} 条）`
                : ""}
            </p>
          </div>

          <section className="mt-3 overflow-hidden rounded-2xl border bg-card">
            {entries.length > 0 ? (
              <div className="divide-y">
                {entries.map((entry) =>
                  entry.type === "REQUEST" ? (
                    <RequestRow
                      key={`request-${entry.request.id}`}
                      request={entry.request}
                      onReview={openReview}
                      onView={viewRequest}
                    />
                  ) : (
                    <OvertimeRow
                      key={`overtime-${entry.overtime.id}`}
                      record={entry.overtime}
                      onReview={openOvertimeReview}
                      onView={viewOvertimeRecord}
                    />
                  ),
                )}
              </div>
            ) : (
              <Empty className="py-16">
                <EmptyHeader>
                  <EmptyMedia variant="icon">
                    <Inbox aria-hidden="true" />
                  </EmptyMedia>
                  <EmptyTitle>没有符合条件的申请</EmptyTitle>
                  <EmptyDescription>
                    切换申请范围或类型查看历史记录；新的申请会出现在待审批队列。
                  </EmptyDescription>
                </EmptyHeader>
              </Empty>
            )}
          </section>

          {view === "pending" && pendingCount > 0 && (
            <p className="mt-3 flex items-start gap-1.5 text-[12px] leading-5 text-muted-foreground">
              <TriangleAlert className="mt-0.5 size-3.5 shrink-0" aria-hidden="true" />
              待审申请批准前不改变日结果与月报；待审请假期间，该日暂不可打卡；待审与待核实加班不计入月报与导出。
            </p>
          )}
        </>
      )}

      <ReviewDialog
        request={reviewing}
        open={reviewing !== null}
        onOpenChange={(open) => {
          if (!open) setReviewing(null)
        }}
        onReviewed={handleReviewed}
      />
      <OvertimeReviewDialog
        record={reviewingOvertime}
        open={reviewingOvertime !== null}
        onOpenChange={(open) => {
          if (!open) setReviewingOvertime(null)
        }}
        onReviewed={handleReviewed}
      />
      <RequestDetailSheet
        open={viewing !== null}
        onOpenChange={(open) => {
          if (!open) setViewing(null)
        }}
        request={viewing}
        onChanged={handleReviewed}
      />
      <OvertimeDetailSheet
        open={viewingOvertime !== null}
        onOpenChange={(open) => {
          if (!open) setViewingOvertime(null)
        }}
        record={viewingOvertime}
        onChanged={handleReviewed}
      />
    </>
  )
}
