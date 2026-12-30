import type {
  AuthSession,
  CalendarDay,
  DashboardAbnormal,
  DashboardAbnormalItem,
  DashboardSummary,
  DashboardTrend,
  DashboardTrendPoint,
  DayResult,
  Department,
  Employee,
  LeaveType,
  MonthCalendar,
  MonthlyReport,
  OvertimeRecord,
  OvertimeVerificationStatus,
  PasswordResetResult,
  ReportRow,
  ReportTotals,
  RequestKind,
  RequestRecord,
  RequestStatus,
  Role,
} from "./types"

const API_BASE = "/api/v1"

export interface ApiResult<T> {
  data: T
  asOf: string
}

export class ApiError extends Error {
  status: number
  code: string
  field: string | null
  requestId: string | null
  missingDates: string[]
  conflictDates: string[]

  constructor(init: {
    status: number
    code: string
    message: string
    field?: string | null
    requestId?: string | null
    missingDates?: string[]
    conflictDates?: string[]
  }) {
    super(init.message)
    this.name = "ApiError"
    this.status = init.status
    this.code = init.code
    this.field = init.field ?? null
    this.requestId = init.requestId ?? null
    this.missingDates = init.missingDates ?? []
    this.conflictDates = init.conflictDates ?? []
  }
}

export function toApiError(error: unknown): ApiError {
  if (error instanceof ApiError) return error
  return new ApiError({
    status: 0,
    code: "UNKNOWN_ERROR",
    message: error instanceof Error ? error.message : "请求失败，请稍后重试",
  })
}

/** 错误提示统一带请求编号，方便回查服务端日志。 */
export function describeError(error: ApiError | null): string {
  if (!error) return ""
  return error.requestId ? `${error.message}（请求编号 ${error.requestId}）` : error.message
}

let csrfToken: string | null = null
let unauthorizedHandler: (() => void) | null = null
let passwordChangeRequiredHandler: (() => void) | null = null

export function setCsrfToken(token: string | null): void {
  csrfToken = token
}

export function setUnauthorizedHandler(handler: (() => void) | null): void {
  unauthorizedHandler = handler
}

/** 受限会话访问业务接口时收到 403 PASSWORD_CHANGE_REQUIRED 的全局处理。 */
export function setPasswordChangeRequiredHandler(handler: (() => void) | null): void {
  passwordChangeRequiredHandler = handler
}

function localAsOf(): string {
  const shifted = new Date(Date.now() + 8 * 3600 * 1000)
  return `${shifted.toISOString().slice(0, 19)}+08:00`
}

type QueryValue = string | number | boolean | null | undefined

interface RequestOptions {
  query?: Record<string, QueryValue>
  body?: unknown
  /** 登录页与首次会话探测不触发“会话过期”提示。 */
  suppressUnauthorized?: boolean
}

async function request<T>(
  method: "GET" | "POST" | "PATCH" | "DELETE",
  path: string,
  options: RequestOptions = {},
): Promise<ApiResult<T>> {
  const params = new URLSearchParams()
  if (options.query) {
    for (const [key, value] of Object.entries(options.query)) {
      if (value === undefined || value === null || value === "") continue
      params.set(key, String(value))
    }
  }
  const url = `${API_BASE}${path}${params.size > 0 ? `?${params.toString()}` : ""}`
  const headers: Record<string, string> = { Accept: "application/json" }
  const init: RequestInit = { method, credentials: "include", headers }
  if (options.body !== undefined) {
    headers["Content-Type"] = "application/json"
    init.body = JSON.stringify(options.body)
  }
  if (method !== "GET" && csrfToken) {
    headers["X-CSRF-Token"] = csrfToken
  }

  let response: Response
  try {
    response = await fetch(url, init)
  } catch {
    throw new ApiError({
      status: 0,
      code: "NETWORK_ERROR",
      message: "无法连接到服务，请确认后端已启动并稍后重试",
    })
  }

  let payload: unknown = null
  const text = await response.text()
  if (text) {
    try {
      payload = JSON.parse(text)
    } catch {
      payload = null
    }
  }

  if (!response.ok) {
    const error = errorFromPayload(response.status, payload)
    if (response.status === 401 && !options.suppressUnauthorized) {
      unauthorizedHandler?.()
    }
    if (response.status === 403 && error.code === "PASSWORD_CHANGE_REQUIRED") {
      passwordChangeRequiredHandler?.()
    }
    throw error
  }

  const envelope = (payload ?? {}) as { data?: T; as_of?: string }
  return {
    data: envelope.data as T,
    asOf: typeof envelope.as_of === "string" && envelope.as_of ? envelope.as_of : localAsOf(),
  }
}

