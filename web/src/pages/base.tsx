import { useEffect, useMemo, useRef, useState, type FormEvent } from "react"
import { useSearchParams } from "react-router-dom"
import {
  ArrowRight,
  Building2,
  CalendarDays,
  Eye,
  EyeOff,
  KeyRound,
  Pencil,
  Plus,
  RotateCcw,
  Search,
  UserMinus,
  UserPlus,
  Users,
} from "lucide-react"
import { toast } from "sonner"
import { cn } from "cn"
import { MetricStrip } from "@/components/metric-strip"
import { MonthSwitcher } from "@/components/month-switcher"
import { PageHeader } from "@/components/page-header"
import { ResetPasswordDialog } from "@/components/reset-password-dialog"
import {
  FormError,
  InlineError,
  LoadingBlock,
  QueryErrorBlock,
} from "@/components/query-state"
import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import {
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/components/ui/empty"
import { Field, FieldGroup, FieldLabel } from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import { Switch } from "@/components/ui/switch"
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group"
import {
  ApiError,
  adjustCalendar,
  createDepartment,
  createEmployee,
  describeError,
  fetchCalendar,
  fetchDepartments,
  fetchEmployees,
  initCalendar,
  toApiError,
  updateEmployee,
} from "@/lib/api"
import {
  WEEKDAY_LABELS,
  buildMonthGrid,
  formatDate,
  formatDateWithWeekday,
  formatMonth,
  parseDateParts,
  serverMonth,
  serverToday,
  shanghaiMonth,
} from "@/lib/date"
import type { CalendarDay, Department, Employee } from "@/lib/types"
import { useDebouncedValue, useQuery } from "@/lib/use-api"

type TabValue = "departments" | "employees" | "calendar"
type EmployeeDialogState =
  | { mode: "create" }
  | { mode: "edit"; employee: Employee }

function FieldErrorText({ id, children }: { id: string; children: string }) {
  return (
    <p id={id} role="alert" className="text-[12px] leading-4 text-status-absent">
      {children}
    </p>
  )
}

function NewDepartmentForm({
  existingNames,
  onCreated,
}: {
  existingNames: string[]
  onCreated: () => void
}) {
  const [name, setName] = useState("")
  const [error, setError] = useState<string | null>(null)
  const [formError, setFormError] = useState<ApiError | null>(null)
  const [pending, setPending] = useState(false)
  const pendingRef = useRef(false)

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (pendingRef.current) return
    const trimmed = name.trim()
    if (!trimmed) {
      setError("请填写部门名称")
      return
    }
    if (trimmed.length > 64) {
      setError("部门名称不能超过 64 个字符")
      return
    }
    if (existingNames.includes(trimmed)) {
      setError("已存在同名部门")
      return
    }
    setError(null)
    setFormError(null)
    pendingRef.current = true
    setPending(true)
    try {
      const result = await createDepartment(trimmed)
      toast.success(`部门「${result.data.name}」已创建`)
      setName("")
      onCreated()
    } catch (reason: unknown) {
      const apiError = toApiError(reason)
      if (apiError.field === "name" || apiError.code === "DUPLICATE") {
        setError(apiError.message)
      } else {
        setFormError(apiError)
      }
    } finally {
      pendingRef.current = false
      setPending(false)
    }
  }

  return (
    <form onSubmit={handleSubmit} className="rounded-2xl border bg-card p-4 sm:p-5">
      <div className="flex items-center gap-2">
        <span className="flex size-8 items-center justify-center rounded-lg bg-[#f4f1ea] text-foreground/75">
          <Plus className="size-4" aria-hidden="true" />
        </span>
        <div>
          <h2 className="text-[13px] font-semibold tracking-[-0.01em]">新增部门</h2>
          <p className="mt-0.5 text-[12px] leading-4 text-muted-foreground">
            名称去掉两端空格后唯一，提交后立即写入数据库。
          </p>
        </div>
      </div>
      <FieldGroup className="mt-4">
        <Field data-invalid={Boolean(error)}>
          <FieldLabel htmlFor="new-department-name">部门名称</FieldLabel>
          <Input
            id="new-department-name"
            value={name}
            onChange={(event) => {
              setName(event.target.value)
              if (error) setError(null)
              if (formError) setFormError(null)
            }}
            placeholder="例如：财务部"
            aria-invalid={Boolean(error)}
            aria-describedby={error ? "new-department-error" : undefined}
            className="h-9 bg-[#fbfaf7]"
            maxLength={64}
            disabled={pending}
          />
          {error && <FieldErrorText id="new-department-error">{error}</FieldErrorText>}
        </Field>
      </FieldGroup>
      {formError && <FormError error={formError} />}
      <Button type="submit" className="mt-4 h-9 w-full text-[12px]" disabled={pending}>
        {pending ? "正在提交…" : "新增部门"}
      </Button>
    </form>
  )
}

function formatEmployeeStatus(employee: Employee): {
  label: string
  detail: string
  former: boolean
} {
  if (employee.lastWorkDate) {
    return {
      label: "已离职",
      detail: `最后工作日 ${formatDate(employee.lastWorkDate)}${
        employee.enabled ? "" : " · 账号已停用"
      }`,
      former: true,
    }
  }
  if (!employee.enabled) {
    return { label: "已停用", detail: "账号停用，仍保留人员资料", former: true }
  }
  return { label: "在职", detail: "账号可登录", former: false }
}

function EmployeeStatusCell({ employee }: { employee: Employee }) {
  const status = formatEmployeeStatus(employee)
  return (
    <div>
      <span className="inline-flex items-center gap-1.5 text-[12px] font-medium leading-5 text-foreground/85">
        <span
          className={cn(
            "size-1.5 rounded-full",
            status.former ? "bg-muted-foreground/50" : "bg-status-normal",
          )}
          aria-hidden="true"
        />
        {status.label}
      </span>
      <p className="mt-0.5 text-[12px] leading-4 text-muted-foreground">
        {status.detail}
      </p>
    </div>
  )
}

type EmployeeFieldKey =
  | "name"
  | "employeeNo"
  | "departmentId"
  | "hireDate"
  | "username"
  | "password"
  | "lastWorkDate"

type EmployeeFieldErrors = Partial<Record<EmployeeFieldKey, string>>

function mapEmployeeField(field: string | null): EmployeeFieldKey | null {
  switch (field) {
    case "name":
      return "name"
    case "employee_no":
    case "employeeNo":
      return "employeeNo"
    case "department_id":
    case "departmentId":
      return "departmentId"
    case "hire_date":
    case "hireDate":
      return "hireDate"
    case "username":
      return "username"
    case "password":
      return "password"
    case "last_work_date":
    case "lastWorkDate":
      return "lastWorkDate"
    default:
      return null
  }
}

