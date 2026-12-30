import { useEffect, useMemo, useRef, useState } from "react"
import { ChevronRight } from "lucide-react"
import {
  formatDate,
  formatDateWithWeekday,
  formatShortDate,
  weekdayName,
} from "@/lib/date"
import type { DashboardTrend, DashboardTrendPoint } from "@/lib/types"

const PADDING = { top: 28, right: 16, bottom: 36, left: 46 }
const HEIGHT_DESKTOP = 220
const HEIGHT_MOBILE = 200

interface PlotPoint {
  index: number
  point: DashboardTrendPoint
  x: number
  y: number
}

function isValidPoint(point: DashboardTrendPoint): boolean {
  return (
    point.isWorkday &&
    point.completeRate !== null &&
    Number.isFinite(point.completeRate)
  )
}

/** 出勤率 + 异常人数的文本摘要，用于 aria-label、tooltip 与详情条。 */
function pointSummary(point: DashboardTrendPoint): string {
  if (!point.isWorkday) return "休息日"
  if (!isValidPoint(point)) return "无应到人员 · —"
  return `${(point.completeRate ?? 0).toFixed(2)}% · 异常 ${point.abnormalCount ?? 0} 人`
}

/**
 * 近七天出勤率折线图（自绘 SVG，无图表依赖）。
 * - 纵轴固定 0–100%，仅三条水平网格线；休息日/无分母不补 0、不连线；
 * - 每个非空点有 ≥44px 的可聚焦命中区；键盘左右方向键在可绘制的点间移动；
 * - 桌面 hover/focus 显示点旁浮签；所有视口下常驻选中详情条（异常人数按钮打开名单）；
 * - 底部 <details> 提供数据明细，作为无障碍与低数据量回退。
 */