function stringList(value: unknown): string[] {
  return Array.isArray(value)
    ? value.filter((item): item is string => typeof item === "string" && item !== "")
    : []
}

function errorFromPayload(status: number, payload: unknown): ApiError {
  const body = (payload && typeof payload === "object" ? payload : {}) as Record<string, unknown>
  return new ApiError({
    status,
    code: typeof body.code === "string" && body.code ? body.code : `HTTP_${status}`,
    message:
      typeof body.message === "string" && body.message ? body.message : "请求失败，请稍后重试",
    field: typeof body.field === "string" ? body.field : null,
    requestId: typeof body.request_id === "string" ? body.request_id : null,
    missingDates: stringList(body.missing_dates),
    conflictDates: stringList(body.conflict_dates),
  })
}

function idText(value: unknown): string {
  if (typeof value === "string") return value
  if (typeof value === "number") return String(value)
  return ""
}

function asString(value: unknown, fallback = ""): string {
  return typeof value === "string" ? value : fallback
}

function nullableString(value: unknown): string | null {
  return typeof value === "string" && value !== "" ? value : null
}

function numberOr(value: unknown, fallback = 0): number {
  if (typeof value === "number" && Number.isFinite(value)) return value
  const parsed = Number(value)
  return value === null || value === undefined || value === "" || !Number.isFinite(parsed)
    ? fallback
    : parsed
}

function nullableNumber(value: unknown): number | null {
  if (value === null || value === undefined || value === "") return null
  const parsed = typeof value === "number" ? value : Number(value)
  return Number.isFinite(parsed) ? parsed : null
}

function toLeaveType(value: unknown): LeaveType | null {
  return value === "PERSONAL" || value === "SICK" || value === "ANNUAL" ? value : null
}

function toRequestStatus(value: unknown): RequestStatus {
  return value === "APPROVED" || value === "REJECTED" || value === "CANCELLED"
    ? value
    : "PENDING"
}

/* ------------------------------------------------------------------ */
/* 会话                                                                */
/* ------------------------------------------------------------------ */

interface SessionDto {
  role?: Role
  username?: string
  employee_id?: unknown
  name?: string | null
  employee_no?: string | null
  department_id?: unknown
  department_name?: string | null
  csrf_token?: string
  must_change_password?: boolean
}

function mapSession(dto: SessionDto): AuthSession {
  return {
    role: dto.role === "ADMIN" ? "ADMIN" : "EMPLOYEE",
    username: asString(dto.username),
    employeeId: dto.employee_id === null || dto.employee_id === undefined ? null : idText(dto.employee_id),
    name: nullableString(dto.name),
    employeeNo: nullableString(dto.employee_no),
    departmentId:
      dto.department_id === null || dto.department_id === undefined
        ? null
        : idText(dto.department_id),
    departmentName: nullableString(dto.department_name),
    mustChangePassword: dto.must_change_password === true,
  }
}

export async function fetchSession(): Promise<AuthSession> {
  const result = await request<SessionDto>("GET", "/session", { suppressUnauthorized: true })
  setCsrfToken(asString(result.data.csrf_token) || null)
  return mapSession(result.data)
}

export async function login(username: string, password: string): Promise<AuthSession> {
  setCsrfToken(null)
  const result = await request<SessionDto>("POST", "/session", {
    body: { username, password },
    suppressUnauthorized: true,
  })
  setCsrfToken(asString(result.data.csrf_token) || null)
  return mapSession(result.data)
}

export async function logout(): Promise<void> {
  try {
    await request<null>("DELETE", "/session")
  } finally {
    setCsrfToken(null)
  }
}

export async function changePassword(
  oldPassword: string,
  newPassword: string,
): Promise<ApiResult<null>> {
  return request<null>("POST", "/session/password", {
    body: { old_password: oldPassword, new_password: newPassword },
    suppressUnauthorized: true,
  })
}

