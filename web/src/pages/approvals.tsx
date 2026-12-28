import { useEffect, useMemo, useRef, useState } from "react"
import {
  ArrowRight,
  CircleCheck,
  ClipboardCheck,
  Eye,
  Inbox,
  TriangleAlert,
} from "lucide-react"
import { toast } from "sonner"
import { MetricStrip } from "@/components/metric-strip"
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
  fetchRequests,
  reviewRequest,
  toApiError,
} from "@/lib/api"
import {
  formatDateWithWeekday,
  formatTime,
  formatTimestamp,
  serverToday,
} from "@/lib/date"
import { emitRequestsChanged, useQuery } from "@/lib/use-api"
import {
  DAY_STATUS_META,
  REQUEST_KIND_META,
  REQUEST_STATUS_META,
} from "@/lib/status"
import type { RequestRecord, RequestStatus } from "@/lib/types"

type View = "pending" | "processed" | "all"

function statusListForView(view: View): RequestStatus[] | undefined {
  if (view === "pending") return ["PENDING"]
  if (view === "processed") return ["APPROVED", "REJECTED", "CANCELLED"]
  return undefined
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

  return (
    <article className="grid grid-cols-[38px_minmax(0,1fr)] gap-3 px-4 py-4 sm:grid-cols-[38px_minmax(0,1fr)_auto] sm:items-start sm:gap-4 sm:px-5">
      <span
        className="mt-0.5 flex size-9 items-center justify-center rounded-full bg-[#f4f1ea] text-[12px] font-medium leading-none text-foreground/80"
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
          <span className="inline-flex h-5 items-center gap-1 rounded-md border bg-[#fbfaf7] px-1.5 text-[12px] font-medium leading-none text-foreground/75">
            <KindIcon className="size-3" aria-hidden="true" />
            {kindMeta.label}
          </span>
          <StatusPill meta={statusMeta} />
        </div>
        <div className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-[12px] leading-4 text-muted-foreground">
          <span className="font-medium text-foreground/75 tabular-nums">
            {formatDateWithWeekday(request.workDate)}
          </span>
          {request.kind === "LEAVE" ? (
            <span>整日 · 09:00–18:00</span>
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

/** 审批对话框：展示当前日详情与申请拟议时间，不伪造批准后的结果。 */
function DayChange({ request }: { request: RequestRecord }) {
  const dayQuery = useQuery(
    () => fetchAttendanceDay(request.workDate, request.employeeId),
    [request.id, request.workDate, request.employeeId],
  )
  const day = dayQuery.data
  const meta = day ? DAY_STATUS_META[day.day_status] : null
  const kindMeta = REQUEST_KIND_META[request.kind]

  return (
    <div className="rounded-xl border bg-[#fbfaf7] p-3.5">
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
              {kindMeta.label}
            </span>
          </div>
          <p className="mt-2 text-[12px] leading-5 text-foreground/70 tabular-nums">
            {request.kind === "LEAVE" ? "整日假 · 09:00–18:00" : `拟补卡时间 ${formatTime(request.proposedTime)}`}
          </p>
          <p className="mt-1.5 text-[12px] leading-5 text-muted-foreground">
            批准后由服务端按最新有效卡重新判定并计入月报；冲突时不会生效。
          </p>
        </div>
      </div>

      {request.kind === "LEAVE" && (
        <p className="mt-3 border-t border-dashed pt-3 text-[12px] leading-5 text-muted-foreground">
          整日假批准后该日按请假处理、不再要求打卡；尚未到来的日期不改变当前日结果，到该日也不计入应出勤天数。
        </p>
      )}
    </div>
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
            <span className="inline-flex h-5 items-center gap-1 rounded-md border bg-[#fbfaf7] px-1.5 text-[12px] font-medium leading-none text-foreground/75">
              <KindIcon className="size-3" aria-hidden="true" />
              {kindMeta.label}
            </span>
          )}
        </div>

        <dl className="grid grid-cols-2 gap-x-4 gap-y-3 rounded-xl border bg-card p-3.5">
          <div>
            <dt className="text-[12px] leading-4 text-muted-foreground">日期</dt>
            <dd className="mt-0.5 text-[12px] font-medium leading-5 tabular-nums text-foreground">
              {formatDateWithWeekday(request.workDate)}
            </dd>
          </div>
          <div>
            <dt className="text-[12px] leading-4 text-muted-foreground">
              {request.kind === "LEAVE" ? "请假范围" : "补卡时间"}
            </dt>
            <dd className="mt-0.5 text-[12px] font-medium leading-5 tabular-nums text-foreground">
              {request.kind === "LEAVE"
                ? "整日 · 09:00–18:00"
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

        <FieldGroup>
          <Field>
            <FieldLabel htmlFor={`review-comment-${request.id}`}>
              审批意见
              <span className="ml-1 text-[12px] font-normal text-muted-foreground">
                驳回时必填，通过时可选
              </span>
            </FieldLabel>
            <Textarea
              id={`review-comment-${request.id}`}
              value={comment}
              onChange={(event) => {
                setComment(event.target.value)
                if (error) setError(null)
              }}
              placeholder="填写审批意见或驳回原因…"
              aria-describedby={`review-comment-${request.id}-hint`}
              className="min-h-20 bg-card"
              maxLength={300}
              disabled={submitting}
            />
            <p
              id={`review-comment-${request.id}-hint`}
              className="text-[12px] leading-4 text-muted-foreground"
            >
              点击“驳回”前需要先填写意见；通过时不强制填写。
            </p>
          </Field>
        </FieldGroup>

        {error && <FormError error={error} />}

        <DialogFooter className="-mx-4 -mb-4 flex-col-reverse gap-2 rounded-b-xl border-t bg-[#fbfaf7] px-4 py-3 sm:flex-row sm:justify-between">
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

export function ApprovalsPage() {
  const [view, setView] = useState<View>("pending")
  const [reviewing, setReviewing] = useState<RequestRecord | null>(null)
  const [viewing, setViewing] = useState<RequestRecord | null>(null)

  const requestsQuery = useQuery(() => fetchRequests({ page: 1, size: 100 }), [])
  const allRequests = useMemo(() => requestsQuery.data?.items ?? [], [requestsQuery.data])
  const totalCount = requestsQuery.data?.total ?? allRequests.length
  const today = serverToday(requestsQuery.asOf)

  const pendingCount = allRequests.filter((request) => request.status === "PENDING").length
  const approvedCount = allRequests.filter((request) => request.status === "APPROVED").length
  const rejectedCount = allRequests.filter((request) => request.status === "REJECTED").length
  const submittedToday = allRequests.filter((request) =>
    request.submittedAt.startsWith(today),
  ).length

  const statusList = statusListForView(view)
  const visible = statusList
    ? allRequests.filter((request) => statusList.includes(request.status))
    : allRequests

  function openReview(request: RequestRecord) {
    setReviewing(request)
    setViewing(null)
  }

  function handleReviewed() {
    requestsQuery.reload()
  }

  return (
    <>
      <PageHeader
        title="审批队列"
        description="逐条处理整日假与补卡申请。批准后计入出勤与月报；驳回必须填写意见，原始打卡记录保持不变。"
        actions={
          <span className="inline-flex h-8 items-center gap-1.5 rounded-lg border bg-card px-2.5 text-[12px] font-medium text-muted-foreground">
            <ClipboardCheck className="size-3.5 text-foreground/70" aria-hidden="true" />
            待审批 <span className="tabular-nums text-foreground">{pendingCount}</span>
          </span>
        }
      />

      {requestsQuery.error && allRequests.length > 0 && (
        <InlineError error={requestsQuery.error} onRetry={requestsQuery.reload} className="mb-4" />
      )}

      {requestsQuery.loading && allRequests.length === 0 ? (
        <LoadingBlock label="正在读取审批队列…" className="min-h-[260px]" />
      ) : requestsQuery.error && allRequests.length === 0 ? (
        <QueryErrorBlock
          error={requestsQuery.error}
          onRetry={requestsQuery.reload}
          title="审批队列读取失败"
        />
      ) : (
        <>
          <MetricStrip
            items={[
              {
                label: "队列中待审批",
                value: `${pendingCount} 条`,
                hint: "整日假与补卡申请",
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
                hint: "已生效申请",
                tone: "normal",
              },
              {
                label: "累计驳回",
                value: `${rejectedCount} 条`,
                hint: "未改写原始卡",
              },
            ]}
          />

          <div className="mt-5 flex flex-wrap items-center justify-between gap-3">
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
                  {allRequests.length - pendingCount}
                </span>
              </ToggleGroupItem>
              <ToggleGroupItem value="all" className="h-8 px-3 text-[12px]">
                全部
                <span className="ml-1 text-[12px] tabular-nums text-muted-foreground">
                  {allRequests.length}
                </span>
              </ToggleGroupItem>
            </ToggleGroup>
            <p className="text-[12px] leading-4 text-muted-foreground">
              按提交时间倒序
              {totalCount > allRequests.length
                ? ` · 仅显示最新 ${allRequests.length} 条（共 ${totalCount} 条）`
                : ""}
            </p>
          </div>

          <section className="mt-3 overflow-hidden rounded-2xl border bg-card">
            {visible.length > 0 ? (
              <div className="divide-y">
                {visible.map((request) => (
                  <RequestRow
                    key={request.id}
                    request={request}
                    onReview={openReview}
                    onView={(nextRequest) => {
                      setViewing(nextRequest)
                      setReviewing(null)
                    }}
                  />
                ))}
              </div>
            ) : (
              <Empty className="py-16">
                <EmptyHeader>
                  <EmptyMedia variant="icon">
                    <Inbox aria-hidden="true" />
                  </EmptyMedia>
                  <EmptyTitle>这里暂时没有申请</EmptyTitle>
                  <EmptyDescription>
                    切换申请范围查看历史记录；新的申请会出现在待审批队列。
                  </EmptyDescription>
                </EmptyHeader>
              </Empty>
            )}
          </section>

          {pendingCount > 0 && view === "pending" && (
            <p className="mt-3 flex items-start gap-1.5 text-[12px] leading-5 text-muted-foreground">
              <TriangleAlert className="mt-0.5 size-3.5 shrink-0" aria-hidden="true" />
              待审申请批准前不改变日结果与月报；待审整日假期间，该日暂不可打卡。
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
      <RequestDetailSheet
        open={viewing !== null}
        onOpenChange={(open) => {
          if (!open) setViewing(null)
        }}
        request={viewing}
        onChanged={handleReviewed}
      />
    </>
  )
}
