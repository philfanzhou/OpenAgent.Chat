/** HTML 转义：把 & < > " ' 替换为对应实体，避免内容被当作标记解析。 */
export function escapeHtml(text: string): string {
  return text.replace(/[&<>"']/g, character => ({
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&#39;'
  })[character]!)
}