export async function resetEmployeePassword(
  employeeId: string,
): Promise<ApiResult<PasswordResetResult>> {
  const result = await request<{
    employee_id?: unknown
    username?: string
    temporary_password?: string
  }>("POST", `/employees/${encodeURIComponent(employeeId)}/password-reset`)
  return {
    data: {
      employeeId: idText(result.data?.employee_id) || employeeId,
      username: asString(result.data?.username),
      temporaryPassword: asString(result.data?.temporary_password),
    },
    asOf: result.asOf,
  }
}

/* ------------------------------------------------------------------ */
/* 部门与人员                                                          */
/* ------------------------------------------------------------------ */

export async function fetchDepartments(): Promise<ApiResult<Department[]>> {
  const result = await request<Array<{ id?: unknown; name?: string }>>("GET", "/departments")
  const items = Array.isArray(result.data) ? result.data : []
  return {
    data: items.map((item) => ({ id: idText(item.id), name: asString(item.name) })),
    asOf: result.asOf,
  }
}

export async function createDepartment(name: string): Promise<ApiResult<Department>> {
  const result = await request<{ id?: unknown; name?: string }>("POST", "/departments", {
    body: { name },
  })
  return {
    data: { id: idText(result.data?.id), name: asString(result.data?.name, name) },
    asOf: result.asOf,
  }
}

interface EmployeeDto {
  id?: unknown
  employee_no?: string
  name?: string
  department_id?: unknown
  department_name?: string
  hire_date?: string
  last_work_date?: string | null
  username?: string
  enabled?: boolean | number
}

function mapEmployee(dto: EmployeeDto): Employee {
  return {
    id: idText(dto.id),
    employeeNo: asString(dto.employee_no),
    name: asString(dto.name),
    departmentId: idText(dto.department_id),
    departmentName: asString(dto.department_name),
    hireDate: asString(dto.hire_date),
    lastWorkDate: nullableString(dto.last_work_date),
    username: asString(dto.username),
    enabled: dto.enabled === true || dto.enabled === 1,
  }
}

export interface EmployeeList {
  items: Employee[]
  total: number
  page: number
  size: number
}

export async function fetchEmployees(query: {
  departmentId?: string
  keyword?: string
  page?: number
  size?: number
} = {}): Promise<ApiResult<EmployeeList>> {
  const result = await request<{
    items?: EmployeeDto[]
    total?: number
    page?: number
    size?: number
  }>("GET", "/employees", {
    query: {
      department_id: query.departmentId,
      keyword: query.keyword,
      page: query.page ?? 1,
      size: query.size ?? 100,
    },
  })
  const items = Array.isArray(result.data?.items) ? result.data.items.map(mapEmployee) : []
  return {
    data: {
      items,
      total: result.data?.total ?? items.length,
      page: result.data?.page ?? query.page ?? 1,
      size: result.data?.size ?? query.size ?? 100,
    },
    asOf: result.asOf,
  }
}

export interface CreateEmployeeInput {
  employeeNo: string
  name: string
  departmentId: string
  hireDate: string
  username: string
  password: string
}

export async function createEmployee(input: CreateEmployeeInput): Promise<ApiResult<string>> {
  const result = await request<{ id?: unknown }>("POST", "/employees", {
    body: {
      employee_no: input.employeeNo,
      name: input.name,
      department_id: input.departmentId,
      hire_date: input.hireDate,
      username: input.username,
      password: input.password,
    },
  })
  return { data: idText(result.data?.id), asOf: result.asOf }
}

export async function updateEmployee(
  id: string,
  patch: { lastWorkDate: string } | { enabled: boolean },
): Promise<ApiResult<Employee>> {
  const body =
    "lastWorkDate" in patch ? { last_work_date: patch.lastWorkDate } : { enabled: patch.enabled }
  const result = await request<EmployeeDto>("PATCH", `/employees/${encodeURIComponent(id)}`, {
    body,
  })
  return { data: mapEmployee(result.data), asOf: result.asOf }
}

/* ------------------------------------------------------------------ */
/* 工作日历                                                            */
/* ------------------------------------------------------------------ */

interface CalendarDayDto {
  work_date?: string
  is_workday?: boolean | number
  note?: string | null
}

function mapCalendarDay(dto: CalendarDayDto): CalendarDay {
  return {
    workDate: asString(dto.work_date),
    isWorkday: dto.is_workday === true || dto.is_workday === 1,
    note: nullableString(dto.note),
  }
}

