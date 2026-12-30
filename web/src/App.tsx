import type { ReactNode } from "react"
import { BrowserRouter, Navigate, Route, Routes } from "react-router-dom"
import { AppShell } from "@/components/app-shell"
import { Toaster } from "@/components/ui/sonner"
import { TooltipProvider } from "@/components/ui/tooltip"
import { landingPath, SessionProvider, useSession } from "@/lib/session"
import type { Role } from "@/lib/types"
import { ApprovalsPage } from "@/pages/approvals"
import { BaseDataPage } from "@/pages/base"
import { ChangePasswordPage } from "@/pages/change-password"
import { DashboardPage } from "@/pages/dashboard"
import { EmployeeCalendarPage } from "@/pages/employee-calendar"
import { EmployeeTodayPage } from "@/pages/employee-today"
import { LoginPage } from "@/pages/login"
import { MyRequestsPage } from "@/pages/my-requests"
import { ReportPage } from "@/pages/report"

function SessionLoading() {
  return (
    <div
      role="status"
      className="flex min-h-dvh items-center justify-center bg-[#f9f7f2] text-[13px] text-muted-foreground"
    >
      正在确认登录状态…
    </div>
  )
}

function RootRedirect() {
  const { session, loading } = useSession()
  if (loading) return <SessionLoading />
  return (
    <Navigate to={session ? landingPath(session) : "/login"} replace />
  )
}

function RequireRole({
  role,
  children,
}: {
  role: Role
  children: ReactNode
}) {
  const { session, loading } = useSession()
  if (loading) return <SessionLoading />
  if (!session) return <Navigate to="/login" replace />
  if (session.mustChangePassword) return <Navigate to="/change-password" replace />
  if (session.role !== role) {
    return <Navigate to={landingPath(session)} replace />
  }
  return children
}

export default function App() {
  return (
    <BrowserRouter>
      <SessionProvider>
        <TooltipProvider delayDuration={180}>
          <Routes>
            <Route path="/login" element={<LoginPage />} />
            <Route path="/change-password" element={<ChangePasswordPage />} />
            <Route element={<AppShell />}>
              <Route
                path="/dashboard"
                element={
                  <RequireRole role="ADMIN">
                    <DashboardPage />
                  </RequireRole>
                }
              />
              <Route
                path="/today"
                element={
                  <RequireRole role="EMPLOYEE">
                    <EmployeeTodayPage />
                  </RequireRole>
                }
              />
              <Route
                path="/requests"
                element={
                  <RequireRole role="EMPLOYEE">
                    <MyRequestsPage />
                  </RequireRole>
                }
              />
              <Route
                path="/report"
                element={
                  <RequireRole role="EMPLOYEE">
                    <ReportPage />
                  </RequireRole>
                }
              />
              <Route
                path="/approvals"
                element={
                  <RequireRole role="ADMIN">
                    <ApprovalsPage />
                  </RequireRole>
                }
              />
              <Route
                path="/reports"
                element={
                  <RequireRole role="ADMIN">
                    <ReportPage />
                  </RequireRole>
                }
              />
              <Route
                path="/base"
                element={
                  <RequireRole role="ADMIN">
                    <BaseDataPage />
                  </RequireRole>
                }
              />
              <Route
                path="/calendar"
                element={
                  <RequireRole role="ADMIN">
                    <EmployeeCalendarPage />
                  </RequireRole>
                }
              />
            </Route>
            <Route path="*" element={<RootRedirect />} />
          </Routes>
          <Toaster position="top-center" closeButton duration={3200} />
        </TooltipProvider>
      </SessionProvider>
    </BrowserRouter>
  )
}
