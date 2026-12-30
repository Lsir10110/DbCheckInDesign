import { useEffect, useState } from "react"
import { Check, Copy, KeyRound, TriangleAlert } from "lucide-react"
import { FormError } from "@/components/query-state"
import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { Spinner } from "@/components/ui/spinner"
import { resetEmployeePassword, toApiError, type ApiError } from "@/lib/api"
import { copyTextToClipboard } from "@/lib/clipboard"
import type { Employee } from "@/lib/types"

type Step = "confirm" | "result"

/**
 * 管理员重置职工密码：同一 Dialog 内先确认、成功后就地展示一次性临时密码。
 * 关闭即清空临时密码，不写入 toast/URL/控制台，也不提供再次查看入口。
 */
export function ResetPasswordDialog({
  open,
  onOpenChange,
  employee,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  employee: Employee | null
}) {
  const [step, setStep] = useState<Step>("confirm")
  const [pending, setPending] = useState(false)
  const [error, setError] = useState<ApiError | null>(null)
  const [temporaryPassword, setTemporaryPassword] = useState("")
  const [copied, setCopied] = useState(false)
  const [copyError, setCopyError] = useState("")

  useEffect(() => {
    if (open) {
      setStep("confirm")
      setPending(false)
      setError(null)
      setTemporaryPassword("")
      setCopied(false)
      setCopyError("")
    } else {
      setTemporaryPassword("")
      setCopied(false)
      setCopyError("")
      setError(null)
    }
  }, [open])

  useEffect(() => {
    if (!copied) return
    const timer = window.setTimeout(() => setCopied(false), 2000)
    return () => window.clearTimeout(timer)
  }, [copied])

  if (!employee) return null

  function handleOpenChange(next: boolean) {
    if (pending) return
    if (!next) {
      setTemporaryPassword("")
      setCopied(false)
      setCopyError("")
    }
    onOpenChange(next)
  }

  async function handleConfirm() {
    if (pending || !employee) return
    setPending(true)
    setError(null)
    try {
      const result = await resetEmployeePassword(employee.id)
      setTemporaryPassword(result.data.temporaryPassword)
      setStep("result")
    } catch (reason: unknown) {
      setError(toApiError(reason))
    } finally {
      setPending(false)
    }
  }

  async function handleCopy() {
    if (!temporaryPassword) return
    setCopyError("")
    const ok = await copyTextToClipboard(temporaryPassword)
    if (ok) {
      setCopied(true)
    } else {
      setCopied(false)
      setCopyError("复制失败，请手动选择复制")
    }
  }

  return (
    <Dialog open={open} onOpenChange={handleOpenChange}>
      <DialogContent
        className="max-h-[calc(100dvh-2rem)] gap-4 overflow-y-auto sm:max-w-[440px]"
        onInteractOutside={(event) => {
          if (pending) event.preventDefault()
        }}
        onEscapeKeyDown={(event) => {
          if (pending) event.preventDefault()
        }}
      >
        <DialogHeader className="gap-2">
          <div className="flex items-center gap-2.5">
            <span className="flex size-8 shrink-0 items-center justify-center rounded-lg border bg-muted/50 text-muted-foreground">
              <KeyRound className="size-4" aria-hidden="true" />
            </span>
            <DialogTitle className="text-[18px] leading-6 font-semibold tracking-[-0.02em]">
              {step === "confirm" ? "重置密码" : "临时密码已生成"}
            </DialogTitle>
          </div>
          {step === "confirm" ? (
            <DialogDescription className="text-[13px] leading-6">
              重置 {employee.name}（{employee.employeeNo}）的登录密码。
            </DialogDescription>
          ) : (
            <DialogDescription className="text-[13px] leading-6">
              请将以下临时密码安全告知 {employee.name}（{employee.employeeNo}）。
              关闭后将无法再次查看。
            </DialogDescription>
          )}
        </DialogHeader>

        {step === "confirm" ? (
          <>
            <div className="flex items-start gap-2 rounded-lg border border-status-abnormal/25 bg-status-abnormal-soft px-3.5 py-2.5 text-[12px] leading-5 text-status-abnormal">
              <TriangleAlert className="mt-0.5 size-3.5 shrink-0" aria-hidden="true" />
              <p>请确认已核实职工身份；重置后该账号原有登录会话全部失效。</p>
            </div>
            <p className="text-[12px] leading-5 text-muted-foreground">
              系统将生成一次性临时密码，仅在下一步显示一次；职工首次登录后必须先修改密码。
            </p>
            {!employee.enabled && (
              <p className="text-[12px] leading-5 text-muted-foreground">
                该账号当前为停用状态，重置不会恢复启用，需另行启用。
              </p>
            )}
            {error && <FormError error={error} />}
            <DialogFooter className="-mx-4 -mb-4 flex-col-reverse gap-2 rounded-b-xl border-t bg-muted/40 px-4 py-3 sm:flex-row sm:justify-end">
              <Button
                type="button"
                variant="outline"
                className="h-10 px-3 text-[12px] sm:h-9"
                disabled={pending}
                onClick={() => handleOpenChange(false)}
              >
                取消
              </Button>
              <Button
                type="button"
                className="h-10 px-3 text-[12px] sm:h-9"
                disabled={pending}
                aria-busy={pending || undefined}
                onClick={() => {
                  void handleConfirm()
                }}
              >
                {pending ? (
                  <>
                    <Spinner className="size-3.5" />
                    正在重置…
                  </>
                ) : (
                  "确认重置"
                )}
              </Button>
            </DialogFooter>
          </>
        ) : (
          <>
            <div className="flex items-start gap-2 rounded-lg border border-status-abnormal/25 bg-status-abnormal-soft px-3.5 py-2.5 text-[12px] leading-5 text-status-abnormal">
              <TriangleAlert className="mt-0.5 size-3.5 shrink-0" aria-hidden="true" />
              <p>仅显示这一次，关闭后不可再查看。请通过安全方式告知职工。</p>
            </div>
            <div className="rounded-lg border border-border bg-muted px-4 py-3.5 text-center font-mono text-[17px] leading-7 font-semibold tracking-[0.08em] break-all tabular-nums select-all sm:text-[18px]">
              {temporaryPassword}
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <Button
                type="button"
                variant="outline"
                className="h-9 px-3 text-[12px]"
                onClick={() => {
                  void handleCopy()
                }}
              >
                {copied ? (
                  <>
                    <Check
                      className="size-3.5 animate-in duration-150 ease-out-strong fade-in-0"
                      aria-hidden="true"
                    />
                    已复制
                  </>
                ) : (
                  <>
                    <Copy className="size-3.5" aria-hidden="true" />
                    复制
                  </>
                )}
              </Button>
              <span role="status" aria-live="polite" className="text-[12px] text-muted-foreground">
                {copied ? "临时密码已复制到剪贴板" : ""}
              </span>
              {copyError && (
                <span role="alert" className="text-[12px] text-status-absent">
                  {copyError}
                </span>
              )}
            </div>
            <p className="text-[12px] leading-5 text-muted-foreground">
              职工使用该临时密码登录后，必须先设置新密码，才能继续使用系统。
            </p>
            <DialogFooter className="-mx-4 -mb-4 flex-col-reverse gap-2 rounded-b-xl border-t bg-muted/40 px-4 py-3 sm:flex-row sm:justify-end">
              <Button
                type="button"
                className="h-10 px-3 text-[12px] sm:h-9"
                onClick={() => handleOpenChange(false)}
              >
                完成
              </Button>
            </DialogFooter>
          </>
        )}
      </DialogContent>
    </Dialog>
  )
}
