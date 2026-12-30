import { CalendarDays, Info, Undo2 } from "lucide-react"
import { useRef, useState, type ReactNode } from "react"
import { toast } from "sonner"
import { LoadingBlock } from "@/components/query-state"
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
import { cancelRequest, describeError, fetchAttendanceDay, toApiError, type ApiError } from "@/lib/api"
import {
  formatDate,
  formatDateRange,
  formatDateWithWeekday,
  formatTime,
  formatTimestamp,
} from "@/lib/date"
import { useSession } from "@/lib/session"
import {
  DAY_STATUS_META,
  leaveTypeLabel,
  REQUEST_KIND_META,
  REQUEST_STATUS_META,
} from "@/lib/status"
import type { RequestRecord } from "@/lib/types"
import { useQuery } from "@/lib/use-api"

function MetaItem({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="min-w-0">
      <dt className="text-[12px] leading-4 text-muted-foreground">{label}</dt>
      <dd className="mt-1 text-[13px] font-medium leading-5 text-foreground">
        {children}
      </dd>
    </div>
  )
}

export function RequestDetailSheet({
  open,
  onOpenChange,
  request,
  onViewDay,
  onChanged,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  request: RequestRecord | null
  onViewDay?: (workDate: string) => void
  onChanged?: () => void
}) {
  const { session } = useSession()
  const isAdmin = session?.role === "ADMIN"
  const [cancelling, setCancelling] = useState(false)
  const [cancelError, setCancelError] = useState<ApiError | null>(null)
  const cancellingRef = useRef(false)
  const onChangedRef = useRef(onChanged)
  onChangedRef.current = onChanged

  const dayQuery = useQuery(
    () =>
      fetchAttendanceDay(
        request?.workDate ?? "",
        isAdmin ? request?.employeeId : undefined,
      ),
    [open, request?.id, request?.workDate, request?.employeeId, isAdmin],
    open && !!request,
  )
  const dayResult = open && request ? dayQuery.data : null

  const statusMeta = request ? REQUEST_STATUS_META[request.status] : null
  const kindMeta = request ? REQUEST_KIND_META[request.kind] : null
  const dayMeta = dayResult ? DAY_STATUS_META[dayResult.day_status] : null
  const multiDay = !!request && request.days > 1
  const leaveTitle =
    request?.kind === "LEAVE"
      ? `请假 · ${leaveTypeLabel(request.leaveType)}`
      : null
  const daySectionTitle = multiDay ? "首个计入工作日判定" : "当日当前判定"
  const canCancel =
    !!request &&
    request.status === "PENDING" &&
    !isAdmin &&
    (!session?.employeeId || !request.employeeId || session.employeeId === request.employeeId)

  async function handleCancel() {
    if (!request || cancellingRef.current) return
    cancellingRef.current = true
    setCancelling(true)
    setCancelError(null)
    try {
      await cancelRequest(request.id)
      toast.success(`申请 #${request.id} 已撤回`)
      onOpenChange(false)
      onChangedRef.current?.()
    } catch (reason: unknown) {
      setCancelError(toApiError(reason))
    } finally {
      cancellingRef.current = false
      setCancelling(false)
    }
  }

  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      {request && statusMeta && kindMeta && (
        <SheetContent side="right" className="w-full gap-0 p-0 sm:max-w-[460px]">
          <SheetHeader className="gap-2 border-b px-5 py-5 pr-12 sm:px-6">
            <div className="flex flex-wrap items-center gap-x-2.5 gap-y-2">
              <SheetTitle className="text-[20px] font-semibold leading-tight tracking-[-0.025em]">
                {leaveTitle ?? kindMeta.label}
              </SheetTitle>
              <StatusPill meta={statusMeta} />
            </div>
            <SheetDescription className="text-[13px] leading-5">
              {formatDateRange(request.workDate, request.endDate)}
              {multiDay ? ` · 共 ${request.days} 个工作日` : ""}
              <span className="mx-1.5 text-border">/</span>
              {request.employeeName} · {request.departmentName} · {request.employeeNo}
            </SheetDescription>
          </SheetHeader>

          <div className="min-h-0 flex-1 space-y-6 overflow-y-auto px-5 py-5 sm:px-6">
            <section className="space-y-3">
              <h3 className="text-[12px] font-semibold tracking-[0.01em] text-foreground/80">
                申请内容
              </h3>
              <div className="rounded-lg border bg-card px-4 py-4">
                <dl className="grid grid-cols-2 gap-x-4 gap-y-4">
                  <MetaItem label="申请类型">
                    <span className="inline-flex items-center gap-1.5">
                      <kindMeta.icon className="size-3.5 text-muted-foreground" aria-hidden="true" />
                      {leaveTitle ?? kindMeta.label}
                    </span>
                  </MetaItem>
                  <MetaItem label="申请日期">
                    <span className="tabular-nums">
                      {request.days > 1
                        ? formatDateRange(request.workDate, request.endDate)
                        : formatDateWithWeekday(request.workDate)}
                    </span>
                  </MetaItem>
                  {multiDay && (
                    <MetaItem label="计入工作日">
                      <span className="tabular-nums">共 {request.days} 个工作日</span>
                    </MetaItem>
                  )}
                  {request.proposedTime && (
                    <MetaItem label="补卡时间">
                      <span className="tabular-nums">{formatTime(request.proposedTime)}</span>
                    </MetaItem>
                  )}
                  <MetaItem label="提交时间">
                    <span className="tabular-nums">{formatTimestamp(request.submittedAt)}</span>
                  </MetaItem>
                </dl>
                {multiDay && request.workDates.length > 0 && (
                  <div className="mt-4 border-t pt-3">
                    <p className="text-[12px] leading-4 text-muted-foreground">
                      计入工作日（已跳过休息日）
                    </p>
                    <ul className="mt-2 flex flex-wrap gap-1.5" aria-label="计入工作日">
                      {request.workDates.map((date) => (
                        <li
                          key={date}
                          className="rounded-md border bg-[#fbfaf7] px-1.5 py-0.5 text-[12px] leading-5 tabular-nums text-foreground/80"
                        >
                          {formatDate(date)}
                        </li>
                      ))}
                    </ul>
                  </div>
                )}
                <div className="mt-4 border-t pt-3">
                  <p className="text-[12px] leading-4 text-muted-foreground">申请原因</p>
                  <p className="mt-1.5 whitespace-pre-wrap break-words text-[13px] leading-6 text-foreground/85">
                    {request.reason}
                  </p>
                </div>
              </div>
            </section>

            {(request.status === "APPROVED" ||
              request.status === "REJECTED" ||
              request.status === "CANCELLED") && (
              <section className="space-y-3">
                <h3 className="text-[12px] font-semibold tracking-[0.01em] text-foreground/80">
                  处理结果
                </h3>
                <div className="rounded-lg border bg-card px-4 py-3.5">
                  <p className="text-[13px] font-medium leading-5">
                    {request.status === "APPROVED"
                      ? "申请已通过"
                      : request.status === "REJECTED"
                        ? "申请已被驳回"
                        : "申请已撤回"}
                  </p>
                  {(request.handlerName || request.handledAt) && (
                    <p className="mt-1 text-[12px] leading-4 text-muted-foreground tabular-nums">
                      {request.handlerName ? `处理人：${request.handlerName}` : "处理人未记录"}
                      {request.handledAt
                        ? ` · ${formatTimestamp(request.handledAt)}`
                        : ""}
                    </p>
                  )}
                  {request.reviewComment && (
                    <p className="mt-2.5 rounded-md bg-muted/40 px-3 py-2 text-[12px] leading-5 text-foreground/80">
                      审批意见：{request.reviewComment}
                    </p>
                  )}
                </div>
              </section>
            )}

            {request.status === "PENDING" && (
              <div className="flex gap-2 rounded-lg border border-status-abnormal/25 bg-status-abnormal-soft px-3 py-2.5 text-[12px] leading-5 text-status-abnormal">
                <Info className="mt-0.5 size-3.5 shrink-0" aria-hidden="true" />
                <p>
                  {multiDay
                    ? "整组请假仍在等待审批。批准前不会改变这些日期的判定与月度报表。"
                    : "申请仍在等待审批。批准前不会改变当日判定与月度报表。"}
                </p>
              </div>
            )}

            <section className="space-y-3">
              <h3 className="text-[12px] font-semibold tracking-[0.01em] text-foreground/80">
                {daySectionTitle}
              </h3>
              <div className="rounded-lg border bg-card px-4 py-3.5">
                {dayQuery.loading && !dayResult && <LoadingBlock label="正在读取当日判定…" className="min-h-[84px] py-5" />}
                {dayQuery.error && !dayResult && (
                  <p role="alert" className="text-[12px] leading-5 text-status-absent">
                    {describeError(dayQuery.error)}
                  </p>
                )}
                {dayResult && dayMeta && (
                  <>
                    <div className="flex flex-wrap items-center gap-2.5">
                      <StatusPill meta={dayMeta} />
                      <span className="text-[12px] leading-5 text-muted-foreground">
                        {dayResult.reasons[0] ?? ""}
                      </span>
                    </div>
                    <p className="mt-2.5 text-[12px] leading-5 text-muted-foreground">
                      {multiDay
                        ? "多日假整组生效；这里显示首个计入工作日的当前判定，获批后系统会重新计算整组日期。"
                        : "以上是当前数据下的判定；待审申请获批后，系统会重新计算结果。"}
                    </p>
                  </>
                )}
              </div>
            </section>

            {cancelError && (
              <p role="alert" className="rounded-lg border border-status-absent/30 bg-status-absent-soft px-3 py-2 text-[12px] leading-5 text-status-absent">
                {describeError(cancelError)}
              </p>
            )}
          </div>

          {(canCancel || onViewDay) && (
            <SheetFooter className="gap-2 border-t bg-[#fbfaf7] px-5 py-4 pb-[max(1rem,env(safe-area-inset-bottom))] sm:px-6">
              <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
                {canCancel && (
                  <Button
                    type="button"
                    variant="outline"
                    className="h-10 sm:h-9"
                    disabled={cancelling}
                    onClick={() => void handleCancel()}
                  >
                    <Undo2 className="size-3.5" aria-hidden="true" />
                    {cancelling ? "正在撤回…" : "撤回申请"}
                  </Button>
                )}
                {onViewDay && (
                  <Button
                    type="button"
                    className="h-10 sm:h-9"
                    onClick={() => {
                      const workDate = request.workDate
                      onOpenChange(false)
                      onViewDay(workDate)
                    }}
                  >
                    <CalendarDays className="size-3.5" aria-hidden="true" />
                    查看当日记录
                  </Button>
                )}
              </div>
              {canCancel && (
                <p className="text-[12px] leading-4 text-muted-foreground">
                  {multiDay
                    ? "撤回后整组申请不再等待审批，也不会改变这些日期的结果。"
                    : "撤回后该申请不再等待审批，也不会改变当日结果。"}
                </p>
              )}
            </SheetFooter>
          )}
        </SheetContent>
      )}
    </Sheet>
  )
}
