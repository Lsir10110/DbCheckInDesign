import { useEffect, useRef, useState } from "react"
import { TriangleAlert } from "lucide-react"
import { toast } from "sonner"
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogMedia,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog"
import { describeError } from "@/lib/api"
import { punch as punchApi } from "@/lib/api"
import { SHIFT_END, formatTime, timeToSeconds } from "@/lib/date"
import { useAction } from "@/lib/use-api"

export function usePunchFlow(options: {
  /** 服务端 as_of 的 HH:mm:ss；用于判断是否需要“早退二次确认”。 */
  serverTime: string
  onSuccess: () => void
}) {
  const [earlyOutOpen, setEarlyOutOpen] = useState(false)
  const onSuccessRef = useRef(options.onSuccess)
  onSuccessRef.current = options.onSuccess

  const action = useAction(async (direction: "IN" | "OUT") => {
    const result = await punchApi(direction)
    return result
  })

  useEffect(() => {
    if (action.error) toast.error(describeError(action.error))
  }, [action.error])

  async function performPunch(direction: "IN" | "OUT") {
    setEarlyOutOpen(false)
    const result = await action.run(direction)
    if (result) {
      toast.success(
        direction === "IN"
          ? `上班卡已记录 ${formatTime(result.data.punchedAt.slice(11, 19))}`
          : `下班卡已记录 ${formatTime(result.data.punchedAt.slice(11, 19))}`,
      )
      onSuccessRef.current()
    }
  }

  function requestPunch(direction: "IN" | "OUT") {
    if (action.pending) return
    if (
      direction === "OUT" &&
      options.serverTime &&
      timeToSeconds(options.serverTime) < timeToSeconds(SHIFT_END)
    ) {
      setEarlyOutOpen(true)
      return
    }
    void performPunch(direction)
  }

  const punchDialog = (
    <AlertDialog open={earlyOutOpen} onOpenChange={setEarlyOutOpen}>
      <AlertDialogContent className="sm:max-w-md">
        <AlertDialogHeader>
          <AlertDialogMedia>
            <TriangleAlert className="text-status-abnormal" aria-hidden="true" />
          </AlertDialogMedia>
          <AlertDialogTitle>现在打下班卡吗？</AlertDialogTitle>
          <AlertDialogDescription className="leading-6">
            当前服务器时间是 {formatTime(options.serverTime)}，早于固定下班时间{" "}
            {SHIFT_END.slice(0, 5)}。现在打下班卡会被计为早退，并影响当日完整出勤判定。
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel disabled={action.pending}>再等等</AlertDialogCancel>
          <AlertDialogAction
            disabled={action.pending}
            onClick={(event) => {
              event.preventDefault()
              void performPunch("OUT")
            }}
          >
            {action.pending ? "正在提交…" : "确认打下班卡"}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  )

  return { requestPunch, punchDialog }
}
