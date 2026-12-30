import { useMemo, useRef, useState } from "react"
import { Link } from "react-router-dom"
import {
  ChevronRight,
  Clock3,
  Inbox,
  Plus,
  Timer,
} from "lucide-react"
import { toast } from "sonner"
import { DayDetailSheet } from "@/components/day-detail-sheet"
import { MetricStrip } from "@/components/metric-strip"
import { OvertimeDetailSheet } from "@/components/overtime-detail-sheet"
import { OvertimeDialog } from "@/components/overtime-dialog"
import { PageHeader } from "@/components/page-header"
import { InlineError, LoadingBlock, QueryErrorBlock } from "@/components/query-state"
import { RequestDetailSheet } from "@/components/request-detail-sheet"
import { RequestDialog, type RequestPrefill } from "@/components/request-dialog"
import { StatusPill } from "@/components/status-pill"
import { usePunchFlow } from "@/components/punch-confirm-dialog"
import { Button, buttonVariants } from "@/components/ui/button"
import {
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/components/ui/empty"
import { Spinner } from "@/components/ui/spinner"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group"
import {
  cancelOvertimeRequest,
  describeError,
  fetchOvertimeRequests,
  fetchRequests,
  toApiError,
  type ApiError,
} from "@/lib/api"
import {
  formatDate,
  formatDateRange,
  formatDateWithWeekday,
  formatTime,
  formatTimestamp,
  serverMonth,
  serverTime,
} from "@/lib/date"
import {
  leaveTypeLabel,
  OVERTIME_KIND_META,
  OVERTIME_STATUS_META,
  OVERTIME_VERIFICATION_META,
  REQUEST_KIND_META,
  REQUEST_STATUS_META,
} from "@/lib/status"
import type {
  OvertimeRecord,
  RequestRecord,
  RequestStatus,
} from "@/lib/types"
import { emitRequestsChanged, useQuery } from "@/lib/use-api"

type RequestTab = "leave" | "overtime"
type FilterValue = "ALL" | RequestStatus
type TimeFilter = "ALL" | "THIS_MONTH"

const FILTERS: Array<{ value: FilterValue; label: string }> = [
  { value: "ALL", label: "全部" },
  { value: "PENDING", label: "待审批" },
  { value: "APPROVED", label: "已通过" },
  { value: "REJECTED", label: "已驳回" },
  { value: "CANCELLED", label: "已撤回" },
]

function statusNote(request: RequestRecord): string {
  if (request.status === "PENDING") {
    return "等待管理员处理；批准前不改变当日结果。"
  }
  if (request.status === "APPROVED") {
    return request.reviewComment ? `审批意见：${request.reviewComment}` : "已通过审核。"
  }
  if (request.status === "REJECTED") {
    return request.reviewComment ? `驳回意见：${request.reviewComment}` : "申请已驳回。"
  }
  return "申请已撤回，不再等待审批。"
}

function overtimeStatusNote(record: OvertimeRecord): string {
  if (record.status === "PENDING") {
    return "等待管理员审批；批准前不计入月报与导出。"
  }
  if (record.status === "APPROVED") {
    const prefix = record.reviewComment ? `审批意见：${record.reviewComment}` : ""
    if (record.verificationStatus === "VERIFIED") {
      return prefix || "已批准并按有效卡核定，核定结果计入月报。"
    }
    if (record.verificationStatus === "WAIT_VERIFY") {
      return prefix || "已批准，等待有效打卡完成核定；核定前不计入月报与导出。"
    }
    return prefix || "已批准，待核定。"
  }
  if (record.status === "REJECTED") {
    return record.reviewComment ? `驳回意见：${record.reviewComment}` : "加班申请已驳回。"
  }
  return "申请已撤回，不再等待审批。"
}

function requestWhen(request: RequestRecord): string {
  if (request.days > 1) {
    return `${formatDateRange(request.workDate, request.endDate)} · 共 ${request.days} 个工作日`
  }
  return formatDateWithWeekday(request.workDate)
}

function RequestCard({
  request,
  onOpen,
}: {
  request: RequestRecord
  onOpen: (request: RequestRecord) => void
}) {
  const kindMeta = REQUEST_KIND_META[request.kind]
  const statusMeta = REQUEST_STATUS_META[request.status]
  const KindIcon = kindMeta.icon
  const title =
    request.kind === "LEAVE"
      ? `请假 · ${leaveTypeLabel(request.leaveType)}`
      : kindMeta.label

  return (
    <article className="flex flex-col rounded-2xl border bg-card p-4 shadow-[0_1px_0_rgba(28,29,32,0.03)] sm:p-5">
      <div className="flex items-start gap-3.5">
        <span className="flex size-10 shrink-0 items-center justify-center rounded-xl border bg-muted/35 text-muted-foreground">
          <KindIcon className="size-[17px]" strokeWidth={1.9} aria-hidden="true" />
        </span>
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
            <h2 className="text-[14px] font-medium leading-5 text-foreground">
              {title}
            </h2>
            <span className="text-[12px] leading-5 text-muted-foreground tabular-nums">
              {requestWhen(request)}
            </span>
          </div>
          <p className="mt-1 text-[12px] leading-4 text-muted-foreground tabular-nums">
            #{request.id} · 提交于 {formatTimestamp(request.submittedAt)}
          </p>
        </div>
        <StatusPill meta={statusMeta} />
      </div>

      <p className="mt-4 line-clamp-2 rounded-lg bg-muted/35 px-3.5 py-3 text-[12px] leading-6 text-foreground/85">
        {request.reason}
      </p>

      {request.proposedTime && (
        <p className="mt-3 flex items-center gap-1.5 text-[12px] leading-4 text-muted-foreground tabular-nums">
          <Clock3 className="size-3.5" aria-hidden="true" />
          申请补卡时间 {formatTime(request.proposedTime)}
        </p>
      )}

      <div className="mt-3 flex flex-1 flex-col justify-between gap-3 border-t border-dashed pt-3">
        <p className="line-clamp-2 text-[12px] leading-5 text-muted-foreground">
          {statusNote(request)}
        </p>
        <div className="flex items-center justify-between gap-3">
          <span className="text-[12px] leading-4 text-muted-foreground">
            {request.status === "PENDING" ? "待审申请不计入结果" : "处理结果已留痕"}
          </span>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            className="h-8 px-2 text-[12px] text-muted-foreground hover:text-foreground"
            onClick={() => onOpen(request)}
          >
            查看详情
            <ChevronRight className="size-3.5" aria-hidden="true" />
          </Button>
        </div>
      </div>
    </article>
  )
}

function waitVerifyHint(record: OvertimeRecord): string {
  const missingIn = !record.effectiveIn
  const missingOut = !record.effectiveOut
  if (missingIn && missingOut) return "待核实：当日缺有效上下班卡，暂无法核定"
  if (missingIn) return "待核实：当日缺上班卡，暂无法核定"
  if (missingOut) return "待核实：当日缺下班卡，暂无法核定"
  return "待核实：有效打卡后自动核定"
}

const FILTER_ITEM_CLASS =
  "h-8 flex-none px-3 text-[12px] data-[state=on]:border-foreground data-[state=on]:bg-foreground data-[state=on]:text-background"

function calendarFixLink(error: ApiError | null) {
  if (!error || error.code !== "CALENDAR_INCOMPLETE") return undefined
  return (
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
  )
}

function OvertimeCard({
  record,
  onOpen,
  onChanged,
}: {
  record: OvertimeRecord
  onOpen: (record: OvertimeRecord) => void
  onChanged: () => void
}) {
  const kindMeta = OVERTIME_KIND_META
  const statusMeta = OVERTIME_STATUS_META[record.status]
  const verifyMeta = record.verificationStatus
    ? OVERTIME_VERIFICATION_META[record.verificationStatus]
    : null
  const KindIcon = kindMeta.icon
  const verified =
    record.verificationStatus === "VERIFIED" &&
    record.overtimeHours !== null &&
    record.overtimeMinutes !== null
  const pending = record.status === "PENDING"
  const [confirming, setConfirming] = useState(false)
  const [cancelling, setCancelling] = useState(false)
  const [cancelError, setCancelError] = useState<ApiError | null>(null)
  const cancellingRef = useRef(false)

  const title = `加班 · ${formatDate(record.workDate)} · ${formatTime(record.startTime)}–${formatTime(record.endTime)}`

  async function handleCancel() {
    if (cancellingRef.current) return
    cancellingRef.current = true
    setCancelling(true)
    setCancelError(null)
    try {
      await cancelOvertimeRequest(record.id)
      toast.success(`加班申请 #${record.id} 已撤回`)
      setConfirming(false)
      onChanged()
    } catch (reason: unknown) {
      setCancelError(toApiError(reason))
    } finally {
      cancellingRef.current = false
      setCancelling(false)
    }
  }

  return (
    <article className="flex flex-col rounded-2xl border bg-card p-4 shadow-[0_1px_0_rgba(28,29,32,0.03)] sm:p-5">
      <div className="flex items-start gap-3.5">
        <span className="flex size-10 shrink-0 items-center justify-center rounded-xl border bg-muted/40 text-muted-foreground">
          <KindIcon className="size-[17px]" strokeWidth={1.9} aria-hidden="true" />
        </span>
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
            <h2 className="text-[14px] font-medium leading-5 text-foreground">
              {title}
            </h2>
          </div>
          <p className="mt-1 text-[12px] leading-4 text-muted-foreground tabular-nums">
            #{record.id} · 提交于 {formatTimestamp(record.submittedAt)}
          </p>
        </div>
        <div className="flex shrink-0 flex-wrap items-center justify-end gap-1">
          <StatusPill meta={statusMeta} />
          {verifyMeta && <StatusPill meta={verifyMeta} />}
        </div>
      </div>

      <p className="mt-4 line-clamp-2 rounded-lg bg-muted/35 px-3.5 py-3 text-[12px] leading-6 text-foreground/85">
        {record.reason}
      </p>

      <div className="mt-3 flex flex-wrap items-center gap-x-1.5 gap-y-1 text-[12px] leading-5 text-muted-foreground tabular-nums">
        <Clock3 className="size-3.5 shrink-0" aria-hidden="true" />
        <span>
          加班时段 {formatTime(record.startTime)}–{formatTime(record.endTime)}
        </span>
        {verified && (
          <span>
            · 加班时长 {record.overtimeHours!.toFixed(2)} 小时（{record.overtimeMinutes} 分钟）
          </span>
        )}
        {record.verificationStatus === "WAIT_VERIFY" && (
          <span>· {waitVerifyHint(record)}</span>
        )}
      </div>

      <div className="mt-3 flex flex-1 flex-col justify-between gap-3 border-t border-dashed pt-3">
        <p className="line-clamp-2 text-[12px] leading-5 text-muted-foreground">
          {overtimeStatusNote(record)}
        </p>
        {cancelError && (
          <p role="alert" className="text-[12px] leading-5 text-status-absent">
            {describeError(cancelError)}
          </p>
        )}
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="text-[12px] leading-4 text-muted-foreground">
            {pending
              ? "待审加班不计入结果"
              : record.verificationStatus === "WAIT_VERIFY"
                ? "待核实前不计入月报"
                : "处理结果已留痕"}
          </span>
          <div className="flex items-center gap-1">
            {pending &&
              (confirming ? (
                <>
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    className="h-8 px-2 text-[12px] text-muted-foreground hover:text-foreground"
                    disabled={cancelling}
                    onClick={() => {
                      setConfirming(false)
                      setCancelError(null)
                    }}
                  >
                    取消
                  </Button>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    className="h-8 px-2 text-[12px]"
                    disabled={cancelling}
                    onClick={() => void handleCancel()}
                  >
                    {cancelling && <Spinner className="size-3" />}
                    {cancelling ? "正在撤回…" : "确认撤回"}
                  </Button>
                </>
              ) : (
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  className="h-8 px-2 text-[12px] text-muted-foreground hover:text-foreground"
                  onClick={() => setConfirming(true)}
                >
                  撤回申请
                </Button>
              ))}
            <Button
              type="button"
              variant="ghost"
              size="sm"
              className="h-8 px-2 text-[12px] text-muted-foreground hover:text-foreground"
              onClick={() => onOpen(record)}
            >
              查看详情
              <ChevronRight className="size-3.5" aria-hidden="true" />
            </Button>
          </div>
        </div>
      </div>
    </article>
  )
}

export function MyRequestsPage() {
  const [requestTab, setRequestTab] = useState<RequestTab>("leave")
  const [statusFilter, setStatusFilter] = useState<FilterValue>("ALL")
  const [overtimeTimeFilter, setOvertimeTimeFilter] = useState<TimeFilter>("ALL")
  const [requestOpen, setRequestOpen] = useState(false)
  const [overtimeOpen, setOvertimeOpen] = useState(false)
  const [prefill, setPrefill] = useState<RequestPrefill | null>(null)
  const [selectedRequest, setSelectedRequest] = useState<RequestRecord | null>(null)
  const [selectedOvertime, setSelectedOvertime] = useState<OvertimeRecord | null>(null)
  const [selectedDate, setSelectedDate] = useState<string | null>(null)

  const requestsQuery = useQuery(
    () => fetchRequests({ page: 1, size: 100 }),
    [],
  )
  const currentMonth = serverMonth(requestsQuery.asOf)
  const overtimeQuery = useQuery(
    () =>
      fetchOvertimeRequests({
        month: overtimeTimeFilter === "THIS_MONTH" ? currentMonth : undefined,
        page: 1,
        size: 100,
      }),
    [
      overtimeTimeFilter,
      overtimeTimeFilter === "THIS_MONTH" ? currentMonth : "",
    ],
    true,
    { keepPreviousData: true },
  )
  const leaveRequests = useMemo(
    () => requestsQuery.data?.items ?? [],
    [requestsQuery.data],
  )
  const overtimeRecords = useMemo(
    () => overtimeQuery.data?.items ?? [],
    [overtimeQuery.data],
  )

  const { requestPunch, punchDialog } = usePunchFlow({
    serverTime: serverTime(requestsQuery.asOf),
    onSuccess: () => {
      requestsQuery.reload()
      emitRequestsChanged()
    },
  })

  function handleTabChange(next: RequestTab) {
    setRequestTab(next)
    setStatusFilter("ALL")
    setOvertimeTimeFilter("ALL")
  }

  function openRequest(nextPrefill?: RequestPrefill) {
    setPrefill(nextPrefill ?? null)
    setRequestOpen(true)
  }

  function openNew() {
    if (requestTab === "overtime") {
      setOvertimeOpen(true)
    } else {
      openRequest()
    }
  }

  function handleRequestSubmitted() {
    requestsQuery.reload()
    emitRequestsChanged()
  }

  function handleOvertimeSubmitted() {
    overtimeQuery.reload()
    emitRequestsChanged()
  }

  function renderPanel(tab: RequestTab) {
    const isLeave = tab === "leave"
    const query = isLeave ? requestsQuery : overtimeQuery
    const items: Array<RequestRecord | OvertimeRecord> = isLeave
      ? leaveRequests
      : overtimeRecords
    const totalCount = query.data?.total ?? items.length
    const pendingCount = items.filter((item) => item.status === "PENDING").length
    const processedCount = items.length - pendingCount
    const approvedCount = items.filter((item) => item.status === "APPROVED").length
    const filtered = statusFilter === "ALL"
      ? items
      : items.filter((item) => item.status === statusFilter)
    const activeFilterLabel =
      FILTERS.find((filter) => filter.value === statusFilter)?.label ?? ""
    const allLabel = isLeave ? "申请" : "加班申请"

    return (
      <>
        {isLeave && (
          <MetricStrip
            items={[
              {
                label: "全部申请",
                value: `${items.length} 条`,
                hint: "含所有历史处理结果",
              },
              {
                label: "待审批",
                value: `${pendingCount} 条`,
                hint: "批准前不改变结果",
                tone: pendingCount > 0 ? "abnormal" : "muted",
              },
              {
                label: "已处理",
                value: `${processedCount} 条`,
                hint: "通过、驳回或撤回",
                tone: "normal",
              },
              {
                label: "已通过",
                value: `${approvedCount} 条`,
                hint: "批准后已生效",
                tone: approvedCount > 0 ? "normal" : "muted",
              },
            ]}
          />
        )}

        {query.error && items.length > 0 && (
          <InlineError
            error={query.error}
            onRetry={query.reload}
            className="mt-4"
          />
        )}

        {query.loading && items.length === 0 ? (
          <LoadingBlock
            label={isLeave ? "正在读取申请记录…" : "正在读取加班申请…"}
            className="mt-4"
          />
        ) : query.error && items.length === 0 ? (
          <QueryErrorBlock
            error={query.error}
            onRetry={query.reload}
            title={isLeave ? "申请记录读取失败" : "加班申请读取失败"}
            actions={calendarFixLink(query.error)}
            className="mt-4"
          />
        ) : (
          <>
            <div className="mt-4 flex flex-col gap-2.5 sm:flex-row sm:items-center sm:justify-between">
              <ToggleGroup
                type="single"
                value={statusFilter}
                onValueChange={(value) => {
                  if (value) setStatusFilter(value as FilterValue)
                }}
                variant="outline"
                size="sm"
                className="flex flex-wrap justify-start gap-1.5"
                aria-label={isLeave ? "按申请状态筛选" : "按加班状态筛选"}
              >
                {FILTERS.map((filter) => {
                  const count =
                    filter.value === "ALL"
                      ? items.length
                      : items.filter((item) => item.status === filter.value).length
                  return (
                    <ToggleGroupItem
                      key={filter.value}
                      value={filter.value}
                      className={FILTER_ITEM_CLASS}
                    >
                      {filter.label}
                      <span className="ml-1 text-[12px] tabular-nums opacity-60">
                        {count}
                      </span>
                    </ToggleGroupItem>
                  )
                })}
              </ToggleGroup>
              {isLeave ? (
                <p className="shrink-0 text-[12px] leading-4 text-muted-foreground">
                  当前显示 {filtered.length} 条
                  {totalCount > items.length
                    ? ` · 仅显示最新 ${items.length} 条（共 ${totalCount} 条）`
                    : ""}
                </p>
              ) : (
                <ToggleGroup
                  type="single"
                  value={overtimeTimeFilter}
                  onValueChange={(value) => {
                    if (value) setOvertimeTimeFilter(value as TimeFilter)
                  }}
                  variant="outline"
                  size="sm"
                  className="flex flex-none justify-start gap-1.5"
                  aria-label="按时间筛选"
                >
                  <ToggleGroupItem value="ALL" className={FILTER_ITEM_CLASS}>
                    全部
                  </ToggleGroupItem>
                  <ToggleGroupItem
                    value="THIS_MONTH"
                    className={FILTER_ITEM_CLASS}
                  >
                    本月
                  </ToggleGroupItem>
                </ToggleGroup>
              )}
            </div>

            {!isLeave && (
              <p className="mt-2 flex flex-wrap items-center gap-x-1.5 gap-y-1 text-[12px] leading-4 text-muted-foreground">
                当前显示 {filtered.length} 条
                {totalCount > items.length
                  ? ` · 仅显示最新 ${items.length} 条（共 ${totalCount} 条）`
                  : ""}
                {overtimeQuery.loading && items.length > 0 && (
                  <span className="inline-flex items-center gap-1">
                    <Spinner className="size-3" />
                    更新中
                  </span>
                )}
              </p>
            )}

            {filtered.length > 0 ? (
              <div className="mt-3 grid gap-4 md:grid-cols-2">
                {isLeave
                  ? (filtered as RequestRecord[]).map((request) => (
                      <RequestCard
                        key={request.id}
                        request={request}
                        onOpen={setSelectedRequest}
                      />
                    ))
                  : (filtered as OvertimeRecord[]).map((record) => (
                      <OvertimeCard
                        key={record.id}
                        record={record}
                        onOpen={setSelectedOvertime}
                        onChanged={handleOvertimeSubmitted}
                      />
                    ))}
              </div>
            ) : (
              <Empty className="mt-3 border border-dashed bg-card py-14">
                <EmptyHeader>
                  <EmptyMedia variant="icon">
                    {isLeave ? (
                      <Inbox aria-hidden="true" />
                    ) : (
                      <Timer aria-hidden="true" />
                    )}
                  </EmptyMedia>
                  <EmptyTitle>
                    {statusFilter === "ALL"
                      ? isLeave
                        ? "还没有申请记录"
                        : "暂无加班申请"
                      : `没有${activeFilterLabel}${allLabel}`}
                  </EmptyTitle>
                  <EmptyDescription>
                    {statusFilter === "ALL"
                      ? isLeave
                        ? "提交请假或补卡申请后，会在这里留下一条记录。"
                        : "仅工作日 18:00 后可申请，批准后按有效打卡核定。"
                      : "可以切换到其他状态查看已有记录。"}
                  </EmptyDescription>
                </EmptyHeader>
                {statusFilter === "ALL" && (
                  <EmptyContent>
                    <Button
                      type="button"
                      size="sm"
                      className="h-9"
                      onClick={openNew}
                    >
                      <Plus className="size-3.5" aria-hidden="true" />
                      {isLeave ? "新建申请" : "申请加班"}
                    </Button>
                  </EmptyContent>
                )}
              </Empty>
            )}
          </>
        )}
      </>
    )
  }

  return (
    <>
      <PageHeader
        title="我的申请"
        description="请假、补卡与加班从这里提交，审批由管理员在管理台完成。待审申请不会改变当天结果。"
        actions={
          <Button type="button" className="h-9 px-3" onClick={openNew}>
            <Plus className="size-4" aria-hidden="true" />
            {requestTab === "overtime" ? "申请加班" : "新建申请"}
          </Button>
        }
      />

      <Tabs
        value={requestTab}
        onValueChange={(value) => handleTabChange(value as RequestTab)}
        className="mt-6 gap-3"
      >
        <TabsList className="h-9 w-fit p-1" aria-label="申请类型">
          <TabsTrigger value="leave" className="px-3 text-[12px]">
            请假与补卡
          </TabsTrigger>
          <TabsTrigger value="overtime" className="px-3 text-[12px]">
            加班
          </TabsTrigger>
        </TabsList>
        <TabsContent value="leave" className="mt-1">
          {renderPanel("leave")}
        </TabsContent>
        <TabsContent value="overtime" className="mt-1">
          {renderPanel("overtime")}
        </TabsContent>
      </Tabs>

      <RequestDialog
        open={requestOpen}
        onOpenChange={setRequestOpen}
        currentMonth={serverMonth(requestsQuery.asOf)}
        prefill={prefill}
        onSubmitted={handleRequestSubmitted}
      />
      <OvertimeDialog
        open={overtimeOpen}
        onOpenChange={setOvertimeOpen}
        currentMonth={serverMonth(overtimeQuery.asOf)}
        onSubmitted={handleOvertimeSubmitted}
      />
      <RequestDetailSheet
        open={selectedRequest !== null}
        onOpenChange={(open) => {
          if (!open) setSelectedRequest(null)
        }}
        request={selectedRequest}
        onChanged={handleRequestSubmitted}
        onViewDay={(workDate) => {
          setSelectedRequest(null)
          setSelectedDate(workDate)
        }}
      />
      <OvertimeDetailSheet
        open={selectedOvertime !== null}
        onOpenChange={(open) => {
          if (!open) setSelectedOvertime(null)
        }}
        record={selectedOvertime}
        onChanged={handleOvertimeSubmitted}
        onViewDay={(workDate) => {
          setSelectedOvertime(null)
          setSelectedDate(workDate)
        }}
      />
      <DayDetailSheet
        open={selectedDate !== null}
        onOpenChange={(open) => {
          if (!open) setSelectedDate(null)
        }}
        workDate={selectedDate}
        canAct
        onPunch={(direction) => {
          setSelectedDate(null)
          requestPunch(direction)
        }}
        onApply={(nextPrefill) => {
          setSelectedDate(null)
          setRequestTab("leave")
          openRequest(nextPrefill)
        }}
      />
      {punchDialog}
    </>
  )
}
