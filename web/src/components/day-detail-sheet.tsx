import {
  CalendarClock,
  Info,
  LogIn,
  LogOut,
  Undo2,
} from "lucide-react"
import type { ReactNode } from "react"
import { LoadingBlock, QueryErrorBlock } from "@/components/query-state"
import { Button } from "@/components/ui/button"
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetFooter,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet"
import { StatusPill } from "@/components/status-pill"
import { describeError, fetchAttendanceDay, fetchOvertimeRequests } from "@/lib/api"
import type { RequestPrefill } from "@/components/request-dialog"
import {
  formatDateRange,
  formatDateWithWeekday,
  formatTime,
  formatTimestamp,
  SHIFT_END,
  SHIFT_START,
} from "@/lib/date"
import { useSession } from "@/lib/session"
import {
  DAY_ACTION_META,
  DAY_STATUS_META,
  leaveTypeLabel,
  OVERTIME_KIND_META,
  OVERTIME_STATUS_META,
  OVERTIME_VERIFICATION_META,
  REQUEST_KIND_META,
  REQUEST_STATUS_META,
} from "@/lib/status"
import type {
  CardSource,
  DayAction,
  DayResult,
  Employee,
  OvertimeRecord,
  RequestKind,
  RequestRecord,
} from "@/lib/types"
import { useQuery } from "@/lib/use-api"

function effectiveStateFor(
  dayStatus: string,
  effective: string | null,
): "present" | "not-required" | "unpunched" | "missing" {
  if (effective) return "present"
  if (["LEAVE", "REST", "FUTURE", "OUTSIDE"].includes(dayStatus)) return "not-required"
  if (dayStatus === "TODAY") return "unpunched"
  return "missing"
}

function CardComparisonRow({
  label,
  icon: Icon,
  raw,
  effective,
  source,
  requestId,
  dayStatus,
}: {
  label: string
  icon: typeof LogIn
  raw: string | null
  effective: string | null
  source: CardSource | null
  requestId: string | null
  dayStatus: string
}) {
  const effectiveState = effectiveStateFor(dayStatus, effective)
  return (
    <div className="grid grid-cols-[54px_minmax(0,1fr)_minmax(0,1.25fr)] items-start gap-2 px-3 py-3 text-[13px] even:border-t even:border-border/70">
      <span className="flex items-center gap-1.5 pt-0.5 text-[12px] text-muted-foreground">
        <Icon className="size-3.5" aria-hidden="true" />
        {label}
      </span>
      <span className="min-w-0 pt-0.5 font-medium tabular-nums text-foreground/90">
        {raw ?? <span className="font-normal text-muted-foreground">—</span>}
      </span>
      <span className="flex min-w-0 flex-col gap-1">
        {effectiveState === "present" && (
          <>
            <span className="font-medium tabular-nums text-foreground">{effective}</span>
            {source && (
              <span className="w-fit rounded border bg-muted/45 px-1.5 py-0.5 text-[12px] leading-4 text-muted-foreground">
                {source === "FIX"
                  ? `批准补卡${requestId ? ` #${requestId}` : ""}`
                  : "原始卡"}
              </span>
            )}
          </>
        )}
        {effectiveState === "missing" && (
          <span className="font-medium text-status-missing">缺失</span>
        )}
        {effectiveState === "unpunched" && (
          <span className="text-status-abnormal">尚未打卡</span>
        )}
        {effectiveState === "not-required" && (
          <span className="text-muted-foreground">无需打卡</span>
        )}
      </span>
    </div>
  )
}

function SheetSection({
  title,
  children,
}: {
  title: string
  children: ReactNode
}) {
  return (
    <section className="space-y-3">
      <h3 className="text-[12px] font-semibold tracking-[0.01em] text-foreground/80">
        {title}
      </h3>
      {children}
    </section>
  )
}

