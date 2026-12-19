import { computed, ref } from 'vue'
import { expect, it } from 'vitest'
import type { ContextSummary, ConversationMessage } from '../../shared/contracts/types'
import { replyText } from '../../shared/presentation/reply'
import { appendStreamingTool } from './messagePresentation'
import { around, locateRow } from './messageWindow'
import { useConversationTimeline } from './useConversationTimeline'

function message(sequence: number, role: string, content = '回答'): ConversationMessage {
  const timestamp = new Date(Date.UTC(2026, 0, 1, 0, 0, sequence)).toISOString()
  return { messageId: String(sequence), sequence, timestamp, role, content }
}

it('keeps the timeline, quotes and count stable across live text and tool updates', () => {
  let reads = 0
  const history = Array.from({ length: 1000 }, (_, index) => message(index + 1, index % 2 ? 'assistant' : 'user'))
  history[2]!.content = replyText(history[1]!, '继续')
  for (let i = 1; i < history.length - 1; i += 2) {
    Object.defineProperty(history[i]!, 'content', { enumerable: true, get() { reads++; return '回答' } })
  }
  const messages = ref(history)
  const { timeline, visibleMessageCount } = useConversationTimeline(messages, () => [], ref(true))
  const initial = timeline.value
  const range = around(initial.rows.length)
  const visible = computed(() => timeline.value.rows.slice(range.start, range.end)
    .map(row => row.timelineKind === 'message' ? row.message.content : ''))
  expect(visible.value).toHaveLength(40)
  expect(visibleMessageCount.value).toBe(1000)
  expect(initial.replies.get('3')?.body).toBe('继续')
  expect(reads).toBeGreaterThan(0)

  reads = 0
  const answer = messages.value.at(-1)!
  answer.content += '中'
  appendStreamingTool(answer, { name: 'search', callId: 'call-1' })
  expect(visible.value.at(-1)).toBe('回答中')
  expect(timeline.value.displayMessages.at(-1)?.toolActivities?.[0]?.name).toBe('search')
  expect(timeline.value).toBe(initial)
  expect(visibleMessageCount.value).toBe(1000)
  expect(reads).toBe(0)
})

it('updates the projection across compression, merged tool groups and history replacement', () => {
  const streaming = ref(true)
  const messages = ref([
    message(1, 'user'),
    { ...message(2, 'assistant', ''), toolName: 'search', toolCallId: 'tool-1' },
    { ...message(3, 'tool', '结果'), toolCallId: 'tool-1' },
    message(4, 'assistant'), message(5, 'user'), message(6, 'assistant', '生成中'),
  ])
  const summaries = ref<ContextSummary[]>([])
  const { timeline, visibleMessageCount } = useConversationTimeline(messages, () => summaries.value, streaming)
  expect(visibleMessageCount.value).toBe(4)
  const summary: ContextSummary = {
    compressionId: 'compression', status: 'Succeeded', trigger: 'Automatic', strategy: 'runtime',
    lastCompressedAt: messages.value[3]!.timestamp, sourceEndSequence: 4,
    compressedMessageCount: 4, originalStartSequence: 1, originalEndSequence: 4,
    originalTokenCount: 100, tokenCount: 25, originalHistoryRestored: false,
  }
  summaries.value = [summary, { ...summary, tokenCount: 20 }]
  const { rows, displayMessages } = timeline.value
  expect(rows).toHaveLength(5)
  expect(rows[2]).toMatchObject({ timelineKind: 'summary', contextSummary: { tokenCount: 20 } })
  expect(visibleMessageCount.value).toBe(4)
  expect(locateRow(rows, messages.value, '3')).toBe(1)
  expect(locateRow(rows, messages.value, '4')).toBe(1)
  expect(displayMessages[1]?.toolActivities?.[0]?.result).toBe('结果')
  expect(displayMessages.at(-1)).toBe(messages.value.at(-1))

  streaming.value = false
  messages.value = [message(1, 'user', '另一段会话')]
  summaries.value = []
  expect(timeline.value.rows).toHaveLength(1)
  expect(timeline.value.displayMessages[0]?.content).toBe('另一段会话')
  expect(visibleMessageCount.value).toBe(1)
})
