import type { LucideIcon } from "lucide-react"
import { cn } from "cn"

export interface MetricItem {
  label: string
  value: string
  hint?: string
  icon?: LucideIcon
  tone?: "default" | "normal" | "abnormal" | "muted"
}

const TONE_CLASS: Record<NonNullable<MetricItem["tone"]>, string> = {
  default: "text-foreground",
  normal: "text-status-normal",
  abnormal: "text-status-abnormal",
  muted: "text-muted-foreground",
}

export function MetricStrip({
  items,
  className,
}: {
  items: MetricItem[]
  className?: string
}) {
  return (
    <div
      className={cn(
        "grid gap-px overflow-hidden rounded-xl border bg-border",
        items.length === 3
          ? "grid-cols-1 sm:grid-cols-3"
          : items.length === 5
            ? "grid-cols-2 lg:grid-cols-5"
            : "grid-cols-2 lg:grid-cols-4",
        className,
      )}
    >
      {items.map((item) => {
        const Icon = item.icon
        return (
          <div key={item.label} className="min-w-0 bg-card px-4 py-4 sm:px-5">
            <div className="flex items-center gap-1.5 text-[12px] font-medium leading-4 text-muted-foreground">
              {Icon && <Icon className="size-3.5 shrink-0" aria-hidden="true" />}
              <span className="truncate">{item.label}</span>
            </div>
            <p
              className={cn(
                "mt-2 truncate text-[25px] font-semibold leading-none tracking-[-0.04em] tabular-nums",
                TONE_CLASS[item.tone ?? "default"],
              )}
            >
              {item.value}
            </p>
            {item.hint && (
              <p className="mt-2 truncate text-[12px] leading-4 text-muted-foreground">
                {item.hint}
              </p>
            )}
          </div>
        )
      })}
    </div>
  )
}