export function DayDetailSheet({
  open,
  onOpenChange,
  employeeId,
  employee,
  workDate,
  canAct = false,
  onPunch,
  onApply,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  /** 管理员查看任意职工时必须传；职工本人查看时忽略。 */
  employeeId?: string
  employee?: Employee | null
  workDate: string | null
  canAct?: boolean
  onPunch?: (direction: "IN" | "OUT") => void
  onApply?: (prefill: RequestPrefill) => void
}) {
  const { session } = useSession()
  const isAdmin = session?.role === "ADMIN"
  const query = useQuery(
    () => fetchAttendanceDay(workDate ?? "", isAdmin ? employeeId : undefined),
    [open, workDate, employeeId, isAdmin],
    open && !!workDate,
  )
  const overtimeQuery = useQuery(
    () =>
      fetchOvertimeRequests({
        month: workDate ? workDate.slice(0, 7) : "",
        employeeId: isAdmin ? employeeId : undefined,
        page: 1,
        size: 100,
      }),
    [open, workDate, employeeId, isAdmin],
    open && !!workDate && (!isAdmin || !!employeeId),
  )
  const result: DayResult | null = open && workDate ? query.data : null
  const meta = result ? DAY_STATUS_META[result.day_status] : null
  const approvedOvertimes: OvertimeRecord[] =
    open && workDate
      ? (overtimeQuery.data?.items ?? []).filter(
          (record) => record.workDate === workDate && record.status === "APPROVED",
        )
      : []
  const pendingRequests = result?.requests.filter((request) => request.status === "PENDING") ?? []
  const timeline = result
    ? result.requests.slice().sort((a, b) => b.submittedAt.localeCompare(a.submittedAt))
    : []
  const actions: DayAction[] =
    canAct && result
      ? result.allowed_actions.filter(
          (action) =>
            action === "PUNCH_IN" ||
            action === "PUNCH_OUT" ||
            action === "APPLY_LEAVE" ||
            action === "APPLY_FIX_IN" ||
            action === "APPLY_FIX_OUT",
        )
      : []

  const employeeName = employee?.name ?? session?.name ?? session?.username ?? ""
  const employeeNo = employee?.employeeNo ?? session?.employeeNo ?? ""
  const departmentName = employee?.departmentName ?? session?.departmentName ?? ""

  function handleAction(action: DayAction) {
    if (!workDate) return
    if (action === "PUNCH_IN" || action === "PUNCH_OUT") {
      onPunch?.(action === "PUNCH_IN" ? "IN" : "OUT")
      return
    }
    if (action === "APPLY_LEAVE") {
      onApply?.({ workDate, kind: "LEAVE" })
      return
    }
    const kind: RequestKind = action === "APPLY_FIX_IN" ? "FIX_IN" : "FIX_OUT"
    onApply?.({
      workDate,
      kind,
      proposedTime: kind === "FIX_IN" ? formatTime(SHIFT_START) : formatTime(SHIFT_END),
    })
  }

  function requestTitle(request: RequestRecord): string {
    if (request.kind === "LEAVE") {
      return `请假 · ${leaveTypeLabel(request.leaveType)}`
    }
    return `${REQUEST_KIND_META[request.kind].label}${request.proposedTime ? ` · ${formatTime(request.proposedTime)}` : ""}`
  }

  function pendingLabel(request: RequestRecord): string {
    if (request.kind === "LEAVE") {
      return `请假（${leaveTypeLabel(request.leaveType)}）`
    }
    return REQUEST_KIND_META[request.kind].label
  }

  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent side="right" className="w-full gap-0 p-0 sm:max-w-[500px]">
        {workDate && (
          <>
            <SheetHeader className="gap-2 border-b px-5 py-5 pr-12 sm:px-6">
              <div className="flex flex-wrap items-center gap-x-2.5 gap-y-2">
                <SheetTitle className="text-[20px] font-semibold leading-tight tracking-[-0.025em]">
                  {formatDateWithWeekday(workDate)}
                </SheetTitle>
                {meta && <StatusPill meta={meta} />}
                {result?.day_status === "LEAVE" && result.leave_type && (
                  <span className="inline-flex h-5 items-center rounded-md border bg-[#fbfaf7] px-1.5 text-[12px] font-medium leading-none text-foreground/80">
                    {leaveTypeLabel(result.leave_type)}
                  </span>
                )}
              </div>
              <SheetDescription className="text-[13px] leading-5">
                {employeeName}
                {departmentName ? ` · ${departmentName}` : ""}
                {employeeNo ? ` · ${employeeNo}` : ""}
                <span className="mx-1.5 text-border">/</span>
                {result?.day_status === "REST"
                  ? "休息日"
                  : `工作日 · 固定班次 ${formatTime(SHIFT_START)}–${formatTime(SHIFT_END)}`}
              </SheetDescription>
            </SheetHeader>

            <div className="min-h-0 flex-1 overflow-y-auto px-5 py-5 sm:px-6">
              {query.loading && !result && <LoadingBlock label="正在读取当日记录…" />}
              {query.error && !result && (
                <QueryErrorBlock error={query.error} onRetry={query.reload} title="当日记录读取失败" />
              )}
              {query.error && result && (
                <QueryErrorBlock
                  error={query.error}
                  onRetry={query.reload}
                  title="刷新失败"
                  className="mb-5"
                />
              )}
              {result && (
                <div className="space-y-6">
                  <SheetSection title="原始卡与有效卡">
                    <div className="overflow-hidden rounded-lg border bg-card">
                      <div className="grid grid-cols-[54px_minmax(0,1fr)_minmax(0,1.25fr)] gap-2 border-b bg-muted/40 px-3 py-2 text-[12px] font-medium text-muted-foreground">
                        <span>卡项</span>
                        <span>原始卡</span>
                        <span>有效卡</span>
                      </div>
                      <CardComparisonRow
                        label="上班卡"
                        icon={LogIn}
                        raw={result.raw_in}
                        effective={result.effective_in}
                        source={result.in_source}
                        requestId={result.in_request_id}
                        dayStatus={result.day_status}
                      />
                      <CardComparisonRow
                        label="下班卡"
                        icon={LogOut}
                        raw={result.raw_out}
                        effective={result.effective_out}
                        source={result.out_source}
                        requestId={result.out_request_id}
                        dayStatus={result.day_status}
                      />
                    </div>

                    {pendingRequests.length > 0 && (
                      <div className="flex gap-2 rounded-lg border border-status-abnormal/25 bg-status-abnormal-soft px-3 py-2.5 text-[12px] leading-5 text-status-abnormal">
                        <Info className="mt-0.5 size-3.5 shrink-0" aria-hidden="true" />
                        <p>
                          {pendingRequests.map(pendingLabel).join("、")}
                          仍在等待审批，批准前不会改变当日结果。
                        </p>
                      </div>
                    )}
                  </SheetSection>

                  <SheetSection title="判定依据">
                    <ul className="space-y-2 text-[13px] leading-5 text-foreground/85">
                      {result.reasons.map((reason, index) => (
                        <li key={`${reason}-${index}`} className="flex gap-2.5">
                          <span
                            className="mt-[7px] size-1 shrink-0 rounded-full bg-muted-foreground/45"
                            aria-hidden="true"
                          />
                          <span>{reason}</span>
                        </li>
                      ))}
                    </ul>
                  </SheetSection>

                  <SheetSection title="已批准加班">
                    {overtimeQuery.error && (
                      <div
                        role="alert"
                        className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-status-abnormal/30 bg-status-abnormal-soft px-3 py-2 text-[12px] leading-5 text-status-abnormal"
                      >
                        <span className="min-w-0 break-words">
                          {describeError(overtimeQuery.error)}
                          {approvedOvertimes.length > 0
                            ? "（当前显示的是上一次成功结果）"
                            : ""}
                        </span>
                        <button
                          type="button"
                          onClick={overtimeQuery.reload}
                          className="shrink-0 rounded-md border border-current/30 bg-card px-2 py-0.5 text-[12px] font-medium text-status-abnormal hover:bg-white"
                        >
                          重试
                        </button>
                      </div>
                    )}
                    {overtimeQuery.loading && approvedOvertimes.length === 0 ? (
                      <p className="rounded-lg border border-dashed bg-muted/20 px-4 py-3 text-center text-[12px] text-muted-foreground">
                        正在读取当日加班记录…
                      </p>
                    ) : approvedOvertimes.length === 0 ? (
                      !overtimeQuery.error && (
                        <p className="rounded-lg border border-dashed bg-muted/20 px-4 py-3 text-center text-[12px] text-muted-foreground">
                          当日暂无已批准加班。
                        </p>
                      )
                    ) : (
                      <div className="space-y-3">
                        {approvedOvertimes.map((record) => {
                          const Icon = OVERTIME_KIND_META.icon
                          const verifyMeta = record.verificationStatus
                            ? OVERTIME_VERIFICATION_META[record.verificationStatus]
                            : null
                          return (
                            <article
                              key={record.id}
                              className="rounded-lg border bg-card px-3.5 py-3.5"
                            >
                              <div className="flex items-start justify-between gap-3">
                                <div className="flex min-w-0 items-center gap-2.5">
                                  <span className="flex size-8 shrink-0 items-center justify-center rounded-lg border bg-muted/35 text-muted-foreground">
                                    <Icon
                                      className="size-3.5"
                                      aria-hidden="true"
                                    />
                                  </span>
                                  <div className="min-w-0">
                                    <p className="text-[13px] font-medium leading-5 tabular-nums">
                                      加班 · {formatTime(record.startTime)}–
                                      {formatTime(record.endTime)}
                                    </p>
                                    <p className="text-[12px] leading-4 text-muted-foreground tabular-nums">
                                      #{record.id} · 提交于{" "}
                                      {formatTimestamp(record.submittedAt)}
                                    </p>
                                  </div>
                                </div>
                                <div className="flex shrink-0 flex-col items-end gap-1">
                                  <StatusPill
                                    meta={OVERTIME_STATUS_META[record.status]}
                                  />
                                  {verifyMeta && (
                                    <StatusPill meta={verifyMeta} />
                                  )}
                                </div>
                              </div>
                              <p className="mt-3 rounded-md bg-muted/35 px-3 py-2 text-[12px] leading-5 text-foreground/80">
                                {record.reason}
                              </p>
                              <p className="mt-2.5 text-[12px] leading-5 text-muted-foreground">
                                {record.verificationStatus === "VERIFIED" &&
                                record.overtimeMinutes !== null &&
                                record.overtimeHours !== null
                                  ? `有效卡 ${record.effectiveIn ? formatTime(record.effectiveIn) : "—"}–${record.effectiveOut ? formatTime(record.effectiveOut) : "—"}，核定 ${record.overtimeMinutes} 分钟（${record.overtimeHours.toFixed(2)} 小时），计入月报。`
                                  : record.verificationStatus === "WAIT_VERIFY"
                                    ? "有效上下班卡未齐全，标记待核实，暂不计入月报与导出。"
                                    : "待核定。"}
                              </p>
                              {record.reviewComment && (
                                <p className="mt-2 text-[12px] leading-5 text-muted-foreground">
                                  审批意见：{record.reviewComment}
                                </p>
                              )}
                            </article>
                          )
                        })}
                      </div>
                    )}
                  </SheetSection>

                  <SheetSection title="申请时间线">
                    {timeline.length === 0 ? (
                      <p className="rounded-lg border border-dashed bg-muted/20 px-4 py-5 text-center text-[12px] text-muted-foreground">
                        当日暂无申请记录
                      </p>
                    ) : (
                      <div className="space-y-3">
                        {timeline.map((request) => {
                          const kindMeta = REQUEST_KIND_META[request.kind]
                          const KindIcon = kindMeta.icon
                          const statusMeta = REQUEST_STATUS_META[request.status]
                          return (
                            <article
                              key={request.id}
                              className="rounded-lg border bg-card px-3.5 py-3.5"
                            >
                              <div className="flex items-start justify-between gap-3">
                                <div className="flex min-w-0 items-center gap-2.5">
                                  <span className="flex size-8 shrink-0 items-center justify-center rounded-lg border bg-muted/35 text-muted-foreground">
                                    <KindIcon className="size-3.5" aria-hidden="true" />
                                  </span>
                                  <div className="min-w-0">
                                    <p className="text-[13px] font-medium leading-5">
                                      {requestTitle(request)}
                                    </p>
                                    <p className="text-[12px] leading-4 text-muted-foreground tabular-nums">
                                      #{request.id} · 提交于 {formatTimestamp(request.submittedAt)}
                                    </p>
                                    {request.days > 1 && (
                                      <p className="text-[12px] leading-4 text-muted-foreground tabular-nums">
                                        {formatDateRange(request.workDate, request.endDate)}{" "}
                                        · 共 {request.days} 个工作日
                                      </p>
                                    )}
                                  </div>
                                </div>
                                <StatusPill meta={statusMeta} />
                              </div>

                              <p className="mt-3 rounded-md bg-muted/35 px-3 py-2 text-[12px] leading-5 text-foreground/80">
                                {request.reason}
                              </p>

                              {request.status === "PENDING" && (
                                <p className="mt-2.5 flex items-center gap-1.5 text-[12px] leading-4 text-status-abnormal">
                                  <CalendarClock className="size-3.5" aria-hidden="true" />
                                  等待管理员处理
                                </p>
                              )}

                              {(request.status === "APPROVED" || request.status === "REJECTED") &&
                                request.reviewComment && (
                                  <p className="mt-2.5 text-[12px] leading-5 text-muted-foreground">
                                    审批意见：{request.reviewComment}
                                  </p>
                                )}

                              {request.handledAt && (
                                <p className="mt-2 text-[12px] leading-4 text-muted-foreground tabular-nums">
                                  {request.status === "APPROVED"
                                    ? "通过"
                                    : request.status === "REJECTED"
                                      ? "驳回"
                                      : "撤回"}
                                  于 {formatTimestamp(request.handledAt)}
                                  {request.handlerName ? ` · ${request.handlerName}` : ""}
                                </p>
                              )}

                              {request.status === "CANCELLED" && request.handlerName && (
                                <p className="mt-2 text-[12px] leading-4 text-muted-foreground">
                                  由 {request.handlerName} 撤回
                                  {request.handledAt
                                    ? ` · ${formatTimestamp(request.handledAt)}`
                                    : ""}
                                </p>
                              )}

                              {request.status === "REJECTED" && !request.reviewComment && (
                                <p className="mt-2.5 flex items-center gap-1.5 text-[12px] leading-4 text-muted-foreground">
                                  <Undo2 className="size-3.5" aria-hidden="true" />
                                  未填写审批意见
                                </p>
                              )}
                            </article>
                          )
                        })}
                      </div>
                    )}
                  </SheetSection>
                </div>
              )}
            </div>

            {canAct && result && (
              <SheetFooter className="gap-3 border-t bg-[#fbfaf7] px-5 py-4 pb-[max(1rem,env(safe-area-inset-bottom))] sm:px-6">
                {actions.length > 0 ? (
                  <>
                    <p className="text-[12px] leading-4 text-muted-foreground">
                      操作提交后以服务端重新判定的结果为准。
                    </p>
                    <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
                      {actions.map((action, index) => {
                        const actionMeta = DAY_ACTION_META[action]
                        const ActionIcon = actionMeta.icon
                        return (
                          <Button
                            key={action}
                            type="button"
                            variant={index === 0 ? "default" : "outline"}
                            className="h-10 w-full sm:h-9 sm:w-auto"
                            onClick={() => handleAction(action)}
                          >
                            <ActionIcon className="size-3.5" aria-hidden="true" />
                            {actionMeta.label}
                          </Button>
                        )
                      })}
                    </div>
                  </>
                ) : (
                  <p className="text-[12px] leading-5 text-muted-foreground">
                    当前日期没有可提交的操作。
                  </p>
                )}
              </SheetFooter>
            )}
          </>
        )}
      </SheetContent>
    </Sheet>
  )
}