export async function fetchCalendar(month: string): Promise<ApiResult<MonthCalendar>> {
  const result = await request<{
    month?: string
    days?: CalendarDayDto[]
    missing_dates?: string[]
  }>("GET", "/calendar", { query: { month } })
  const days = Array.isArray(result.data?.days) ? result.data.days.map(mapCalendarDay) : []
  return {
    data: {
      month: asString(result.data?.month, month),
      days,
      missingDates: Array.isArray(result.data?.missing_dates)
        ? result.data.missing_dates.filter((item): item is string => typeof item === "string")
        : [],
    },
    asOf: result.asOf,
  }
}

export interface CalendarInitResult {
  month: string
  created: number
  kept: number
}

export async function initCalendar(month: string): Promise<ApiResult<CalendarInitResult>> {
  const result = await request<{ month?: string; created?: number; kept?: number }>(
    "POST",
    "/calendar/init",
    { body: { month } },
  )
  return {
    data: {
      month: asString(result.data?.month, month),
      created: result.data?.created ?? 0,
      kept: result.data?.kept ?? 0,
    },
    asOf: result.asOf,
  }
}

export async function adjustCalendar(
  date: string,
  input: { isWorkday: boolean; note: string | null },
): Promise<ApiResult<CalendarDay>> {
  const result = await request<CalendarDayDto>(
    "PATCH",
    `/calendar/${encodeURIComponent(date)}`,
    { body: { is_workday: input.isWorkday, note: input.note } },
  )
  return { data: mapCalendarDay(result.data), asOf: result.asOf }
}

/* ------------------------------------------------------------------ */
/* 考勤                                                                */
/* ------------------------------------------------------------------ */

function toRequestRecord(raw: unknown): RequestRecord {
  const dto = (raw ?? {}) as Record<string, unknown>
  const kind = dto.kind === "LEAVE" || dto.kind === "FIX_IN" || dto.kind === "FIX_OUT" ? dto.kind : "LEAVE"
  const id = idText(dto.id)
  const workDate = asString(dto.work_date)
  const rawWorkDates = stringList(dto.work_dates)
  const workDates = rawWorkDates.length > 0 ? rawWorkDates : workDate ? [workDate] : []
  const endDate = nullableString(dto.end_date) ?? workDates[workDates.length - 1] ?? workDate
  return {
    id,
    groupId: idText(dto.group_id) || id,
    employeeId: idText(dto.employee_id),
    employeeNo: asString(dto.employee_no),
    employeeName: asString(dto.employee_name),
    departmentId: idText(dto.department_id),
    departmentName: asString(dto.department_name),
    workDate: workDate || workDates[0] || "",
    endDate,
    workDates,
    days:
      typeof dto.days === "number" && Number.isFinite(dto.days)
        ? dto.days
        : workDates.length || (workDate ? 1 : 0),
    kind: kind as RequestKind,
    leaveType: toLeaveType(dto.leave_type),
    proposedTime: nullableString(dto.proposed_time),
    reason: asString(dto.reason),
    status: toRequestStatus(dto.status),
    submittedAt: asString(dto.submitted_at),
    handledBy: dto.handled_by === null || dto.handled_by === undefined ? null : idText(dto.handled_by),
    handlerName: nullableString(dto.handler_name),
    handledAt: nullableString(dto.handled_at),
    reviewComment: nullableString(dto.review_comment),
  }
}

function toDayResult(raw: unknown): DayResult {
  const dto = (raw ?? {}) as Record<string, unknown>
  const list = (value: unknown): unknown[] => (Array.isArray(value) ? value : [])
  return {
    work_date: asString(dto.work_date),
    day_status: (asString(dto.day_status, "REST") as DayResult["day_status"]),
    raw_in: nullableString(dto.raw_in),
    raw_out: nullableString(dto.raw_out),
    effective_in: nullableString(dto.effective_in),
    effective_out: nullableString(dto.effective_out),
    in_source: dto.in_source === "RAW" || dto.in_source === "FIX" ? dto.in_source : null,
    out_source: dto.out_source === "RAW" || dto.out_source === "FIX" ? dto.out_source : null,
    late_minutes: typeof dto.late_minutes === "number" ? dto.late_minutes : null,
    early_minutes: typeof dto.early_minutes === "number" ? dto.early_minutes : null,
    missing_direction:
      dto.missing_direction === "IN" || dto.missing_direction === "OUT"
        ? dto.missing_direction
        : null,
    leave_approved: dto.leave_approved === true,
    leave_type: toLeaveType(dto.leave_type),
    pending_kinds: list(dto.pending_kinds) as DayResult["pending_kinds"],
    allowed_actions: list(dto.allowed_actions) as DayResult["allowed_actions"],
    reasons: list(dto.reasons).filter((item): item is string => typeof item === "string"),
    in_request_id:
      dto.in_request_id === null || dto.in_request_id === undefined
        ? null
        : idText(dto.in_request_id),
    out_request_id:
      dto.out_request_id === null || dto.out_request_id === undefined
        ? null
        : idText(dto.out_request_id),
    leave_request_id:
      dto.leave_request_id === null || dto.leave_request_id === undefined
        ? null
        : idText(dto.leave_request_id),
    requests: list(dto.requests).map(toRequestRecord),
  }
}

