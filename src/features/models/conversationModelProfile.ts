import type { ConversationRecord, ModelChoice } from '../../shared/contracts/types'

/** Older messages may only identify a model. Never guess between duplicate connections. */
export function resolveConversationModelProfile(
  conversation: Pick<ConversationRecord, 'messages'> | undefined,
  profiles: readonly ModelChoice[],
): string | undefined {
  const last = [...(conversation?.messages ?? [])].reverse().find(message => message.role === 'assistant'
    && (message.metadata?.llmProfileId != null || message.modelId))
  const id = last?.metadata?.llmProfileId
  if (id != null) return id === '' || profiles.some(profile => profile.id === id) ? id : undefined
  if (!last?.modelId) return undefined
  const matching = profiles.filter(profile => profile.modelId.toLowerCase() === last.modelId!.toLowerCase())
  return matching.length === 1 ? matching[0]!.id : undefined
}
