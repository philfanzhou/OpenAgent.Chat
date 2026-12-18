import type { PendingFile } from '../shared/presentation/pendingFile'
import type { ReplySource } from '../shared/presentation/reply'
import { appendReference } from '../features/files/drafts'
import { ref } from 'vue'
import { expect, it } from 'vitest'
import type { ConversationRecord } from '../shared/contracts/types'
import { useConversationDrafts } from './useConversationDrafts'

function setup() {
  const options = {
    selected: ref<ConversationRecord | null>(null),
    reply: ref<ReplySource>(), text: ref(''), files: ref<PendingFile[]>([]), model: ref(''), runtime: ref(''),
    models: ref([{ id: 'm', modelId: 'model', name: 'M', contextTokens: 32000 }]),
    runtimes: ref([{ id: 'pi', provider: 'Pi', name: 'Pi', turnTimeoutSeconds: 60 }]),
  }
  return { ...options, drafts: useConversationDrafts(options) }
}

it('keeps pending uploads with the original draft while switching conversations', () => {
  const { selected, text, files, model, runtime } = setup()
  text.value = 'unsent'
  files.value = [{ id: 'file', file: new File(['draft'], 'draft.txt'), state: 'uploading' }]
  const pending = files.value[0]!
  model.value = 'm'
  runtime.value = 'pi'
  selected.value = { conversationId: 'other' } as ConversationRecord
  expect([text.value, files.value, model.value, runtime.value]).toEqual(['', [], '', ''])
  pending.state = 'ready'
  text.value = 'other draft'
  selected.value = null
  expect([text.value, files.value[0]?.state, model.value, runtime.value]).toEqual(['unsent', 'ready', 'm', 'pi'])
  selected.value = { conversationId: 'other' } as ConversationRecord
  expect(text.value).toEqual('other draft')
  expect(files.value).toEqual([])
})

it('clears saved drafts and selections at the authentication boundary', () => {
  const { drafts, selected, text, model } = setup()
  selected.value = { conversationId: 'same-id' } as ConversationRecord
  text.value = 'private'
  model.value = 'm'
  selected.value = null
  drafts.reset()
  selected.value = { conversationId: 'same-id' } as ConversationRecord
  expect(text.value).toBe('')
  expect(model.value).toBe('')
})

it('keeps a historical reference with its own draft and clears it on logout', () => {
  const { selected, files, drafts } = setup()
  const a = { conversationId: 'a' } as ConversationRecord
  selected.value = a
  files.value = appendReference([], { fileId: 'id', fileName: 'a.txt', mediaType: 'text/plain',
    length: 12, createdAt: '2026-12-01T00:00:00Z', source: 'uploads' })
  selected.value = { conversationId: 'b' } as ConversationRecord
  expect(files.value).toEqual([])
  selected.value = a
  expect(files.value[0]?.asset?.fileId).toBe('id')
  drafts.reset()
  selected.value = null
  selected.value = a
  expect(files.value).toEqual([])
})

it('restores a quote with its own conversation and clears it on logout', () => {
  const options = setup()
  const source = { role: 'user', messageId: 'm1', timestamp: '', content: 'original' }
  const { reply, drafts } = options
  options.selected.value = { conversationId: 'a' } as ConversationRecord
  reply.value = source
  options.selected.value = { conversationId: 'b' } as ConversationRecord
  expect(reply.value).toBeUndefined()
  options.selected.value = { conversationId: 'a' } as ConversationRecord
  expect(reply.value).toEqual(source)
  drafts.reset()
  expect(reply.value).toBeUndefined()
})