export interface PunchResult {
  id: string
  direction: "IN" | "OUT"
  punchedAt: string
  day: DayResult
}

export async function punch(direction: "IN" | "OUT"): Promise<ApiResult<PunchResult>> {
  const result = await request<{
    id?: unknown
    direction?: string
    punched_at?: string
    day?: unknown
  }>("POST", "/punches", { body: { direction } })
  return {
    data: {
      id: idText(result.data?.id),
      direction: result.data?.direction === "OUT" ? "OUT" : "IN",
      punchedAt: asString(result.data?.punched_at),
      day: toDayResult(result.data?.day),
    },
    asOf: result.asOf,
  }
}

export async function fetchAttendanceMonth(
  month: string,
  employeeId?: string,
): Promise<ApiResult<{ month: string; days: DayResult[] }>> {
  const result = await request<{ month?: string; days?: unknown[] }>("GET", "/attendance/month", {
    query: { month, employee_id: employeeId },
  })
  const days = Array.isArray(result.data?.days) ? result.data.days.map(toDayResult) : []
  return {
    data: { month: asString(result.data?.month, month), days },
    asOf: result.asOf,
  }
}

export async function fetchAttendanceDay(
  date: string,
  employeeId?: string,
): Promise<ApiResult<DayResult>> {
  const result = await request<unknown>("GET", "/attendance/day", {
    query: { date, employee_id: employeeId },
  })
  return { data: toDayResult(result.data), asOf: result.asOf }
}

/* ------------------------------------------------------------------ */
/* 申请                                                                */
/* ------------------------------------------------------------------ */

export interface RequestList {
  items: RequestRecord[]
  total: number
  page: number
  size: number
}

export async function fetchRequests(query: {
  month?: string
  status?: RequestStatus
  kind?: RequestKind
  employeeId?: string
  page?: number
  size?: number
} = {}): Promise<ApiResult<RequestList>> {
  const result = await request<{
    items?: unknown[]
    total?: number
    page?: number
    size?: number
  }>("GET", "/requests", {
    query: {
      month: query.month,
      status: query.status,
      kind: query.kind,
      employee_id: query.employeeId,
      page: query.page ?? 1,
      size: query.size ?? 100,
    },
  })
  const items = Array.isArray(result.data?.items) ? result.data.items.map(toRequestRecord) : []
  return {
    data: {
      items,
      total: result.data?.total ?? items.length,
      page: result.data?.page ?? query.page ?? 1,
      size: result.data?.size ?? query.size ?? 100,
    },
    asOf: result.asOf,
  }
}

export type CreateRequestInput =
  | {
      kind: "LEAVE"
      leaveType: LeaveType
      startDate: string
      endDate: string
      reason: string
    }
  | {
      kind: "FIX_IN" | "FIX_OUT"
      workDate: string
      proposedTime?: string
      reason: string
    }

export async function createRequest(input: CreateRequestInput): Promise<ApiResult<RequestRecord>> {
  const body =
    input.kind === "LEAVE"
      ? {
          kind: input.kind,
          leave_type: input.leaveType,
          start_date: input.startDate,
          end_date: input.endDate,
          reason: input.reason,
        }
      : {
          kind: input.kind,
          work_date: input.workDate,
          ...(input.proposedTime ? { proposed_time: input.proposedTime } : {}),
          reason: input.reason,
        }
  const result = await request<unknown>("POST", "/requests", { body })
  return { data: toRequestRecord(result.data), asOf: result.asOf }
}

