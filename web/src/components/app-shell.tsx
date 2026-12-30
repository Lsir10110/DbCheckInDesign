import { useEffect, useState } from "react"
import { NavLink, Navigate, Outlet, useLocation, useNavigate } from "react-router-dom"
import {
  BarChart3,
  Building2,
  CalendarDays,
  ClipboardList,
  Inbox,
  KeyRound,
  LayoutDashboard,
  LogOut,
  type LucideIcon,
} from "lucide-react"
import { toast } from "sonner"
import { cn } from "cn"
import { Brand } from "@/components/brand"
import { ChangePasswordDialog } from "@/components/change-password-dialog"
import { Button } from "@/components/ui/button"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { fetchOvertimeRequests, fetchRequests } from "@/lib/api"
import { useSession } from "@/lib/session"
import { useQuery, useRequestsChanged } from "@/lib/use-api"

interface NavItem {
  to: string
  label: string
  shortLabel: string
  icon: LucideIcon
  badge?: number
}

export function AppShell() {
  const { session, loading, logout } = useSession()
  const navigate = useNavigate()
  const location = useLocation()
  const [loggingOut, setLoggingOut] = useState(false)
  const [passwordOpen, setPasswordOpen] = useState(false)

  useEffect(() => {
    window.scrollTo(0, 0)
  }, [location.pathname])

  const isAdmin = session?.role === "ADMIN"
  const pendingQuery = useQuery(
    () => fetchRequests({ status: "PENDING", page: 1, size: 1 }),
    [location.pathname, isAdmin],
    session !== null && isAdmin,
  )
  const overtimePendingQuery = useQuery(
    () => fetchOvertimeRequests({ status: "PENDING", page: 1, size: 1 }),
    [location.pathname, isAdmin],
    session !== null && isAdmin,
  )
  useRequestsChanged(pendingQuery.reload)
  useRequestsChanged(overtimePendingQuery.reload)

  if (loading) {
    return (
      <div
        role="status"
        className="flex min-h-dvh items-center justify-center bg-background text-[13px] text-muted-foreground"
      >
        正在确认登录状态…
      </div>
    )
  }
  if (!session) return <Navigate to="/login" replace />
  if (session.mustChangePassword) return <Navigate to="/change-password" replace />

  const pendingCount = isAdmin
    ? (pendingQuery.data?.total ?? 0) + (overtimePendingQuery.data?.total ?? 0)
    : 0
  const displayName = isAdmin
    ? (session.name ?? "系统管理员")
    : (session.name ?? session.username)
  const roleLabel = isAdmin ? "管理台" : "员工台"
  const identityLabel = isAdmin
    ? `全部部门 · ${session.username}`
    : `${session.employeeNo ?? ""} · ${session.departmentName ?? ""}`
  const avatarChar = isAdmin ? "管" : displayName.slice(0, 1)

  const desktopNav: NavItem[] = isAdmin
    ? [
        { to: "/dashboard", label: "工作台", shortLabel: "工作", icon: LayoutDashboard },
        {
          to: "/approvals",
          label: "审批队列",
          shortLabel: "审批",
          icon: Inbox,
          badge: pendingCount || undefined,
        },
        { to: "/reports", label: "月度报表", shortLabel: "报表", icon: BarChart3 },
        { to: "/base", label: "基础资料", shortLabel: "资料", icon: Building2 },
        { to: "/calendar", label: "员工月历", shortLabel: "月历", icon: CalendarDays },
      ]
    : [
        { to: "/today", label: "今日与月历", shortLabel: "今日", icon: CalendarDays },
        { to: "/requests", label: "我的申请", shortLabel: "申请", icon: ClipboardList },
        { to: "/report", label: "我的月报", shortLabel: "月报", icon: BarChart3 },
      ]

  const bottomNav: NavItem[] = desktopNav

  async function handleLogout() {
    if (loggingOut) return
    setLoggingOut(true)
    try {
      await logout()
      toast.success("已退出登录")
    } catch {
      // 会话已清除；即使服务端退出请求失败也回到登录页。
    } finally {
      setLoggingOut(false)
      navigate("/login", { replace: true })
    }
  }

  return (
    <div className="flex min-h-dvh bg-background">
      <aside className="hidden w-[232px] shrink-0 flex-col border-r bg-sidebar lg:flex">
        <div className="px-4 pb-6 pt-5">
          <Brand />
        </div>

        <div className="min-h-0 flex-1 overflow-y-auto px-3">
          <p className="mb-2 px-2 text-[12px] font-medium tracking-[0.03em] text-muted-foreground">
            {roleLabel}
          </p>
          <nav aria-label="主导航" className="flex flex-col gap-0.5">
            {desktopNav.map((item) => (
              <NavLink
                key={item.to}
                to={item.to}
                className={({ isActive }) =>
                  cn(
                    "group relative flex h-9 items-center gap-2.5 rounded-lg border border-transparent px-2.5 text-[13px] font-medium outline-none transition-[background-color,color,transform,scale] duration-150 ease-out-strong focus-visible:ring-2 focus-visible:ring-ring active:scale-[0.98]",
                    isActive
                      ? "border-border bg-card text-foreground shadow-[0_1px_2px_rgba(28,29,32,0.05)]"
                      : "text-muted-foreground hover:bg-[#eceae4] hover:text-foreground",
                  )
                }
              >
                {({ isActive }) => (
                  <>
                    <item.icon
                      className={cn(
                        "size-4 shrink-0 transition-colors duration-150 ease-out-strong",
                        isActive ? "text-foreground" : "text-muted-foreground",
                      )}
                      strokeWidth={isActive ? 2.1 : 1.9}
                      aria-hidden="true"
                    />
                    <span className="min-w-0 flex-1 truncate">{item.label}</span>
                    {item.badge !== undefined && (
                      <span className="inline-flex h-5 min-w-5 items-center justify-center rounded-md bg-status-abnormal-soft px-1.5 text-[12px] font-medium leading-none text-status-abnormal tabular-nums">
                        {item.badge}
                      </span>
                    )}
                  </>
                )}
              </NavLink>
            ))}
          </nav>
        </div>

        <div className="border-t px-3 py-3">
          <div className="rounded-xl border bg-card/75 px-3 py-3 shadow-[0_1px_0_rgba(28,29,32,0.03)]">
            <div className="flex items-center gap-2.5">
              <span
                className="flex size-8 shrink-0 items-center justify-center rounded-full bg-foreground text-[12px] font-medium text-background"
                aria-hidden="true"
              >
                {avatarChar}
              </span>
              <div className="min-w-0">
                <p className="truncate text-[13px] font-medium leading-5 text-foreground">
                  {displayName}
                </p>
                <p className="truncate text-[12px] leading-4 text-muted-foreground">
                  {identityLabel}
                </p>
              </div>
            </div>
            <div className="mt-3 grid grid-cols-2 gap-1 border-t pt-2">
              <Button
                type="button"
                variant="ghost"
                size="sm"
                className="h-8 flex-1 justify-start px-2 text-[12px] text-muted-foreground hover:text-foreground"
                onClick={() => setPasswordOpen(true)}
              >
                <KeyRound className="size-3.5" aria-hidden="true" />
                修改密码
              </Button>
              <Button
                type="button"
                variant="ghost"
                size="sm"
                className="h-8 flex-1 justify-start px-2 text-[12px] text-muted-foreground hover:text-foreground"
                disabled={loggingOut}
                onClick={handleLogout}
              >
                <LogOut className="size-3.5" aria-hidden="true" />
                {loggingOut ? "正在退出…" : "退出登录"}
              </Button>
            </div>
          </div>
          <p className="mt-3 px-1 text-[12px] leading-4 text-muted-foreground">
            固定班次 09:00–18:00
            <br />
            判定与时间以服务端为准
          </p>
        </div>
      </aside>

      <div className="flex min-w-0 flex-1 flex-col">
        <header className="sticky top-0 z-30 border-b bg-background/90 backdrop-blur-sm lg:hidden">
          <div className="flex h-14 items-center justify-between gap-3 px-4 sm:px-6">
            <Brand />
            <div className="flex items-center gap-1.5">
              <span className="hidden rounded-full border bg-muted/40 px-2 py-1 text-[12px] font-medium leading-none text-muted-foreground sm:inline-flex">
                {roleLabel}
              </span>
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon"
                    className="size-9 rounded-full border border-border bg-card p-0 text-[12px] font-medium text-foreground"
                    aria-label="账户与更多"
                  >
                    {avatarChar}
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end" className="w-52">
                  <DropdownMenuLabel className="flex flex-col gap-0.5 py-1.5">
                    <span className="text-[13px] font-medium leading-5 text-foreground">
                      {displayName}
                    </span>
                    <span className="text-[12px] font-normal leading-4 text-muted-foreground">
                      {roleLabel} · {identityLabel}
                    </span>
                  </DropdownMenuLabel>
                  <DropdownMenuSeparator />
                  <DropdownMenuGroup>
                    <DropdownMenuItem onSelect={() => setPasswordOpen(true)}>
                      <KeyRound aria-hidden="true" />
                      修改密码
                    </DropdownMenuItem>
                    <DropdownMenuItem variant="destructive" disabled={loggingOut} onSelect={handleLogout}>
                      <LogOut aria-hidden="true" />
                      {loggingOut ? "正在退出…" : "退出登录"}
                    </DropdownMenuItem>
                  </DropdownMenuGroup>
                </DropdownMenuContent>
              </DropdownMenu>
            </div>
          </div>
        </header>

        <main className="flex-1">
          <div className="mx-auto w-full max-w-[1220px] px-4 pb-28 pt-6 sm:px-6 lg:px-10 lg:pb-12 lg:pt-9">
            <Outlet />
          </div>
        </main>
      </div>

      <nav
        aria-label="底部导航"
        className="fixed inset-x-0 bottom-0 z-40 border-t bg-background/95 pb-[env(safe-area-inset-bottom)] shadow-[0_-4px_18px_rgba(28,29,32,0.05)] backdrop-blur-sm lg:hidden"
      >
        <div
          className={cn(
            "mx-auto grid h-16 max-w-lg items-stretch px-1",
            bottomNav.length === 5 ? "grid-cols-5" : "grid-cols-3",
          )}
        >
          {bottomNav.map((item) => (
            <NavLink
              key={item.to}
              to={item.to}
              className={({ isActive }) =>
                cn(
                  "relative flex flex-col items-center justify-center gap-1 text-[12px] font-medium outline-none transition-colors duration-150 ease-out-strong focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring",
                  isActive ? "text-foreground" : "text-muted-foreground",
                )
              }
            >
              {({ isActive }) => (
                <>
                  <span className="relative">
                    <item.icon
                      className="size-[21px]"
                      strokeWidth={isActive ? 2.15 : 1.9}
                      aria-hidden="true"
                    />
                    {item.badge !== undefined && (
                      <span
                        className="absolute -right-2 -top-1 size-2 rounded-full bg-brand ring-2 ring-background"
                        aria-hidden="true"
                      />
                    )}
                  </span>
                  <span>{item.shortLabel}</span>
                  {item.badge !== undefined && (
                    <span className="sr-only">，{item.badge} 条待审批</span>
                  )}
                </>
              )}
            </NavLink>
          ))}
        </div>
      </nav>

      <ChangePasswordDialog open={passwordOpen} onOpenChange={setPasswordOpen} />
    </div>
  )
}
