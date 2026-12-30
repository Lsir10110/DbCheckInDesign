import { CalendarDays, Clock3, Info, Undo2 } from "lucide-react"
import { useRef, useState, type ReactNode } from "react"
import { toast } from "sonner"
import { FormError, LoadingBlock } from "@/components/query-state"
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
import {
  cancelOvertimeRequest,
  toApiError,
  type ApiError,
} from "@/lib/api"
import { formatDateWithWeekday, formatTime, formatTimestamp } from "@/lib/date"
import { useSession } from "@/lib/session"
import {
  OVERTIME_KIND_META,
  OVERTIME_STATUS_META,
  OVERTIME_VERIFICATION_META,
} from "@/lib/status"
import type { OvertimeRecord } from "@/lib/types"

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

function SectionTitle({ children }: { children: ReactNode }) {
  return (
    <h3 className="text-[12px] font-medium leading-4 tracking-[0.02em] text-muted-foreground">
      {children}
    </h3>
  )
}

export function OvertimeDetailSheet({
  open,
  onOpenChange,
  record,
  onViewDay,
  onChanged,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  record: OvertimeRecord | null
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

  const statusMeta = record ? OVERTIME_STATUS_META[record.status] : null
  const verificationMeta = record?.verificationStatus
    ? OVERTIME_VERIFICATION_META[record.verificationStatus]
    : null
  const canCancel =
    !!record &&
    record.status === "PENDING" &&
    !isAdmin &&
    (!session?.employeeId ||
      !record.employeeId ||
      session.employeeId === record.employeeId)

  const kind = OVERTIME_KIND_META
  const KindIcon = kind.icon
  const processed = record ? record.status !== "PENDING" : false

  async function handleCancel() {
    if (!record || cancellingRef.current) return
    cancellingRef.current = true
    setCancelling(true)
    setCancelError(null)
    try {
      await cancelOvertimeRequest(record.id)
      toast.success(`加班申请 #${record.id} 已撤回`)
      onChangedRef.current?.()
      onOpenChange(false)
    } catch (error) {
      setCancelError(toApiError(error))
    } finally {
      cancellingRef.current = false
      setCancelling(false)
    }
  }

  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent
        side="right"
        className="w-full gap-0 overflow-y-auto p-0 sm:max-w-[500px]"
      >
        {!record ? (
          <div className="p-6">
            <LoadingBlock label="正在读取加班申请…" />
          </div>
        ) : (
          <>
            <SheetHeader className="border-b px-5 py-5 pr-12 sm:px-6">
              <div className="flex flex-wrap items-center gap-2">
                <SheetTitle className="text-[20px] font-semibold leading-7 tracking-[-0.025em]">
                  加班申请
                </SheetTitle>
                {statusMeta && (
                  <StatusPill meta={statusMeta} />
                )}
              </div>
              <SheetDescription className="mt-1 text-[12px] leading-5 text-muted-foreground">
                #{record.id} · {formatDateWithWeekday(record.workDate)} · {record.employeeName}
                {" · "}
                {record.departmentName} · {record.employeeNo}
              </SheetDescription>
            </SheetHeader>

            <div className="space-y-5 px-5 py-5 sm:px-6">
              <section aria-labelledby="overtime-content-title" className="space-y-2.5">
                <div id="overtime-content-title">
                  <SectionTitle>申请内容</SectionTitle>
                </div>
                <dl className="grid grid-cols-2 gap-x-4 gap-y-4 rounded-lg border bg-card px-4 py-4">
                  <MetaItem label="申请类型">
                    <span className="inline-flex items-center gap-1.5">
                      <KindIcon
                        className="size-3.5 text-muted-foreground"
                        aria-hidden="true"
                      />
                      {kind.label}
                    </span>
                  </MetaItem>
                  <MetaItem label="审批状态">
                    {statusMeta && (
                      <StatusPill meta={statusMeta} />
                    )}
                  </MetaItem>
                  <MetaItem label="加班日期">
                    {formatDateWithWeekday(record.workDate)}
                  </MetaItem>
                  <MetaItem label="申请时段">
                    {formatTime(record.startTime)} – {formatTime(record.endTime)}
                  </MetaItem>
                  <MetaItem label="提交时间">
                    {formatTimestamp(record.submittedAt)}
                  </MetaItem>
                  <div className="col-span-2 min-w-0">
                    <dt className="text-[12px] leading-4 text-muted-foreground">
                      申请事由
                    </dt>
                    <dd className="mt-1 whitespace-pre-wrap break-words rounded-lg bg-muted/35 px-3.5 py-3 text-[13px] leading-6">
                      {record.reason}
                    </dd>
                  </div>
                </dl>
              </section>

              {record.status === "APPROVED" && (
                <section
                  aria-labelledby="overtime-verify-title"
                  className="space-y-2.5"
                >
                  <div id="overtime-verify-title">
                    <SectionTitle>核定结果</SectionTitle>
                  </div>
                  <div className="rounded-lg border bg-card px-4 py-4">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="text-[13px] font-medium">
                        有效卡核定
                      </span>
                      {verificationMeta && (
                        <StatusPill meta={verificationMeta} />
                      )}
                    </div>
                    <dl className="mt-4 grid grid-cols-2 gap-x-4 gap-y-4">
                      <MetaItem label="有效上班卡">
                        <span className="tabular-nums">
                          {record.effectiveIn
                            ? formatTime(record.effectiveIn)
                            : "—（缺卡）"}
                        </span>
                      </MetaItem>
                      <MetaItem label="有效下班卡">
                        <span className="tabular-nums">
                          {record.effectiveOut
                            ? formatTime(record.effectiveOut)
                            : "—（缺卡）"}
                        </span>
                      </MetaItem>
                      <MetaItem label="核定加班时长">
                        {record.verificationStatus === "VERIFIED" &&
                        record.overtimeMinutes !== null &&
                        record.overtimeHours !== null ? (
                          <span className="tabular-nums">
                            {record.overtimeMinutes} 分钟 ·{" "}
                            {record.overtimeHours.toFixed(2)} 小时
                          </span>
                        ) : (
                          "—"
                        )}
                      </MetaItem>
                      <MetaItem label="批准时段">
                        <span className="tabular-nums">
                          {formatTime(record.startTime)} –{" "}
                          {formatTime(record.endTime)}
                        </span>
                      </MetaItem>
                    </dl>
                    <p className="mt-4 flex items-start gap-1.5 rounded-lg bg-muted/35 px-3 py-2.5 text-[12px] leading-5 text-muted-foreground">
                      <Info
                        className="mt-0.5 size-3.5 shrink-0"
                        aria-hidden="true"
                      />
                      <span>
                        {record.verificationStatus === "WAIT_VERIFY"
                          ? "有效上下班卡未同时具备，暂标记待核实，不计入月报与导出；补齐有效卡后按有效卡与批准时段的重合重新核定。"
                          : "加班时长按有效卡与批准时段的重合计算，不足一分钟向上取整；已核定且不晚于统计截止日的加班计入月报与导出。"}
                      </span>
                    </p>
                  </div>
                </section>
              )}

              {record.status === "PENDING" && (
                <p className="flex items-start gap-2 rounded-lg border border-status-abnormal/25 bg-status-abnormal-soft px-3.5 py-3 text-[12px] leading-5 text-status-abnormal">
                  <Clock3
                    className="mt-0.5 size-3.5 shrink-0"
                    aria-hidden="true"
                  />
                  <span>
                    等待管理员审批；待审加班不改变日状态，也不计入月报与导出。审批通过后仍需按有效卡核定。
                  </span>
                </p>
              )}

              {processed && (
                <section
                  aria-labelledby="overtime-handle-title"
                  className="space-y-2.5"
                >
                  <div id="overtime-handle-title">
                    <SectionTitle>处理结果</SectionTitle>
                  </div>
                  <dl className="grid grid-cols-2 gap-x-4 gap-y-4 rounded-lg border bg-card px-4 py-4">
                    <MetaItem label="处理状态">
                      {statusMeta && (
                        <StatusPill meta={statusMeta} />
                      )}
                    </MetaItem>
                    <MetaItem label="处理时间">
                      {record.handledAt
                        ? formatTimestamp(record.handledAt)
                        : "—"}
                    </MetaItem>
                    <MetaItem label="处理人">
                      {record.handlerName ?? "—"}
                    </MetaItem>
                    <div className="col-span-2 min-w-0">
                      <dt className="text-[12px] leading-4 text-muted-foreground">
                        审批意见
                      </dt>
                      <dd className="mt-1 whitespace-pre-wrap break-words rounded-lg bg-muted/35 px-3.5 py-3 text-[13px] leading-6">
                        {record.reviewComment || "未填写审批意见"}
                      </dd>
                    </div>
                  </dl>
                </section>
              )}

              {cancelError && <FormError error={cancelError} />}
              {canCancel && (
                <p className="flex items-start gap-2 rounded-lg bg-muted/35 px-3.5 py-3 text-[12px] leading-5 text-muted-foreground">
                  <Info
                    className="mt-0.5 size-3.5 shrink-0"
                    aria-hidden="true"
                  />
                  <span>仅待审批的加班申请可以撤回；撤回后不可恢复。</span>
                </p>
              )}
            </div>

            {(canCancel || onViewDay) && (
              <SheetFooter className="gap-2 border-t bg-muted/35 px-5 py-4 pb-[max(1rem,env(safe-area-inset-bottom))] sm:px-6">
                {canCancel && (
                  <Button
                    type="button"
                    variant="outline"
                    className="h-9 px-3 text-[12px]"
                    disabled={cancelling}
                    onClick={handleCancel}
                  >
                    <Undo2 className="size-3.5" aria-hidden="true" />
                    {cancelling ? "正在撤回…" : "撤回申请"}
                  </Button>
                )}
                {onViewDay && (
                  <Button
                    type="button"
                    variant="outline"
                    className="h-9 px-3 text-[12px]"
                    onClick={() => onViewDay(record.workDate)}
                  >
                    <CalendarDays className="size-3.5" aria-hidden="true" />
                    查看当日记录
                  </Button>
                )}
              </SheetFooter>
            )}
          </>
        )}
      </SheetContent>
    </Sheet>
  )
}
