/** 从捕获到的错误中取出可展示文案：Error 使用其 message，其余回退到调用方给出的默认文案。 */
export function errorMessage(error: unknown, fallback: string): string {
  return error instanceof Error ? error.message : fallback
}
