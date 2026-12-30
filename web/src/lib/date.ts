export const SHIFT_START = "09:00:00"
export const SHIFT_END = "18:00:00"

export const WEEKDAY_LABELS = ["周一", "周二", "周三", "周四", "周五", "周六", "周日"] as const

/** 浏览器侧仅用于“初始默认值”和定时器；判定一律以服务端 as_of 为准。 */
export function shanghaiToday(): string {
  return new Date(Date.now() + 8 * 3600 * 1000).toISOString().slice(0, 10)
}

export function shanghaiMonth(): string {
  return shanghaiToday().slice(0, 7)
}

/** as_of 形如 2026-06-13T10:00:00+08:00。 */
export function serverToday(asOf: string | null | undefined): string {
  return asOf ? asOf.slice(0, 10) : shanghaiToday()
}

export function serverMonth(asOf: string | null | undefined): string {
  return serverToday(asOf).slice(0, 7)
}

export function serverTime(asOf: string | null | undefined): string {
  return asOf ? asOf.slice(11, 19) : ""
}

export function pad2(value: number): string {
  return String(value).padStart(2, "0")
}

export function parseDateParts(date: string): { year: number; month: number; day: number } {
  const [year, month, day] = date.split("-").map(Number)
  return { year, month, day }
}

function toUtcDate(date: string): Date {
  const { year, month, day } = parseDateParts(date)
  return new Date(Date.UTC(year, month - 1, day))
}

/** Monday-first weekday index: 0 = 周一 ... 6 = 周日 */
export function weekdayIndex(date: string): number {
  return (toUtcDate(date).getUTCDay() + 6) % 7
}

export function weekdayName(date: string): string {
  return WEEKDAY_LABELS[weekdayIndex(date)]
}

export function monthOf(date: string): string {
  return date.slice(0, 7)
}

export function formatDate(date: string): string {
  const { month, day } = parseDateParts(date)
  return `${month}月${day}日`
}

export function formatDateWithWeekday(date: string): string {
  return `${formatDate(date)} · ${weekdayName(date)}`
}

/** 起止日期展示：单日带星期，多日为“M月D日–M月D日”。 */
export function formatDateRange(start: string, end: string): string {
  if (!start) return "—"
  if (!end || end === start) return formatDateWithWeekday(start)
  return `${formatDate(start)}–${formatDate(end)}`
}

/** 折线图横轴短日期，例如 6/12。 */
export function formatShortDate(date: string): string {
  const { month, day } = parseDateParts(date)
  return `${month}/${day}`
}

/** 日期加减自然日（YYYY-MM-DD，按 UTC 计算，避免浏览器时区导致跨日偏移）。 */
export function addDays(date: string, delta: number): string {
  const { year, month, day } = parseDateParts(date)
  const value = new Date(Date.UTC(year, month - 1, day + delta))
  return `${value.getUTCFullYear()}-${pad2(value.getUTCMonth() + 1)}-${pad2(value.getUTCDate())}`
}

/** 起止日期含首尾的自然日天数；任一侧为空或格式异常时返回 0。 */
export function inclusiveDays(start: string, end: string): number {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(start) || !/^\d{4}-\d{2}-\d{2}$/.test(end)) return 0
  const startParts = parseDateParts(start)
  const endParts = parseDateParts(end)
  const startUtc = Date.UTC(startParts.year, startParts.month - 1, startParts.day)
  const endUtc = Date.UTC(endParts.year, endParts.month - 1, endParts.day)
  return Math.round((endUtc - startUtc) / 86_400_000) + 1
}

export function formatMonth(month: string): string {
  const [year, monthNumber] = month.split("-").map(Number)
  return `${year}年${monthNumber}月`
}

export function daysInMonth(month: string): number {
  const [year, monthNumber] = month.split("-").map(Number)
  return new Date(Date.UTC(year, monthNumber, 0)).getUTCDate()
}

export function monthBounds(month: string): { start: string; end: string } {
  const total = daysInMonth(month)
  return { start: `${month}-01`, end: `${month}-${pad2(total)}` }
}

export function shiftMonth(month: string, delta: number): string {
  const [year, monthNumber] = month.split("-").map(Number)
  const next = new Date(Date.UTC(year, monthNumber - 1 + delta, 1))
  return `${next.getUTCFullYear()}-${pad2(next.getUTCMonth() + 1)}`
}

export function buildMonthGrid(month: string): (string | null)[] {
  const total = daysInMonth(month)
  const leading = weekdayIndex(`${month}-01`)
  const cells: (string | null)[] = Array.from({ length: leading }, () => null)
  for (let day = 1; day <= total; day += 1) {
    cells.push(`${month}-${pad2(day)}`)
  }
  while (cells.length % 7 !== 0) {
    cells.push(null)
  }
  return cells
}

export function previousDay(date: string): string {
  const previous = toUtcDate(date)
  previous.setUTCDate(previous.getUTCDate() - 1)
  return previous.toISOString().slice(0, 10)
}

export function timeToSeconds(time: string): number {
  const [hours, minutes, seconds] = time.split(":").map(Number)
  return hours * 3600 + minutes * 60 + (seconds ?? 0)
}

export function formatTime(time: string | null | undefined): string {
  if (!time) return "—"
  return time.slice(0, 5)
}

export function ceilMinutes(seconds: number): number {
  if (seconds <= 0) return 0
  return Math.ceil(seconds / 60)
}

export function lateMinutesFor(checkIn: string): number {
  return ceilMinutes(timeToSeconds(checkIn) - timeToSeconds(SHIFT_START))
}

export function earlyMinutesFor(checkOut: string): number {
  return ceilMinutes(timeToSeconds(SHIFT_END) - timeToSeconds(checkOut))
}

export function formatTimestamp(timestamp: string): string {
  return `${formatDate(timestamp.slice(0, 10))} ${timestamp.slice(11, 16)}`
}

export function formatPercent(rate: number | null): string {
  if (rate === null) return "—"
  return `${rate.toFixed(2)}%`
}

export function normalizeTimeInput(value: string): string {
  const trimmed = value.trim()
  if (/^\d{2}:\d{2}$/.test(trimmed)) return `${trimmed}:00`
  return trimmed
}
