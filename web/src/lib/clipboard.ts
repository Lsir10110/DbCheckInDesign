/**
 * Copy text to the system clipboard.
 *
 * `navigator.clipboard` only exists in secure contexts (HTTPS or localhost).
 * This app is also used over plain HTTP on a LAN address, where Chrome leaves
 * `navigator.clipboard` undefined. Fall back to a temporary, hidden textarea
 * plus `document.execCommand("copy")` for that case, and also when the async
 * Clipboard API is rejected (for example by a clipboard permission policy).
 */
export async function copyTextToClipboard(text: string): Promise<boolean> {
  if (!text) return false

  const clipboard = window.isSecureContext ? navigator.clipboard : undefined
  if (clipboard) {
    try {
      await clipboard.writeText(text)
      return true
    } catch {
      // Permission denial, unfocused document, etc.: try the legacy path.
    }
  }

  return copyTextWithExecCommand(text)
}

function copyTextWithExecCommand(text: string): boolean {
  const previousFocus =
    document.activeElement instanceof HTMLElement ? document.activeElement : null
  const selection = window.getSelection()
  const previousRange =
    selection && selection.rangeCount > 0 ? selection.getRangeAt(0).cloneRange() : null

  const textarea = document.createElement("textarea")
  textarea.value = text
  textarea.setAttribute("readonly", "")
  textarea.tabIndex = -1
  textarea.style.position = "fixed"
  textarea.style.top = "0"
  textarea.style.left = "0"
  textarea.style.width = "1px"
  textarea.style.height = "1px"
  textarea.style.padding = "0"
  textarea.style.border = "0"
  textarea.style.outline = "none"
  textarea.style.background = "transparent"
  textarea.style.opacity = "0"
  textarea.style.pointerEvents = "none"

  // Keep the temporary field inside the open dialog. Radix's modal focus
  // scope marks content outside the dialog inert/focus-trapped and bounces
  // focus back, so a body-mounted textarea would lose its selection and
  // `execCommand("copy")` would copy an empty string while still returning true.
  const dialog = previousFocus?.closest('[role="dialog"]') ?? document.querySelector('[role="dialog"]')
  const container = dialog instanceof HTMLElement ? dialog : document.body
  container.appendChild(textarea)

  try {
    textarea.focus({ preventScroll: true })
    textarea.select()
    textarea.setSelectionRange(0, textarea.value.length)
    return document.execCommand("copy")
  } catch {
    return false
  } finally {
    textarea.remove()
    if (selection && previousRange) {
      selection.removeAllRanges()
      selection.addRange(previousRange)
    }
    if (previousFocus?.isConnected) {
      previousFocus.focus({ preventScroll: true })
    }
  }
}