function EmployeeFormDialog({
  dialog,
  departments,
  today,
  onClose,
  onSaved,
}: {
  dialog: EmployeeDialogState
  departments: Department[]
  today: string
  onClose: () => void
  onSaved: () => void
}) {
  const isEdit = dialog.mode === "edit"
  const employee = dialog.mode === "edit" ? dialog.employee : null
  const [name, setName] = useState(employee?.name ?? "")
  const [employeeNo, setEmployeeNo] = useState(employee?.employeeNo ?? "")
  const [departmentId, setDepartmentId] = useState(
    employee?.departmentId ?? departments[0]?.id ?? "",
  )
  const [hireDate, setHireDate] = useState(employee?.hireDate ?? today)
  const [username, setUsername] = useState(employee?.username ?? "")
  const [password, setPassword] = useState("")
  const [showPassword, setShowPassword] = useState(false)
  const [lastWorkDate, setLastWorkDate] = useState(employee?.lastWorkDate ?? "")
  const [enabled, setEnabled] = useState(employee?.enabled ?? true)
  const [errors, setErrors] = useState<EmployeeFieldErrors>({})
  const [formError, setFormError] = useState<ApiError | null>(null)
  const [pending, setPending] = useState(false)
  const pendingRef = useRef(false)

  function clearError(key: EmployeeFieldKey) {
    setErrors((current) => {
      if (!current[key]) return current
      const next = { ...current }
      delete next[key]
      return next
    })
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (pendingRef.current) return
    const nextErrors: EmployeeFieldErrors = {}
    const trimmedName = name.trim()
    const trimmedNo = employeeNo.trim()
    const trimmedUsername = username.trim()
    const datePattern = /^\d{4}-\d{2}-\d{2}$/

    if (!isEdit) {
      if (!trimmedName) nextErrors.name = "请填写姓名"
      else if (trimmedName.length > 64) nextErrors.name = "姓名不能超过 64 个字符"

      if (!trimmedNo) nextErrors.employeeNo = "请填写工号"
      else if (!/^[A-Za-z0-9_-]{2,20}$/.test(trimmedNo)) {
        nextErrors.employeeNo = "工号需为 2–20 位字母、数字、下划线或连字符"
      }
      if (!departmentId) nextErrors.departmentId = "请选择部门"
      if (!datePattern.test(hireDate)) nextErrors.hireDate = "请选择入职日期"
      if (!trimmedUsername) nextErrors.username = "请填写登录账号"
      else if (!/^[a-z0-9._-]{3,32}$/.test(trimmedUsername)) {
        nextErrors.username = "账号需为 3–32 位小写字母、数字、点、下划线或连字符"
      }
      if (!password) nextErrors.password = "请填写初始密码"
      else if (password.length < 10 || password.length > 64) {
        nextErrors.password = "密码长度需为 10–64 个字符"
      }
    } else if (employee) {
      const trimmedLastDate = lastWorkDate.trim()
      if (trimmedLastDate) {
        if (!datePattern.test(trimmedLastDate)) {
          nextErrors.lastWorkDate = "请填写正确的最后工作日"
        } else if (trimmedLastDate < employee.hireDate) {
          nextErrors.lastWorkDate = "最后工作日不能早于入职日期"
        } else if (!employee.lastWorkDate && trimmedLastDate < today) {
          nextErrors.lastWorkDate = "首次登记的最后工作日只能是今天或未来日期"
        }
      }
      const lastChanged = trimmedLastDate !== (employee.lastWorkDate ?? "")
      const enabledChanged = enabled !== employee.enabled
      if (!lastChanged && !enabledChanged && !nextErrors.lastWorkDate) {
        setFormError(
          new ApiError({
            status: 422,
            code: "INVALID_FIELD",
            message: "没有需要保存的修改",
          }),
        )
        return
      }
    }

    setErrors(nextErrors)
    setFormError(null)
    if (Object.keys(nextErrors).length > 0) return

    pendingRef.current = true
    setPending(true)
    let partialSaved = false
    try {
      if (!isEdit) {
        const result = await createEmployee({
          employeeNo: trimmedNo.toUpperCase(),
          name: trimmedName,
          departmentId,
          hireDate,
          username: trimmedUsername.toLowerCase(),
          password,
        })
        toast.success(`人员「${trimmedName}」已创建（工号 ${result.data}）`)
        onSaved()
        onClose()
        return
      }
      if (!employee) return
      const trimmedLastDate = lastWorkDate.trim()
      const lastChanged = trimmedLastDate !== (employee.lastWorkDate ?? "")
      const enabledChanged = enabled !== employee.enabled
      if (lastChanged) {
        await updateEmployee(employee.id, { lastWorkDate: trimmedLastDate })
        partialSaved = true
      }
      if (enabledChanged) {
        await updateEmployee(employee.id, { enabled })
      }
      toast.success(`人员「${employee.name}」已更新`)
      onSaved()
      onClose()
    } catch (reason: unknown) {
      const apiError = toApiError(reason)
      if (partialSaved) {
        toast.error(`最后工作日已保存，但账号状态未保存：${describeError(apiError)}`)
        onSaved()
        onClose()
        return
      }
      const field = mapEmployeeField(apiError.field)
      if (field) {
        setErrors({ [field]: apiError.message } as EmployeeFieldErrors)
      } else {
        setFormError(apiError)
      }
    } finally {
      pendingRef.current = false
      setPending(false)
    }
  }

  const lastWorkDateLocked = isEdit && !!employee?.lastWorkDate

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !pendingRef.current) onClose()
      }}
    >
      <DialogContent className="max-h-[min(92dvh,760px)] overflow-y-auto sm:max-w-md">
        <DialogHeader>
          <DialogTitle className="text-[17px] tracking-[-0.02em]">
            {isEdit ? `编辑人员 · ${employee?.name}` : "新增人员"}
          </DialogTitle>
          <DialogDescription>
            {isEdit
              ? "工号、部门、入职日与登录账号建档后固定；这里只维护最后工作日与账号启用状态。"
              : "创建人员时会同时创建登录账号，同一事务提交；任一步失败都会回滚。"}
          </DialogDescription>
        </DialogHeader>

        <form onSubmit={handleSubmit} noValidate className="flex flex-col gap-4">
          {isEdit && employee && (
            <div className="grid gap-3 rounded-xl border bg-[#fbfaf7] px-3.5 py-3 text-[12px] leading-5 sm:grid-cols-2">
              <div>
                <span className="text-muted-foreground">姓名</span>
                <p className="font-medium text-foreground/85">{employee.name}</p>
              </div>
              <div>
                <span className="text-muted-foreground">工号 / 登录账号</span>
                <p className="font-medium tabular-nums text-foreground/85">
                  {employee.employeeNo} · {employee.username}
                </p>
              </div>
              <div>
                <span className="text-muted-foreground">部门</span>
                <p className="font-medium text-foreground/85">{employee.departmentName}</p>
              </div>
              <div>
                <span className="text-muted-foreground">入职日期</span>
                <p className="font-medium tabular-nums text-foreground/85">
                  {formatDate(employee.hireDate)}
                </p>
              </div>
            </div>
          )}

          <FieldGroup className="gap-3.5">
            {!isEdit && (
              <>
                <div className="grid gap-3.5 sm:grid-cols-2">
                  <Field data-invalid={Boolean(errors.name)}>
                    <FieldLabel htmlFor="employee-name">姓名</FieldLabel>
                    <Input
                      id="employee-name"
                      value={name}
                      onChange={(event) => {
                        setName(event.target.value)
                        clearError("name")
                      }}
                      placeholder="请输入姓名"
                      aria-invalid={Boolean(errors.name)}
                      aria-describedby={errors.name ? "employee-name-error" : undefined}
                      className="h-9 bg-card"
                      maxLength={64}
                      disabled={pending}
                    />
                    {errors.name && (
                      <FieldErrorText id="employee-name-error">{errors.name}</FieldErrorText>
                    )}
                  </Field>
                  <Field data-invalid={Boolean(errors.employeeNo)}>
                    <FieldLabel htmlFor="employee-no">工号</FieldLabel>
                    <Input
                      id="employee-no"
                      value={employeeNo}
                      onChange={(event) => {
                        setEmployeeNo(event.target.value)
                        clearError("employeeNo")
                      }}
                      placeholder="如 E05"
                      aria-invalid={Boolean(errors.employeeNo)}
                      aria-describedby={errors.employeeNo ? "employee-no-error" : undefined}
                      className="h-9 bg-card"
                      maxLength={20}
                      disabled={pending}
                    />
                    {errors.employeeNo && (
                      <FieldErrorText id="employee-no-error">{errors.employeeNo}</FieldErrorText>
                    )}
                  </Field>
                </div>

                <Field data-invalid={Boolean(errors.departmentId)}>
                  <FieldLabel htmlFor="employee-department">部门</FieldLabel>
                  <Select value={departmentId} onValueChange={setDepartmentId} disabled={pending}>
                    <SelectTrigger id="employee-department" className="h-9 w-full bg-card">
                      <SelectValue placeholder="选择部门" />
                    </SelectTrigger>
                    <SelectContent position="popper">
                      <SelectGroup>
                        {departments.map((department) => (
                          <SelectItem key={department.id} value={department.id}>
                            {department.name}
                          </SelectItem>
                        ))}
                      </SelectGroup>
                    </SelectContent>
                  </Select>
                  {departments.length === 0 && (
                    <FieldErrorText id="employee-department-error">
                      还没有部门，请先在部门页签新增部门
                    </FieldErrorText>
                  )}
                  {errors.departmentId && (
                    <FieldErrorText id="employee-department-error">
                      {errors.departmentId}
                    </FieldErrorText>
                  )}
                </Field>

                <Field data-invalid={Boolean(errors.username)}>
                  <FieldLabel htmlFor="employee-username">登录账号</FieldLabel>
                  <Input
                    id="employee-username"
                    value={username}
                    onChange={(event) => {
                      setUsername(event.target.value)
                      clearError("username")
                    }}
                    placeholder="如 wang.li"
                    autoCapitalize="none"
                    spellCheck={false}
                    aria-invalid={Boolean(errors.username)}
                    aria-describedby={errors.username ? "employee-username-error" : undefined}
                    className="h-9 bg-card"
                    maxLength={32}
                    disabled={pending}
                  />
                  {errors.username && (
                    <FieldErrorText id="employee-username-error">{errors.username}</FieldErrorText>
                  )}
                </Field>

                <Field data-invalid={Boolean(errors.password)}>
                  <FieldLabel htmlFor="employee-password">初始密码</FieldLabel>
                  <div className="relative">
                    <Input
                      id="employee-password"
                      type={showPassword ? "text" : "password"}
                      value={password}
                      onChange={(event) => {
                        setPassword(event.target.value)
                        clearError("password")
                      }}
                      placeholder="10–64 个字符"
                      autoComplete="new-password"
                      aria-invalid={Boolean(errors.password)}
                      aria-describedby={errors.password ? "employee-password-error" : undefined}
                      className="h-9 bg-card pr-10"
                      maxLength={64}
                      disabled={pending}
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
                      aria-controls="employee-password"
                      title={showPassword ? "隐藏密码" : "显示密码"}
                    >
                      {showPassword ? (
                        <EyeOff className="size-4" aria-hidden="true" />
                      ) : (
                        <Eye className="size-4" aria-hidden="true" />
                      )}
                    </Button>
                  </div>
                  {errors.password && (
                    <FieldErrorText id="employee-password-error">{errors.password}</FieldErrorText>
                  )}
                </Field>

                <Field data-invalid={Boolean(errors.hireDate)}>
                  <FieldLabel htmlFor="employee-hire-date">入职日期</FieldLabel>
                  <Input
                    id="employee-hire-date"
                    type="date"
                    value={hireDate}
                    onChange={(event) => {
                      setHireDate(event.target.value)
                      clearError("hireDate")
                    }}
                    aria-invalid={Boolean(errors.hireDate)}
                    aria-describedby={errors.hireDate ? "employee-hire-error" : undefined}
                    className="h-9 bg-card"
                    disabled={pending}
                  />
                  {errors.hireDate && (
                    <FieldErrorText id="employee-hire-error">{errors.hireDate}</FieldErrorText>
                  )}
                </Field>
              </>
            )}

            {isEdit && (
              <>
                <Field data-invalid={Boolean(errors.lastWorkDate)}>
                  <FieldLabel htmlFor="employee-last-work-date">最后工作日</FieldLabel>
                  <Input
                    id="employee-last-work-date"
                    type="date"
                    value={lastWorkDate}
                    min={employee && !employee.lastWorkDate ? today : undefined}
                    onChange={(event) => {
                      setLastWorkDate(event.target.value)
                      clearError("lastWorkDate")
                    }}
                    disabled={lastWorkDateLocked || pending}
                    aria-invalid={Boolean(errors.lastWorkDate)}
                    aria-describedby={
                      errors.lastWorkDate ? "employee-last-work-error" : "employee-last-work-help"
                    }
                    className="h-9 bg-card"
                  />
                  {errors.lastWorkDate ? (
                    <FieldErrorText id="employee-last-work-error">
                      {errors.lastWorkDate}
                    </FieldErrorText>
                  ) : (
                    <p id="employee-last-work-help" className="text-[12px] leading-4 text-muted-foreground">
                      {lastWorkDateLocked
                        ? "已登记离职日；首版不支持修改或清除，历史考勤保留。"
                        : "留空表示仍在职；首次登记只能选择今天或未来的最后在职日，若其后有申请会被服务端拒绝。"}
                    </p>
                  )}
                </Field>

                <Field orientation="horizontal" className="rounded-xl border bg-[#fbfaf7] px-3.5 py-3">
                  <div className="min-w-0 flex-1">
                    <FieldLabel htmlFor="employee-enabled" className="block">
                      允许登录
                    </FieldLabel>
                    <p className="mt-1 text-[12px] leading-4 text-muted-foreground">
                      停用后账号不能登录且旧会话立即失效，但人员资料与历史记录保留。
                    </p>
                  </div>
                  <Switch
                    id="employee-enabled"
                    checked={enabled}
                    onCheckedChange={(checked) => {
                      setEnabled(checked)
                      if (formError) setFormError(null)
                    }}
                    disabled={pending}
                  />
                </Field>
              </>
            )}
          </FieldGroup>

          {formError && <FormError error={formError} />}

          <DialogFooter className="-mx-4 -mb-4 mt-1 flex-col-reverse gap-2 rounded-b-xl border-t bg-[#fbfaf7] px-4 py-3 sm:flex-row sm:justify-end">
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="h-8 px-3 text-[12px]"
              onClick={onClose}
              disabled={pending}
            >
              取消
            </Button>
            <Button type="submit" size="sm" className="h-8 px-3 text-[12px]" disabled={pending}>
              {pending ? "正在保存…" : isEdit ? "保存修改" : "创建人员"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}

