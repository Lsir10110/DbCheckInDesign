import { ChevronLeft, ChevronRight } from "lucide-react"
import { cn } from "cn"
import { Button } from "@/components/ui/button"
import { formatMonth, shiftMonth } from "@/lib/date"

export function MonthSwitcher({
  month,
  onChange,
  className,
}: {
  month: string
  onChange: (month: string) => void
  className?: string
}) {
  return (
    <div className={cn("flex items-center gap-1", className)}>
      <Button
        type="button"
        variant="outline"
        size="icon"
        aria-label="上个月"
        className="size-10 text-muted-foreground sm:size-9"
        onClick={() => onChange(shiftMonth(month, -1))}
      >
        <ChevronLeft />
      </Button>
      <span
        className="min-w-[92px] select-none text-center text-sm font-medium tracking-[-0.01em] text-foreground tabular-nums"
        aria-live="polite"
      >
        {formatMonth(month)}
      </span>
      <Button
        type="button"
        variant="outline"
        size="icon"
        aria-label="下个月"
        className="size-10 text-muted-foreground sm:size-9"
        onClick={() => onChange(shiftMonth(month, 1))}
      >
        <ChevronRight />
      </Button>
    </div>
  )
}
