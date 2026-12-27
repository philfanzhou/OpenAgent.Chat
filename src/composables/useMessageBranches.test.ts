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

function setup(onOpen: (target: ConversationRecord) => ConversationRecord = target => target) {
  const selected = ref<ConversationRecord | null>(record)
  const sendInput = vi.fn(async () => {})
  const notify = vi.fn()
  const branches = useMessageBranches({
    selected, streaming: ref(false),
    open: async target => { selected.value = onOpen(target) },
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

  it.each(['Failed', 'Cancelled', 'Interrupted', 'Completed'] as const)(
    'allows earlier completed answers after a settled stop (%s)', async status => {
      const stopped = { ...answer, messageId: 'partial', sequence: 6, metadata: { executionStatus: 'Cancelled' } }
      const parent: ConversationRecord = {
        ...record, status, messages: [...record.messages!, { ...question, messageId: 'later', sequence: 5 }, stopped],
        turns: [{ id: 't', state: status === 'Failed' ? 'failed' : status === 'Cancelled' ? 'cancelled' : 'interrupted',
          steps: [{ kind: 'tool', id: 's', sequence: 1, state: 'completed' }] }],
      }
      const { branches, sendInput, selected } = setup()
      selected.value = parent
      expect(prepareBranch(parent, stopped, 'regenerate')).toBeUndefined()
      expect(branches.available.value).toBe(true)
      branches.begin(answer, 'regenerate')
      const source = branches.pending.value!.source
      vi.mocked(api.createBranch).mockResolvedValue({ conversationId: 'child', created: true, source, fileIds: ['f'] })
      vi.mocked(api.getConversation).mockResolvedValueOnce(parent)
        .mockResolvedValueOnce({ ...record, conversationId: 'child', version: 1, branchSource: source })
      await branches.confirm()
      expect(api.createBranch).toHaveBeenCalledWith({ conversationId: 'parent', messageId: 'a', operation: 'regenerate' }, expect.any(String))
      expect(sendInput).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ content: question.content }))
    })

  it('requires a matching interrupted receipt and no unsettled operations or steps', () => {
    const parent = { ...record, status: 'Interrupted' as const }
    const turn = { id: 't', state: 'interrupted' }
    expect(mayBranch(parent)).toBe(false)
    expect(mayBranch({ ...parent, turns: [turn, { id: 'later', state: 'completed' }] })).toBe(false)
    for (const state of ['queued', 'running', 'waiting_approval']) {
      expect(mayBranch({ ...parent, turns: [{ id: 'first', state }, turn] })).toBe(false)
    }
    expect(mayBranch({ ...parent, turns: [{ ...turn, operations: [{ id: 'op', name: 'test', state: 'unknown' }] }] })).toBe(false)
    expect(mayBranch({ ...parent, turns: [{ ...turn, steps: [{ id: 's', kind: 'tool', sequence: 1, state: 'unknown' }] }] })).toBe(false)
  })

  it('blocks pending approvals and approved tools without a result, but permits expired requests', () => {
    const approval = { approvalId: 'a', toolName: 'test', previewJson: '', createdAt: '', state: 0, execution: 0 }
    const pending = { ...approval, expiresAt: new Date(Date.now() + 60_000).toISOString() }
    const expired = { ...approval, expiresAt: new Date(0).toISOString() }
    expect(mayBranch({ ...record, approvals: [pending] })).toBe(false)
    expect(mayBranch({ ...record, approvals: [approval] })).toBe(false)
    expect(mayBranch({ ...record, approvals: [expired] })).toBe(true)
    expect(mayBranch({ ...record, approvals: [{ ...expired, state: 1 }] })).toBe(false)
    expect(mayBranch({ ...record, approvals: [{ ...expired, state: 1, execution: 1 }] })).toBe(true)
  })

  it.each(['Failed', 'Cancelled', 'Interrupted', 'Running', 'changed-after-open', 'version', 'receipt'] as const)(
    'never automatically sends to an unsuitable new branch (%s)', async condition => {
      const { branches, sendInput } = setup(target => condition === 'changed-after-open' ? { ...target, status: 'Failed' } : target)
      branches.begin(answer, 'regenerate')
      const source = branches.pending.value!.source
      const target: ConversationRecord = {
        ...record, conversationId: 'child', branchSource: source, version: condition === 'version' ? 2 : 1,
        status: condition === 'version' || condition === 'receipt' || condition === 'changed-after-open' ? 'Completed' : condition,
        turns: condition === 'receipt' || condition === 'Interrupted' ? [{ id: 't', state: 'interrupted' }] : [],
      }
      vi.mocked(api.createBranch).mockResolvedValue({ conversationId: 'child', created: true, source, fileIds: ['f'] })
      vi.mocked(api.getConversation).mockResolvedValueOnce(record).mockResolvedValueOnce(target)
      await branches.confirm()
      expect(api.createBranch).toHaveBeenCalledOnce()
      expect(sendInput).not.toHaveBeenCalled()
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
