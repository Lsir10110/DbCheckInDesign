import { useState, type FormEvent } from "react"
import { Navigate, useNavigate } from "react-router-dom"
import { LockKeyhole, LogOut, ShieldCheck } from "lucide-react"
import { toast } from "sonner"
import { Brand } from "@/components/brand"
import { PasswordInput } from "@/components/password-input"
import { FormError } from "@/components/query-state"
import { Button } from "@/components/ui/button"
import { Field, FieldGroup, FieldLabel } from "@/components/ui/field"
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
    <p id={id} role="alert" aria-live="polite" className="text-[12px] leading-4 text-status-absent">
      {message}
    </p>
  )
}

/**
 * 独立改密页：临时密码首次登录的强制改密，也允许已登录用户直接访问。
 * 不渲染 AppShell/主导航；受限会话只提供改密与退出登录。
 */
export function ChangePasswordPage() {
  const { session, loading, clearSession, logout } = useSession()
  const navigate = useNavigate()
  const [oldPassword, setOldPassword] = useState("")
  const [newPassword, setNewPassword] = useState("")
  const [confirmPassword, setConfirmPassword] = useState("")
  const [fieldErrors, setFieldErrors] = useState<PasswordFieldErrors>({})
  const [formError, setFormError] = useState<ApiError | null>(null)
  const [pending, setPending] = useState(false)
  const [loggingOut, setLoggingOut] = useState(false)

  if (loading) {
    return (
      <div
        role="status"
        className="flex min-h-dvh items-center justify-center bg-sidebar px-4 text-[13px] text-muted-foreground"
      >
        <div className="flex items-center gap-2">
          <Spinner className="size-4" />
          正在确认登录状态…
        </div>
      </div>
    )
  }
  if (!session) return <Navigate to="/login" replace />

  // 成功改密后服务端已撤销全部会话，这里只需清空本地状态；若改密后会话被标记为非受限，
  // 仍然停留在当前页完成重新登录提示，避免跳到业务页造成误解。
  const forced = session.mustChangePassword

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
      clearSession()
      navigate("/login", { replace: true })
    } catch (reason: unknown) {
      const apiError = toApiError(reason)
      if (apiError.field === "old_password" || apiError.code === "INVALID_OLD_PASSWORD") {
        setFieldErrors((prev) => ({ ...prev, old: "原密码不正确" }))
        setOldPassword("")
      } else if (apiError.field === "new_password") {
        setFieldErrors((prev) => ({ ...prev, next: apiError.message }))
      } else {
        setFormError(apiError)
      }
    } finally {
      setPending(false)
    }
  }

  async function handleLogout() {
    if (loggingOut) return
    setLoggingOut(true)
    try {
      await logout()
      toast.success("已退出登录")
      navigate("/login", { replace: true })
    } finally {
      setLoggingOut(false)
    }
  }

  return (
    <div className="min-h-dvh bg-sidebar">
      <div className="mx-auto flex min-h-dvh w-full max-w-[440px] flex-col justify-center px-4 py-10">
        <Brand className="mb-6" />

        <main className="rounded-2xl border bg-card p-6 sm:p-8">
          <h1 className="text-[26px] font-semibold leading-tight tracking-[-0.035em] text-foreground">
            修改密码
          </h1>
          <p className="mt-2 text-[13px] leading-6 text-muted-foreground">
            {forced
              ? "当前使用的是管理员发放的临时密码，请先设置自己的密码，再继续使用系统。"
              : "修改后需要重新登录，所有设备上的登录会话都会失效。"}
          </p>

          {forced && (
            <div className="mt-4 flex items-start gap-2 rounded-lg border border-status-abnormal/25 bg-status-abnormal-soft px-3.5 py-2.5 text-[12px] leading-5 text-status-abnormal">
              <ShieldCheck className="mt-0.5 size-3.5 shrink-0" aria-hidden="true" />
              <p>修改完成前无法访问其他功能；修改后该账号在所有设备上的会话都将失效。</p>
            </div>
          )}

          <form onSubmit={handleSubmit} noValidate className="mt-5">
            <FieldGroup className="gap-4">
              <Field>
                <FieldLabel htmlFor="change-old-password">原密码</FieldLabel>
                <PasswordInput
                  id="change-old-password"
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
                  aria-describedby={fieldErrors.old ? "change-old-password-error" : undefined}
                  className="h-10 bg-card text-[13px]"
                  maxLength={128}
                />
                {fieldErrors.old && (
                  <FieldError id="change-old-password-error" message={fieldErrors.old} />
                )}
              </Field>

              <Field>
                <FieldLabel htmlFor="change-new-password">新密码</FieldLabel>
                <PasswordInput
                  id="change-new-password"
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
                      ? "change-new-password-error change-new-password-help"
                      : "change-new-password-help"
                  }
                  className="h-10 bg-card text-[13px]"
                  maxLength={128}
                />
                <p
                  id="change-new-password-help"
                  className="text-[12px] leading-4 text-muted-foreground"
                >
                  {PASSWORD_MIN_LENGTH}–{PASSWORD_MAX_LENGTH} 个字符，不能与原密码相同
                </p>
                {fieldErrors.next && (
                  <FieldError id="change-new-password-error" message={fieldErrors.next} />
                )}
              </Field>

              <Field>
                <FieldLabel htmlFor="change-confirm-password">确认新密码</FieldLabel>
                <PasswordInput
                  id="change-confirm-password"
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
                  aria-describedby={
                    fieldErrors.confirm ? "change-confirm-password-error" : undefined
                  }
                  className="h-10 bg-card text-[13px]"
                  maxLength={128}
                />
                {fieldErrors.confirm && (
                  <FieldError id="change-confirm-password-error" message={fieldErrors.confirm} />
                )}
              </Field>
            </FieldGroup>

            {formError && <FormError error={formError} />}

            <div className="mt-5 flex flex-col gap-3">
              <Button
                type="submit"
                className="h-10 w-full text-[13px]"
                disabled={pending}
                aria-busy={pending || undefined}
              >
                {pending ? (
                  <>
                    <Spinner className="size-4" />
                    正在修改…
                  </>
                ) : (
                  <>
                    <LockKeyhole className="size-3.5" aria-hidden="true" />
                    修改密码并重新登录
                  </>
                )}
              </Button>
              <Button
                type="button"
                variant="ghost"
                className="h-10 w-full justify-center text-[13px] text-muted-foreground"
                onClick={() => {
                  void handleLogout()
                }}
                disabled={pending || loggingOut}
              >
                <LogOut className="size-3.5" aria-hidden="true" />
                {loggingOut ? "正在退出…" : "退出登录"}
              </Button>
            </div>
          </form>
        </main>

        <p className="mt-4 text-[12px] leading-5 text-muted-foreground">
          修改成功后，需要使用新密码重新登录。
        </p>
      </div>
    </div>
  )
}
