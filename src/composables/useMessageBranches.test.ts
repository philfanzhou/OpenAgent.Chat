import { ref } from 'vue'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { api } from '../features/conversations/api'
import { mayBranch, persistedBranchAnchor, prepareBranch } from '../features/conversations/branch'
import { buildDisplayMessages } from '../features/chat/messagePresentation'
import type { ConversationMessage, ConversationRecord } from '../shared/contracts/types'
import { useMessageBranches } from './useMessageBranches'

vi.mock('../features/conversations/api', () => ({ api: { createBranch: vi.fn(), getConversation: vi.fn() } }))
vi.mock('element-plus', () => ({ ElMessage: { warning: vi.fn() } }))
const question: ConversationMessage = {
  messageId: 'q', role: 'user', content: 'question', sequence: 1, timestamp: '',
  files: [{ fileId: 'f', fileName: 'file.csv', mediaType: 'text/csv', length: 1 }],
}
const answer: ConversationMessage = { messageId: 'a', role: 'assistant', content: 'answer', sequence: 4, timestamp: '' }
const record = {
  conversationId: 'parent', status: 'Completed', messages: [
    question,
    { ...answer, messageId: 'call', sequence: 2, toolName: 'test', toolCallId: 'x', content: '' },
    { ...answer, messageId: 'result', sequence: 3, role: 'tool', toolName: 'test', toolCallId: 'x' },
    answer,
  ],
} as ConversationRecord

function setup() {
  const selected = ref<ConversationRecord | null>(record)
  const sendInput = vi.fn(async () => {})
  const notify = vi.fn()
  const branches = useMessageBranches({
    selected, streaming: ref(false),
    open: async target => { selected.value = target },
    sendInput, locate: vi.fn(), notify,
  })
  return { branches, sendInput, selected, notify }
}

beforeEach(() => vi.resetAllMocks())
describe('versioned message actions', () => {
  it('uses the actual answer ID instead of the collapsed call', () => {
    const displayed = buildDisplayMessages(record.messages!)
    const plan = prepareBranch(record, displayed[1]!, 'regenerate')
    expect(plan?.source.messageId).toBe('a')
    expect(plan?.question).toBe(question)
    expect(plan?.attachments).toEqual(['file.csv'])
  })

  it('blocks active, unconfirmed and tool messages', () => {
    expect(mayBranch({ ...record, status: 'Running' })).toBe(false)
    expect(mayBranch({ ...record, turns: [{ id: 'turn', state: 'interrupted', operations: [{ id: 'a', name: 'test', state: 'pending' }] }] })).toBe(false)
    for (const state of ['unknown', 'waiting', 'running']) {
      expect(mayBranch({ ...record, turns: [{ id: 't', state: 'completed',
        steps: [{ kind: 'tool', id: 's', sequence: 1, state }] }] })).toBe(false)
    }
    expect(prepareBranch(record, record.messages![1]!, 'branch')).toBeUndefined()
  })

  it('keeps edits separate and sends once on double confirmation', async () => {
    const { branches, sendInput } = setup()
    branches.begin(question, 'edit')
    branches.pending.value!.text = 'edited'
    const source = branches.pending.value!.source
    vi.mocked(api.createBranch).mockResolvedValue({ conversationId: 'child', created: true, source, fileIds: ['f'] })
    vi.mocked(api.getConversation).mockImplementation(async id => id === record.conversationId ? record : ({ ...record, conversationId: 'child', version: 1, branchSource: source }))
    await Promise.all([branches.confirm(), branches.confirm()])
    expect(question.content).toBe('question')
    expect(api.createBranch).toHaveBeenCalledTimes(1)
    expect(sendInput).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ content: 'edited', files: question.files }))
  })

  it('retains the request ID after a lost response and never resends on replay', async () => {
    const { branches, sendInput, notify } = setup()
    branches.begin(answer, 'regenerate')
    const source = branches.pending.value!.source
    vi.mocked(api.createBranch).mockRejectedValueOnce(new Error('timeout'))
      .mockResolvedValueOnce({ conversationId: 'child', created: false, source })
    vi.mocked(api.getConversation).mockImplementation(async id => id === record.conversationId ? record : ({ ...record, conversationId: 'child', version: 1, branchSource: source }))
    await branches.confirm()
    expect(notify).toHaveBeenCalledOnce()
    await branches.confirm()
    const calls = vi.mocked(api.createBranch).mock.calls
    expect(calls[0]![1]).toEqual(calls[1]![1])
    expect(sendInput).not.toHaveBeenCalled()
  })

  it('never sends for a pure fork or an unavailable attachment', async () => {
    for (const operation of ['branch', 'edit', 'regenerate'] as const) {
      const { branches, sendInput } = setup()
      branches.begin(operation === 'regenerate' ? answer : question, operation)
      const source = branches.pending.value!.source
      vi.mocked(api.createBranch).mockResolvedValue({ conversationId: 'child', created: true, source, fileIds: operation === 'regenerate' ? [] : ['lost'] })
      vi.mocked(api.getConversation).mockImplementation(async id => id === record.conversationId ? record : ({ ...record, conversationId: 'child', version: 1, branchSource: source }))
      await branches.confirm()
      expect(sendInput).not.toHaveBeenCalled()
    }
  })
})

it('matches a temporary answer to its saved row without guessing between repeated turns', () => {
  const temporary = { ...answer, messageId: 'local' }
  expect(persistedBranchAnchor(record, temporary)?.messageId).toBe('a')
  expect(persistedBranchAnchor(record, { ...temporary, content: 'different' })).toBeUndefined()
  expect(persistedBranchAnchor({ ...record, messages: [answer, { ...answer, messageId: 'b' }] }, temporary)).toBeUndefined()
})

it('uses the saved ID for a pure fork and requests parent selection inheritance', async () => {
  const selected = ref<ConversationRecord | null>({ ...record, messages: [question, { ...answer, messageId: 'local' }] })
  const open = vi.fn(async () => {})
  const sendInput = vi.fn()
  const branches = useMessageBranches({ selected, streaming: ref(false), open, sendInput, locate: vi.fn(), notify: vi.fn() })
  const source = { operation: 'branch' as const, conversationId: 'parent', messageId: 'a' }
  vi.mocked(api.getConversation).mockResolvedValueOnce(record).mockResolvedValueOnce({ ...record, conversationId: 'child', branchSource: source })
  vi.mocked(api.createBranch).mockResolvedValue({ conversationId: 'child', created: true, source })
  branches.begin(selected.value!.messages![1]!, 'branch')
  await branches.confirm()
  expect(api.createBranch).toHaveBeenCalledWith(source, expect.any(String))
  expect(open).toHaveBeenCalledWith(expect.objectContaining({ conversationId: 'child' }), true)
  expect(sendInput).not.toHaveBeenCalled()
})
