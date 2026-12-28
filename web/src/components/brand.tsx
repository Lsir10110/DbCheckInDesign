import { CalendarCheck2 } from "lucide-react"
import { cn } from "cn"

export function Brand({
  compact = false,
  className,
}: {
  compact?: boolean
  className?: string
}) {
  return (
    <div className={cn("flex min-w-0 items-center gap-2.5", className)}>
      <span className="flex size-9 shrink-0 items-center justify-center rounded-[10px] bg-brand text-[#fffdfa] shadow-[inset_0_1px_0_rgba(255,255,255,0.18),0_1px_2px_rgba(28,29,32,0.12)]">
        <CalendarCheck2 className="size-[18px]" strokeWidth={2} aria-hidden="true" />
      </span>
      <span className="flex min-w-0 flex-col leading-none">
        <span className="text-[17px] font-semibold tracking-[-0.02em] text-foreground">
          出勤簿
        </span>
        {!compact && (
          <span className="mt-1.5 text-[12px] font-medium text-muted-foreground">
            职工考勤管理
          </span>
        )}
      </span>
    </div>
  )
}