export function DashboardTrendChart({
  trend,
  onOpenAbnormal,
}: {
  trend: DashboardTrend
  onOpenAbnormal: (date: string) => void
}) {
  const containerRef = useRef<HTMLDivElement>(null)
  const pointRefs = useRef<Record<number, HTMLButtonElement | null>>({})
  const [width, setWidth] = useState(560)
  const [selectedIndex, setSelectedIndex] = useState<number | null>(null)
  const [hoverIndex, setHoverIndex] = useState<number | null>(null)
  const points = trend.points

  useEffect(() => {
    const element = containerRef.current
    if (!element) return
    const update = () => setWidth(Math.max(280, Math.floor(element.clientWidth)))
    update()
    const observer = new ResizeObserver(update)
    observer.observe(element)
    return () => observer.disconnect()
  }, [])

  const compact = width < 560
  const height = compact ? HEIGHT_MOBILE : HEIGHT_DESKTOP
  const plotWidth = Math.max(120, width - PADDING.left - PADDING.right)
  const plotHeight = height - PADDING.top - PADDING.bottom

  const plotPoints = useMemo<PlotPoint[]>(
    () =>
      points.flatMap((point, index) => {
        if (!isValidPoint(point)) return []
        const count = points.length
        const x =
          count <= 1
            ? PADDING.left + plotWidth / 2
            : PADDING.left + (plotWidth * index) / (count - 1)
        const rate = Math.min(100, Math.max(0, point.completeRate ?? 0))
        const y = PADDING.top + plotHeight * (1 - rate / 100)
        return [{ index, point, x, y }]
      }),
    [points, plotWidth, plotHeight],
  )

  // 只连接相邻且连续可绘制的点：休息日、无分母工作日处断线。
  const runs = useMemo<PlotPoint[][]>(() => {
    const result: PlotPoint[][] = []
    let current: PlotPoint[] = []
    const validByIndex = new Map(plotPoints.map((item) => [item.index, item]))
    points.forEach((_, index) => {
      const plotted = validByIndex.get(index)
      if (plotted) {
        current.push(plotted)
      } else if (current.length > 0) {
        result.push(current)
        current = []
      }
    })
    if (current.length > 0) result.push(current)
    return result
  }, [points, plotPoints])

  const defaultIndex = useMemo(() => {
    for (let index = points.length - 1; index >= 0; index -= 1) {
      if (isValidPoint(points[index])) return index
    }
    return null
  }, [points])

  useEffect(() => {
    setSelectedIndex(defaultIndex)
    setHoverIndex(null)
  }, [defaultIndex, trend.from, trend.to])

  const activeIndex = selectedIndex ?? defaultIndex
  const activePoint = activeIndex !== null ? points[activeIndex] : null
  const activeValid = activeIndex !== null && activePoint ? isValidPoint(activePoint) : false
  const activeAbnormal = activePoint?.abnormalCount ?? null
  const hoveredPoint =
    hoverIndex !== null
      ? (plotPoints.find((item) => item.index === hoverIndex) ?? null)
      : null

  const figureLabel = useMemo(() => {
    if (points.length === 0) return "近七天出勤率：暂无数据"
    const parts = points.map((point) => `${formatDateWithWeekday(point.date)} ${pointSummary(point)}`)
    return `近七天出勤率折线图。${parts.join("；")}`
  }, [points])

  if (points.length === 0) {
    return (
      <div className="flex min-h-[160px] items-center justify-center rounded-xl border border-dashed bg-card px-4 text-center text-[12px] leading-5 text-muted-foreground">
        暂无近七天数据
      </div>
    )
  }

  function moveSelection(fromIndex: number, direction: -1 | 1) {
    for (let i = fromIndex + direction; i >= 0 && i < points.length; i += direction) {
      if (isValidPoint(points[i])) {
        setSelectedIndex(i)
        pointRefs.current[i]?.focus()
        break
      }
    }
  }

  const tooltipLeft = hoveredPoint
    ? Math.min(Math.max(hoveredPoint.x, 76), Math.max(76, width - 76))
    : 0

  return (
    <figure aria-label={figureLabel} className="m-0">
      {/* 选中详情条：常驻固定高度，位于绘图区上方；null 时给文字说明。 */}
      <div className="mb-2 flex h-8 items-center justify-between gap-2">
        {activePoint ? (
          activeValid ? (
            <>
              <span className="flex min-w-0 items-center gap-2 text-[12px] text-muted-foreground">
                <span className="truncate">{formatDateWithWeekday(activePoint.date)}</span>
                <span className="text-[14px] font-semibold tabular-nums text-foreground">
                  {(activePoint.completeRate ?? 0).toFixed(2)}%
                </span>
              </span>
              {activeAbnormal !== null && activeAbnormal > 0 ? (
                <button
                  type="button"
                  onClick={() => onOpenAbnormal(activePoint.date)}
                  aria-label={`查看 ${formatDate(activePoint.date)} 异常职工名单，共 ${activeAbnormal} 人`}
                  className="relative -mr-2 inline-flex h-8 shrink-0 items-center gap-1 rounded-md px-2 text-[12px] font-medium text-status-abnormal outline-none transition-colors duration-150 ease-out-strong after:absolute after:-inset-y-1.5 after:inset-x-0 after:content-[''] hover:bg-status-abnormal-soft focus-visible:ring-2 focus-visible:ring-foreground focus-visible:ring-offset-2 focus-visible:ring-offset-card"
                >
                  异常 {activeAbnormal} 人
                  <ChevronRight className="size-3" aria-hidden="true" />
                </button>
              ) : (
                <span className="shrink-0 text-[12px] text-muted-foreground">异常 0 人</span>
              )}
            </>
          ) : (
            <>
              <span className="text-[12px] text-muted-foreground">
                {formatDateWithWeekday(activePoint.date)}
              </span>
              <span className="text-[12px] text-muted-foreground">
                {pointSummary(activePoint)}
              </span>
            </>
          )
        ) : (
          <span className="text-[12px] text-muted-foreground">
            近七天均为休息日或无可统计的工作日
          </span>
        )}
      </div>

      <div ref={containerRef} className="relative w-full">
        <div className="relative" style={{ height }}>
          <svg
            width={width}
            height={height}
            viewBox={`0 0 ${width} ${height}`}
            aria-hidden="true"
            className="block"
          >
            {[0, 50, 100].map((tick) => {
              const y = PADDING.top + plotHeight * (1 - tick / 100)
              return (
                <g key={tick}>
                  <line
                    x1={PADDING.left}
                    x2={width - PADDING.right}
                    y1={y}
                    y2={y}
                    stroke="var(--border)"
                    strokeWidth={1}
                  />
                  <text
                    x={PADDING.left - 8}
                    y={y}
                    textAnchor="end"
                    dominantBaseline="middle"
                    fontSize={12}
                    style={{ fill: "var(--muted-foreground)" }}
                  >
                    {tick}%
                  </text>
                </g>
              )
            })}

            {runs.map((run) =>
              run.length >= 2 ? (
                <polyline
                  key={`run-${run[0].index}`}
                  points={run.map((item) => `${item.x},${item.y}`).join(" ")}
                  fill="none"
                  stroke="var(--foreground)"
                  strokeWidth={2}
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
              ) : null,
            )}

            {plotPoints.map((item) => {
              const active = item.index === activeIndex
              return (
                <circle
                  key={item.point.date}
                  cx={item.x}
                  cy={item.y}
                  r={active ? 4.5 : 3}
                  fill={active ? "var(--brand)" : "var(--card)"}
                  stroke={active ? "var(--card)" : "var(--foreground)"}
                  strokeWidth={active ? 2 : 1.5}
                  className="transition-[r,fill,stroke] duration-150 ease-out-strong"
                />
              )
            })}

            {points.map((point, index) => {
              const x =
                points.length <= 1
                  ? PADDING.left + plotWidth / 2
                  : PADDING.left + (plotWidth * index) / (points.length - 1)
              return (
                <g key={`label-${point.date}`}>
                  <text
                    x={x}
                    y={height - 17}
                    textAnchor="middle"
                    fontSize={12}
                    style={{ fill: "var(--muted-foreground)" }}
                  >
                    {formatShortDate(point.date)}
                  </text>
                  {!point.isWorkday && (
                    <text
                      x={x}
                      y={height - 3}
                      textAnchor="middle"
                      fontSize={12}
                      style={{ fill: "var(--muted-foreground)" }}
                    >
                      休
                    </text>
                  )}
                </g>
              )
            })}
          </svg>

          {plotPoints.map((item) => {
            const point = item.point
            const dateLabel = formatDateWithWeekday(point.date)
            const rate = (point.completeRate ?? 0).toFixed(2)
            return (
              <button
                key={`hit-${point.date}`}
                ref={(node) => {
                  pointRefs.current[item.index] = node
                }}
                type="button"
                className="absolute -translate-x-1/2 -translate-y-1/2 rounded-full outline-none focus-visible:ring-2 focus-visible:ring-foreground focus-visible:ring-offset-2 focus-visible:ring-offset-card"
                style={{ left: item.x, top: item.y, width: 44, height: 44 }}
                aria-label={`${dateLabel}，出勤率 ${rate}%，异常 ${point.abnormalCount ?? 0} 人`}
                aria-pressed={selectedIndex === item.index}
                onClick={() => setSelectedIndex(item.index)}
                onKeyDown={(event) => {
                  if (event.key === "ArrowLeft") {
                    event.preventDefault()
                    moveSelection(item.index, -1)
                  } else if (event.key === "ArrowRight") {
                    event.preventDefault()
                    moveSelection(item.index, 1)
                  }
                }}
                onMouseEnter={() => setHoverIndex(item.index)}
                onMouseLeave={() => setHoverIndex(null)}
                onFocus={() => setHoverIndex(item.index)}
                onBlur={() => setHoverIndex(null)}
              />
            )
          })}

          {hoveredPoint && (
            <div
              className="pointer-events-none absolute z-10 hidden -translate-x-1/2 -translate-y-full animate-in whitespace-nowrap rounded-md border bg-popover px-1.5 py-0.5 text-[12px] leading-4 text-foreground shadow duration-150 ease-out-strong fade-in-0 sm:block"
              style={{ left: tooltipLeft, top: hoveredPoint.y - 10 }}
              aria-hidden="true"
            >
              {(hoveredPoint.point.completeRate ?? 0).toFixed(2)}% · 异常{" "}
              {hoveredPoint.point.abnormalCount ?? 0} 人
            </div>
          )}
        </div>
      </div>

      <details className="mt-3 rounded-lg border bg-card px-3 py-2 text-[12px] leading-5">
        <summary className="cursor-pointer select-none rounded-sm font-medium text-muted-foreground outline-none transition-colors duration-150 ease-out-strong hover:text-foreground focus-visible:ring-2 focus-visible:ring-foreground focus-visible:ring-offset-2 focus-visible:ring-offset-card">
          数据明细
        </summary>
        <div className="mt-2 overflow-x-auto">
          <table className="w-full min-w-[300px] text-left">
            <caption className="sr-only">近七天出勤率明细</caption>
            <thead className="text-muted-foreground">
              <tr className="border-b">
                <th scope="col" className="py-1.5 pr-2 font-medium">日期</th>
                <th scope="col" className="py-1.5 pr-2 font-medium">星期</th>
                <th scope="col" className="py-1.5 pr-2 font-medium">出勤率</th>
                <th scope="col" className="py-1.5 text-right font-medium">异常人数</th>
              </tr>
            </thead>
            <tbody>
              {points.map((point) => (
                <tr key={point.date} className="border-b border-border/60 last:border-b-0">
                  <td className="py-1.5 pr-2 whitespace-nowrap tabular-nums">
                    {formatDate(point.date)}
                  </td>
                  <td className="py-1.5 pr-2 whitespace-nowrap">{weekdayName(point.date)}</td>
                  {!point.isWorkday ? (
                    <td colSpan={2} className="py-1.5 text-muted-foreground">休息日</td>
                  ) : (
                    <>
                      <td className="py-1.5 pr-2 tabular-nums">
                        {point.completeRate === null
                          ? "—"
                          : `${point.completeRate.toFixed(2)}%`}
                      </td>
                      <td className="py-1.5 text-right tabular-nums">
                        {point.abnormalCount === null ? "—" : point.abnormalCount}
                      </td>
                    </>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </details>
    </figure>
  )
}
