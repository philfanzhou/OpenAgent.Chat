import { sameUserInput } from '../../shared/presentation/conversation'
import type { ConversationRecord, ConversationMessage } from '../../shared/contracts/types'

// The directory can advance independently of the messages already on screen.
// Replacing the record with a fresh detail also drops this local cache marker.
interface CachedConversation extends ConversationRecord {
  detailVersion?: number
}

export function hasStaleDetail(record: CachedConversation): boolean {
  return record.detailVersion != null && record.detailVersion < record.version
}

/**
 * The server can return a stale first-turn snapshot while a cancelled stream
 * is still being finalized. Keep optimistic user messages until the durable
 * snapshot contains the same turn, otherwise the user bubble disappears and
 * only comes back after the next full reload.
 */
export function mergeOptimisticUserMessages(
  persisted: ConversationMessage[],
  optimistic: ConversationMessage[] = [],
): ConversationMessage[] {
  const merged = [...persisted]
  const byId = new Map<string, ConversationMessage>()
  const bySequence = new Map<number, ConversationMessage>()
  function index(message: ConversationMessage) {
    byId.set(message.messageId, message)
    bySequence.set(message.sequence, message)
  }
  for (const message of persisted) if (message.role === 'user') index(message)
  for (const message of optimistic) {
    if (message.role !== 'user') continue
    const sameSequence = bySequence.get(message.sequence)
    const existing = byId.get(message.messageId) ?? (sameSequence?.content === message.content ? sameSequence : undefined)
    if (existing) {
      if (!existing.files?.length && message.files?.length
        && (existing.messageId === message.messageId || sameUserInput(existing, message))) existing.files = message.files
      continue
    }

    index(message)
    const insertAt = merged.findIndex(item => (item.sequence || 0) > (message.sequence || 0))
    if (insertAt < 0) merged.push(message)
    else merged.splice(insertAt, 0, message)
  }
  return merged
}

export function mergeConversationRecords(
  current: CachedConversation[],
  refreshed: ConversationRecord[],
  streamingConversationIds: ReadonlySet<string>,
  selectedConversationId?: string,
): ConversationRecord[] {
  const existingById = new Map(current.map(item => [item.conversationId, item]))
  const merged = refreshed.map(summary => {
    const existing = existingById.get(summary.conversationId)
    if (!existing) return summary
    existingById.delete(summary.conversationId)
    if (summary.version < existing.version || existing === summary) return existing
    if (streamingConversationIds.has(summary.conversationId) || existing.connectionUnverified) {
      existing.tenantId = summary.tenantId
      existing.userId = summary.userId
      existing.agentId = summary.agentId || existing.agentId
      existing.title = summary.title || existing.title
      existing.createdAt = summary.createdAt
      return existing
    }
    const { messages, contextSummaries, turns } = existing
    if (summary.version > existing.version) existing.detailVersion ??= existing.version
    Object.assign(existing, summary)
    if (messages?.length) existing.messages = messages
    if (contextSummaries?.length) existing.contextSummaries = contextSummaries
    if (turns?.length) existing.turns = turns
    return existing
  })
  const retained = Array.from(existingById.values()).filter(item =>
    streamingConversationIds.has(item.conversationId) || selectedConversationId === item.conversationId)
  return [...merged, ...retained]
}

export function replaceConversationRecord(
  conversations: ConversationRecord[],
  detail: ConversationRecord,
  previousConversationId = detail.conversationId,
): ConversationRecord[] {
  const index = conversations.findIndex(item =>
    item.conversationId === previousConversationId || item.conversationId === detail.conversationId)
  if (index < 0) return [detail, ...conversations]
  const replaced = [...conversations]
  replaced[index] = detail
  return replaced
}

export function selectionMatchesConversation(
  selectedConversationId: string | undefined,
  detailConversationId: string,
  previousConversationId = detailConversationId,
): boolean {
  return selectedConversationId === previousConversationId || selectedConversationId === detailConversationId
}
