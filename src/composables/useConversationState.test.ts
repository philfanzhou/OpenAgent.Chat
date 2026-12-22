import { beforeEach, describe, expect, it, vi } from 'vitest'
import { ref } from 'vue'
import { api } from '../features/conversations/api'
import type { ConversationRecord } from '../shared/contracts/types'
import { useConversationState } from '../features/conversations/useConversationState'
import { useConversationStreams } from '../features/chat/useConversationStreams'

vi.mock('../features/conversations/api', () => ({ api: { getConversation: vi.fn(), listApprovals: vi.fn(async () => []) } }))

const storageKey = 'openagent.chat.selected-conversation-id'

function record(status: ConversationRecord['status']): ConversationRecord {
  return {
    conversationId: 'conversation-1', tenantId: 'tenant-1', userId: 'user-1', agentId: 'agent-1',
    type: 0, status, version: 1, isDeletedByUser: false,
    createdAt: '2026-11-18T00:00:00Z', updatedAt: '2026-11-18T00:00:00Z', lastMessageAt: '2026-11-18T00:00:00Z',
    messageCount: 1, messages: [{ messageId: 'input-1', sequence: 1, role: 'user', content: '继续生成', timestamp: '2026-11-18T00:00:00Z' }],
  }
}

function setup() {
  const loaded = vi.fn()
  const refreshed = vi.fn()
  const notifyError = vi.fn()
  const streams = useConversationStreams()
  const state = useConversationState({
    selectedAgentId: ref(''), selectedLlmProfileId: ref(''), streams,
    notifyError, onSelectedConversationDeleted: vi.fn(), onConversationLoaded: loaded, onConversationRefreshed: refreshed,
  })
  return { state, loaded, refreshed, notifyError, streams }
}

beforeEach(() => {
  vi.resetAllMocks()
  const values = new Map<string, string>()
  vi.stubGlobal('sessionStorage', {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => values.set(key, value),
    removeItem: (key: string) => values.delete(key),
  })
})

