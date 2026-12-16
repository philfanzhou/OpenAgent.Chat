export const batch = 40

export function around(count: number, index = count - 1) {
  const start = Math.max(0, Math.min(index - 8, count - batch))
  return { start, end: Math.min(count, start + batch) }
}

export function extend(range: ReturnType<typeof around>, count: number, direction: -1 | 1) {
  const start = direction < 0 ? Math.max(0, range.start - batch) : range.start
  const end = direction > 0 ? Math.min(count, range.end + batch) : range.end
  return direction < 0
    ? { start, end: Math.min(end, start + 2 * batch) }
    : { start: Math.max(start, end - 2 * batch), end }
}

interface Row {
  messageId: string
  timelineKind: 'message' | 'summary'
  branchAnchorId?: string
  sequence?: number
  role: string
}

export function locateRow(rows: Row[], messages: { messageId: string; sequence: number; role: string }[], id: string) {
  const exact = rows.findIndex(row => row.timelineKind === 'message'
    && (row.messageId === id || row.branchAnchorId === id))
  if (exact >= 0) return exact
  // A displayed assistant row ends at the last sequence of the merged tool group.
  const source = messages.find(message => message.messageId === id)
  if (!source || !['assistant', 'tool'].includes(source.role)) return -1
  const index = rows.findIndex(row => row.timelineKind === 'message' && (row.sequence ?? 0) >= source.sequence)
  return rows[index]?.role === 'assistant' ? index : -1
}
