import { describe, expect, it } from 'vitest'
import type { ConversationMessage, ConversationRecord, LlmProviderProfile } from '../../shared/contracts/types'
import { resolveConversationModelProfile } from './conversationModelProfile'

const profiles: LlmProviderProfile[] = [
  { id: 'glm52', name: 'GLM5.2', format: 'OpenAIChatCompletions', modelId: 'GLM5.2', contextTokens: 128000, endpoint: 'http://a', apiKey: '', temperature: 0.5, modality: 'Text' },
  { id: 'qwen38', name: 'Qwen3.8', format: 'OpenAIChatCompletions', modelId: 'Qwen3.8-27B-ITAPI', contextTokens: 128000, endpoint: 'http://b', apiKey: '', temperature: 0.5, modality: 'Text' },
]

function record(messages: Array<Partial<ConversationMessage>>): Pick<ConversationRecord, 'messages'> {
  return {
    messages: messages.map((partial, index) => ({
      messageId: `m-${index}`,
      sequence: index + 1,
      role: 'assistant',
      content: 'c',
      timestamp: '2026-12-03T00:00:00Z',
      ...partial,
    })) as ConversationMessage[],
  }
}

describe('resolveConversationModelProfile', () => {
  it('restores the profile matching the last assistant model id', () => {
    const conversation = record([
      { role: 'user', content: 'q' },
      { role: 'assistant', modelId: 'Qwen3.8-27B-ITAPI' },
      { role: 'user', content: 'q2' },
      { role: 'assistant', modelId: 'GLM5.2' },
    ])
    expect(resolveConversationModelProfile(conversation, profiles)).toBe('glm52')
  })

  it('matches model ids case-insensitively', () => {
    const conversation = record([{ role: 'assistant', modelId: 'qwen3.8-27b-itapi' }])
    expect(resolveConversationModelProfile(conversation, profiles)).toBe('qwen38')
  })

  it('returns undefined when no assistant message carries a model id', () => {
    const conversation = record([{ role: 'assistant', content: 'no model info' }])
    expect(resolveConversationModelProfile(conversation, profiles)).toBeUndefined()
  })

  it('returns undefined for conversations without messages', () => {
    expect(resolveConversationModelProfile({ messages: [] }, profiles)).toBeUndefined()
    expect(resolveConversationModelProfile(undefined, profiles)).toBeUndefined()
  })

  it('returns undefined when the model no longer matches any profile', () => {
    const conversation = record([{ role: 'assistant', modelId: 'deleted-model' }])
    expect(resolveConversationModelProfile(conversation, profiles)).toBeUndefined()
  })
})

it('keeps exact connection identity with duplicate model IDs and restores the Agent default', () => {
  const duplicate = [...profiles, { ...profiles[0]!, id: 'another' }]
  expect(resolveConversationModelProfile(record([{ modelId: 'GLM5.2' }]), duplicate)).toBeUndefined()
  for (const llmProfileId of ['another', '']) {
    expect(resolveConversationModelProfile(record([{ modelId: 'GLM5.2', metadata: { llmProfileId } }]), duplicate)).toBe(llmProfileId)
  }
})