function CalendarDayDialog({
  day,
  onClose,
  onSaved,
}: {
  day: CalendarDay
  onClose: () => void
  onSaved: () => void
}) {
  const [policy, setPolicy] = useState<"work" | "rest">(day.isWorkday ? "work" : "rest")
  const [note, setNote] = useState(day.note ?? "")
  const [error, setError] = useState<ApiError | null>(null)
  const [noteError, setNoteError] = useState<string | null>(null)
  const [pending, setPending] = useState(false)
  const pendingRef = useRef(false)

  async function handleSave() {
    if (pendingRef.current) return
    const trimmed = note.trim()
    if (!trimmed) {
      setNoteError("请填写调整说明")
      return
    }
    setNoteError(null)
    setError(null)
    pendingRef.current = true
    setPending(true)
    try {
      await adjustCalendar(day.workDate, {
        isWorkday: policy === "work",
        note: trimmed,
      })
      toast.success(`${formatDate(day.workDate)} 已调整为${policy === "work" ? "工作日" : "休息日"}`)
      onSaved()
      onClose()
    } catch (reason: unknown) {
      const apiError = toApiError(reason)
      if (apiError.field === "note") setNoteError(apiError.message)
      else setError(apiError)
    } finally {
      pendingRef.current = false
      setPending(false)
    }
  }

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !pendingRef.current) onClose()
      }}
    >
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle className="text-[17px] tracking-[-0.02em]">
            调整 {formatDateWithWeekday(day.workDate)}
          </DialogTitle>
          <DialogDescription>
            手工调整会覆盖该日默认日历，只影响所选日期，不改变其他工作日。
          </DialogDescription>
        </DialogHeader>

        <FieldGroup className="gap-4">
          <Field>
            <FieldLabel>日期类型</FieldLabel>
            <ToggleGroup
              type="single"
              value={policy}
              onValueChange={(value) => {
                if (value) setPolicy(value as "work" | "rest")
              }}
              variant="outline"
              size="sm"
              spacing={0}
              aria-label="日期类型"
              className="w-fit rounded-lg border bg-card p-0.5"
            >
              <ToggleGroupItem value="work" className="h-8 px-3 text-[12px]" disabled={pending}>
                工作日
              </ToggleGroupItem>
              <ToggleGroupItem value="rest" className="h-8 px-3 text-[12px]" disabled={pending}>
                休息日
              </ToggleGroupItem>
            </ToggleGroup>
          </Field>
          <Field data-invalid={Boolean(noteError)}>
            <FieldLabel htmlFor="calendar-note">调整说明</FieldLabel>
            <Input
              id="calendar-note"
              value={note}
              onChange={(event) => {
                setNote(event.target.value)
                if (noteError) setNoteError(null)
                if (error) setError(null)
              }}
              placeholder="如：调休上班 / 法定节假日"
              className="h-9 bg-card"
              maxLength={100}
              disabled={pending}
              aria-invalid={Boolean(noteError)}
              aria-describedby={noteError ? "calendar-note-error" : "calendar-note-help"}
            />
            {noteError ? (
              <FieldErrorText id="calendar-note-error">{noteError}</FieldErrorText>
            ) : (
              <p id="calendar-note-help" className="text-[12px] leading-4 text-muted-foreground">
                人工调整必须填写说明，最多 100 个字符。
              </p>
            )}
          </Field>
        </FieldGroup>

        {error && <FormError error={error} />}

        <DialogFooter className="-mx-4 -mb-4 flex-col-reverse gap-2 rounded-b-xl border-t bg-[#fbfaf7] px-4 py-3 sm:flex-row sm:justify-end">
          <Button
            type="button"
            variant="outline"
            size="sm"
            className="h-8 px-3 text-[12px]"
            onClick={onClose}
            disabled={pending}
          >
            取消
          </Button>
          <Button
            type="button"
            size="sm"
            className="h-8 px-3 text-[12px]"
            onClick={() => void handleSave()}
            disabled={pending}
          >
            {pending ? "正在保存…" : "保存调整"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

function tabFromQuery(value: string | null): TabValue | null {
  return value === "departments" || value === "employees" || value === "calendar"
    ? value
    : null
}

export function BaseDataPage() {
  const [searchParams, setSearchParams] = useSearchParams()
  const tabParam = searchParams.get("tab")
  const tabFromParam = tabFromQuery(tabParam)
  const [tab, setTabRaw] = useState<TabValue>(tabFromParam ?? "departments")
  const [employeeDept, setEmployeeDept] = useState("ALL")
  const [search, setSearch] = useState("")
  const debouncedSearch = useDebouncedValue(search, 300)
  const [employeeDialog, setEmployeeDialog] = useState<EmployeeDialogState | null>(null)
  const [resetTarget, setResetTarget] = useState<Employee | null>(null)
  const [calendarMonth, setCalendarMonthRaw] = useState(shanghaiMonth)
  const calendarMonthTouched = useRef(false)
  const setCalendarMonth = (next: string) => {
    calendarMonthTouched.current = true
    setCalendarMonthRaw(next)
  }
  const [adjustingDay, setAdjustingDay] = useState<CalendarDay | null>(null)
  const [initPending, setInitPending] = useState(false)
  const [initError, setInitError] = useState<ApiError | null>(null)
  const initPendingRef = useRef(false)

  useEffect(() => {
    if (tabFromParam && tabFromParam !== tab) setTabRaw(tabFromParam)
  }, [tabFromParam, tab])

  function setTab(value: TabValue) {
    setTabRaw(value)
    setSearchParams(
      (prev) => {
        const next = new URLSearchParams(prev)
        if (value === "departments") next.delete("tab")
        else next.set("tab", value)
        return next
      },
      { replace: true },
    )
  }

  const departmentsQuery = useQuery(() => fetchDepartments(), [])
  const allEmployeesQuery = useQuery(() => fetchEmployees({ page: 1, size: 100 }), [])
  const employeeListQuery = useQuery(
    () =>
      fetchEmployees({
        departmentId: employeeDept === "ALL" ? undefined : employeeDept,
        keyword: debouncedSearch.trim() || undefined,
        page: 1,
        size: 100,
      }),
    [employeeDept, debouncedSearch],
  )
  const calendarQuery = useQuery(() => fetchCalendar(calendarMonth), [calendarMonth])

  const departments = useMemo(
    () => departmentsQuery.data ?? [],
    [departmentsQuery.data],
  )
  const allEmployees = useMemo(
    () => allEmployeesQuery.data?.items ?? [],
    [allEmployeesQuery.data],
  )
  const employees = useMemo(
    () => employeeListQuery.data?.items ?? [],
    [employeeListQuery.data],
  )
  const employeeTotal = allEmployeesQuery.data?.total ?? allEmployees.length

  const employeeCount = useMemo(() => {
    const active = allEmployees.filter((employee) => employee.lastWorkDate === null).length
    return { total: employeeTotal, active, former: Math.max(0, employeeTotal - active) }
  }, [allEmployees, employeeTotal])

  const departmentSummaries = useMemo(
    () =>
      departments.map((department) => {
        const members = allEmployees.filter(
          (employee) => employee.departmentId === department.id,
        )
        const active = members.filter((employee) => employee.lastWorkDate === null).length
        return {
          ...department,
          total: members.length,
          active,
          former: members.length - active,
        }
      }),
    [departments, allEmployees],
  )

  const monthDays = calendarQuery.data?.days ?? []
  const missingDates = calendarQuery.data?.missingDates ?? []
  const dayByDate = useMemo(
    () => new Map(monthDays.map((day) => [day.workDate, day])),
    [monthDays],
  )
  const calendarCells = useMemo(() => buildMonthGrid(calendarMonth), [calendarMonth])
  const workdayCount = monthDays.filter((day) => day.isWorkday).length
  const pageAsOf = calendarQuery.asOf ?? allEmployeesQuery.asOf
  const today = serverToday(pageAsOf)
  useEffect(() => {
    if (calendarMonthTouched.current || !pageAsOf) return
    const serverM = serverMonth(pageAsOf)
    if (serverM && serverM !== calendarMonth) setCalendarMonthRaw(serverM)
  }, [pageAsOf, calendarMonth])
  const calendarSummary =
    monthDays.length === 0
      ? ""
      : ` · 已配置 ${monthDays.length} 天（工作日 ${workdayCount} 天）${
          missingDates.length > 0 ? `，缺失 ${missingDates.length} 天` : ""
        }`

  function reloadDepartmentsAndCounts() {
    departmentsQuery.reload()
    allEmployeesQuery.reload()
    employeeListQuery.reload()
  }

  function reloadEmployees() {
    allEmployeesQuery.reload()
    employeeListQuery.reload()
    departmentsQuery.reload()
  }

  async function handleInitCalendar() {
    if (initPendingRef.current) return
    initPendingRef.current = true
    setInitPending(true)
    setInitError(null)
    try {
      const result = await initCalendar(calendarMonth)
      toast.success(
        `${formatMonth(calendarMonth)} 工作日历已初始化：新增 ${result.data.created} 天，保留 ${result.data.kept} 天`,
      )
      calendarQuery.reload()
    } catch (reason: unknown) {
      setInitError(toApiError(reason))
    } finally {
      initPendingRef.current = false
      setInitPending(false)
    }
  }

  function openDepartmentEmployees(departmentId: string) {
    setEmployeeDept(departmentId)
    setSearch("")
    setTab("employees")
  }

  function resetEmployeeFilters() {
    setEmployeeDept("ALL")
    setSearch("")
  }

  return (
    <>
      <PageHeader
        title="基础资料"
        description="维护部门、人员账号与工作日历。离职以最后工作日标记，账号停用单独控制；两者都不删除历史考勤与申请。"
      />

      <MetricStrip
        items={[
          {
            label: "部门",
            value: `${departments.length} 个`,
            hint: "用于人员归属与统计",
            icon: Building2,
          },
          {
            label: "人员总数",
            value: `${employeeCount.total} 人`,
            hint: `在职 ${employeeCount.active} 人 · 离职/停用 ${employeeCount.former} 人`,
            icon: Users,
          },
          {
            label: "在职人员",
            value: `${employeeCount.active} 人`,
            hint: "未设置最后工作日",
            icon: Users,
            tone: "normal",
          },
          {
            label: "已离职",
            value: `${employeeCount.former} 人`,
            hint: "历史考勤保留",
            icon: UserMinus,
          },
        ]}
      />

      {allEmployeesQuery.error && allEmployees.length > 0 && (
        <InlineError error={allEmployeesQuery.error} onRetry={allEmployeesQuery.reload} className="mt-4" />
      )}

      <Tabs
        value={tab}
        onValueChange={(value) => setTab(value as TabValue)}
        className="mt-6"
      >
        <TabsList className="h-9 w-fit p-1">
          <TabsTrigger value="departments" className="px-3 text-[12px]">
            部门
            <span className="text-[12px] tabular-nums text-muted-foreground">
              {departments.length}
            </span>
          </TabsTrigger>
          <TabsTrigger value="employees" className="px-3 text-[12px]">
            人员
            <span className="text-[12px] tabular-nums text-muted-foreground">
              {employeeCount.total}
            </span>
          </TabsTrigger>
          <TabsTrigger value="calendar" className="px-3 text-[12px]">
            工作日历
          </TabsTrigger>
        </TabsList>

        <TabsContent value="departments" className="mt-4">
          {departmentsQuery.error && departments.length > 0 && (
            <InlineError error={departmentsQuery.error} onRetry={departmentsQuery.reload} className="mb-4" />
          )}
          <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_310px]">
            <section className="overflow-hidden rounded-2xl border bg-card">
              <div className="border-b px-4 py-4 sm:px-5">
                <h2 className="text-[14px] font-semibold tracking-[-0.02em]">
                  部门列表
                </h2>
                <p className="mt-1 text-[12px] leading-4 text-muted-foreground">
                  查看人员归属与人数构成；部门名称由服务端唯一约束保护。
                </p>
              </div>
              {departmentsQuery.loading && departments.length === 0 ? (
                <div className="p-4 sm:p-5">
                  <LoadingBlock label="正在读取部门…" />
                </div>
              ) : departmentsQuery.error && departments.length === 0 ? (
                <div className="p-4 sm:p-5">
                  <QueryErrorBlock
                    error={departmentsQuery.error}
                    onRetry={departmentsQuery.reload}
                    title="部门列表读取失败"
                  />
                </div>
              ) : departmentSummaries.length === 0 ? (
                <Empty className="py-14">
                  <EmptyHeader>
                    <EmptyMedia variant="icon">
                      <Building2 aria-hidden="true" />
                    </EmptyMedia>
                    <EmptyTitle>还没有部门</EmptyTitle>
                    <EmptyDescription>
                      在右侧“新增部门”创建第一个部门，之后再为人员分配归属。
                    </EmptyDescription>
                  </EmptyHeader>
                </Empty>
              ) : (
                <div className="divide-y">
                  {departmentSummaries.map((department, index) => (
                    <div
                      key={department.id}
                      className="flex flex-wrap items-center justify-between gap-x-4 gap-y-3 px-4 py-4 sm:px-5"
                    >
                      <div className="flex min-w-0 items-center gap-3">
                        <span className="flex size-9 shrink-0 items-center justify-center rounded-lg bg-[#f4f1ea] text-[12px] font-medium tabular-nums text-foreground/70">
                          {String(index + 1).padStart(2, "0")}
                        </span>
                        <div className="min-w-0">
                          <p className="truncate text-[13px] font-medium leading-5 text-foreground">
                            {department.name}
                          </p>
                          <p className="mt-0.5 text-[12px] leading-4 text-muted-foreground tabular-nums">
                            {department.id} · 共 {department.total} 人
                          </p>
                        </div>
                      </div>
                      <div className="flex items-center gap-4 text-[12px] leading-4 text-muted-foreground tabular-nums">
                        <span>
                          在职{" "}
                          <strong className="font-medium text-foreground/80">
                            {department.active}
                          </strong>
                        </span>
                        <span>
                          离职/停用{" "}
                          <strong className="font-medium text-foreground/80">
                            {department.former}
                          </strong>
                        </span>
                      </div>
                      <div className="flex items-center gap-2">
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          className="h-8 px-3 text-[12px]"
                          onClick={() => openDepartmentEmployees(department.id)}
                        >
                          查看人员
                          <ArrowRight className="size-3.5" aria-hidden="true" />
                        </Button>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </section>

            <aside className="space-y-5">
              <NewDepartmentForm
                existingNames={departments.map((department) => department.name)}
                onCreated={reloadDepartmentsAndCounts}
              />
              <div className="rounded-2xl border border-dashed bg-[#fbfaf7] p-4">
                <p className="text-[12px] font-medium text-foreground/80">
                  删除保护
                </p>
                <p className="mt-2 text-[12px] leading-5 text-muted-foreground">
                  部门一旦被人员或历史考勤、月报引用，服务端会拒绝删除；首版接口不提供部门改名与删除入口。
                </p>
              </div>
            </aside>
          </div>
        </TabsContent>

        <TabsContent value="employees" className="mt-4">
          <div className="mb-4 flex flex-col gap-3 rounded-xl border bg-card p-3 sm:flex-row sm:items-center sm:justify-between">
            <div className="flex flex-1 flex-col gap-2 sm:flex-row sm:items-center">
              <div className="relative w-full sm:max-w-[250px]">
                <Search
                  className="pointer-events-none absolute left-2.5 top-1/2 size-3.5 -translate-y-1/2 text-muted-foreground"
                  aria-hidden="true"
                />
                <Input
                  value={search}
                  onChange={(event) => setSearch(event.target.value)}
                  placeholder="搜索姓名、工号或账号"
                  aria-label="搜索人员"
                  className="h-9 bg-[#fbfaf7] pl-8"
                />
              </div>
              <Select value={employeeDept} onValueChange={setEmployeeDept}>
                <SelectTrigger className="h-9 w-full sm:w-[160px]" aria-label="按部门筛选人员">
                  <SelectValue placeholder="全部部门" />
                </SelectTrigger>
                <SelectContent position="popper">
                  <SelectGroup>
                    <SelectItem value="ALL">全部部门</SelectItem>
                    {departments.map((department) => (
                      <SelectItem key={department.id} value={department.id}>
                        {department.name}
                      </SelectItem>
                    ))}
                  </SelectGroup>
                </SelectContent>
              </Select>
            </div>
            <Button
              type="button"
              className="h-9 px-3 text-[12px]"
              onClick={() => setEmployeeDialog({ mode: "create" })}
              disabled={departments.length === 0}
            >
              <UserPlus className="size-3.5" aria-hidden="true" />
              新增人员
            </Button>
          </div>

          <section className="overflow-hidden rounded-2xl border bg-card">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b px-4 py-4 sm:px-5">
              <div>
                <h2 className="text-[14px] font-semibold tracking-[-0.02em]">
                  人员列表
                </h2>
                <p className="mt-1 text-[12px] leading-4 text-muted-foreground">
                  创建人员时同步创建登录账号；离职日期与停用状态独立维护。
                </p>
              </div>
              <p className="text-[12px] leading-4 text-muted-foreground tabular-nums">
                {employeeListQuery.data
                  ? `当前匹配 ${employeeListQuery.data.total} 人`
                  : `${employees.length} 人`}
              </p>
            </div>

            {employeeListQuery.error && employees.length > 0 && (
              <div className="p-4 pb-0">
                <InlineError
                  error={employeeListQuery.error}
                  onRetry={employeeListQuery.reload}
                />
              </div>
            )}

            {employeeListQuery.loading && employees.length === 0 ? (
              <div className="p-4 sm:p-5">
                <LoadingBlock label="正在读取人员名单…" />
              </div>
            ) : employeeListQuery.error && employees.length === 0 ? (
              <div className="p-4 sm:p-5">
                <QueryErrorBlock
                  error={employeeListQuery.error}
                  onRetry={employeeListQuery.reload}
                  title="人员列表读取失败"
                />
              </div>
            ) : employees.length === 0 ? (
              <Empty className="py-14">
                <EmptyHeader>
                  <EmptyMedia variant="icon">
                    <Users aria-hidden="true" />
                  </EmptyMedia>
                  <EmptyTitle>没有符合条件的人员</EmptyTitle>
                  <EmptyDescription>
                    尝试清空搜索关键词，或切换到全部部门；也可以在还没有人员时新增。
                  </EmptyDescription>
                </EmptyHeader>
                <EmptyContent>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    className="h-8 px-3 text-[12px]"
                    onClick={resetEmployeeFilters}
                  >
                    清空筛选
                  </Button>
                </EmptyContent>
              </Empty>
            ) : (
              <>
                <div className="hidden lg:block">
                  <Table className="text-[12px]">
                    <TableHeader>
                      <TableRow className="hover:bg-transparent">
                        <TableHead className="h-9 pl-5 text-[12px] font-medium text-muted-foreground">
                          人员
                        </TableHead>
                        <TableHead className="h-9 text-[12px] font-medium text-muted-foreground">
                          工号
                        </TableHead>
                        <TableHead className="h-9 text-[12px] font-medium text-muted-foreground">
                          部门
                        </TableHead>
                        <TableHead className="h-9 text-[12px] font-medium text-muted-foreground">
                          入职日期
                        </TableHead>
                        <TableHead className="h-9 text-[12px] font-medium text-muted-foreground">
                          状态
                        </TableHead>
                        <TableHead className="h-9 pr-5 text-right text-[12px] font-medium text-muted-foreground">
                          操作
                        </TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {employees.map((employee) => (
                        <TableRow key={employee.id} className="hover:bg-[#fbfaf7]">
                          <TableCell className="py-3 pl-5">
                            <p className="text-[13px] font-medium leading-5 text-foreground">
                              {employee.name}
                            </p>
                            <p className="mt-0.5 text-[12px] leading-4 text-muted-foreground">
                              {employee.username}
                            </p>
                          </TableCell>
                          <TableCell className="tabular-nums text-foreground/80">
                            {employee.employeeNo}
                          </TableCell>
                          <TableCell className="text-foreground/80">
                            {employee.departmentName}
                          </TableCell>
                          <TableCell className="tabular-nums text-foreground/80">
                            {formatDate(employee.hireDate)}
                          </TableCell>
                          <TableCell>
                            <EmployeeStatusCell employee={employee} />
                          </TableCell>
                          <TableCell className="pr-5 text-right">
                            <div className="flex items-center justify-end gap-1.5">
                              <Button
                                type="button"
                                variant="outline"
                                size="sm"
                                className="h-8 px-3 text-[12px]"
                                onClick={() =>
                                  setEmployeeDialog({ mode: "edit", employee })
                                }
                              >
                                <Pencil className="size-3.5" aria-hidden="true" />
                                编辑
                              </Button>
                              <Button
                                type="button"
                                variant="outline"
                                size="sm"
                                className="h-8 px-3 text-[12px]"
                                onClick={() => setResetTarget(employee)}
                              >
                                <KeyRound className="size-3.5" aria-hidden="true" />
                                重置密码
                              </Button>
                            </div>
                          </TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                </div>

                <div className="space-y-3 p-4 lg:hidden">
                  {employees.map((employee) => (
                    <article
                      key={employee.id}
                      className="rounded-xl border bg-card p-4"
                    >
                      <div className="flex flex-wrap items-start justify-between gap-3">
                        <div className="min-w-0">
                          <p className="text-[13px] font-medium leading-5 text-foreground">
                            {employee.name}
                            <span className="ml-1.5 text-[12px] font-normal text-muted-foreground">
                              {employee.employeeNo}
                            </span>
                          </p>
                          <p className="mt-0.5 text-[12px] leading-4 text-muted-foreground">
                            {employee.departmentName} · 入职{" "}
                            {formatDate(employee.hireDate)}
                          </p>
                        </div>
                        <div className="flex shrink-0 flex-wrap items-center justify-end gap-1.5">
                          <Button
                            type="button"
                            variant="outline"
                            size="sm"
                            className="h-8 px-3 text-[12px]"
                            onClick={() =>
                              setEmployeeDialog({ mode: "edit", employee })
                            }
                          >
                            <Pencil className="size-3.5" aria-hidden="true" />
                            编辑
                          </Button>
                          <Button
                            type="button"
                            variant="outline"
                            size="sm"
                            className="h-8 px-3 text-[12px]"
                            onClick={() => setResetTarget(employee)}
                          >
                            <KeyRound className="size-3.5" aria-hidden="true" />
                            重置密码
                          </Button>
                        </div>
                      </div>
                      <div className="mt-3 border-t pt-3">
                        <EmployeeStatusCell employee={employee} />
                      </div>
                    </article>
                  ))}
                </div>
              </>
            )}
          </section>

          <p className="mt-3 flex items-start gap-1.5 text-[12px] leading-5 text-muted-foreground">
            <UserMinus className="mt-0.5 size-3.5 shrink-0" aria-hidden="true" />
            离职人员保留历史考勤与申请；账号停用仅阻止登录，不改变其历史记录。
          </p>
        </TabsContent>

        <TabsContent value="calendar" className="mt-4">
          <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_300px]">
            <section className="min-w-0 rounded-2xl border bg-card p-4 sm:p-5">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h2 className="text-[14px] font-semibold tracking-[-0.02em]">
                    工作日历
                  </h2>
                  <p className="mt-1 text-[12px] leading-4 text-muted-foreground">
                    {formatMonth(calendarMonth)}
                    {calendarSummary}
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <MonthSwitcher month={calendarMonth} onChange={setCalendarMonth} />
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    className="h-9 px-3 text-[12px]"
                    disabled={initPending}
                    onClick={() => void handleInitCalendar()}
                  >
                    <RotateCcw className="size-3.5" aria-hidden="true" />
                    {initPending ? "正在初始化…" : "初始化本月"}
                  </Button>
                </div>
              </div>

              {initError && <FormError error={initError} />}

              {missingDates.length > 0 && (
                <div className="mt-4 rounded-lg border border-status-abnormal/30 bg-status-abnormal-soft px-3 py-2.5 text-[12px] leading-5 text-status-abnormal">
                  <p>
                    缺失 {missingDates.length} 天日历：初始化只补缺，不覆盖已有人工调整；缺失日期上的考勤与月报会被服务端拒绝。
                  </p>
                  <div className="mt-2 flex flex-wrap gap-1.5">
                    {missingDates.map((date) => (
                      <span
                        key={date}
                        className="rounded-md border border-current/25 bg-card px-1.5 py-0.5 text-[12px] leading-4 tabular-nums text-foreground/75"
                      >
                        {date}
                      </span>
                    ))}
                  </div>
                </div>
              )}

              {calendarQuery.loading && monthDays.length === 0 ? (
                <LoadingBlock label={`正在读取 ${formatMonth(calendarMonth)} 的日历…`} className="mt-5 min-h-[260px]" />
              ) : calendarQuery.error && monthDays.length === 0 ? (
                <QueryErrorBlock
                  error={calendarQuery.error}
                  onRetry={calendarQuery.reload}
                  title="工作日历读取失败"
                  className="mt-5"
                />
              ) : monthDays.length === 0 ? (
                <Empty className="mt-5 border border-dashed bg-[#fbfaf7] py-12">
                  <EmptyHeader>
                    <EmptyMedia variant="icon">
                      <CalendarDays aria-hidden="true" />
                    </EmptyMedia>
                    <EmptyTitle>
                      {formatMonth(calendarMonth)} 尚未初始化日历
                    </EmptyTitle>
                    <EmptyDescription>
                      按月补齐日期：按内置节假日数据，放假与调休补班优先，其余周一至周五工作、周末休息；已有日期不会被覆盖。
                    </EmptyDescription>
                  </EmptyHeader>
                  <EmptyContent>
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      className="h-8 px-3 text-[12px]"
                      disabled={initPending}
                      onClick={() => void handleInitCalendar()}
                    >
                      <RotateCcw className="size-3.5" aria-hidden="true" />
                      {initPending ? "正在初始化…" : "初始化本月"}
                    </Button>
                  </EmptyContent>
                </Empty>
              ) : (
                <>
                  {calendarQuery.error && (
                    <InlineError error={calendarQuery.error} onRetry={calendarQuery.reload} className="mt-4" />
                  )}
                  <div className="mt-5 overflow-hidden rounded-xl border bg-border">
                    <div className="grid grid-cols-7 gap-px">
                      {WEEKDAY_LABELS.map((label) => (
                        <div
                          key={label}
                          className="bg-[#f8f6f1] px-1 py-2 text-center text-[12px] font-medium text-muted-foreground"
                        >
                          {label}
                        </div>
                      ))}
                      {calendarCells.map((date, index) => {
                        if (!date) {
                          return (
                            <div
                              key={`empty-${index}`}
                              aria-hidden="true"
                              className="min-h-[64px] bg-[#faf9f6] sm:min-h-[86px]"
                            />
                          )
                        }
                        const day = dayByDate.get(date)
                        const missing = !day
                        const isFuture = date > today
                        const isToday = date === today
                        const dayNumber = parseDateParts(date).day
                        const canAdjust = Boolean(day) && isFuture
                        return (
                          <button
                            key={date}
                            type="button"
                            disabled={!canAdjust}
                            onClick={() => {
                              if (day && canAdjust) setAdjustingDay(day)
                            }}
                            title={day?.note ?? undefined}
                            aria-label={`${formatDate(date)}${
                              missing ? " 未配置" : day?.isWorkday ? " 工作日" : " 休息日"
                            }${day?.note ? `，${day.note}` : ""}${canAdjust ? "，点击调整" : ""}`}
                            className={cn(
                              "relative flex min-h-[64px] flex-col justify-between bg-card p-2 text-left transition-colors duration-150 ease-out-strong sm:min-h-[86px]",
                              canAdjust
                                ? "hover:bg-[#fbfaf7] focus-visible:z-10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring active:bg-[#f4f1ea]"
                                : "cursor-default",
                              isToday && "bg-[#fdfbf6]",
                              missing && "bg-[#fbf9f5]",
                            )}
                          >
                            <span
                              className={cn(
                                "text-[12px] font-medium leading-4 tabular-nums",
                                isToday ? "text-brand" : "text-foreground",
                                missing && "text-muted-foreground",
                              )}
                            >
                              {dayNumber}
                            </span>
                            <span
                              className={cn(
                                "inline-flex items-center gap-1 text-[12px] leading-none",
                                day?.isWorkday
                                  ? "text-foreground/70"
                                  : "text-muted-foreground",
                              )}
                            >
                              <span
                                className={cn(
                                  "size-1.5 rounded-full",
                                  missing
                                    ? "border border-muted-foreground/50 bg-transparent"
                                    : day?.isWorkday
                                      ? "bg-status-normal"
                                      : "bg-status-rest",
                                )}
                                aria-hidden="true"
                              />
                              <span className="sm:hidden">
                                {missing ? "缺" : day?.isWorkday ? "班" : "休"}
                              </span>
                              <span className="hidden sm:inline">
                                {missing ? "未配置" : day?.isWorkday ? "工作日" : "休息"}
                              </span>
                            </span>
                            {day?.note && (
                              <span className="hidden truncate text-[12px] leading-4 text-muted-foreground sm:block">
                                {day.note}
                              </span>
                            )}
                            {isToday && (
                              <span className="absolute right-1.5 top-2 text-[12px] font-medium leading-none text-brand">
                                今天
                              </span>
                            )}
                            {canAdjust && (
                              <Pencil
                                className="absolute bottom-2 right-2 hidden size-3 text-muted-foreground sm:block"
                                aria-hidden="true"
                              />
                            )}
                          </button>
                        )
                      })}
                    </div>
                  </div>
                  <p className="mt-3 flex items-start gap-1.5 text-[12px] leading-5 text-muted-foreground">
                    <Pencil className="mt-0.5 size-3.5 shrink-0" aria-hidden="true" />
                    只有今天之后的已配置日期可点击调整；历史日期已锁定，不会因调整而重算。
                  </p>
                </>
              )}
            </section>

            <aside className="space-y-5">
              <div className="rounded-2xl border bg-card p-4 sm:p-5">
                <h2 className="text-[13px] font-semibold tracking-[-0.01em]">
                  日历规则
                </h2>
                <ul className="mt-2.5 space-y-2 text-[12px] leading-5 text-muted-foreground">
                  <li>初始化按月补齐日期，按内置节假日数据，放假与调休补班优先，其余周一至周五为工作日、周末休息。</li>
                  <li>手工调整只覆盖所选日期，可把工作日改为休息，或把周末改为工作日，并需填写说明。</li>
                  <li>只有今天之后的日期可调整；未来日期到达后按调整后的日历判定。</li>
                  <li>调整会影响该日考勤与月报计算，不改变原始打卡记录。</li>
                </ul>
              </div>
              <div className="rounded-2xl border border-dashed bg-[#fbfaf7] p-4">
                <p className="text-[12px] font-medium text-foreground/80">
                  当前查看月
                </p>
                <p className="mt-1 text-[12px] leading-5 text-muted-foreground">
                  {formatMonth(calendarMonth)} · 服务器日期 {today}。工作日历只影响考勤判定，不修改员工原始卡。
                </p>
              </div>
            </aside>
          </div>
        </TabsContent>
      </Tabs>

      {employeeDialog && (
        <EmployeeFormDialog
          key={
            employeeDialog.mode === "edit"
              ? employeeDialog.employee.id
              : "create-employee"
          }
          dialog={employeeDialog}
          departments={departments}
          today={today}
          onClose={() => setEmployeeDialog(null)}
          onSaved={reloadEmployees}
        />
      )}
      {adjustingDay && (
        <CalendarDayDialog
          key={adjustingDay.workDate}
          day={adjustingDay}
          onClose={() => setAdjustingDay(null)}
          onSaved={calendarQuery.reload}
        />
      )}
      <ResetPasswordDialog
        open={resetTarget !== null}
        onOpenChange={(open) => {
          if (!open) setResetTarget(null)
        }}
        employee={resetTarget}
      />
    </>
  )
}
