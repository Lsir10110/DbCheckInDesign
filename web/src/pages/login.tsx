import { useState, type FormEvent } from "react"
import { Navigate, useNavigate } from "react-router-dom"
import {
  ArrowRight,
  CircleDashed,
  Eye,
  EyeOff,
  Info,
  LogIn,
  ShieldCheck,
} from "lucide-react"
import { toast } from "sonner"
import { Brand } from "@/components/brand"
import { FormError, LoadingBlock } from "@/components/query-state"
import { Button } from "@/components/ui/button"
import { Field, FieldGroup, FieldLabel } from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import { landingPath, useSession } from "@/lib/session"
import { ApiError, toApiError } from "@/lib/api"

export function LoginPage() {
  const { session, loading: sessionLoading, login } = useSession()
  const navigate = useNavigate()
  const [username, setUsername] = useState("")
  const [password, setPassword] = useState("")
  const [showPassword, setShowPassword] = useState(false)
  const [pending, setPending] = useState(false)
  const [error, setError] = useState<ApiError | null>(null)

  if (sessionLoading) {
    return (
      <div className="flex min-h-dvh items-center justify-center bg-[#f9f7f2] px-4">
        <LoadingBlock label="正在确认登录状态…" className="w-full max-w-[360px]" />
      </div>
    )
  }

  if (session) {
    return <Navigate to={landingPath(session)} replace />
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (pending) return
    const trimmedUsername = username.trim()
    if (!trimmedUsername) {
      setError(
        new ApiError({
          status: 422,
          code: "INVALID_FIELD",
          message: "请输入用户名",
          field: "username",
        }),
      )
      return
    }
    if (!password) {
      setError(
        new ApiError({
          status: 422,
          code: "INVALID_FIELD",
          message: "请输入密码",
          field: "password",
        }),
      )
      return
    }
    setPending(true)
    setError(null)
    try {
      const next = await login(trimmedUsername, password)
      toast.success(
        next.mustChangePassword
          ? `已登录：${next.name ?? next.username}，请先修改临时密码`
          : `已登录：${next.name ?? next.username}`,
      )
      navigate(landingPath(next), { replace: true })
    } catch (reason: unknown) {
      const apiError = toApiError(reason)
      setError(
        apiError.code === "INVALID_CREDENTIALS"
          ? new ApiError({
              status: apiError.status,
              code: apiError.code,
              message: "用户名或密码错误",
              requestId: apiError.requestId,
            })
          : apiError,
      )
      setPassword("")
      setShowPassword(false)
    } finally {
      setPending(false)
    }
  }

  return (
    <div className="relative flex min-h-dvh flex-col bg-[#f9f7f2]">
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-x-0 top-0 h-[62vh] bg-[radial-gradient(58%_55%_at_78%_0%,rgba(180,71,47,0.10),transparent_72%)]"
      />

      <main className="relative flex flex-1 items-center justify-center px-4 py-8 sm:px-6 lg:py-12">
        <div className="grid w-full max-w-[1060px] overflow-hidden rounded-2xl border bg-card shadow-[0_30px_90px_-48px_rgba(28,29,32,0.45),0_1px_0_rgba(28,29,32,0.04)] lg:grid-cols-[1.03fr_0.97fr]">
          <section className="relative hidden flex-col justify-between overflow-hidden bg-[#f2eee5] p-9 lg:flex xl:p-10">
            <div
              aria-hidden="true"
              className="pointer-events-none absolute inset-0 opacity-80"
              style={{
                backgroundImage:
                  "linear-gradient(to bottom, transparent 31px, rgba(28,29,32,0.045) 32px)",
                backgroundSize: "100% 32px",
                maskImage: "linear-gradient(to bottom, black, transparent 92%)",
              }}
            />
            <div className="relative flex items-center justify-between gap-3">
              <Brand />
              <span className="rounded-full border bg-card/60 px-2.5 py-1 text-[12px] font-medium leading-none text-muted-foreground">
                考勤工作台
              </span>
            </div>

            <div className="relative">
              <p className="text-[12px] font-medium tracking-[0.09em] text-muted-foreground">
                职工考勤管理
              </p>
              <h2 className="mt-3 max-w-[13em] text-[36px] font-semibold leading-[1.16] tracking-[-0.04em] text-foreground xl:text-[42px]">
                把每一天的出勤，
                <br />
                记成清楚的账。
              </h2>
              <p className="mt-4 max-w-[34ch] text-[13px] leading-6 text-muted-foreground">
                固定班次 09:00–18:00。请假（事假、病假、年假）、补卡、加班与审批沿同一条时间线留痕。
              </p>

              <div className="relative mt-8 border-y border-foreground/15 py-4">
                <p className="text-[12px] font-medium tracking-[0.06em] text-muted-foreground">
                  判定规则摘要
                </p>
                <ul className="mt-3 space-y-2.5 text-[12px] leading-5 text-foreground/80">
                  <li className="flex items-start gap-2">
                    <CircleDashed className="mt-0.5 size-3.5 shrink-0 text-status-abnormal" aria-hidden="true" />
                    原始卡保留不变；补卡批准后只改变“有效卡”与判定结果。
                  </li>
                  <li className="flex items-start gap-2">
                    <CircleDashed className="mt-0.5 size-3.5 shrink-0 text-status-abnormal" aria-hidden="true" />
                    待审申请不改变日结果与月报，批准后即时重算。
                  </li>
                  <li className="flex items-start gap-2">
                    <CircleDashed className="mt-0.5 size-3.5 shrink-0 text-status-abnormal" aria-hidden="true" />
                    完整出勤率 =（正常 + 异常）÷（工作日 − 已批请假）。
                  </li>
                </ul>
              </div>
            </div>

            <p className="relative text-[12px] leading-5 text-muted-foreground">
              所有业务时间以服务器时间为准，登录状态由服务端会话维护。
            </p>
          </section>

          <section className="flex flex-col justify-center px-6 py-9 sm:px-10 sm:py-12 lg:px-11 xl:px-12">
            <div className="mb-8 lg:hidden">
              <Brand />
            </div>
            <h1 className="text-[27px] font-semibold leading-[1.2] tracking-[-0.04em] text-foreground sm:text-[30px]">
              进入你的
              <br className="hidden sm:block" />
              考勤工作台
            </h1>
            <p className="mt-3 text-[13px] leading-6 text-muted-foreground">
              使用职工或管理员账号登录。登录失败不会提示账号是否存在。
            </p>

            <form onSubmit={handleSubmit} noValidate className="mt-6 space-y-4">
              <FieldGroup className="gap-4">
                <Field>
                  <FieldLabel htmlFor="login-username">用户名</FieldLabel>
                  <Input
                    id="login-username"
                    name="username"
                    value={username}
                    onChange={(event) => {
                      setUsername(event.target.value)
                      if (error) setError(null)
                    }}
                    placeholder="请输入用户名"
                    autoComplete="username"
                    autoCapitalize="none"
                    spellCheck={false}
                    disabled={pending}
                    aria-invalid={error?.field === "username" || undefined}
                    className="h-10 bg-card text-[13px]"
                    maxLength={48}
                  />
                </Field>
                <Field>
                  <FieldLabel htmlFor="login-password">密码</FieldLabel>
                  <div className="relative">
                    <Input
                      id="login-password"
                      name="password"
                      type={showPassword ? "text" : "password"}
                      value={password}
                      onChange={(event) => {
                        setPassword(event.target.value)
                        if (error) setError(null)
                      }}
                      placeholder="请输入密码"
                      autoComplete="current-password"
                      disabled={pending}
                      aria-invalid={error?.field === "password" || undefined}
                      className="h-10 bg-card pr-10 text-[13px]"
                      maxLength={128}
                    />
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon-sm"
                      className="absolute top-1/2 right-1 -translate-y-1/2 text-muted-foreground hover:text-foreground"
                      onClick={() => setShowPassword((visible) => !visible)}
                      disabled={pending}
                      aria-label={showPassword ? "隐藏密码" : "显示密码"}
                      aria-pressed={showPassword}
                      aria-controls="login-password"
                      title={showPassword ? "隐藏密码" : "显示密码"}
                    >
                      {showPassword ? (
                        <EyeOff className="size-4" aria-hidden="true" />
                      ) : (
                        <Eye className="size-4" aria-hidden="true" />
                      )}
                    </Button>
                  </div>
                </Field>
              </FieldGroup>

              {error && <FormError error={error} />}

              <Button type="submit" className="h-10 w-full" disabled={pending}>
                {pending ? "正在登录…" : "登录"}
                {!pending && <ArrowRight className="size-4" aria-hidden="true" />}
              </Button>
            </form>

            <div className="mt-6 flex items-start gap-2.5 text-[12px] leading-5 text-muted-foreground">
              <Info className="mt-0.5 size-3.5 shrink-0" aria-hidden="true" />
              <p>
                职工登录后进入今日与月历；管理员登录后进入工作台。使用临时密码登录时须先修改密码；退出登录或停用账号后，旧会话立即失效。
              </p>
            </div>

            <div className="mt-5 flex items-center gap-2 text-[12px] leading-5 text-muted-foreground">
              <LogIn className="size-3.5" aria-hidden="true" />
              会话闲置 30 分钟自动失效
              <span className="text-border">/</span>
              <ShieldCheck className="size-3.5" aria-hidden="true" />
              写操作校验同源与 CSRF
            </div>
          </section>
        </div>
      </main>

      <footer className="relative px-4 pb-6 text-center text-[12px] leading-5 text-muted-foreground">
        数据库课程设计 · 职工考勤管理系统
      </footer>
    </div>
  )
}
