export const PASSWORD_MIN_LENGTH = 10
export const PASSWORD_MAX_LENGTH = 64

export interface PasswordFieldErrors {
  old?: string
  next?: string
  confirm?: string
}

/** 客户端只做即时友好校验；最终以服务端校验结果为准。 */
export function validateNewPassword(
  oldPassword: string,
  newPassword: string,
  confirmPassword: string,
): PasswordFieldErrors {
  const errors: PasswordFieldErrors = {}
  if (!oldPassword.trim()) errors.old = "请输入原密码"
  if (!newPassword.trim()) {
    errors.next = "请输入新密码"
  } else if (
    newPassword.length < PASSWORD_MIN_LENGTH ||
    newPassword.length > PASSWORD_MAX_LENGTH
  ) {
    errors.next = `新密码长度须为 ${PASSWORD_MIN_LENGTH}–${PASSWORD_MAX_LENGTH} 个字符`
  } else if (newPassword === oldPassword) {
    errors.next = "新密码不得与原密码相同"
  }
  if (!confirmPassword) {
    errors.confirm = "请再次输入新密码"
  } else if (confirmPassword !== newPassword) {
    errors.confirm = "两次输入的新密码不一致"
  }
  return errors
}

export function hasFieldErrors(errors: PasswordFieldErrors): boolean {
  return Boolean(errors.old || errors.next || errors.confirm)
}
