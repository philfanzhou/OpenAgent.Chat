/** Clipboard API 不可用时用隐藏 textarea + execCommand 完成复制；返回是否复制成功。 */
export function copyWithExecCommand(doc: Document, text: string): boolean {
  const input = doc.createElement('textarea')
  input.value = text
  input.setAttribute('readonly', '')
  input.style.position = 'fixed'
  input.style.opacity = '0'
  doc.body.appendChild(input)
  input.select()
  const copied = doc.execCommand('copy')
  input.remove()
  return copied
}
