import { useEffect, useRef, useState } from "react"
import { Link, useSearchParams } from "react-router-dom"
import { CalendarDays } from "lucide-react"
import { cn } from "cn"
import {
  AttendanceCalendar,
  AttendanceLegend,
} from "@/components/attendance-calendar"
import { DayDetailSheet } from "@/components/day-detail-sheet"
import { MonthSwitcher } from "@/components/month-switcher"
import { PageHeader } from "@/components/page-header"
import { LoadingBlock, QueryErrorBlock } from "@/components/query-state"
import { Button, buttonVariants } from "@/components/ui/button"
import {
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/components/ui/empty"
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import {
  fetchAttendanceMonth,
  fetchEmployees,
  fetchMonthlyReport,
} from "@/lib/api"
import {
  formatDate,
  formatDateWithWeekday,
  formatMonth,
  formatPercent,
  serverMonth,
  shanghaiMonth,
} from "@/lib/date"
import type { Employee } from "@/lib/types"
import { useQuery } from "@/lib/use-api"

function employeeStatusLabel(employee: Employee): string {
  if (employee.lastWorkDate) return "已离职"
  if (!employee.enabled) return "已停用"
  return "在职"
}

function EmployeeAvatar({
  employee,
  className,
}: {
  employee: Employee
  className?: string
}) {
  return (
    <span
      className={cn(
        "flex size-9 shrink-0 items-center justify-center rounded-full bg-[#f4f1ea] text-[12px] font-medium leading-none text-foreground/80",
        className,
      )}
      aria-hidden="true"
    >
      {employee.name.slice(0, 1)}
    </span>
  )
}

export function EmployeeCalendarPage() {
  const [searchParams, setSearchParams] = useSearchParams()
  const requestedId = searchParams.get("employee")
  const [month, setMonthRaw] = useState(shanghaiMonth)
  const monthTouched = useRef(false)
  const [selectedDate, setSelectedDate] = useState<string | null>(null)

  const employeesQuery = useQuery(() => fetchEmployees({ page: 1, size: 100 }), [])
  const employees = employeesQuery.data?.items ?? []
  const selectedEmployee =
    (requestedId ? employees.find((item) => item.id === requestedId) : undefined) ??
    employees[0] ??
    null
  const selectedEmployeeId = selectedEmployee?.id ?? ""

  const attendanceQuery = useQuery(
    () => fetchAttendanceMonth(month, selectedEmployeeId),
    [month, selectedEmployeeId],
    !!selectedEmployeeId,
  )
  const reportQuery = useQuery(
    () => fetchMonthlyReport({ month, employeeId: selectedEmployeeId }),
    [month, selectedEmployeeId],
    !!selectedEmployeeId,
  )

  const asOf = attendanceQuery.asOf ?? reportQuery.asOf
  useEffect(() => {
    if (monthTouched.current || !asOf) return
    const serverM = serverMonth(asOf)
    if (serverM && serverM !== month) setMonthRaw(serverM)
  }, [asOf, month])

  const results = attendanceQuery.data?.days ?? []
  const report = reportQuery.data
  const row =
    report?.rows.find((item) => item.employee_id === selectedEmployeeId) ??
    report?.rows[0] ??
    null
  const hasCalendar = results.length > 0
  const isFormer = !!selectedEmployee?.lastWorkDate

  const stats = [
    {
      label: "完整出勤",
      value: `${row?.complete_days ?? 0} 天`,
      hint: "正常 + 异常",
    },
    {
      label: "缺卡",
      value: `${row?.missing_days ?? 0} 天`,
      hint: "含已批准补卡",
    },
    {
      label: "缺勤",
      value: `${row?.absent_days ?? 0} 天`,
      hint: "无有效打卡",
    },
    {
      label: "完整率",
      value: formatPercent(row?.complete_rate ?? null),
      hint: row ? "完整出勤 ÷ 应出勤" : "不在本月统计范围",
    },
  ]

  function selectEmployee(employeeId: string) {
    setSearchParams({ employee: employeeId }, { replace: true })
    setSelectedDate(null)
  }

  function changeMonth(nextMonth: string) {
    monthTouched.current = true
    setMonthRaw(nextMonth)
    setSelectedDate(null)
  }

  return (
    <>
      <PageHeader
        title="员工月历"
        description="查看任意员工的月度考勤结果与判定依据。原始卡、有效卡与申请记录分开呈现，本页只读，不在这里直接修改或审批。"
        actions={
          <span className="inline-flex h-8 items-center gap-1.5 rounded-lg border bg-card px-2.5 text-[12px] font-medium text-muted-foreground">
            <CalendarDays className="size-3.5 text-foreground/70" aria-hidden="true" />
            只读月历 · 以服务端判定为准
          </span>
        }
      />

      {employeesQuery.loading && employees.length === 0 ? (
        <LoadingBlock label="正在读取员工列表…" className="min-h-[240px]" />
      ) : employeesQuery.error && employees.length === 0 ? (
        <QueryErrorBlock
          error={employeesQuery.error}
          onRetry={employeesQuery.reload}
          title="员工列表读取失败"
        />
      ) : !selectedEmployee ? (
        <Empty className="border border-dashed bg-card py-16">
          <EmptyHeader>
            <EmptyMedia variant="icon">
              <CalendarDays aria-hidden="true" />
            </EmptyMedia>
            <EmptyTitle>还没有可查看的员工</EmptyTitle>
            <EmptyDescription>
              请先在基础资料中创建人员与登录账号，再回到本页查看月历。
            </EmptyDescription>
          </EmptyHeader>
          <EmptyContent>
            <Link
              to="/base"
              className={cn(buttonVariants({ variant: "outline", size: "sm" }), "h-8 px-3 text-[12px]")}
            >
              前往基础资料
            </Link>
          </EmptyContent>
        </Empty>
      ) : (
        <div className="grid gap-5 lg:grid-cols-[232px_minmax(0,1fr)]">
          <aside className="hidden lg:block">
            <section className="overflow-hidden rounded-2xl border bg-card">
              <div className="border-b px-4 py-4">
                <div className="flex items-center justify-between gap-2">
                  <h2 className="text-[13px] font-semibold tracking-[-0.01em]">员工</h2>
                  <span className="text-[12px] text-muted-foreground tabular-nums">
                    {employees.length} 人
                  </span>
                </div>
                <p className="mt-1 text-[12px] leading-4 text-muted-foreground">
                  选择员工查看其月历
                </p>
              </div>
              <div className="space-y-0.5 p-2">
                {employees.map((employee) => {
                  const selected = employee.id === selectedEmployee.id
                  return (
                    <button
                      key={employee.id}
                      type="button"
                      onClick={() => selectEmployee(employee.id)}
                      aria-pressed={selected}
                      className={cn(
                        "flex w-full items-center gap-2.5 rounded-lg px-2 py-2 text-left transition-[background-color,scale] duration-150 ease-out-strong outline-none focus-visible:ring-2 focus-visible:ring-ring active:scale-[0.99]",
                        selected ? "bg-[#f4f1ea]" : "hover:bg-[#fbfaf7]",
                      )}
                    >
                      <EmployeeAvatar employee={employee} className="size-8 text-[12px]" />
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-[12px] font-medium leading-5 text-foreground">
                          {employee.name}
                        </span>
                        <span className="block truncate text-[12px] leading-4 text-muted-foreground">
                          {employee.employeeNo} · {employee.departmentName}
                        </span>
                      </span>
                      <span
                        className={cn(
                          "shrink-0 rounded-md border px-1.5 py-0.5 text-[12px] leading-none",
                          employee.lastWorkDate || !employee.enabled
                            ? "border-foreground/10 bg-[#fbfaf7] text-muted-foreground"
                            : "border-status-normal/25 bg-status-normal-soft text-status-normal",
                        )}
                      >
                        {employeeStatusLabel(employee)}
                      </span>
                    </button>
                  )
                })}
              </div>
              <p className="border-t px-4 py-3 text-[12px] leading-4 text-muted-foreground">
                离职员工仍保留历史月历，可回看最后工作日前后的记录。
              </p>
            </section>
          </aside>

          <div className="min-w-0">
            <div className="mb-4 lg:hidden">
              <label
                htmlFor="employee-calendar-select"
                className="mb-1.5 block text-[12px] font-medium text-muted-foreground"
              >
                选择员工
              </label>
              <Select value={selectedEmployee.id} onValueChange={selectEmployee}>
                <SelectTrigger
                  id="employee-calendar-select"
                  className="h-9 w-full bg-card"
                >
                  <SelectValue placeholder="选择员工" />
                </SelectTrigger>
                <SelectContent position="popper">
                  <SelectGroup>
                    {employees.map((employee) => (
                      <SelectItem key={employee.id} value={employee.id}>
                        {employee.name} · {employee.employeeNo} ·{" "}
                        {employee.departmentName}
                      </SelectItem>
                    ))}
                  </SelectGroup>
                </SelectContent>
              </Select>
            </div>

            <section className="overflow-hidden rounded-2xl border bg-card">
              <div className="flex flex-wrap items-start justify-between gap-3 border-b px-4 py-4 sm:px-5">
                <div className="flex min-w-0 items-center gap-3">
                  <EmployeeAvatar employee={selectedEmployee} className="size-10 text-[13px]" />
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                      <h2 className="text-[15px] font-semibold leading-5 tracking-[-0.02em] text-foreground">
                        {selectedEmployee.name}
                      </h2>
                      <span className="text-[12px] leading-4 text-muted-foreground tabular-nums">
                        {selectedEmployee.employeeNo}
                      </span>
                    </div>
                    <p className="mt-0.5 text-[12px] leading-4 text-muted-foreground">
                      {selectedEmployee.departmentName} · 入职{" "}
                      {formatDate(selectedEmployee.hireDate)}
                      {selectedEmployee.lastWorkDate
                        ? ` · 最后工作日 ${formatDate(selectedEmployee.lastWorkDate)}`
                        : ""}
                    </p>
                  </div>
                </div>
                <MonthSwitcher month={month} onChange={changeMonth} />
              </div>

              {isFormer && (
                <div className="border-b bg-[#fbfaf7] px-4 py-2.5 text-[12px] leading-4 text-muted-foreground sm:px-5">
                  该员工已离职（最后工作日 {formatDate(selectedEmployee.lastWorkDate ?? "")}）；离职日期之后的日期不参与考勤与月报统计。
                </div>
              )}

              {attendanceQuery.loading && !hasCalendar ? (
                <div className="p-4 sm:p-5">
                  <LoadingBlock label={`正在读取 ${selectedEmployee.name} 的考勤月历…`} className="min-h-[260px]" />
                </div>
              ) : attendanceQuery.error && !hasCalendar ? (
                <div className="p-4 sm:p-5">
                  <QueryErrorBlock
                    error={attendanceQuery.error}
                    onRetry={attendanceQuery.reload}
                    title="考勤月历读取失败"
                    actions={
                      attendanceQuery.error.code === "CALENDAR_INCOMPLETE" ? (
                        <Link
                          to="/base"
                          className={cn(
                            buttonVariants({ variant: "outline", size: "sm" }),
                            "h-8 px-3 text-[12px]",
                          )}
                        >
                          去基础资料补齐日历
                        </Link>
                      ) : undefined
                    }
                  />
                </div>
              ) : !hasCalendar ? (
                <Empty className="py-14">
                  <EmptyHeader>
                    <EmptyMedia variant="icon">
                      <CalendarDays aria-hidden="true" />
                    </EmptyMedia>
                    <EmptyTitle>{formatMonth(month)} 暂无考勤数据</EmptyTitle>
                    <EmptyDescription>
                      该月可能尚未初始化工作日历；可在基础资料中补充后再来查看。
                    </EmptyDescription>
                  </EmptyHeader>
                  <EmptyContent>
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      className="h-8 px-3 text-[12px]"
                      onClick={() => changeMonth(shanghaiMonth())}
                    >
                      回到本月
                    </Button>
                  </EmptyContent>
                </Empty>
              ) : (
                <div className="p-4 sm:p-5">
                  <dl className="grid grid-cols-2 gap-x-4 gap-y-3 rounded-xl bg-[#fbfaf7] px-4 py-3 sm:grid-cols-4">
                    {stats.map((item) => (
                      <div key={item.label}>
                        <dt className="text-[12px] leading-4 text-muted-foreground">
                          {item.label}
                        </dt>
                        <dd className="mt-0.5 text-[17px] font-semibold leading-6 tracking-[-0.03em] tabular-nums text-foreground">
                          {item.value}
                        </dd>
                        <p className="mt-0.5 text-[12px] leading-4 text-muted-foreground">
                          {item.hint}
                        </p>
                      </div>
                    ))}
                  </dl>

                  <div className="mt-5 flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <p className="text-[12px] leading-4 text-muted-foreground">
                        统计截至{" "}
                        <span className="font-medium text-foreground/75">
                          {report?.cutoff_date
                            ? formatDateWithWeekday(report.cutoff_date)
                            : "—"}
                        </span>
                        ；点击任意日期查看卡片与判定依据。
                      </p>
                    </div>
                    <AttendanceLegend />
                  </div>

                  <AttendanceCalendar
                    month={month}
                    results={results}
                    onSelect={(result) => setSelectedDate(result.work_date)}
                    className="mt-3"
                  />

                  <p className="mt-3 flex items-start gap-1.5 text-[12px] leading-5 text-muted-foreground">
                    <CalendarDays className="mt-0.5 size-3.5 shrink-0" aria-hidden="true" />
                    原始打卡记录不会被补卡或请假改写；补卡批准后只影响“有效卡”及其判定。
                  </p>
                </div>
              )}
            </section>
          </div>
        </div>
      )}

      <DayDetailSheet
        open={selectedDate !== null}
        onOpenChange={(open) => {
          if (!open) setSelectedDate(null)
        }}
        employeeId={selectedEmployee?.id}
        employee={selectedEmployee}
        workDate={selectedDate}
      />
    </>
  )
}