describe('conversation restoration', () => {
  it('refreshes the selected thread without triggering draft restoration again', async () => {
    const { state, loaded, refreshed } = setup()
    state.conversations.value = [record('Completed')]
    await state.selectConversation(state.conversations.value[0]!)
    const latest = { ...record('Running'), version: 2 }
    vi.mocked(api.getConversation).mockResolvedValue(latest)
    await state.mergeConversationList([{ ...latest, messages: [] }])
    expect(loaded).toHaveBeenCalledOnce()
    expect(refreshed).toHaveBeenCalledWith(latest)
  })

  it('still restores the first selection when a newer directory supersedes its request', async () => {
    const { state, loaded, refreshed } = setup()
    state.conversations.value = [{ ...record('Completed'), messages: [] }]
    const latest = { ...record('Completed'), version: 2 }
    vi.mocked(api.getConversation).mockResolvedValueOnce(record('Completed')).mockResolvedValueOnce(latest)
    const selection = state.selectConversation(state.conversations.value[0]!)
    await state.mergeConversationList([{ ...latest, messages: [] }])
    await selection
    expect(loaded).toHaveBeenCalledExactlyOnceWith(latest)
    expect(refreshed).not.toHaveBeenCalled()
  })

  it('loads newer details on selection without fetching every changed directory entry', async () => {
    const { state } = setup()
    const cached = record('Completed')
    const latest = record('Completed')
    latest.version = 2
    latest.messages!.push({ messageId: 'answer', sequence: 2, role: 'assistant', content: '已完成', timestamp: latest.updatedAt })
    latest.messageCount = 2
    state.conversations.value = [cached]
    vi.mocked(api.getConversation).mockResolvedValue(latest)
    await state.mergeConversationList([{ ...latest, messages: [] }])
    await state.mergeConversationList([{ ...latest, messages: [] }])
    expect(api.getConversation).not.toHaveBeenCalled()

    await state.selectConversation(state.conversations.value[0]!)
    expect(state.currentMessages.value.map(message => message.content)).toEqual(['继续生成', '已完成'])
    await state.mergeConversationList([{ ...latest, messages: [] }])
    await state.selectConversation(state.conversations.value[0]!)
    expect(api.getConversation).toHaveBeenCalledTimes(1)
  })

  it('revalidates the open detail even if only its version changed and ignores an older page', async () => {
    const { state } = setup()
    state.conversations.value = [record('Completed')]
    await state.selectConversation(state.conversations.value[0]!)
    const fresh = { ...record('Completed'), version: 2 }
    fresh.messages![0]!.content = '修改后的内容'
    vi.mocked(api.getConversation).mockResolvedValue(fresh)
    await state.mergeConversationList([{ ...fresh, messages: [] }])
    await state.mergeConversationList([{ ...record('Failed'), messages: [] }])
    expect(state.currentMessages.value[0]?.content).toBe('修改后的内容')
    expect(state.selectedConversation.value).toMatchObject({ version: 2, status: 'Completed' })
    expect(api.getConversation).toHaveBeenCalledTimes(1)
  })

  it('does not replace a newer directory update with a delayed detail or an out-of-date response', async () => {
    const { state, notifyError } = setup()
    state.conversations.value = [record('Completed')]
    await state.selectConversation(state.conversations.value[0]!)
    let release!: (detail: ConversationRecord) => void
    vi.mocked(api.getConversation).mockImplementationOnce(() => new Promise(resolve => { release = resolve }))
      .mockResolvedValueOnce({ ...record('Completed'), version: 3 })
      .mockResolvedValueOnce({ ...record('Completed'), version: 3 })
    const older = state.mergeConversationList([{ ...record('Completed'), version: 2, messages: [] }])
    await state.mergeConversationList([{ ...record('Completed'), version: 3, messages: [] }])
    release({ ...record('Completed'), version: 2 })
    await older
    expect(state.selectedConversation.value?.version).toBe(3)
    expect(notifyError).not.toHaveBeenCalled()

    await state.mergeConversationList([{ ...record('Completed'), version: 4, messages: [] }])
    expect(state.selectedConversation.value?.version).toBe(4)
    expect(notifyError).toHaveBeenCalledTimes(1)
    vi.mocked(api.getConversation).mockResolvedValueOnce({ ...record('Completed'), version: 4 })
    await state.selectConversation(state.conversations.value[0]!)
    expect(api.getConversation).toHaveBeenCalledTimes(4)
  })

  it('restores an accepted turn from its stored ID before it appears in the persisted list', async () => {
    const { state, loaded } = setup()
    sessionStorage.setItem(storageKey, 'conversation-1')
    vi.mocked(api.getConversation).mockResolvedValue(record('Running'))

    await state.restoreSelectedConversation()

    expect(api.getConversation).toHaveBeenCalledWith('conversation-1')
    expect(state.selectedConversation.value?.messages?.[0]?.content).toBe('继续生成')
    expect(loaded).toHaveBeenCalledWith(expect.objectContaining({ status: 'Running' }))
  })

  it('keeps unverified local input through a directory refresh and re-selection', async () => {
    const { state, loaded } = setup()
    const local = { ...record('Running'), connectionUnverified: true }
    state.conversations.value = [local]
    await state.mergeConversationList([{ ...record('Completed'), version: 2, messages: [] }])
    await state.selectConversation(state.conversations.value[0]!)
    expect(api.getConversation).not.toHaveBeenCalled()
    expect(loaded).toHaveBeenCalledWith(expect.objectContaining({ status: 'Running', connectionUnverified: true }))
    expect(state.selectedConversation.value?.messages).toEqual(local.messages)
  })

  it('reloads a disconnected running conversation even when its cached messages are nonempty', async () => {
    const { state, loaded } = setup()
    const cached = record('Running')
    const completed = record('Completed')
    completed.messages!.push({ messageId: 'result-1', sequence: 2, role: 'assistant', content: '生成完成', timestamp: '2026-11-18T00:01:00Z' })
    vi.mocked(api.getConversation).mockResolvedValue(completed)

    await state.selectConversation(cached)

    expect(state.selectedConversation.value?.status).toBe('Completed')
    expect(state.currentMessages.value.at(-1)?.content).toBe('生成完成')
    expect(loaded).toHaveBeenCalledWith(completed)
  })

  it('does not replace an attached stream with a detail snapshot when switching back to it', async () => {
    const { state, streams } = setup()
    const attached = record('Running')
    const stream = streams.start(attached.conversationId)

    state.conversations.value = [attached]
    await state.selectConversation(state.conversations.value[0]!)
    await state.mergeConversationList([{ ...record('Completed'), version: 2, messages: [] }])

    expect(api.getConversation).not.toHaveBeenCalled()
    expect(state.selectedConversation.value?.status).toBe('Running')
    expect(state.currentMessages.value[0]?.content).toBe('继续生成')
    expect(state.selectedConversationStreaming.value).toBe(true)
    streams.finish(stream.requestId)
  })
})
