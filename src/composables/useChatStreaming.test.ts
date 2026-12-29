import { describe, expect, it, vi, beforeEach } from 'vitest'
import { ElMessage } from 'element-plus'
import { computed, ref } from 'vue'
import { ApiError } from '../shared/api/http'
import { useChatStreaming } from './useChatStreaming'
import { useConversationStreams } from '../features/chat/useConversationStreams'
import { api } from '../features/chat/api'
import { api as conversations } from '../features/conversations/api'
import type { ConversationMessage, ConversationRecord } from '../shared/contracts/types'
import type { PendingFile } from '../shared/presentation/pendingFile'

vi.stubGlobal('localStorage', { getItem: () => null, setItem: () => {}, removeItem: () => {} })
vi.stubGlobal('sessionStorage', { getItem: () => null, setItem: () => {}, removeItem: () => {} })

vi.mock('element-plus', () => ({ ElMessage: { warning: vi.fn(), info: vi.fn(), error: vi.fn() } }))

vi.mock('../features/chat/api', () => ({
  api: { streamChat: vi.fn(), resumeChat: vi.fn(), cancelChat: vi.fn() },
}))
vi.mock('../features/conversations/api', async importOriginal => ({
  ...await importOriginal<typeof import('../features/conversations/api')>(),
  api: { getConversation: vi.fn(), listApprovals: vi.fn().mockResolvedValue([]) },
}))

function row(partial: Partial<ConversationMessage> & { sequence: number; role: string; content: string }): ConversationMessage {
  return {
    messageId: 'srv-' + partial.sequence + '-' + Math.random().toString(36).slice(2, 6),
    timestamp: '2026-09-23T00:00:00.000Z',
    ...partial,
  } as ConversationMessage
}

function makeRecord(messages: ConversationMessage[], status: ConversationRecord['status']): ConversationRecord {
  return {
    conversationId: 'conv-1',
    tenantId: 'tenant-1',
    userId: 'user-1',
    agentId: 'agent-1',
    type: 0,
    status,
    version: 2,
    isDeletedByUser: false,
    createdAt: '2026-09-23T00:00:00.000Z',
    updatedAt: '2026-09-23T00:00:00.000Z',
    lastMessageAt: '2026-09-23T00:00:00.000Z',
    messageCount: messages.length,
    messages,
  }
}

async function setup(modelProfileId = 'profile-1', runtimeId = 'saved-runtime',
  initialSelection: ConversationRecord | null = makeRecord([
    row({ sequence: 1, role: 'user', content: '第一轮问题' }),
    row({
      sequence: 4, role: 'assistant', content: '第一轮回答',
      toolActivities: [{ name: 'search', callId: 'c1', result: '结果', arguments: {} }],
    }),
  ], 'Completed'),
  agentId = 'agent-1', noAvailableModel = false) {
  const streams = useConversationStreams()
  const conversations = ref<ConversationRecord[]>([])
  // 上一轮完成后的内存形态：合并展示消息（assistant 组携带末行序号 4，
  // 对应服务端原始行 user1/call2/tool3/text4）。
  const selectedConversation = ref<ConversationRecord | null>(initialSelection)
  conversations.value = selectedConversation.value ? [selectedConversation.value] : []

  const selectedAgentId = ref(agentId)
  const notifyError = vi.fn()
  const pendingFiles = ref<PendingFile[]>([])
  const streaming = useChatStreaming({
    selectedAgentId,
    noAvailableModel: ref(noAvailableModel),
    selectedLlmProfileId: ref(modelProfileId),
    selectedRuntimeId: ref(runtimeId),
    agents: ref([]),
    conversations,
    selectedConversation,
    selectedConversationStreaming: computed(() => streams.isStreaming(selectedConversation.value?.conversationId)),
    pendingFiles,
    streams,
    replaceConversation: (detail, previous) => {
      const list = conversations.value
      const index = list.findIndex(item =>
        item.conversationId === previous || item.conversationId === detail.conversationId)
      if (index >= 0) list[index] = detail
      else list.unshift(detail)
      if (selectedConversation.value?.conversationId === previous) selectedConversation.value = detail
    },
    refreshConversations: async () => {},
    notifyError,
  })
  return { streams, selectedConversation, streaming, selectedAgentId, notifyError, pendingFiles, records: conversations }
}

