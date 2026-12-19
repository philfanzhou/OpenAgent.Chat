import { computed, ref } from 'vue'
import { expect, it } from 'vitest'
import { buildConversationTimeline } from './messagePresentation'
import type { ConversationMessage } from '../../shared/contracts/types'

it.each([1000, 5000, 10000])('keeps %i rows cached while the assistant streams', count => {
  const messages = ref<ConversationMessage[]>(Array.from({ length: count }, (_, index) => ({
    messageId: String(index), sequence: index + 1, content: 'text', timestamp: '',
    role: index % 2 ? 'assistant' : 'user',
  })))
  const timeline = computed(() => buildConversationTimeline(messages.value, [], true))
  const first = timeline.value
  expect(first).toHaveLength(count)
  for (let i = 0; i < 30; i++) {
    messages.value.at(-1)!.content += 'x'
    expect(timeline.value).toBe(first)
  }
  expect(first.at(-1)).toMatchObject({ message: { content: 'text' + 'x'.repeat(30) } })
  messages.value[1]!.content = 'history correction'
  expect(timeline.value).not.toBe(first)
})
