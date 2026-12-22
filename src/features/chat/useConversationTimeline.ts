import { computed, type Ref } from 'vue'
import type { ContextSummary, ConversationMessage } from '../../shared/contracts/types'
import { resolveReplies } from '../../shared/presentation/reply'
import { buildConversationTimeline } from './messagePresentation'

export function useConversationTimeline(
  messages: Ref<ConversationMessage[]>,
  summaries: () => ContextSummary[] | undefined,
  streaming: Ref<boolean>,
) {
  const timeline = computed(() => {
    const unique = new Map(summaries()?.map(item => [item.compressionId, item]))
    const items = buildConversationTimeline(messages.value, [...unique.values()], streaming.value)
    const displayMessages: ConversationMessage[] = []
    const rows = items.map(item => {
      if (item.kind === 'summary') return {
        timelineKind: 'summary' as const,
        messageId: `context-summary-${item.summary.compressionId}`,
        role: 'summary' as const,
        contextSummary: item.summary,
      }
      const { message } = item
      displayMessages.push(message)
      return {
        timelineKind: 'message' as const,
        messageId: message.messageId,
        branchAnchorId: message.branchAnchorId,
        sequence: message.sequence,
        role: message.role,
        message,
      }
    })
    // A reply can only refer to an earlier message. A growing answer is never
    // needed to resolve an existing quote, even when older replies are present.
    const sources = displayMessages.at(-1)?.role === 'assistant' ? displayMessages.slice(0, -1) : displayMessages
    return { rows, displayMessages, replies: resolveReplies(sources) }
  })
  const visibleMessageCount = computed(() => timeline.value.displayMessages
    .filter(message => message.role === 'user' || message.role === 'assistant').length)
  return { timeline, visibleMessageCount }
}

export type ConversationTimeline = ReturnType<typeof useConversationTimeline>['timeline']['value']
