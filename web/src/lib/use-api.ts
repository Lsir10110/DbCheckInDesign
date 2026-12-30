import { useCallback, useEffect, useRef, useState } from "react"
import { ApiError, toApiError, type ApiResult } from "./api"

export interface QueryState<T> {
  data: T | null
  asOf: string | null
  loading: boolean
  error: ApiError | null
  reload: () => void
}

/**
 * 读取接口的统一 hook：
 * - 依赖变化时默认清空旧数据再请求，避免把上一个月的数据当作本月展示；
 * - 传入 keepPreviousData 时，依赖变化期间保留旧数据（配合加载标记使用），
 *   但新依赖的请求失败会清空旧数据，避免把上一筛选条件的结果当成本次结果；
 * - 同一依赖下 reload 失败时保留旧数据并给出 error（请求失败不清零已有指标）。
 */
export function useQuery<T>(
  loader: () => Promise<ApiResult<T>>,
  deps: unknown[],
  enabled = true,
  options?: { keepPreviousData?: boolean },
): QueryState<T> {
  const keepPreviousData = options?.keepPreviousData ?? false
  const [data, setData] = useState<T | null>(null)
  const [asOf, setAsOf] = useState<string | null>(null)
  const [loading, setLoading] = useState<boolean>(enabled)
  const [error, setError] = useState<ApiError | null>(null)
  const [tick, setTick] = useState(0)
  const seq = useRef(0)
  const prevKey = useRef<string | null>(null)
  const loaderRef = useRef(loader)
  loaderRef.current = loader
  const key = JSON.stringify(deps)

  useEffect(() => {
    if (!enabled) {
      seq.current += 1
      prevKey.current = null
      setLoading(false)
      setError(null)
      setData(null)
      setAsOf(null)
      return
    }
    const my = ++seq.current
    let keyChanged = false
    if (prevKey.current !== key) {
      prevKey.current = key
      keyChanged = true
      if (!keepPreviousData) {
        setData(null)
        setAsOf(null)
      }
    }
    setError(null)
    setLoading(true)
    loaderRef
      .current()
      .then((result) => {
        if (my !== seq.current) return
        setData(result.data)
        setAsOf(result.asOf)
        setLoading(false)
        setError(null)
      })
      .catch((reason: unknown) => {
        if (my !== seq.current) return
        if (keyChanged && keepPreviousData) {
          setData(null)
          setAsOf(null)
        }
        setLoading(false)
        setError(toApiError(reason))
      })
  }, [key, tick, enabled, keepPreviousData])

  const reload = useCallback(() => setTick((value) => value + 1), [])

  return { data, asOf, loading, error, reload }
}

export interface ActionState {
  pending: boolean
  error: ApiError | null
}

/** 写操作统一 hook：同一动作进行中重复点击直接忽略。 */
export function useAction<A extends unknown[], R>(action: (...args: A) => Promise<R>) {
  const [state, setState] = useState<ActionState>({ pending: false, error: null })
  const busy = useRef(false)
  const actionRef = useRef(action)
  actionRef.current = action

  const run = useCallback(async (...args: A): Promise<R | null> => {
    if (busy.current) return null
    busy.current = true
    setState({ pending: true, error: null })
    try {
      const result = await actionRef.current(...args)
      setState({ pending: false, error: null })
      return result
    } catch (reason: unknown) {
      setState({ pending: false, error: toApiError(reason) })
      return null
    } finally {
      busy.current = false
    }
  }, [])

  const reset = useCallback(() => setState({ pending: false, error: null }), [])

  return { ...state, run, reset }
}

export function useDebouncedValue<T>(value: T, delay = 300): T {
  const [debounced, setDebounced] = useState(value)
  useEffect(() => {
    const timer = window.setTimeout(() => setDebounced(value), delay)
    return () => window.clearTimeout(timer)
  }, [value, delay])
  return debounced
}

const REQUESTS_CHANGED_EVENT = "attendance:requests-changed"

/** 申请/审批/撤回成功后广播，让导航上的待审批数量同步刷新。 */
export function emitRequestsChanged(): void {
  window.dispatchEvent(new Event(REQUESTS_CHANGED_EVENT))
}

export function useRequestsChanged(onChange: () => void): void {
  const callbackRef = useRef(onChange)
  callbackRef.current = onChange
  useEffect(() => {
    const handler = () => callbackRef.current()
    window.addEventListener(REQUESTS_CHANGED_EVENT, handler)
    return () => window.removeEventListener(REQUESTS_CHANGED_EVENT, handler)
  }, [])
}

/** 到次日 00:00（北京时间）触发一次回调，用于午夜重新拉取。 */
export function useMidnightRefresh(callback: () => void): void {
  const callbackRef = useRef(callback)
  callbackRef.current = callback
  useEffect(() => {
    let timer = 0
    const schedule = () => {
      const shifted = new Date(Date.now() + 8 * 3600 * 1000)
      const next = new Date(shifted)
      next.setUTCHours(24, 0, 1, 0)
      const delay = Math.max(1000, next.getTime() - shifted.getTime())
      timer = window.setTimeout(() => {
        callbackRef.current()
        schedule()
      }, delay)
    }
    schedule()
    return () => window.clearTimeout(timer)
  }, [])
}