export async function cancelRequest(id: string): Promise<ApiResult<RequestRecord>> {
  const result = await request<unknown>("POST", `/requests/${encodeURIComponent(id)}/cancel`)
  return { data: toRequestRecord(result.data), asOf: result.asOf }
}

export async function reviewRequest(
  id: string,
  decision: "APPROVED" | "REJECTED",
  comment?: string,
): Promise<ApiResult<RequestRecord>> {
  const result = await request<unknown>("POST", `/requests/${encodeURIComponent(id)}/review`, {
    body: {
      decision,
      ...(comment ? { comment } : {}),
    },
  })
  return { data: toRequestRecord(result.data), asOf: result.asOf }
}

/* ------------------------------------------------------------------ */
/* 加班                                                                */
/* ------------------------------------------------------------------ */

function toOvertimeRecord(raw: unknown): OvertimeRecord {
  const dto = (raw ?? {}) as Record<string, unknown>
  const verificationStatus = dto.verification_status
  const verification: OvertimeVerificationStatus | null =
    verificationStatus === "WAIT_VERIFY" || verificationStatus === "VERIFIED"
      ? verificationStatus
      : null
  return {
    id: idText(dto.id),
    employeeId: idText(dto.employee_id),
    employeeNo: asString(dto.employee_no),
    employeeName: asString(dto.employee_name),
    departmentId: idText(dto.department_id),
    departmentName: asString(dto.department_name),
    workDate: asString(dto.work_date),
    startTime: asString(dto.start_time),
    endTime: asString(dto.end_time),
    reason: asString(dto.reason),
    status: toRequestStatus(dto.status),
    submittedAt: asString(dto.submitted_at),
    handledBy: dto.handled_by === null || dto.handled_by === undefined ? null : idText(dto.handled_by),
    handlerName: nullableString(dto.handler_name),
    handledAt: nullableString(dto.handled_at),
    reviewComment: nullableString(dto.review_comment),
    verificationStatus: verification,
    effectiveIn: nullableString(dto.effective_in),
    effectiveOut: nullableString(dto.effective_out),
    overtimeMinutes: nullableNumber(dto.overtime_minutes),
    overtimeHours: nullableNumber(dto.overtime_hours),
  }
}

export interface OvertimeList {
  items: OvertimeRecord[]
  total: number
  page: number
  size: number
}

export async function fetchOvertimeRequests(query: {
  month?: string
  status?: RequestStatus
  employeeId?: string
  page?: number
  size?: number
} = {}): Promise<ApiResult<OvertimeList>> {
  const result = await request<{
    items?: unknown[]
    total?: number
    page?: number
    size?: number
  }>("GET", "/overtime-requests", {
    query: {
      month: query.month,
      status: query.status,
      employee_id: query.employeeId,
      page: query.page ?? 1,
      size: query.size ?? 100,
    },
  })
  const items = Array.isArray(result.data?.items) ? result.data.items.map(toOvertimeRecord) : []
  return {
    data: {
      items,
      total: result.data?.total ?? items.length,
      page: result.data?.page ?? query.page ?? 1,
      size: result.data?.size ?? query.size ?? 100,
    },
    asOf: result.asOf,
  }
}

export interface CreateOvertimeInput {
  workDate: string
  startTime: string
  endTime: string
  reason: string
}

export async function createOvertimeRequest(
  input: CreateOvertimeInput,
): Promise<ApiResult<OvertimeRecord>> {
  const result = await request<unknown>("POST", "/overtime-requests", {
    body: {
      work_date: input.workDate,
      start_time: input.startTime,
      end_time: input.endTime,
      reason: input.reason,
    },
  })
  return { data: toOvertimeRecord(result.data), asOf: result.asOf }
}

export async function cancelOvertimeRequest(id: string): Promise<ApiResult<OvertimeRecord>> {
  const result = await request<unknown>("POST", `/overtime-requests/${encodeURIComponent(id)}/cancel`)
  return { data: toOvertimeRecord(result.data), asOf: result.asOf }
}

export async function reviewOvertimeRequest(
  id: string,
  decision: "APPROVED" | "REJECTED",
  comment?: string,
): Promise<ApiResult<OvertimeRecord>> {
  const result = await request<unknown>("POST", `/overtime-requests/${encodeURIComponent(id)}/review`, {
    body: {
      decision,
      ...(comment ? { comment } : {}),
    },
  })
  return { data: toOvertimeRecord(result.data), asOf: result.asOf }
}

