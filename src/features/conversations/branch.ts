import type { BranchOperation } from '../../shared/contracts/wire'
import type { ConversationMessage, ConversationRecord } from '../../shared/presentation/conversation'

export const actionNames = { branch: '创建分支', edit: '编辑重发', regenerate: '重新生成' }

export function mayBranch(record: ConversationRecord | null) {
  if (!record || record.connectionUnverified) return false
  // GET projects Interrupted over the stored status when the last turn was interrupted.
  // The branch endpoint rechecks the stored status, approvals and tool history under lock.
  const projectedStop = record.status === 'Interrupted' && record.turns?.at(-1)?.state === 'interrupted'
  if (!projectedStop && record.status !== 'Completed' && record.status !== 'Failed' && record.status !== 'Cancelled') return false
  if (record.approvals?.some(approval =>
    (approval.state === 0 && !(Date.parse(approval.expiresAt ?? '') <= Date.now()))
    || (approval.state === 1 && !approval.execution))) return false
  return !record.turns?.some(turn =>
    ['queued', 'running', 'waiting_approval'].includes(turn.state)
    || turn.steps?.some(step => ['unknown', 'running', 'waiting'].includes(step.state))
    || turn.operations?.some(op => !['completed', 'error'].includes(op.state)))
}

export function canSendToNewBranch(record: ConversationRecord) {
  return record.status === 'Completed' && record.version === 1 && mayBranch(record)
    && !record.turns?.some(turn => turn.state === 'interrupted')
}

export function prepareBranch(record: ConversationRecord, anchor: ConversationMessage, operation: BranchOperation) {
  if (anchor.metadata?.executionStatus && anchor.metadata.executionStatus !== 'Completed') return
  if (!mayBranch(record) || anchor.toolCallId || anchor.toolName || anchor.error || anchor.metadata?.error) return
  const messages = record.messages ?? []
  const messageId = anchor.branchAnchorId ?? anchor.messageId
  const index = messages.findIndex(m => (m.branchAnchorId ?? m.messageId) === messageId)
  if (index < 0 || !['user', 'assistant'].includes(anchor.role)) return
  if ((operation === 'edit' && anchor.role !== 'user') || (operation === 'regenerate' && anchor.role !== 'assistant')) return
  const question = messages.slice(0, index + 1).reverse().find(m => m.role === 'user')
  if (!question) return
  const copied = messages.slice(0, operation === 'branch' ? index + 1 : messages.indexOf(question))
  const attachments = new Map<string, string>()
  for (const m of [...copied, ...(operation === 'branch' ? [] : [question])]) {
    if (m.toolCallId || m.toolName || !['user', 'assistant'].includes(m.role)) continue
    for (const id of m.fileIds ?? []) attachments.set(id, id)
    for (const file of m.files ?? m.metadata?.files ?? []) if (file.fileId) attachments.set(file.fileId, file.fileName)
  }
  return {
    source: { conversationId: record.conversationId, messageId, operation },
    anchorText: anchor.content,
    anchor,
    question,
    text: question.content,
    attachments: Array.from(attachments.values()),
  }
}

// An optimistic stream row may still have a browser ID. Never substitute a nearby or repeated turn.
export function persistedBranchAnchor(record: ConversationRecord, anchor: ConversationMessage) {
  const rows = record.messages ?? []
  const exact = rows.find(row => row.messageId === (anchor.branchAnchorId ?? anchor.messageId))
  if (exact) return exact.role === anchor.role ? exact : undefined
  const matches = rows.filter(row => row.role === anchor.role && row.content === anchor.content
    && !row.toolName && !row.toolCallId
    && (anchor.traceId && row.traceId ? anchor.traceId === row.traceId : anchor.sequence === row.sequence))
  return matches.length === 1 ? matches[0] : undefined
}
