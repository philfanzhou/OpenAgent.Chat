/** 将 JSON 文本美化为缩进输出；解析失败时原样返回。 */
export function prettyJsonText(raw: string): string {
  try {
    return JSON.stringify(JSON.parse(raw), null, 2)
  } catch {
    return raw
  }
}
