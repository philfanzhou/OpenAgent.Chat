/**
 * Element Plus 的确认框在用户点「取消」或直接关闭时，会以 cancel / close reject；
 * 这属于用户主动取消，不应作为错误提示上报给用户。
 */
export function isDialogDismiss(error: unknown): boolean {
  return error === 'cancel' || error === 'close'
}
