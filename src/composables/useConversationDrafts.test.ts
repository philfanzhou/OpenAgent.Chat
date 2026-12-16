import { ref } from 'vue'
import { expect, it } from 'vitest'
import type { ConversationRecord, PendingFile } from '../types'
import { useConversationDrafts } from './useConversationDrafts'

function setup() {
  const options = {
    selected: ref<ConversationRecord | null>(null),
    text: ref(''), files: ref<PendingFile[]>([]), model: ref(''), runtime: ref(''),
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