/* ------------------------------------------------------------------ */
/* 工作台                                                              */
/* ------------------------------------------------------------------ */

export async function fetchDashboardSummary(
  departmentId?: string,
): Promise<ApiResult<DashboardSummary>> {
  const result = await request<Record<string, unknown>>("GET", "/dashboard/summary", {
    query: { department_id: departmentId },
  })
  const dto = (result.data ?? {}) as Record<string, unknown>
  const byType = (dto.on_leave_by_type ?? {}) as Record<string, unknown>
  const breakdown = (dto.pending_breakdown ?? {}) as Record<string, unknown>
  return {
    data: {
      date: asString(dto.date),
      isWorkday: dto.is_workday === true,
      expectedToday: numberOr(dto.expected_today),
      punchedInToday: numberOr(dto.punched_in_today),
      onLeaveToday: numberOr(dto.on_leave_today),
      onLeaveByType: {
        personal: numberOr(byType.personal),
        sick: numberOr(byType.sick),
        annual: numberOr(byType.annual),
      },
      pendingApprovals: numberOr(dto.pending_approvals),
      pendingBreakdown: {
        leave: numberOr(breakdown.leave),
        fix: numberOr(breakdown.fix),
        overtime: numberOr(breakdown.overtime),
      },
    },
    asOf: result.asOf,
  }
}

export async function fetchDashboardTrend(departmentId?: string): Promise<ApiResult<DashboardTrend>> {
  const result = await request<Record<string, unknown>>("GET", "/dashboard/trend", {
    query: { department_id: departmentId },
  })
  const dto = (result.data ?? {}) as Record<string, unknown>
  const points: DashboardTrendPoint[] = Array.isArray(dto.points)
    ? dto.points.map((raw) => {
        const item = (raw ?? {}) as Record<string, unknown>
        const isWorkday = item.is_workday === true
        return {
          date: asString(item.date),
          isWorkday,
          expected: isWorkday ? nullableNumber(item.expected) : null,
          complete: isWorkday ? nullableNumber(item.complete) : null,
          completeRate: isWorkday ? nullableNumber(item.complete_rate) : null,
          abnormalCount: isWorkday ? nullableNumber(item.abnormal_count) : null,
        }
      })
    : []
  return {
    data: {
      from: asString(dto.from),
      to: asString(dto.to),
      points,
    },
    asOf: result.asOf,
  }
}

export async function fetchDashboardAbnormal(query: {
  date: string
  departmentId?: string
}): Promise<ApiResult<DashboardAbnormal>> {
  const result = await request<Record<string, unknown>>("GET", "/dashboard/abnormal", {
    query: { date: query.date, department_id: query.departmentId },
  })
  const dto = (result.data ?? {}) as Record<string, unknown>
  const items: DashboardAbnormalItem[] = Array.isArray(dto.items)
    ? dto.items.map((raw) => {
        const item = (raw ?? {}) as Record<string, unknown>
        const missingDirection =
          item.missing_direction === "IN" || item.missing_direction === "OUT"
            ? item.missing_direction
            : null
        return {
          employeeId: idText(item.employee_id),
          employeeNo: asString(item.employee_no),
          name: asString(item.name),
          departmentId: idText(item.department_id),
          departmentName: asString(item.department_name),
          dayStatus: asString(item.day_status, "ABNORMAL") as DashboardAbnormalItem["dayStatus"],
          lateMinutes: nullableNumber(item.late_minutes),
          earlyMinutes: nullableNumber(item.early_minutes),
          missingDirection,
          reasons: stringList(item.reasons),
        }
      })
    : []
  return {
    data: {
      date: asString(dto.date, query.date),
      total: numberOr(dto.total, items.length),
      items,
    },
    asOf: result.asOf,
  }
}

/* ------------------------------------------------------------------ */
/* 月报                                                                */
/* ------------------------------------------------------------------ */

const REPORT_NUMBER_FIELDS = [
  "work_days",
  "leave_days",
  "normal_days",
  "abnormal_days",
  "missing_days",
  "absent_days",
  "expected_days",
  "complete_days",
  "late_days",
  "early_days",
  "late_minutes",
  "early_minutes",
  "overtime_minutes",
  "overtime_hours",
] as const

