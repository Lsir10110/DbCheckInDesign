import {
  CalendarClock,
  CalendarMinus,
  CircleCheck,
  CircleDashed,
  CircleSlash,
  CircleX,
  Clock3,
  Coffee,
  BadgeCheck,
  Hourglass,
  LogIn,
  LogOut,
  PencilLine,
  Timer,
  TriangleAlert,
  Undo2,
  type LucideIcon,
} from "lucide-react"
import type {
  DayAction,
  DayStatus,
  LeaveType,
  OvertimeVerificationStatus,
  RequestKind,
  RequestStatus,
} from "./types"

export interface StatusMeta {
  label: string
  icon: LucideIcon
  text: string
  bg: string
  border: string
  dot: string
}

export const DAY_STATUS_META: Record<DayStatus, StatusMeta> = {
  NORMAL: {
    label: "正常",
    icon: CircleCheck,
    text: "text-status-normal",
    bg: "bg-status-normal-soft",
    border: "border-status-normal/25",
    dot: "bg-status-normal",
  },
  ABNORMAL: {
    label: "异常",
    icon: TriangleAlert,
    text: "text-status-abnormal",
    bg: "bg-status-abnormal-soft",
    border: "border-status-abnormal/25",
    dot: "bg-status-abnormal",
  },
  MISSING: {
    label: "缺卡",
    icon: CircleDashed,
    text: "text-status-missing",
    bg: "bg-status-missing-soft",
    border: "border-status-missing/25",
    dot: "bg-status-missing",
  },
  ABSENT: {
    label: "缺勤",
    icon: CircleX,
    text: "text-status-absent",
    bg: "bg-status-absent-soft",
    border: "border-status-absent/25",
    dot: "bg-status-absent",
  },
  LEAVE: {
    label: "请假",
    icon: CalendarMinus,
    text: "text-status-leave",
    bg: "bg-status-leave-soft",
    border: "border-status-leave/25",
    dot: "bg-status-leave",
  },
  TODAY: {
    label: "今天",
    icon: Clock3,
    text: "text-foreground",
    bg: "bg-[#f7f5f0]",
    border: "border-foreground/20",
    dot: "bg-[var(--brand)]",
  },
  REST: {
    label: "休息",
    icon: Coffee,
    text: "text-status-rest",
    bg: "bg-status-rest-soft",
    border: "border-status-rest/20",
    dot: "bg-status-rest",
  },
  FUTURE: {
    label: "未到日期",
    icon: CalendarClock,
    text: "text-status-rest",
    bg: "bg-status-rest-soft",
    border: "border-status-rest/20",
    dot: "bg-status-rest",
  },
  OUTSIDE: {
    label: "不在职",
    icon: CircleSlash,
    text: "text-status-rest",
    bg: "bg-status-rest-soft",
    border: "border-status-rest/20",
    dot: "bg-status-rest",
  },
}

export const REQUEST_KIND_META: Record<RequestKind, { label: string; icon: LucideIcon }> = {
  LEAVE: { label: "请假", icon: CalendarMinus },
  FIX_IN: { label: "补上班卡", icon: LogIn },
  FIX_OUT: { label: "补下班卡", icon: LogOut },
}

export const LEAVE_TYPE_META: Record<LeaveType, { label: string }> = {
  PERSONAL: { label: "事假" },
  SICK: { label: "病假" },
  ANNUAL: { label: "年假" },
}

export const LEAVE_TYPE_ORDER: LeaveType[] = ["PERSONAL", "SICK", "ANNUAL"]

export function leaveTypeLabel(type: LeaveType | null | undefined): string {
  if (!type) return "请假"
  return LEAVE_TYPE_META[type]?.label ?? "请假"
}

export const REQUEST_STATUS_META: Record<RequestStatus, StatusMeta> = {
  PENDING: {
    label: "待审批",
    icon: Clock3,
    text: "text-status-abnormal",
    bg: "bg-status-abnormal-soft",
    border: "border-status-abnormal/25",
    dot: "bg-status-abnormal",
  },
  APPROVED: {
    label: "已通过",
    icon: CircleCheck,
    text: "text-status-normal",
    bg: "bg-status-normal-soft",
    border: "border-status-normal/25",
    dot: "bg-status-normal",
  },
  REJECTED: {
    label: "已驳回",
    icon: CircleX,
    text: "text-status-absent",
    bg: "bg-status-absent-soft",
    border: "border-status-absent/25",
    dot: "bg-status-absent",
  },
  CANCELLED: {
    label: "已撤回",
    icon: Undo2,
    text: "text-status-rest",
    bg: "bg-status-rest-soft",
    border: "border-status-rest/20",
    dot: "bg-status-rest",
  },
}

export const DAY_ACTION_META: Record<DayAction, { label: string; icon: LucideIcon }> = {
  PUNCH_IN: { label: "打上班卡", icon: LogIn },
  PUNCH_OUT: { label: "打下班卡", icon: LogOut },
  APPLY_LEAVE: { label: "申请请假", icon: CalendarMinus },
  APPLY_FIX_IN: { label: "申请补上班卡", icon: PencilLine },
  APPLY_FIX_OUT: { label: "申请补下班卡", icon: PencilLine },
}

export const OVERTIME_KIND_META: { label: string; icon: LucideIcon } = {
  label: "加班",
  icon: Timer,
}

export const OVERTIME_STATUS_META: Record<RequestStatus, StatusMeta> = {
  PENDING: { ...REQUEST_STATUS_META.PENDING, label: "待审批" },
  APPROVED: { ...REQUEST_STATUS_META.APPROVED, label: "已批准" },
  REJECTED: { ...REQUEST_STATUS_META.REJECTED, label: "已驳回" },
  CANCELLED: { ...REQUEST_STATUS_META.CANCELLED, label: "已撤回" },
}

export const OVERTIME_VERIFICATION_META: Record<OvertimeVerificationStatus, StatusMeta> = {
  WAIT_VERIFY: {
    label: "待核实",
    icon: Hourglass,
    text: "text-status-abnormal",
    bg: "bg-status-abnormal-soft",
    border: "border-status-abnormal/25",
    dot: "bg-status-abnormal",
  },
  VERIFIED: {
    label: "已核定",
    icon: BadgeCheck,
    text: "text-status-normal",
    bg: "bg-status-normal-soft",
    border: "border-status-normal/25",
    dot: "bg-status-normal",
  },
}

export const DAY_STATUS_ORDER: DayStatus[] = [
  "NORMAL",
  "ABNORMAL",
  "MISSING",
  "ABSENT",
  "LEAVE",
  "TODAY",
  "REST",
  "FUTURE",
  "OUTSIDE",
]
