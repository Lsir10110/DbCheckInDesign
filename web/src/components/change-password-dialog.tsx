import { useEffect, useState, type FormEvent } from "react"
import { useNavigate } from "react-router-dom"
import { KeyRound } from "lucide-react"
import { toast } from "sonner"
import { PasswordInput } from "@/components/password-input"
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
import { Field, FieldLabel } from "@/components/ui/field"
import { Spinner } from "@/components/ui/spinner"
import { ApiError, changePassword, toApiError } from "@/lib/api"
import {
  PASSWORD_MAX_LENGTH,
  PASSWORD_MIN_LENGTH,
  hasFieldErrors,
  validateNewPassword,
  type PasswordFieldErrors,
} from "@/lib/password"
import { useSession } from "@/lib/session"

function FieldError({ id, message }: { id: string; message: string }) {
  return (
    <p id={id} role="alert" className="text-[12px] leading-4 text-status-absent">
      {message}
    </p>
  )
}

export function ChangePasswordDialog({
  open,
  onOpenChange,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
}) {
  const { clearSession } = useSession()
  const navigate = useNavigate()
  const [oldPassword, setOldPassword] = useState("")
  const [newPassword, setNewPassword] = useState("")
  const [confirmPassword, setConfirmPassword] = useState("")
  const [fieldErrors, setFieldErrors] = useState<PasswordFieldErrors>({})
  const [formError, setFormError] = useState<ApiError | null>(null)
  const [pending, setPending] = useState(false)

  useEffect(() => {
    if (!open) return
    setOldPassword("")
    setNewPassword("")
    setConfirmPassword("")
    setFieldErrors({})
    setFormError(null)
    setPending(false)
  }, [open])

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (pending) return
    const errors = validateNewPassword(oldPassword, newPassword, confirmPassword)
    setFieldErrors(errors)
    if (hasFieldErrors(errors)) return
    setPending(true)
    setFormError(null)
    try {
      await changePassword(oldPassword, newPassword)
      toast.success("密码已修改，请重新登录")
      onOpenChange(false)
      clearSession()
      navigate("/login", { replace: true })
    } catch (reason: unknown) {
      const apiError = toApiError(reason)
      if (apiError.field === "old_password" || apiError.code === "INVALID_OLD_PASSWORD") {
        setFieldErrors((prev) => ({ ...prev, old: apiError.message }))
      } else if (apiError.field === "new_password") {
        setFieldErrors((prev) => ({ ...prev, next: apiError.message }))
      } else {
        setFormError(apiError)
      }
    } finally {
      setPending(false)
    }
  }

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (pending && !next) return
        onOpenChange(next)
      }}
    >
      <DialogContent className="max-h-[calc(100dvh-2rem)] gap-4 overflow-y-auto sm:max-w-[440px]">
        <DialogHeader className="gap-2">
          <div className="flex items-center gap-2.5">
            <span className="flex size-8 shrink-0 items-center justify-center rounded-lg border bg-muted/50 text-muted-foreground">
              <KeyRound className="size-4" aria-hidden="true" />
            </span>
            <DialogTitle className="text-[18px] leading-6 font-semibold tracking-[-0.02em]">
              修改密码
            </DialogTitle>
          </div>
          <DialogDescription className="text-[12px] leading-5 text-muted-foreground">
            修改后所有设备上的登录会话都会失效，需要重新登录。
          </DialogDescription>
        </DialogHeader>

        <form onSubmit={handleSubmit} noValidate className="grid gap-4">
          <Field>
            <FieldLabel htmlFor="account-old-password">原密码</FieldLabel>
            <PasswordInput
              id="account-old-password"
              name="old_password"
              fieldLabel="原密码"
              value={oldPassword}
              onChange={(event) => {
                setOldPassword(event.target.value)
                if (fieldErrors.old) setFieldErrors((prev) => ({ ...prev, old: undefined }))
              }}
              autoComplete="current-password"
              disabled={pending}
              aria-invalid={Boolean(fieldErrors.old) || undefined}
              aria-describedby={fieldErrors.old ? "account-old-password-error" : undefined}
              className="h-10 bg-card text-[13px]"
              maxLength={128}
            />
            {fieldErrors.old && (
              <FieldError id="account-old-password-error" message={fieldErrors.old} />
            )}
          </Field>
          <Field>
            <FieldLabel htmlFor="account-new-password">新密码</FieldLabel>
            <PasswordInput
              id="account-new-password"
              name="new_password"
              fieldLabel="新密码"
              value={newPassword}
              onChange={(event) => {
                setNewPassword(event.target.value)
                if (fieldErrors.next) setFieldErrors((prev) => ({ ...prev, next: undefined }))
              }}
              autoComplete="new-password"
              disabled={pending}
              aria-invalid={Boolean(fieldErrors.next) || undefined}
              aria-describedby={
                fieldErrors.next
                  ? "account-new-password-error account-new-password-help"
                  : "account-new-password-help"
              }
              className="h-10 bg-card text-[13px]"
              maxLength={128}
            />
            <p
              id="account-new-password-help"
              className="text-[12px] leading-4 text-muted-foreground"
            >
              {PASSWORD_MIN_LENGTH}–{PASSWORD_MAX_LENGTH} 个字符，不能与原密码相同
            </p>
            {fieldErrors.next && (
              <FieldError id="account-new-password-error" message={fieldErrors.next} />
            )}
          </Field>
          <Field>
            <FieldLabel htmlFor="account-confirm-password">确认新密码</FieldLabel>
            <PasswordInput
              id="account-confirm-password"
              name="confirm_password"
              fieldLabel="确认新密码"
              value={confirmPassword}
              onChange={(event) => {
                setConfirmPassword(event.target.value)
                if (fieldErrors.confirm) {
                  setFieldErrors((prev) => ({ ...prev, confirm: undefined }))
                }
              }}
              autoComplete="new-password"
              disabled={pending}
              aria-invalid={Boolean(fieldErrors.confirm) || undefined}
              aria-describedby={fieldErrors.confirm ? "account-confirm-password-error" : undefined}
              className="h-10 bg-card text-[13px]"
              maxLength={128}
            />
            {fieldErrors.confirm && (
              <FieldError id="account-confirm-password-error" message={fieldErrors.confirm} />
            )}
          </Field>

          {formError && <FormError error={formError} />}

          <DialogFooter className="-mx-4 -mb-4 flex-col-reverse gap-2 rounded-b-xl border-t bg-muted/40 px-4 py-3 sm:flex-row sm:justify-end">
            <Button
              type="button"
              variant="outline"
              className="h-10 px-3 text-[12px] sm:h-9"
              onClick={() => onOpenChange(false)}
              disabled={pending}
            >
              取消
            </Button>
            <Button type="submit" className="h-10 px-3 text-[12px] sm:h-9" disabled={pending}>
              {pending ? (
                <>
                  <Spinner className="size-3.5" />
                  正在修改…
                </>
              ) : (
                "确认修改"
              )}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