describe('useChatStreaming', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it.each(['Completed', 'Failed', 'Cancelled'] as const)('restores published attachments from the persisted %s response', async (status) => {
    const { streaming, selectedConversation } = await setup()
    const file = { fileId: 'exported-result', fileName: '分析表.xlsx', mediaType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', length: 123 }
    vi.mocked(api.streamChat).mockImplementation(() => (async function* () {
      yield { type: 'conversation', conversationId: 'conv-1' }
      yield { type: 'content', content: '已生成结果' }
      if (status === 'Completed') yield { type: 'done', status, usage: null }
      else throw new Error('stream interrupted')
    })() as never)
    vi.mocked(conversations.getConversation).mockResolvedValue(makeRecord([
      row({ sequence: 1, role: 'user', content: '第一轮问题' }),
      row({ sequence: 4, role: 'assistant', content: '第一轮回答' }),
      row({ sequence: 5, role: 'user', content: '生成文件' }),
      row({ sequence: 6, role: 'assistant', content: '已生成结果', files: [file], metadata: { executionStatus: status } }),
    ], status) as never)
    streaming.message.value = '生成文件'
    await streaming.send()
    const assistant = selectedConversation.value?.messages?.filter(message => message.role === 'assistant').at(-1)
    expect(assistant?.files).toEqual([file])
    expect(selectedConversation.value?.status).toBe(status)
  })

  it('keeps the final window and trace together when history reload fails', async () => {
    const { streaming, selectedConversation } = await setup()
    const contextWindow = { used: 4000, size: 32000, source: 'acp.usage_update' }
    vi.mocked(api.streamChat).mockImplementation(() => (async function* () {
      yield { type: 'done', conversationId: 'conv-1', traceId: 'turn-1', contextWindow }
    })() as never)
    vi.mocked(conversations.getConversation).mockRejectedValue(new Error('offline'))
    streaming.message.value = '运行'
    await streaming.send()
    expect(selectedConversation.value?.messages?.at(-1)).toMatchObject({
      traceId: 'turn-1', metadata: { contextWindow },
    })
  })

  it.each([true, false])('shows admission progress without adding it to assistant content (reload=%s)', async (reload) => {
    const { streaming, selectedConversation } = await setup()
    vi.mocked(api.streamChat).mockImplementation(() => (async function* () {
      yield { type: 'execution_status', status: 'queued' }
      expect(selectedConversation.value?.messages?.at(-1)?.executionStatus).toBe('queued')
      expect(selectedConversation.value?.messages?.at(-1)?.content).toBe('')
      yield { type: 'execution_status', status: 'started', queueMilliseconds: 42 }
      expect(selectedConversation.value?.messages?.at(-1)?.executionStatus).toBe('started')
      yield { type: 'done', conversationId: 'conv-1' }
    })() as never)
    if (reload) vi.mocked(conversations.getConversation).mockResolvedValue(makeRecord([], 'Completed') as never)
    else vi.mocked(conversations.getConversation).mockRejectedValue(new Error('offline'))
    streaming.message.value = '运行'
    await streaming.send()
    expect(selectedConversation.value?.messages?.at(-1)?.executionStatus).toBeUndefined()
  })

  it('tells the user the queue is full when the server rejects the turn with 429', async () => {
    const { streaming, selectedConversation, notifyError } = await setup()
    // streamChat 是异步生成器：HTTP 错误在读取第一个事件时抛出。
    const rejected = new ApiError('Runtime capacity is busy. Retry after the indicated delay. (TraceId: trace-1)', 429, 'RuntimeQueueFull', 1)
    vi.mocked(api.streamChat).mockImplementation(() => (async function* () { throw rejected })() as never)
    // 被拒绝的这一轮在服务端什么都没有写入：首次请求的会话还不存在。
    vi.mocked(conversations.getConversation).mockRejectedValue(new ApiError('404', 404))
    streaming.message.value = '帮我查一下'
    await streaming.send()

    const assistant = selectedConversation.value?.messages?.at(-1)
    expect(assistant?.error).toMatchObject({
      title: '排队已满',
      detail: '当前使用人数较多，排队已满，请稍后重试。',
      code: 'RuntimeQueueFull',
    })
    expect(ElMessage.warning).toHaveBeenCalledWith('当前使用人数较多，排队已满，请稍后重试。')
    expect(notifyError).not.toHaveBeenCalled()
    // 用户的提问留在气泡里，可以直接重试。
    expect(selectedConversation.value?.messages?.some(message => message.role === 'user' && message.content === '帮我查一下')).toBe(true)
    expect(streaming.canRetry.value).toBe(true)
  })

  it.each([429, 503])('reuses the same input across repeated HTTP %i queue rejections and recovery', async status => {
    const { streaming, selectedConversation } = await setup()
    selectedConversation.value = null
    const code = status === 429 ? 'RuntimeQueueFull' : 'RuntimeQueueTimeout'
    vi.mocked(api.streamChat).mockImplementation(() => (async function* () { throw new ApiError('busy', status, code) })())
    vi.mocked(conversations.getConversation).mockRejectedValue(new ApiError('404', 404))
    streaming.message.value = '排队测试'
    await streaming.send()
    const original = selectedConversation.value!.messages![0]!
    streaming.message.value = '下一条草稿'
    await streaming.retry()
    expect(selectedConversation.value!.messages!.map(item => item.role)).toEqual(['user', 'assistant'])
    expect(selectedConversation.value!.messages![0]!.messageId).toBe(original.messageId)
    expect(selectedConversation.value!.messages![1]!.error?.code).toBe(code)

    vi.mocked(api.streamChat).mockImplementationOnce(() => (async function* () {
      yield { type: 'content', content: '执行成功' }
      yield { type: 'done' }
    })())
    await streaming.retry()
    expect(api.streamChat).toHaveBeenCalledTimes(3)
    expect(selectedConversation.value!.messages!.map(item => item.content)).toEqual(['排队测试', '执行成功'])
    expect(streaming.message.value).toBe('下一条草稿')
  })

  it('tells the user the wait timed out when the turn never left the queue', async () => {
    const { streaming, selectedConversation, notifyError } = await setup()
    vi.mocked(api.streamChat).mockImplementation(() => (async function* () {
      yield { type: 'execution_status', status: 'queued' }
      yield {
        type: 'error',
        error: {
          title: '排队等待超时',
          detail: 'Runtime queue wait timed out. Retry after the indicated delay.',
          code: 'RuntimeQueueTimeout',
          traceId: 'trace-1',
        },
      }
    })() as never)
    vi.mocked(conversations.getConversation).mockResolvedValue(makeRecord([], 'Completed') as never)
    streaming.message.value = '运行'
    await streaming.send()

    const assistant = selectedConversation.value?.messages?.at(-1)
    expect(assistant?.error).toMatchObject({
      title: '排队等待超时',
      detail: '当前排队的请求较多，这次没有轮到执行，请稍后重试。',
      code: 'RuntimeQueueTimeout',
      traceId: 'trace-1',
    })
    expect(ElMessage.warning).toHaveBeenCalledWith('当前排队的请求较多，这次没有轮到执行，请稍后重试。')
    expect(notifyError).not.toHaveBeenCalled()
  })

  it('keeps reporting failures unrelated to admission as errors', async () => {
    const { streaming, selectedConversation, notifyError } = await setup()
    const failure = new ApiError('Agent failed', 500)
    vi.mocked(api.streamChat).mockImplementation(() => (async function* () { throw failure })() as never)
    vi.mocked(conversations.getConversation).mockRejectedValue(new ApiError('404', 404))
    streaming.message.value = '运行'
    await streaming.send()

    expect(selectedConversation.value?.messages?.at(-1)?.error).toMatchObject({ title: 'Agent 执行失败', detail: 'Agent failed' })
    expect(notifyError).toHaveBeenCalledWith(failure)
    expect(ElMessage.warning).not.toHaveBeenCalled()
  })

  it('keeps the draft and warns before sending when no model is available', async () => {
    const { streaming, notifyError } = await setup('', '', null, 'default', true)
    streaming.message.value = '你好'
    await streaming.send()
    expect(notifyError).toHaveBeenCalledWith(expect.objectContaining({ message: expect.stringContaining('无可用模型') }))
    expect(streaming.message.value).toBe('你好')
    expect(api.streamChat).not.toHaveBeenCalled()
  })

  it('allows the Agent default without an admin model connection', async () => {
    const { streaming } = await setup('')
    vi.mocked(api.streamChat).mockImplementation(() => (async function* () { yield { type: 'done' } })())
    vi.mocked(conversations.getConversation).mockResolvedValue(makeRecord([], 'Completed'))
    streaming.message.value = '运行'
    await streaming.send()
    expect(api.streamChat).toHaveBeenCalledOnce()
    expect(vi.mocked(api.streamChat).mock.calls[0]?.[2]).toBe('')
  })

  it('drops a late agent_selected event after the user switches conversations', async () => {
    const { streaming, selectedConversation, selectedAgentId } = await setup(
      'profile-1', 'saved-runtime', null, '__auto__')
    let releaseSwitch: (() => void) | undefined
    const switched = new Promise<void>(resolve => { releaseSwitch = resolve })
    vi.mocked(api.streamChat).mockImplementation(() => (async function* () {
      yield { type: 'content', content: 'partial' }
      await switched
      yield { type: 'agent_selected', agentId: 'agent-9' }
      yield { type: 'done' }
    })() as never)
    streaming.message.value = 'test'
    const sending = streaming.send()
    await vi.waitFor(() => expect(selectedConversation.value).not.toBeNull())
    // 用户在流进行中切走（等价于点了另一个会话/新对话）。
    selectedConversation.value = {
      ...makeRecord([], 'Completed'), conversationId: 'conv-other',
    }
    releaseSwitch?.()
    await sending
    expect(selectedAgentId.value).toBe('__auto__')
  })

  it('applies the agent_selected event when the conversation stays selected', async () => {
    const { streaming, selectedAgentId } = await setup(
      'profile-1', 'saved-runtime', null, '__auto__')
    vi.mocked(api.streamChat).mockImplementation(() => (async function* () {
      yield { type: 'agent_selected', agentId: 'agent-9' }
      yield { type: 'done' }
    })() as never)
    streaming.message.value = 'test'
    await streaming.send()
    expect(selectedAgentId.value).toBe('agent-9')
  })

  it('maps a failed done frame to the Failed status', async () => {
    const { streaming, selectedConversation } = await setup()
    vi.mocked(api.streamChat).mockImplementation(() => (async function* () {
      yield { type: 'content', content: 'x' }
      yield { type: 'done', status: 'error' }
    })() as never)
    vi.mocked(conversations.getConversation).mockResolvedValue(
      makeRecord([row({ sequence: 1, role: 'user', content: 'test' })], 'Failed') as never)
    streaming.message.value = 'test'
    await streaming.send()
    expect(selectedConversation.value?.status).toBe('Failed')
  })
  it('keeps the server-reported runtime after reloading the persisted response', async () => {
    const { streaming, selectedConversation } = await setup()
    vi.mocked(api.streamChat).mockImplementation(() => (async function* () {
      yield { type: 'runtime', runtime: { provider: 'OpenCode', profileId: 'actual-runtime', agentVersion: '1.2.3' } }
      yield { type: 'content', content: '完成' }
      yield { type: 'done', conversationId: 'conv-1' }
    })() as never)
    vi.mocked(conversations.getConversation).mockResolvedValue(makeRecord([
      row({ sequence: 5, role: 'user', content: '运行' }),
      row({ sequence: 6, role: 'assistant', content: '完成', metadata: { extensions: {
        runtimeProvider: 'OpenCode', runtimeProfileId: 'actual-runtime', runtimeAgentVersion: '1.2.3',
      } } }),
    ], 'Completed') as never)
    streaming.message.value = '运行'
    await streaming.send()
    expect(selectedConversation.value?.messages?.at(-1)?.metadata?.extensions).toMatchObject({
      runtimeProvider: 'OpenCode', runtimeProfileId: 'actual-runtime', runtimeAgentVersion: '1.2.3',
    })
  })

  it('updates a native compaction in place and preserves the persisted audit after reload', async () => {
    const { streaming, selectedConversation } = await setup()
    const audit = {
      compressionId: 'native-1', strategy: 'runtime', trigger: 'Automatic', status: 'Succeeded',
      summary: 'retained state', isRuntimeEvent: true, lastCompressedAt: '2026-11-13T00:00:00Z',
      compressedMessageCount: 0, originalStartSequence: 0, originalEndSequence: 0,
      originalTokenCount: 0, tokenCount: 0, originalHistoryRestored: false, sourceEndSequence: 5,
    }
    vi.mocked(api.streamChat).mockImplementation(() => (async function* () {
      yield { type: 'compaction', compaction: { ...audit, status: 'InProgress', summary: null } }
      yield { type: 'compaction', compaction: audit }
      expect(selectedConversation.value?.contextSummaries).toEqual([audit])
      yield { type: 'done', conversationId: 'conv-1' }
    })() as never)
    vi.mocked(conversations.getConversation).mockResolvedValue({ ...makeRecord([], 'Completed'), contextSummaries: [audit] } as never)
    streaming.message.value = '继续'
    await streaming.send()
    expect(selectedConversation.value?.contextSummaries).toEqual([audit])
  })

  it('blocks a repeated send after a failed turn with an unresolved approval and unavailable history', async () => {
    const { streaming, selectedConversation } = await setup()
    vi.mocked(api.streamChat).mockImplementation(() => (async function* () {
      yield { type: 'conversation', conversationId: 'conv-1', turnId: 'turn-1' }
      yield { type: 'approval_requested', approvalId: 'a', step: { kind: 'approval', id: 'a', sequence: 1, state: 'waiting' } }
      yield { type: 'error', error: { code: 'RuntimeExecutionTimeout', detail: 'timeout' } }
    })() as never)
    vi.mocked(conversations.getConversation).mockRejectedValue(new Error('offline'))
    streaming.message.value = '执行'
    await streaming.send()
    expect(selectedConversation.value?.turns?.[0]).toMatchObject({
      state: 'failed', errorCode: 'RuntimeExecutionTimeout', steps: [{ id: 'a', state: 'unknown' }],
    })
    expect(streaming.canRetry.value).toBe(false)
    await streaming.retry()
    expect(api.streamChat).toHaveBeenCalledTimes(1)
  })

  it('keeps a denied approval terminal when the request is replayed', async () => {
    const { streaming, selectedConversation } = await setup()
    vi.mocked(api.streamChat).mockImplementation(() => (async function* () {
      const request = {
        type: 'approval_requested',
        approvalId: 'ap-1', toolName: 'send_email', toolCallId: 'call-9',
        content: '{"to":"ops@example.com"}', expiresAt: '2026-12-02T00:00:00Z',
      }
      yield request
      expect(selectedConversation.value?.approvals?.[0]).toMatchObject({
        approvalId: 'ap-1', toolName: 'send_email', state: 0, execution: 0,
      })
      yield { type: 'approval_resolved', approvalId: 'ap-1', toolCallId: 'call-9', approvalState: 'Denied' }
      expect(selectedConversation.value?.approvals?.[0]).toMatchObject({ approvalId: 'ap-1', state: 2 })
      yield request
      expect(selectedConversation.value?.approvals).toMatchObject([{ approvalId: 'ap-1', state: 2 }])
      yield { type: 'done', conversationId: 'conv-1' }
    })() as never)
    // done 后回填会话详情并合并持久化审批：远端为空，保留本地已解析的记录。
    vi.mocked(conversations.listApprovals).mockResolvedValue([])
    vi.mocked(conversations.getConversation).mockResolvedValue(makeRecord([], 'Completed') as never)
    streaming.message.value = '发邮件通知值班同学'
    await streaming.send()
    expect(selectedConversation.value?.approvals?.[0]).toMatchObject({ approvalId: 'ap-1', state: 2 })
    expect(conversations.listApprovals).toHaveBeenCalledWith('conv-1')
  })

  it('passes the saved runtime independently from Agent and model selection', async () => {
    const { streaming } = await setup('profile-1', 'saved-opencode')
    vi.mocked(api.streamChat).mockImplementation(() => (async function* () {
      yield { type: 'done', conversationId: 'conv-1' }
    })() as never)
    vi.mocked(conversations.getConversation).mockResolvedValue(makeRecord([], 'Completed') as never)
    streaming.message.value = '运行'
    await streaming.send()
    expect(vi.mocked(api.streamChat).mock.calls[0]?.[1]).toBe('agent-1')
    expect(vi.mocked(api.streamChat).mock.calls[0]?.[2]).toBe('profile-1')
    expect(vi.mocked(api.streamChat).mock.calls[0]?.[7]).toBe('saved-opencode')
  })

  it('sends with the server default when the Runtime picker has no saved selection', async () => {
    const { streaming } = await setup('profile-1', '')
    streaming.message.value = '运行'
    await streaming.send()
    expect(api.streamChat).toHaveBeenCalledOnce()
  })

  it('keeps every turn intact after a user stop once the server persisted the cancelled turn', async () => {
    const { streams, selectedConversation, streaming } = await setup()
    let onAbort: (() => void) | undefined
    vi.mocked(api.streamChat).mockImplementation((...args: unknown[]) => {
      const signal = args[6] as AbortSignal | undefined
      signal?.addEventListener('abort', () => onAbort?.(), { once: true })
      return (async function* () {
        yield { type: 'conversation', conversationId: 'conv-1' }
        yield { type: 'tool_call', toolName: 'search', toolCallId: 'c2', toolArguments: { q: 'x' } }
        await new Promise<void>(resolve => { onAbort = resolve })
        throw new DOMException('aborted', 'AbortError')
      })() as never
    })
    vi.mocked(conversations.getConversation).mockResolvedValue(makeRecord([
      row({ sequence: 1, role: 'user', content: '第一轮问题' }),
      row({ sequence: 2, role: 'assistant', content: '', toolCallId: 'c1', toolName: 'search' }),
      row({ sequence: 3, role: 'tool', content: '结果', toolCallId: 'c1', toolName: 'search' }),
      row({ sequence: 4, role: 'assistant', content: '第一轮回答' }),
      row({ sequence: 5, role: 'user', content: '第二轮问题' }),
      row({ sequence: 6, role: 'assistant', content: '', toolCallId: 'c2', toolName: 'search' }),
      row({ sequence: 7, role: 'tool', content: '第二轮结果', toolCallId: 'c2', toolName: 'search' }),
      row({ sequence: 8, role: 'assistant', content: '第二轮部分回答', metadata: { executionStatus: 'Cancelled' } }),
    ], 'Cancelled') as never)

    streaming.message.value = '第二轮问题'
    const sendPromise = streaming.send()
    await new Promise(resolve => setTimeout(resolve, 20))
    streams.cancelConversation('conv-1', 'user')
    await sendPromise.catch(() => {})

    const messages = selectedConversation.value?.messages || []
    expect(messages.map(item => `${item.role}:${item.sequence}:${item.content}`)).toEqual([
      'user:1:第一轮问题',
      'assistant:4:第一轮回答',
      'user:5:第二轮问题',
      'assistant:8:第二轮部分回答',
    ])
    expect(messages[1]?.toolActivities?.map(tool => tool.name)).toEqual(['search'])
    expect(messages[3]?.toolActivities?.map(tool => tool.name)).toEqual(['search'])
  })

  it('keeps the optimistic turn visible after a user stop that races a stale server snapshot', async () => {
    const { streams, selectedConversation, streaming } = await setup()
    let onAbort: (() => void) | undefined
    vi.mocked(api.streamChat).mockImplementation((...args: unknown[]) => {
      const signal = args[6] as AbortSignal | undefined
      signal?.addEventListener('abort', () => onAbort?.(), { once: true })
      return (async function* () {
        yield { type: 'conversation', conversationId: 'conv-1' }
        yield { type: 'tool_call', toolName: 'search', toolCallId: 'c2', toolArguments: { q: 'x' } }
        yield { type: 'content', content: '第二轮部分回答' }
        yield { type: 'tool_result', toolCallId: 'c2', toolName: 'search', content: '第二轮结果' }
        await new Promise<void>(resolve => { onAbort = resolve })
        throw new DOMException('aborted', 'AbortError')
      })() as never
    })
    // 停止后立即拉取：服务端尚未持久化本轮，只返回上一轮的行。
    vi.mocked(conversations.getConversation).mockResolvedValue(makeRecord([
      row({ sequence: 1, role: 'user', content: '第一轮问题' }),
      row({ sequence: 2, role: 'assistant', content: '', toolCallId: 'c1', toolName: 'search' }),
      row({ sequence: 3, role: 'tool', content: '结果', toolCallId: 'c1', toolName: 'search' }),
      row({ sequence: 4, role: 'assistant', content: '第一轮回答' }),
    ], 'Completed') as never)

    streaming.message.value = '第二轮问题'
    const sendPromise = streaming.send()
    await new Promise(resolve => setTimeout(resolve, 20))
    streams.cancelConversation('conv-1', 'user')
    await sendPromise.catch(() => {})

    const messages = selectedConversation.value?.messages || []
    expect(messages.map(item => `${item.role}:${item.sequence}:${item.content}`)).toEqual([
      'user:1:第一轮问题',
      'assistant:4:第一轮回答',
      'user:5:第二轮问题',
      'assistant:6:第二轮部分回答',
    ])
    expect(messages[1]?.toolActivities?.map(tool => tool.name)).toEqual(['search'])
    expect(messages[3]?.toolActivities?.map(tool => `${tool.name}:${tool.result}`)).toEqual(['search:第二轮结果'])
  })

  it('preserves tool names through streaming and the post-done history replacement', async () => {
    const { selectedConversation, streaming } = await setup()
    vi.mocked(api.streamChat).mockImplementation(() => (async function* () {
      yield { type: 'conversation', conversationId: 'conv-1' }
      yield { type: 'tool_call', toolName: 'read_file', toolCallId: 'call-1', toolArguments: { fileId: 'f1' } }
      yield { type: 'tool_result', toolCallId: 'call-1', toolName: 'read_file', content: '文件内容' }
      yield { type: 'content', content: '回答正文' }
      yield { type: 'done', status: 'Completed', usage: null, modelId: 'glm-5.3' }
    })() as never)
    vi.mocked(conversations.getConversation).mockResolvedValue(makeRecord([
      row({ sequence: 1, role: 'user', content: '第一轮问题' }),
      row({ sequence: 2, role: 'assistant', content: '', toolCallId: 'c1', toolName: 'search' }),
      row({ sequence: 3, role: 'tool', content: '结果', toolCallId: 'c1', toolName: 'search' }),
      row({ sequence: 4, role: 'assistant', content: '第一轮回答' }),
      row({ sequence: 5, role: 'user', content: '读一下文件' }),
      row({ sequence: 6, role: 'assistant', content: '', toolCallId: 'call-1', toolName: 'read_file', metadata: { toolArguments: '{"fileId":"f1"}' } }),
      row({ sequence: 7, role: 'tool', content: '文件内容', toolCallId: 'call-1', toolName: 'read_file' }),
      row({ sequence: 8, role: 'assistant', content: '回答正文', modelId: 'glm-5.3' }),
    ], 'Completed') as never)

    streaming.message.value = '读一下文件'
    await streaming.send()

    const assistant = selectedConversation.value?.messages?.filter(item => item.role === 'assistant').at(-1)
    expect(assistant?.toolActivities?.map(tool => tool.name)).toEqual(['read_file'])
    expect(assistant?.processActivities?.map(item => item.kind === 'tool' ? item.tool.name : 'reasoning')).toEqual(['read_file'])
  })

  it('repairs a placeholder tool name when the result event carries the real one', async () => {
    const { selectedConversation, streaming } = await setup()
    vi.mocked(api.streamChat).mockImplementation(() => (async function* () {
      yield { type: 'conversation', conversationId: 'conv-1' }
      // 调用帧缺名（如旧版引擎/部分网关）：行先退化为“工具”
      yield { type: 'tool_call', toolCallId: 'call-9', toolArguments: { fileId: 'f1' } }
      // 结果帧自带工具名：必须把占位名修复为真实名
      yield { type: 'tool_result', toolCallId: 'call-9', toolName: 'read_file', content: '文件内容' }
      yield { type: 'content', content: '回答正文' }
      yield { type: 'done', status: 'Completed', usage: null, modelId: 'glm-5.3' }
    })() as never)
    vi.mocked(conversations.getConversation).mockResolvedValue(makeRecord([
      row({ sequence: 1, role: 'user', content: '第一轮问题' }),
      row({ sequence: 2, role: 'assistant', content: '', toolCallId: 'c1', toolName: 'search' }),
      row({ sequence: 3, role: 'tool', content: '结果', toolCallId: 'c1', toolName: 'search' }),
      row({ sequence: 4, role: 'assistant', content: '第一轮回答' }),
      row({ sequence: 5, role: 'user', content: '读一下文件' }),
      row({ sequence: 8, role: 'assistant', content: '回答正文', modelId: 'glm-5.3' }),
    ], 'Completed') as never)

    streaming.message.value = '读一下文件'
    await streaming.send()

    const assistant = selectedConversation.value?.messages?.filter(item => item.role === 'assistant').at(-1)
    expect(assistant?.toolActivities?.map(tool => tool.name)).toEqual(['read_file'])
  })
  it('retries the failed input and its attachments in the same conversation without consuming a new draft', async () => {
    const { streaming, selectedConversation } = await setup()
    const failed = makeRecord([
      row({ sequence: 5, role: 'user', content: '分析附件', files: [{ fileId: 'file-1', fileName: 'report.txt', mediaType: 'text/plain', length: 10 }] }),
      row({ sequence: 6, role: 'assistant', content: '', error: { detail: '模型不可用' } }),
    ], 'Failed')
    selectedConversation.value = failed
    vi.mocked(conversations.getConversation).mockResolvedValue(failed)
    vi.mocked(api.streamChat).mockImplementation(() => (async function* () {
      yield { type: 'content', content: '附件分析完成' }
      yield { type: 'done' }
    })())
    streaming.message.value = '尚未发送的草稿'

    await streaming.retry()

    expect(api.streamChat).toHaveBeenCalledWith('分析附件', 'agent-1', 'profile-1', 'conv-1', ['file-1'], 'conv-1', expect.any(AbortSignal), 'saved-runtime')
    expect(streaming.message.value).toBe('尚未发送的草稿')
  })

  it.each(['attachment', 'turn'])('reloads a different failed %s at the same sequence before retrying', async difference => {
    const input = row({ sequence: 5, role: 'user', content: '请处理我上传的文件',
      files: [{ fileId: 'a', fileName: 'a.txt', mediaType: 'text/plain', length: 10 }],
      metadata: difference === 'turn' ? { extensions: { turnId: 'old' } } : undefined })
    const local = makeRecord([input, row({ sequence: 6, role: 'assistant', content: '',
      error: { code: difference === 'turn' ? 'LlmTimeout' : 'RuntimeQueueFull' } })], 'Failed')
    const remote = row({ sequence: 5, role: 'user', content: input.content,
      fileIds: [difference === 'turn' ? 'a' : 'b'], metadata: { extensions: { turnId: 'new' } } })
    const { streaming, selectedConversation } = await setup('', '', local)
    vi.mocked(conversations.getConversation).mockResolvedValueOnce(makeRecord([remote], 'Failed'))

    await streaming.retry()

    expect(api.streamChat).not.toHaveBeenCalled()
    expect(selectedConversation.value?.messages).toEqual([remote])
  })

  it.each(['', '请处理我上传的文件'])('retries using fileIds without preview metadata (text "%s")', async content => {
    const input = row({ sequence: 1, role: 'user', content, fileIds: ['a', 'b'] })
    const { streaming, selectedConversation } = await setup('', '', makeRecord([input], 'Failed'))
    vi.mocked(conversations.getConversation).mockResolvedValueOnce(makeRecord([{ ...input, fileIds: ['b', 'a'] }], 'Failed'))
      .mockRejectedValue(new Error('offline'))
    vi.mocked(api.streamChat).mockImplementation(() => (async function* () { yield { type: 'done' } })())

    await streaming.retry()

    expect(vi.mocked(api.streamChat).mock.calls[0]?.[4]).toEqual(['a', 'b'])
    expect(selectedConversation.value?.messages?.at(-2)?.fileIds).toEqual(['a', 'b'])
  })

  it.each(['uploading', 'ready'] as const)('keeps the draft attachment out of a text-only retry (%s)', async state => {
    const failed = makeRecord([row({ sequence: 1, role: 'user', content: '重新分析' })], 'Failed')
    const { streaming, selectedConversation, pendingFiles } = await setup('', '', failed)
    const asset = { fileId: 'draft', fileName: 'draft.txt', mediaType: 'text/plain', length: 10 }
    pendingFiles.value = [{ id: 'draft', state, asset: state === 'ready' ? asset : undefined }]
    vi.mocked(conversations.getConversation).mockResolvedValueOnce(failed).mockRejectedValueOnce(new Error('offline'))
    vi.mocked(api.streamChat).mockImplementation(() => (async function* () { yield { type: 'done' } })())

    await streaming.retry()

    expect(api.streamChat).toHaveBeenCalledOnce()
    expect(vi.mocked(api.streamChat).mock.calls[0]![4]).toEqual([])
    expect(selectedConversation.value?.messages?.at(-2)).toMatchObject({ role: 'user', content: '重新分析', files: [] })
    expect(pendingFiles.value).toMatchObject([{ id: 'draft', state }])
  })

  it('sends the uploaded file even when reading its local text preview fails', async () => {
    const { streaming, selectedConversation, pendingFiles } = await setup()
    const file = new File(['ok'], 'report.txt', { type: 'text/plain' })
    vi.spyOn(file, 'text').mockRejectedValueOnce(new Error('local file moved'))
    const asset = { fileId: 'uploaded', fileName: file.name, mediaType: file.type, length: file.size }
    pendingFiles.value = [{ id: 'upload', state: 'ready', asset, file }]
    streaming.message.value = '分析报告'
    vi.mocked(conversations.getConversation).mockRejectedValueOnce(new Error('offline'))
    vi.mocked(api.streamChat).mockImplementation(() => (async function* () { yield { type: 'done' } })())

    await streaming.send()

    expect(api.streamChat).toHaveBeenCalledOnce()
    expect(vi.mocked(api.streamChat).mock.calls[0]![4]).toEqual(['uploaded'])
    expect(selectedConversation.value?.messages?.[1]?.error).toBeUndefined()
    expect(selectedConversation.value?.messages?.[2]).toMatchObject({ content: '分析报告', files: [asset] })
  })

  it.each(['reset', 'stream'] as const)('ignores late retry approvals after a workspace change or new request (%s)', async change => {
    const input = row({ sequence: 1, role: 'user', content: '查询' })
    const { streaming, selectedConversation, streams, records } = await setup('', '', makeRecord([input], 'Failed'))
    const running = makeRecord([input], 'Running')
    vi.mocked(conversations.getConversation).mockResolvedValueOnce(running)
    let resolve!: () => void
    vi.mocked(conversations.listApprovals).mockImplementationOnce(() => new Promise(done => { resolve = () => done([]) }))
    const retry = streaming.retry()
    await vi.waitFor(() => expect(conversations.listApprovals).toHaveBeenCalledOnce())
    const previous = selectedConversation.value
    if (change === 'reset') {
      selectedConversation.value = null
      records.value = []
    } else streams.start('conv-1')
    resolve()
    await retry

    expect(api.resumeChat).not.toHaveBeenCalled()
    expect(api.streamChat).not.toHaveBeenCalled()
    expect(selectedConversation.value).toBe(change === 'reset' ? null : previous)
    expect(records.value).toEqual(change === 'reset' ? [] : [previous])
    expect(running.messages).toEqual([input])
  })

  it('keeps a stale 404 from resending the previous failed input after a new turn', async () => {
    const input = row({ sequence: 1, role: 'user', content: '原始请求' })
    const { streaming, selectedConversation } = await setup('', '', makeRecord([input], 'Failed'))
    vi.mocked(conversations.getConversation).mockRejectedValueOnce(new ApiError('404', 404))
    const retry = streaming.retry()
    selectedConversation.value!.messages!.push(row({ sequence: 3, role: 'user', content: '新的请求' }))
    await retry

    expect(api.streamChat).not.toHaveBeenCalled()
  })

  it('uses the newer completed turn instead of resending a failed input from another tab', async () => {
    const input = row({ sequence: 1, role: 'user', content: '原始请求' })
    const { streaming, selectedConversation } = await setup('', '', makeRecord([input], 'Failed'))
    const newer = makeRecord([input, row({ sequence: 3, role: 'user', content: '新的请求' }),
      row({ sequence: 4, role: 'assistant', content: '已完成' })], 'Completed')
    vi.mocked(conversations.getConversation).mockResolvedValueOnce(newer)

    await streaming.retry()

    expect(api.streamChat).not.toHaveBeenCalled()
    expect(selectedConversation.value?.messages?.at(-1)?.content).toBe('已完成')
  })

  it.each(['unknown', 'pending'] as const)('blocks retry when the saved operation is %s', async state => {
    const { streaming, selectedConversation } = await setup()
    const failed = makeRecord([row({ sequence: 1, role: 'user', content: '创建工单' })], 'Failed')
    selectedConversation.value = failed
    vi.mocked(conversations.getConversation).mockResolvedValue({
      ...failed, turns: [{ id: 't', state: 'failed', operations: [{ id: 'a', name: 'create', state }] }],
    })

    expect(streaming.canRetry.value).toBe(true)
    await streaming.retry()
    expect(api.streamChat).not.toHaveBeenCalled()
    expect(selectedConversation.value?.turns?.[0]?.operations?.[0]?.state).toBe(state)
    expect(streaming.canRetry.value).toBe(false)
  })

  it('reattaches instead of resubmitting when a connection error hid a running turn', async () => {
    const { streaming, selectedConversation } = await setup()
    selectedConversation.value = makeRecord([
      row({ sequence: 5, role: 'user', content: '正在运行的问题' }),
      row({ sequence: 6, role: 'assistant', content: '', error: { detail: '连接中断' } }),
    ], 'Failed')
    const running = makeRecord([row({ sequence: 5, role: 'user', content: '正在运行的问题' })], 'Running')
    const completed = makeRecord([
      ...running.messages!, row({ sequence: 6, role: 'assistant', content: '完整结果' }),
    ], 'Completed')
    vi.mocked(conversations.getConversation).mockResolvedValueOnce(running).mockResolvedValue(completed)
    vi.mocked(api.resumeChat).mockImplementation(() => (async function* () {
      yield { type: 'content', content: '完整结果' }
      yield { type: 'done' }
    })())

    await streaming.retry()

    expect(api.streamChat).not.toHaveBeenCalled()
    expect(api.resumeChat).toHaveBeenCalledWith('conv-1', expect.any(AbortSignal))
    expect(selectedConversation.value?.messages?.map(item => item.content)).toEqual(['正在运行的问题', '完整结果'])
  })

  it('replays a running turn without duplicating partial content or losing earlier turns even before settings load', async () => {
    const { streaming, selectedConversation } = await setup('', '')
    const running = makeRecord([
      row({ sequence: 1, role: 'user', content: '第一轮问题' }),
      row({ sequence: 4, role: 'assistant', content: '第一轮回答' }),
      row({ sequence: 5, role: 'user', content: '第二轮问题' }),
      row({ sequence: 6, role: 'assistant', content: '部分' }),
    ], 'Running')
    selectedConversation.value = running
    vi.mocked(api.resumeChat).mockImplementation(() => (async function* () {
      yield { type: 'content', content: '部分' }
      yield { type: 'content', content: '完整回答' }
      yield { type: 'done' }
    })())
    vi.mocked(conversations.getConversation).mockResolvedValue(makeRecord([
      ...running.messages!.slice(0, 3), row({ sequence: 6, role: 'assistant', content: '部分完整回答' }),
    ], 'Completed'))

    await streaming.reconnect(selectedConversation.value)

    expect(api.streamChat).not.toHaveBeenCalled()
    expect(selectedConversation.value?.messages?.map(item => item.content)).toEqual(['第一轮问题', '第一轮回答', '第二轮问题', '部分完整回答'])
    expect(streaming.canRetry.value).toBe(false)
  })

  it('loads the completed result when execution finishes between detail loading and reconnect', async () => {
    const { streaming, selectedConversation } = await setup()
    selectedConversation.value!.status = 'Running'
    vi.mocked(api.resumeChat).mockImplementation(() => (async function* () {})())
    vi.mocked(conversations.getConversation).mockResolvedValue(makeRecord([
      row({ sequence: 1, role: 'user', content: '第一轮问题' }),
      row({ sequence: 4, role: 'assistant', content: '后端已完成的结果' }),
    ], 'Completed'))

    await streaming.reconnect(selectedConversation.value!)

    expect(selectedConversation.value?.status).toBe('Completed')
    expect(selectedConversation.value?.messages?.at(-1)?.content).toBe('后端已完成的结果')
    expect(api.streamChat).not.toHaveBeenCalled()
  })

  it('blocks a second POST when the stream ends before its first event and the status check fails', async () => {
    const { streaming, selectedConversation } = await setup()
    vi.mocked(api.streamChat).mockImplementation(() => (async function* () {})())
    vi.mocked(conversations.getConversation).mockRejectedValue(new TypeError('offline'))
    streaming.message.value = '执行一次'
    await streaming.send()
    expect(selectedConversation.value).toMatchObject({ status: 'Running', connectionUnverified: true })
    expect(streaming.canRetry.value).toBe(false)
    streaming.message.value = '草稿'
    await streaming.send()
    expect(api.streamChat).toHaveBeenCalledTimes(1)
    expect(streaming.message.value).toBe('草稿')
  })

  it('rejects a previous terminal snapshot until the disconnected input is persisted', async () => {
    const { streaming, selectedConversation } = await setup()
    const previous = makeRecord([...selectedConversation.value!.messages!], 'Completed')
    vi.mocked(conversations.getConversation).mockResolvedValue(previous)
    vi.mocked(api.streamChat).mockImplementation(() => (async function* () {
      yield { type: 'content', content: '部分' }
    })())
    streaming.message.value = '第二轮问题'
    await streaming.send()
    expect(selectedConversation.value).toMatchObject({ status: 'Running', connectionUnverified: true })
    vi.mocked(api.resumeChat).mockImplementation(() => (async function* () {})())
    await streaming.reconnect(selectedConversation.value!)
    expect(selectedConversation.value?.messages?.at(-1)?.content).toBe('部分')
    expect(selectedConversation.value?.status).toBe('Running')
    vi.mocked(conversations.getConversation).mockResolvedValue(makeRecord([
      ...previous.messages!, row({ sequence: 5, role: 'user', content: '第二轮问题' }),
      row({ sequence: 6, role: 'assistant', content: '部分和其余结果' }),
    ], 'Completed'))
    await streaming.reconnect(selectedConversation.value!)
    expect(selectedConversation.value?.messages?.at(-1)?.content).toBe('部分和其余结果')
    expect(selectedConversation.value?.status).toBe('Completed')
    expect(api.streamChat).toHaveBeenCalledTimes(1)
  })

  it('offers reconnect rather than resubmission when a live subscription and status check both fail', async () => {
    const { streaming, selectedConversation } = await setup()
    selectedConversation.value!.status = 'Running'
    vi.mocked(api.resumeChat).mockImplementation(() => (async function* () {
      yield { type: 'content', content: '中断的部分回答' }
    })())
    vi.mocked(conversations.getConversation).mockRejectedValue(new Error('网络不可用'))

    await streaming.reconnect(selectedConversation.value!)

    expect(selectedConversation.value?.status).toBe('Running')
    expect(selectedConversation.value?.connectionUnverified).toBe(true)
    expect(streaming.canRetry.value).toBe(false)
    expect(api.streamChat).not.toHaveBeenCalled()
  })

  it('detaches on logout without marking the server turn cancelled or restoring private data', async () => {
    const { streaming, selectedConversation, streams } = await setup()
    let ready!: () => void
    const started = new Promise<void>(resolve => { ready = resolve })
    vi.mocked(api.streamChat).mockImplementation((...args) => (async function* () {
      const signal = args[6]!
      yield { type: 'content', content: '生成中' }
      await new Promise<void>((_, reject) => {
        signal.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError')), { once: true })
        ready()
      })
    })())
    streaming.message.value = '继续运行'
    const pending = streaming.send()
    await started
    streams.cancelAll('logout')
    await pending

    expect(selectedConversation.value?.status).toBe('Running')
    expect(conversations.getConversation).not.toHaveBeenCalled()
    expect(api.cancelChat).not.toHaveBeenCalled()
  })

  it('explicitly cancels the server execution before detaching the subscriber on stop', async () => {
    const { streaming, streams } = await setup()
    const state = streams.start('conv-1')
    vi.mocked(api.cancelChat).mockImplementation(async () => {
      expect(state.controller.signal.aborted).toBe(false)
    })
    await streaming.stopStreaming()
    expect(api.cancelChat).toHaveBeenCalledWith('conv-1')
    expect(state.controller.signal.aborted).toBe(true)
    expect(state.cancelReason).toBe('user')
    streams.finish(state.requestId)
  })

  it('does not detach a later turn when the previous stop response arrives late', async () => {
    const { streaming, streams } = await setup()
    const first = streams.start('conv-1')
    let acknowledge!: () => void
    vi.mocked(api.cancelChat).mockImplementationOnce(() => new Promise<void>(resolve => { acknowledge = resolve }))

    const stopping = streaming.stopStreaming()
    void streaming.stopStreaming()
    streams.finish(first.requestId)
    const second = streams.start('conv-1')
    acknowledge()
    await stopping

    expect(api.cancelChat).toHaveBeenCalledTimes(1)
    expect(second.controller.signal.aborted).toBe(false)
    expect(second.cancelReason).toBeUndefined()
    streams.finish(second.requestId)
  })

  it('allows another stop after the first cancellation failed', async () => {
    const { streaming, streams, notifyError } = await setup()
    const current = streams.start('conv-1')
    const failure = new Error('取消请求未送达')
    vi.mocked(api.cancelChat).mockRejectedValueOnce(failure).mockResolvedValueOnce(undefined)
    await streaming.stopStreaming()
    expect(notifyError).toHaveBeenCalledWith(failure)
    expect(current.cancelReason).toBeUndefined()
    expect(current.controller.signal.aborted).toBe(false)
    await streaming.stopStreaming()
    expect(current.controller.signal.aborted).toBe(true)
    streams.finish(current.requestId)
  })

  it('treats a producer cancellation arriving before the cancel HTTP reply as an intentional stop', async () => {
    const { streaming, selectedConversation } = await setup()
    let cancelProducer: (() => void) | undefined
    vi.mocked(api.streamChat).mockImplementation(() => (async function* () {
      yield { type: 'content', content: '部分结果' }
      await new Promise<void>((_, reject) => { cancelProducer = () => reject(new DOMException('cancelled', 'AbortError')) })
    })())
    vi.mocked(conversations.getConversation).mockResolvedValue(makeRecord([
      row({ sequence: 5, role: 'user', content: '停止这个问题' }),
      row({ sequence: 6, role: 'assistant', content: '部分结果', metadata: { executionStatus: 'Cancelled' } }),
    ], 'Cancelled'))
    streaming.message.value = '停止这个问题'
    const pending = streaming.send()
    await vi.waitFor(() => expect(cancelProducer).toBeTypeOf('function'))
    vi.mocked(api.cancelChat).mockImplementation(async () => {
      cancelProducer!()
      await pending
    })

    await streaming.stopStreaming()

    expect(selectedConversation.value?.status).toBe('Cancelled')
    expect(selectedConversation.value?.messages?.at(-1)?.error).toBeUndefined()
    expect(streaming.canRetry.value).toBe(false)
  })

})


it('keeps a disconnected running turn resumable without sending another POST', async () => {
  vi.clearAllMocks()
  const { streaming, selectedConversation, streams } = await setup()
  vi.mocked(api.streamChat).mockImplementation(() => (async function* () {
    yield { type: 'content', content: 'partial' }
    throw new Error('offline')
  })())
  const running = makeRecord([row({ sequence: 5, role: 'user', content: 'test' })], 'Running')
  vi.mocked(conversations.getConversation).mockResolvedValue(running)
  streaming.message.value = 'test'
  await streaming.send()
  expect(streams.isStreaming('conv-1')).toBe(false)
  expect(selectedConversation.value?.status).toBe('Running')
  expect(streaming.canRetry.value).toBe(false)
  streaming.message.value = 'my draft'
  await streaming.send()
  expect(api.streamChat).toHaveBeenCalledTimes(1)
  expect(streaming.message.value).toBe('my draft')
})
