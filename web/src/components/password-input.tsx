import { useState, type ComponentProps } from "react"
import { Eye, EyeOff } from "lucide-react"
import { cn } from "cn"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"

type PasswordInputProps = Omit<ComponentProps<typeof Input>, "type"> & {
  /** 读屏显隐按钮使用的字段名，如“新密码”。 */
  fieldLabel?: string
}

/** 带显隐切换的密码输入框；显隐按钮保留可访问名称与状态。 */
export function PasswordInput({
  className,
  id,
  fieldLabel = "密码",
  ...props
}: PasswordInputProps) {
  const [visible, setVisible] = useState(false)
  const toggleId = id ? `${id}-visibility` : undefined
  return (
    <div className="relative">
      <Input
        {...props}
        id={id}
        type={visible ? "text" : "password"}
        className={cn("pr-10", className)}
      />
      <Button
        type="button"
        variant="ghost"
        size="icon-sm"
        id={toggleId}
        className="absolute top-1/2 right-0 size-10 -translate-y-1/2 text-muted-foreground hover:text-foreground"
        aria-label={visible ? `隐藏${fieldLabel}` : `显示${fieldLabel}`}
        aria-pressed={visible}
        aria-controls={id}
        onClick={() => setVisible((value) => !value)}
      >
        {visible ? (
          <EyeOff className="size-3.5" aria-hidden="true" />
        ) : (
          <Eye className="size-3.5" aria-hidden="true" />
        )}
      </Button>
    </div>
  )
}
