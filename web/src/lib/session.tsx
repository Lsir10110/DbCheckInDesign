import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react"
import { toast } from "sonner"
import {
  fetchSession,
  login as apiLogin,
  logout as apiLogout,
  setCsrfToken,
  setUnauthorizedHandler,
} from "./api"
import type { AuthSession, Role } from "./types"

export interface SessionProfile {
  id: string
  name: string
  employeeNo: string
  departmentId: string
  departmentName: string
}

interface SessionContextValue {
  session: AuthSession | null
  /** 首次 GET /session 尚未返回时为 true，路由守卫需等待它结束。 */
  loading: boolean
  employee: SessionProfile | null
  login: (username: string, password: string) => Promise<AuthSession>
  logout: () => Promise<void>
}

const SessionContext = createContext<SessionContextValue | null>(null)

export function SessionProvider({ children }: { children: ReactNode }) {
  const [session, setSession] = useState<AuthSession | null>(null)
  const [loading, setLoading] = useState(true)
  const sessionRef = useRef<AuthSession | null>(null)
  sessionRef.current = session

  useEffect(() => {
    let cancelled = false
    fetchSession()
      .then((next) => {
        if (cancelled) return
        setSession(next)
        setLoading(false)
      })
      .catch(() => {
        if (cancelled) return
        setCsrfToken(null)
        setSession(null)
        setLoading(false)
      })
    return () => {
      cancelled = true
    }
  }, [])

  useEffect(() => {
    setUnauthorizedHandler(() => {
      if (!sessionRef.current) return
      sessionRef.current = null
      setCsrfToken(null)
      setSession(null)
      toast.error("会话已过期，请重新登录")
    })
    return () => setUnauthorizedHandler(null)
  }, [])

  const login = useCallback(async (username: string, password: string) => {
    const next = await apiLogin(username, password)
    sessionRef.current = next
    setSession(next)
    return next
  }, [])

  const logout = useCallback(async () => {
    try {
      await apiLogout()
    } finally {
      sessionRef.current = null
      setCsrfToken(null)
      setSession(null)
    }
  }, [])

  const employee = useMemo<SessionProfile | null>(() => {
    if (!session || session.role !== "EMPLOYEE" || !session.employeeId) return null
    return {
      id: session.employeeId,
      name: session.name ?? session.username,
      employeeNo: session.employeeNo ?? "",
      departmentId: session.departmentId ?? "",
      departmentName: session.departmentName ?? "",
    }
  }, [session])

  const value = useMemo<SessionContextValue>(
    () => ({ session, loading, employee, login, logout }),
    [session, loading, employee, login, logout],
  )

  return <SessionContext.Provider value={value}>{children}</SessionContext.Provider>
}

export function useSession(): SessionContextValue {
  const context = useContext(SessionContext)
  if (!context) throw new Error("useSession 必须在 SessionProvider 内使用")
  return context
}

export function homePathForRole(role: Role): string {
  return role === "ADMIN" ? "/approvals" : "/today"
}