function reportNumber(dto: Record<string, unknown>, key: string): number {
  const value = dto[key]
  return typeof value === "number" ? value : Number(value) || 0
}

function toReportRow(raw: unknown): ReportRow {
  const dto = (raw ?? {}) as Record<string, unknown>
  const row = {
    employee_id: idText(dto.employee_id),
    employee_no: asString(dto.employee_no),
    name: asString(dto.name),
    department_id: idText(dto.department_id),
    department_name: asString(dto.department_name),
    complete_rate:
      dto.complete_rate === null || dto.complete_rate === undefined
        ? null
        : Number(dto.complete_rate),
  } as ReportRow
  for (const key of REPORT_NUMBER_FIELDS) row[key] = reportNumber(dto, key)
  return row
}

function toReportTotals(raw: unknown): ReportTotals {
  const dto = (raw ?? {}) as Record<string, unknown>
  const totals = {
    complete_rate:
      dto.complete_rate === null || dto.complete_rate === undefined
        ? null
        : Number(dto.complete_rate),
  } as ReportTotals
  for (const key of REPORT_NUMBER_FIELDS) totals[key] = reportNumber(dto, key)
  return totals
}

const EMPTY_TOTALS: ReportTotals = {
  work_days: 0,
  leave_days: 0,
  normal_days: 0,
  abnormal_days: 0,
  missing_days: 0,
  absent_days: 0,
  expected_days: 0,
  complete_days: 0,
  complete_rate: null,
  late_days: 0,
  early_days: 0,
  late_minutes: 0,
  early_minutes: 0,
  overtime_minutes: 0,
  overtime_hours: 0,
}

export async function fetchMonthlyReport(query: {
  month: string
  departmentId?: string
  employeeId?: string
}): Promise<ApiResult<MonthlyReport>> {
  const result = await request<{
    month?: string
    cutoff_date?: string | null
    rows?: unknown[]
    totals?: unknown
  }>("GET", "/reports/monthly", {
    query: {
      month: query.month,
      department_id: query.departmentId,
      employee_id: query.employeeId,
    },
  })
  const rows = Array.isArray(result.data?.rows) ? result.data.rows.map(toReportRow) : []
  return {
    data: {
      month: asString(result.data?.month, query.month),
      as_of: result.asOf,
      cutoff_date: nullableString(result.data?.cutoff_date),
      rows,
      totals: result.data?.totals ? toReportTotals(result.data.totals) : EMPTY_TOTALS,
    },
    asOf: result.asOf,
  }
}

function parseExportFilename(disposition: string): string | null {
  const utf8 = /filename\*=UTF-8''([^;]+)/i.exec(disposition)
  if (utf8?.[1]) {
    try {
      return decodeURIComponent(utf8[1].trim())
    } catch {
      /* 回退到普通 filename */
    }
  }
  const plain = /filename="?([^";]+)"?/i.exec(disposition)
  return plain?.[1]?.trim() || null
}

export interface ExportFile {
  blob: Blob
  filename: string
}

/** 导出月报 Excel；失败时与服务端 JSON 错误语义保持一致。 */
export async function exportMonthlyReport(query: {
  month: string
  departmentId?: string
}): Promise<ExportFile> {
  const params = new URLSearchParams({ month: query.month })
  if (query.departmentId) params.set("department_id", query.departmentId)
  let response: Response
  try {
    response = await fetch(`${API_BASE}/reports/monthly/export?${params.toString()}`, {
      method: "GET",
      credentials: "include",
      headers: { Accept: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" },
    })
  } catch {
    throw new ApiError({
      status: 0,
      code: "NETWORK_ERROR",
      message: "无法连接到服务，请确认后端已启动并稍后重试",
    })
  }
  if (!response.ok) {
    let payload: unknown = null
    const text = await response.text()
    if (text) {
      try {
        payload = JSON.parse(text)
      } catch {
        payload = null
      }
    }
    const error = errorFromPayload(response.status, payload)
    if (response.status === 401) unauthorizedHandler?.()
    if (response.status === 403 && error.code === "PASSWORD_CHANGE_REQUIRED") {
      passwordChangeRequiredHandler?.()
    }
    throw error
  }
  const blob = await response.blob()
  const filename =
    parseExportFilename(response.headers.get("Content-Disposition") ?? "") ||
    `attendance-monthly-${query.month}.xlsx`
  return { blob, filename }
}
