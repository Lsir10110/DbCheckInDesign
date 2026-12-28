import { useMemo, useState } from "react"
import {
  ChevronRight,
  Clock3,
  Inbox,
  Plus,
} from "lucide-react"
import { DayDetailSheet } from "@/components/day-detail-sheet"
import { MetricStrip } from "@/components/metric-strip"
import { PageHeader } from "@/components/page-header"
import { InlineError, LoadingBlock, QueryErrorBlock } from "@/components/query-state"
import { RequestDetailSheet } from "@/components/request-detail-sheet"
import { RequestDialog, type RequestPrefill } from "@/components/request-dialog"
import { StatusPill } from "@/components/status-pill"
import { usePunchFlow } from "@/components/punch-confirm-dialog"
import { Button } from "@/components/ui/button"
import {
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/components/ui/empty"
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group"
import { fetchRequests } from "@/lib/api"
import { formatDateWithWeekday, formatTime, formatTimestamp, serverMonth, serverTime } from "@/lib/date"
import { REQUEST_KIND_META, REQUEST_STATUS_META } from "@/lib/status"
import type { RequestRecord, RequestStatus } from "@/lib/types"
import { useQuery } from "@/lib/use-api"

type FilterValue = "ALL" | RequestStatus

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

  return (
    <article className="flex flex-col rounded-2xl border bg-card p-4 shadow-[0_1px_0_rgba(28,29,32,0.03)] sm:p-5">
      <div className="flex items-start gap-3.5">
        <span className="flex size-10 shrink-0 items-center justify-center rounded-xl border bg-[#fbfaf7] text-muted-foreground">
          <KindIcon className="size-[17px]" strokeWidth={1.9} aria-hidden="true" />
        </span>
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
            <h2 className="text-[14px] font-medium leading-5 text-foreground">
              {kindMeta.label}
            </h2>
            <span className="text-[12px] leading-5 text-muted-foreground tabular-nums">
              {formatDateWithWeekday(request.workDate)}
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

export function MyRequestsPage() {
  const [statusFilter, setStatusFilter] = useState<FilterValue>("ALL")
  const [requestOpen, setRequestOpen] = useState(false)
  const [prefill, setPrefill] = useState<RequestPrefill | null>(null)
  const [selectedRequest, setSelectedRequest] = useState<RequestRecord | null>(null)
  const [selectedDate, setSelectedDate] = useState<string | null>(null)

  const requestsQuery = useQuery(
    () => fetchRequests({ page: 1, size: 100 }),
    [],
  )
  const allRequests = useMemo(
    () => requestsQuery.data?.items ?? [],
    [requestsQuery.data],
  )
  const filteredRequests = useMemo(
    () =>
      statusFilter === "ALL"
        ? allRequests
        : allRequests.filter((request) => request.status === statusFilter),
    [allRequests, statusFilter],
  )

  const { requestPunch, punchDialog } = usePunchFlow({
    serverTime: serverTime(requestsQuery.asOf),
    onSuccess: requestsQuery.reload,
  })

  function countOf(status: RequestStatus): number {
    return allRequests.filter((request) => request.status === status).length
  }

  function openRequest(nextPrefill?: RequestPrefill) {
    setPrefill(nextPrefill ?? null)
    setRequestOpen(true)
  }

  const pendingCount = countOf("PENDING")
  const handledCount = allRequests.length - pendingCount
  const approvedCount = countOf("APPROVED")
  const totalCount = requestsQuery.data?.total ?? allRequests.length

  return (
    <>
      <PageHeader
        title="我的申请"
        description="整日假与补卡从这里提交，审批由管理员在管理台完成。待审申请不会改变当天结果。"
        actions={
          <Button
            type="button"
            className="h-9 px-3"
            onClick={() => openRequest()}
          >
            <Plus className="size-4" aria-hidden="true" />
            新建申请
          </Button>
        }
      />

      <MetricStrip
        items={[
          {
            label: "全部申请",
            value: `${allRequests.length} 条`,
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
            value: `${handledCount} 条`,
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

      {requestsQuery.error && allRequests.length > 0 && (
        <InlineError error={requestsQuery.error} onRetry={requestsQuery.reload} className="mt-4" />
      )}

      {requestsQuery.loading && allRequests.length === 0 ? (
        <LoadingBlock label="正在读取申请记录…" className="mt-4" />
      ) : requestsQuery.error && allRequests.length === 0 ? (
        <QueryErrorBlock error={requestsQuery.error} onRetry={requestsQuery.reload} title="申请记录读取失败" className="mt-4" />
      ) : (
        <>
          <div className="mt-6 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <ToggleGroup
              type="single"
              value={statusFilter}
              onValueChange={(value) => {
                if (value) setStatusFilter(value as FilterValue)
              }}
              variant="outline"
              size="sm"
              className="w-full flex-wrap justify-start gap-1.5"
              aria-label="按申请状态筛选"
            >
              {FILTERS.map((filter) => {
                const count =
                  filter.value === "ALL"
                    ? allRequests.length
                    : countOf(filter.value)
                return (
                  <ToggleGroupItem
                    key={filter.value}
                    value={filter.value}
                    className="h-8 flex-none px-3 text-[12px] data-[state=on]:border-foreground data-[state=on]:bg-foreground data-[state=on]:text-background"
                  >
                    {filter.label}
                    <span className="ml-1 text-[12px] tabular-nums opacity-60">
                      {count}
                    </span>
                  </ToggleGroupItem>
                )
              })}
            </ToggleGroup>
            <p className="shrink-0 text-[12px] leading-4 text-muted-foreground">
              当前显示 {filteredRequests.length} 条
              {totalCount > allRequests.length
                ? ` · 仅显示最新 ${allRequests.length} 条（共 ${totalCount} 条）`
                : ""}
            </p>
          </div>

          {filteredRequests.length > 0 ? (
            <div className="mt-4 grid gap-4 md:grid-cols-2">
              {filteredRequests.map((request) => (
                <RequestCard
                  key={request.id}
                  request={request}
                  onOpen={setSelectedRequest}
                />
              ))}
            </div>
          ) : (
            <Empty className="mt-4 border border-dashed bg-card py-14">
              <EmptyHeader>
                <EmptyMedia variant="icon">
                  <Inbox aria-hidden="true" />
                </EmptyMedia>
                <EmptyTitle>
                  {statusFilter === "ALL"
                    ? "还没有申请记录"
                    : `没有${FILTERS.find((filter) => filter.value === statusFilter)?.label ?? ""}申请`}
                </EmptyTitle>
                <EmptyDescription>
                  {statusFilter === "ALL"
                    ? "提交整日假或补卡申请后，会在这里留下一条记录。"
                    : "可以切换到其他状态查看已有记录。"}
                </EmptyDescription>
              </EmptyHeader>
              {statusFilter === "ALL" && (
                <EmptyContent>
                  <Button
                    type="button"
                    size="sm"
                    className="h-9"
                    onClick={() => openRequest()}
                  >
                    <Plus className="size-3.5" aria-hidden="true" />
                    新建申请
                  </Button>
                </EmptyContent>
              )}
            </Empty>
          )}
        </>
      )}

      <RequestDialog
        open={requestOpen}
        onOpenChange={setRequestOpen}
        currentMonth={serverMonth(requestsQuery.asOf)}
        prefill={prefill}
        onSubmitted={requestsQuery.reload}
      />
      <RequestDetailSheet
        open={selectedRequest !== null}
        onOpenChange={(open) => {
          if (!open) setSelectedRequest(null)
        }}
        request={selectedRequest}
        onChanged={requestsQuery.reload}
        onViewDay={(workDate) => {
          setSelectedRequest(null)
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
          openRequest(nextPrefill)
        }}
      />
      {punchDialog}
    </>
  )
}
