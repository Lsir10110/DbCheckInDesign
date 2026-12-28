import { cn } from "cn"
import type { StatusMeta } from "@/lib/status"

export function StatusPill({
  meta,
  className,
  showIcon = true,
}: {
  meta: StatusMeta
  className?: string
  showIcon?: boolean
}) {
  const Icon = meta.icon
  return (
    <span
      className={cn(
        "inline-flex h-5 shrink-0 items-center gap-1 rounded-md border px-1.5 text-[12px] font-medium leading-none whitespace-nowrap",
        meta.text,
        meta.bg,
        meta.border,
        className,
      )}
    >
      {showIcon && <Icon className="size-3" strokeWidth={2.25} aria-hidden="true" />}
      {meta.label}
    </span>
  )
}
