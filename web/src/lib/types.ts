export type Role = "EMPLOYEE" | "ADMIN"

export type DayStatus =
  | "OUTSIDE"
  | "REST"
  | "FUTURE"
  | "TODAY"
  | "LEAVE"
  | "ABSENT"
  | "MISSING"
  | "ABNORMAL"
  | "NORMAL"

export type CardSource = "RAW" | "FIX"

export type RequestKind = "LEAVE" | "FIX_IN" | "FIX_OUT"

export type RequestStatus = "PENDING" | "APPROVED" | "REJECTED" | "CANCELLED"

export type LeaveType = "PERSONAL" | "SICK" | "ANNUAL"

export type OvertimeVerificationStatus = "WAIT_VERIFY" | "VERIFIED"

export type DayAction =
  | "PUNCH_IN"
  | "PUNCH_OUT"
  | "APPLY_LEAVE"
  | "APPLY_FIX_IN"
  | "APPLY_FIX_OUT"

export interface Department {
  id: string
  name: string
}

export interface Employee {
  id: string
  employeeNo: string
  name: string
  departmentId: string
  departmentName: string
  hireDate: string
  lastWorkDate: string | null
  username: string
  enabled: boolean
}

export interface CalendarDay {
  workDate: string
  isWorkday: boolean
  note: string | null
}

export interface MonthCalendar {
  month: string
  days: CalendarDay[]
  missingDates: string[]
}

export interface RequestRecord {
  id: string
  groupId: string
  employeeId: string
  employeeNo: string
  employeeName: string
  departmentId: string
  departmentName: string
  /** 最小计入工作日（多日假为开始日期）。 */
  workDate: string
  /** 最大计入工作日（单日申请与 workDate 相同）。 */
  endDate: string
  workDates: string[]
  days: number
  kind: RequestKind
  leaveType: LeaveType | null
  proposedTime: string | null
  reason: string
  status: RequestStatus
  submittedAt: string
  handledBy: string | null
  handlerName: string | null
  handledAt: string | null
  reviewComment: string | null
}

export interface DayResult {
  work_date: string
  day_status: DayStatus
  raw_in: string | null
  raw_out: string | null
  effective_in: string | null
  effective_out: string | null
  in_source: CardSource | null
  out_source: CardSource | null
  late_minutes: number | null
  early_minutes: number | null
  missing_direction: "IN" | "OUT" | null
  leave_approved: boolean
  leave_type: LeaveType | null
  pending_kinds: RequestKind[]
  allowed_actions: DayAction[]
  reasons: string[]
  in_request_id: string | null
  out_request_id: string | null
  leave_request_id: string | null
  requests: RequestRecord[]
}

export interface ReportRow {
  employee_id: string
  employee_no: string
  name: string
  department_id: string
  department_name: string
  work_days: number
  leave_days: number
  normal_days: number
  abnormal_days: number
  missing_days: number
  absent_days: number
  expected_days: number
  complete_days: number
  complete_rate: number | null
  late_days: number
  early_days: number
  late_minutes: number
  early_minutes: number
  overtime_minutes: number
  overtime_hours: number
}

export interface ReportTotals {
  work_days: number
  leave_days: number
  normal_days: number
  abnormal_days: number
  missing_days: number
  absent_days: number
  expected_days: number
  complete_days: number
  complete_rate: number | null
  late_days: number
  early_days: number
  late_minutes: number
  early_minutes: number
  overtime_minutes: number
  overtime_hours: number
}

export interface MonthlyReport {
  month: string
  as_of: string
  cutoff_date: string | null
  rows: ReportRow[]
  totals: ReportTotals
}

export interface AuthSession {
  role: Role
  username: string
  employeeId: string | null
  name: string | null
  employeeNo: string | null
  departmentId: string | null
  departmentName: string | null
  mustChangePassword: boolean
}

export interface OvertimeRecord {
  id: string
  employeeId: string
  employeeNo: string
  employeeName: string
  departmentId: string
  departmentName: string
  workDate: string
  startTime: string
  endTime: string
  reason: string
  status: RequestStatus
  submittedAt: string
  handledBy: string | null
  handlerName: string | null
  handledAt: string | null
  reviewComment: string | null
  verificationStatus: OvertimeVerificationStatus | null
  effectiveIn: string | null
  effectiveOut: string | null
  overtimeMinutes: number | null
  overtimeHours: number | null
}

export interface PasswordResetResult {
  employeeId: string
  username: string
  temporaryPassword: string
}

export interface DashboardSummary {
  date: string
  isWorkday: boolean
  expectedToday: number
  punchedInToday: number
  onLeaveToday: number
  onLeaveByType: { personal: number; sick: number; annual: number }
  pendingApprovals: number
  pendingBreakdown: { leave: number; fix: number; overtime: number }
}

export interface DashboardTrendPoint {
  date: string
  isWorkday: boolean
  expected: number | null
  complete: number | null
  completeRate: number | null
  abnormalCount: number | null
}

export interface DashboardTrend {
  from: string
  to: string
  points: DashboardTrendPoint[]
}

export interface DashboardAbnormalItem {
  employeeId: string
  employeeNo: string
  name: string
  departmentId: string
  departmentName: string
  dayStatus: DayStatus
  lateMinutes: number | null
  earlyMinutes: number | null
  missingDirection: "IN" | "OUT" | null
  reasons: string[]
}

export interface DashboardAbnormal {
  date: string
  total: number
  items: DashboardAbnormalItem[]
}
