import { inputFileIds, sameUserInput } from '../../shared/presentation/conversation'
import { replyText, type ReplySource } from '../../shared/presentation/reply'
import { blocksRetry, finishTurn, turnForMessage } from './turns'
import { computed, ref, type ComputedRef, type Ref } from 'vue'
import { ElMessage } from 'element-plus'
import { ApiError } from '../../shared/api/http'
import { randomUuid } from '../../shared/browserCrypto'
import { httpQueueNotice, queueNoticeFor } from './queueNotice'
import { createTurnReducer } from './turnReducer'
import { createConversationReconciler, lastUserMessage, type ChatServices } from './conversationReconciler'
import { AUTO_AGENT_ID, type AgentSummary, type ConversationMessage, type ConversationRecord } from '../../shared/contracts/types'
import type { PendingFile } from '../../shared/presentation/pendingFile'
import type { useConversationStreams } from './useConversationStreams'

export interface ChatStreamingOptions {
  selectedAgentId: Ref<string>
  invalidateTasks?: () => void
  onMissingModel?: () => void
  noAvailableModel?: Ref<boolean>
  selectedLlmProfileId: Ref<string>
  selectedRuntimeId?: Ref<string>
  agents: Ref<AgentSummary[]>
  conversations: Ref<ConversationRecord[]>
  selectedConversation: Ref<ConversationRecord | null>
  selectedConversationStreaming: ComputedRef<boolean>
  pendingFiles: Ref<PendingFile[]>
  streams: ReturnType<typeof useConversationStreams>
  replaceConversation: (detail: ConversationRecord, previousConversationId?: string) => void
  refreshConversations: (showError?: boolean) => Promise<void>
  notifyError: (error: unknown) => void
}

/**
 * Chat streaming state: sends and retries turns, consumes streamed response
 * events, and exposes draft, reconnect and stop controls.
 */
export function useChatStreaming(options: ChatStreamingOptions, services: ChatServices) {
  const { api, makeLocalConversation, toMessageFile, rememberSelection } = services
  const { reconcile, attachPersistedApprovals } = createConversationReconciler(services)
  const message = ref('')
  const reply = ref<ReplySource>()

  const canRetry = computed(() => {
    const conversation = options.selectedConversation.value
    const last = conversation?.messages?.at(-1)
    if (conversation?.status === 'Running' || conversation?.status === 'Interrupted' || blocksRetry(conversation?.turns?.at(-1))) return false
    return Boolean(conversation && !options.streams.isStreaming(conversation.conversationId)
      && (conversation.status === 'Failed' || last?.error || last?.metadata?.executionStatus === 'Failed')
      && conversation.messages?.some(item => item.role === 'user'))
  })

  async function stopStreaming(): Promise<void> {
    const conversationId = options.selectedConversation.value?.conversationId
    if (!conversationId) return
    const stream = options.streams.getByConversation(conversationId)
    if (!stream || stream.cancelReason) return
    stream.cancelReason = 'user'
    try {
      await api.cancelChat(conversationId)
      // The producer can finish and a new turn can start before this reply arrives.
      options.streams.cancelRequest(stream.requestId, 'user')
    } catch (error) {
      if (stream.controller.signal.aborted || !options.streams.getByRequest(stream.requestId)) return
      stream.cancelReason = undefined
      options.notifyError(error)
    }
  }

  function clearDraft(): void {
    reply.value = undefined
    message.value = ''
    options.pendingFiles.value = []
  }

  async function runTurn(resume?: ConversationRecord, retryMessage?: ConversationMessage): Promise<void> {
    if (resume) {
      const selected = options.selectedConversation.value
      if (selected?.conversationId === resume.conversationId) resume = selected
    }
    if (!resume && options.selectedConversation.value?.status === 'Running') return
    const content = retryMessage?.content ?? message.value.trim()
    // A text-only retry has no files. The composer may already hold the next draft.
    const attachments = resume || retryMessage ? [] : options.pendingFiles.value
    const retryIds = retryMessage && inputFileIds(retryMessage)
    const retryFiles = retryMessage?.files?.length ? retryMessage.files : retryMessage?.metadata?.files?.map(file => ({
      ...file, objectKey: file.objectKey ?? undefined,
    })) ?? []
    const hasFiles = Boolean(retryIds?.length || attachments.length)
    if (!resume && options.noAvailableModel?.value && (content || hasFiles)) {
      if (options.onMissingModel) options.onMissingModel()
      else options.notifyError(new Error('无可用模型，请先添加模型配置或联系管理员开放模型权限。'))
      return
    }
    if (!resume && ((!content && !hasFiles) || !options.selectedAgentId.value || options.selectedConversationStreaming.value)) return
    if (options.streams.isStreaming((resume ?? options.selectedConversation.value)?.conversationId)) return
    if (attachments.some(item => item.state !== 'ready' || !item.asset?.fileId)) {
      options.notifyError(new Error('请等待文件上传完成，或移除上传失败的文件后再发送'))
      return
    }
    const body = content || '请处理我上传的文件'
    const requestContent = !resume && !retryMessage && reply.value ? replyText(reply.value, body) : body
    const isNewConversation = !resume && !options.selectedConversation.value
    // Snapshot the entire request before file.text(), selection changes or async routing.
    const model = options.selectedLlmProfileId.value
    const runtimeId = options.selectedRuntimeId?.value
    const requestedAgentId = resume?.agentId || (retryMessage ? options.selectedConversation.value?.agentId : undefined)
      || (options.selectedAgentId.value === AUTO_AGENT_ID
        ? options.selectedConversation.value?.agentId
        : options.selectedAgentId.value)
    const localConversation = resume || options.selectedConversation.value || makeLocalConversation(requestedAgentId || '', requestContent)
    if (!resume && !retryMessage) clearDraft()
    if (isNewConversation) {
      localConversation.messages = []
      localConversation.messageCount = 0
      options.selectedConversation.value = localConversation
      options.selectedLlmProfileId.value = model
      if (options.selectedRuntimeId) options.selectedRuntimeId.value = runtimeId ?? ''
      options.conversations.value = [localConversation, ...options.conversations.value.filter(item => item.conversationId !== localConversation.conversationId)]
    }
    const conversation = resume || options.selectedConversation.value
    if (!conversation) return
    let conversationId = conversation.conversationId
    if (options.selectedConversation.value?.conversationId === conversationId) {
      rememberSelection(conversationId)
    }
    // Send the local id even on the first message. Uploaded assets were created
    // for this conversation; omitting it made Engine generate a different id and
    // caused the first message's file references to miss their scope.
    const sendConversationId = conversationId
    const streamState = options.streams.start(conversationId)
    const requestId = streamState.requestId
    let streamError: { title?: string; detail?: string; traceId?: string; code?: string } | undefined
    let reducer: ReturnType<typeof createTurnReducer> | undefined
    let streamedAssistant: ConversationMessage | undefined
    const priorMessages = resume?.messages
    let receivedDone = false
    let completedAgentId = conversation.agentId
    let receivedEvent = false
    let showedEarlyRoutingNotice = false

    // Reload the persisted conversation and merge the streamed assistant snapshot back in.
    async function reloadPersistedConversation(
      targetConversationId: string,
      currentConversation: ConversationRecord,
      expectedInput?: ConversationMessage,
    ) {
      const persisted = await reconcile(targetConversationId, currentConversation, streamedAssistant, expectedInput)
      if (['logout', 'unload', 'delete'].includes(streamState.cancelReason ?? '')) return
      if (persisted.status === 'Running') {
        currentConversation.status = 'Running'
        if (streamedAssistant) delete streamedAssistant.error
        currentConversation.approvals = persisted.approvals
        return 'running'
      }
      if (persisted.messages?.length) {
        options.replaceConversation(persisted, targetConversationId)
        return persisted.status
      }
    }

    try {
      conversation.messages ||= []
      conversation.status = 'Running'
      delete conversation.connectionUnverified
      const rejectedByQueue = retryMessage && queueNoticeFor(conversation.messages.at(-1)?.error?.code)
      if (resume || rejectedByQueue) {
        // Replay or retry the same local input. Queue rejection happens before history is written.
        const input = retryMessage ?? lastUserMessage(conversation.messages)
        conversation.messages = input ? conversation.messages.slice(0, conversation.messages.indexOf(input) + 1) : []
      }
      // Tool rows can be folded into one display message, leaving sequence gaps.
      let sequence = conversation.messages.reduce((max, item) => Math.max(max, item.sequence || 0), 0)
      const messageFiles = resume || retryMessage ? retryFiles : await Promise.all(attachments.map(toMessageFile))
      const fileIds = retryIds ?? messageFiles.map(file => file.fileId).filter((id): id is string => Boolean(id))
      if (!resume && !rejectedByQueue) {
        conversation.messages.push({
          messageId: randomUuid(), sequence: ++sequence,
          role: 'user', content: requestContent, timestamp: new Date().toISOString(),
          files: messageFiles, fileIds,
        })
      }
      if (!resume) {
        conversation.updatedAt = new Date().toISOString()
        conversation.lastMessageAt = conversation.updatedAt
      }
      conversation.messages.push({
        messageId: randomUuid(), sequence: sequence + 1,
        role: 'assistant', content: '', timestamp: new Date().toISOString(),
      })
      const assistantMessage = conversation.messages[conversation.messages.length - 1]!
      streamedAssistant = assistantMessage
      conversation.messageCount = conversation.messages.length
      reducer = createTurnReducer(conversation, lastUserMessage(conversation.messages), assistantMessage,
        model, Boolean(resume), options.invalidateTasks)
      const events = resume
        ? api.resumeChat(conversationId, streamState.controller.signal)
        : api.streamChat(
            requestContent,
            requestedAgentId,
            model,
            sendConversationId,
            fileIds,
            sendConversationId,
            streamState.controller.signal,
            runtimeId,
          )
      for await (const event of events) {
        receivedEvent = true
        if (event.conversationId && event.conversationId !== conversationId) {
          const previousConversationId = conversationId
          const selectionMatches = options.selectedConversation.value === conversation
            || options.selectedConversation.value?.conversationId === previousConversationId
          // 服务端分配的会话 ID 已被另一个活跃流占用（重复打开同一持久会话）时，
          // 不做本地重映射，也不把这种冲突当网络失败处理（避免误标 Failed）。
          let remapConflict = false
          try {
            options.streams.remap(requestId, event.conversationId)
          } catch {
            remapConflict = true
          }
          if (remapConflict) {
            ElMessage.warning('该会话已在另一个窗口处理中，本窗口结果不再同步')
          } else {
            conversationId = event.conversationId
            conversation.conversationId = conversationId
            if (selectionMatches) rememberSelection(conversationId)
          }
        }
        reducer.apply(event)
        if (event.type === 'agent_selected') {
          // 仅当本流仍对应当前选中会话时才回填全局选择器，避免切换会话/新对话后被迟到的路由结果串台。
          const selectionMatches = options.selectedConversation.value === conversation
            || options.selectedConversation.value?.conversationId === conversationId
          if (isNewConversation && selectionMatches && options.selectedAgentId.value === AUTO_AGENT_ID && event.agentId) {
            completedAgentId = event.agentId
            conversation.agentId = event.agentId
            options.selectedAgentId.value = event.agentId
            const routed = options.agents.value.find(agent => agent.agentId === event.agentId)
            ElMessage.info(`已由意图识别路由到 Agent「${routed?.name || event.agentId}」`)
            showedEarlyRoutingNotice = true
          }
        } else if (event.type === 'done') {
          receivedDone = true
        } else if (event.type === 'error') {
          reducer?.flush()
          streamError = {
            title: event.error?.title,
            detail: event.error?.detail || 'Agent 执行失败',
            traceId: event.error?.traceId,
            code: event.error?.code,
          }
          throw new Error(streamError.detail)
        }
      }
      reducer?.flush()
      if (!receivedDone && (!resume || receivedEvent)) throw new Error('流连接在完成事件前意外结束')
      try {
        const persisted = await reconcile(conversationId, conversation, assistantMessage,
          receivedDone ? undefined : lastUserMessage(conversation.messages))
        if (streamState.controller.signal.aborted) throw streamState.controller.signal.reason
        if (resume && !receivedEvent && persisted.status === 'Running') throw new Error('当前会话没有可重连的执行，请重试')
        completedAgentId = persisted.agentId
        options.replaceConversation(persisted, conversationId)
      } catch (error) {
        if ((resume && !receivedDone) || streamState.controller.signal.aborted) throw error
        if (options.selectedConversation.value?.conversationId === conversationId) options.notifyError(error)
      }
      await options.refreshConversations(false)
      if (!showedEarlyRoutingNotice && isNewConversation && completedAgentId && completedAgentId !== requestedAgentId
        && options.selectedConversation.value?.conversationId === conversationId) {
        const routed = options.agents.value.find(agent => agent.agentId === completedAgentId)
        options.selectedAgentId.value = completedAgentId
        ElMessage.info(`已由意图识别路由到 Agent「${routed?.name || completedAgentId}」`)
      }
    } catch (error) {
      if (streamedAssistant) delete streamedAssistant.executionStatus
      reducer?.flush()
      const cancelReason = options.streams.getByRequest(requestId)?.cancelReason
      if (cancelReason && cancelReason !== 'network') {
        // Logout and refresh detach the subscriber, not the server execution.
        if (cancelReason === 'logout' || cancelReason === 'unload' || cancelReason === 'delete') return
        if (streamedAssistant) finishTurn(turnForMessage(conversation.turns ?? [], streamedAssistant), 'cancelled')
        conversation.status = 'Cancelled'
        conversation.updatedAt = new Date().toISOString()
        conversation.lastMessageAt = conversation.updatedAt
        try {
          await reloadPersistedConversation(conversationId, conversation)
        } catch {
          // The server may not have persisted a newly cancelled conversation yet.
        }
        await options.refreshConversations(false)
      } else {
        // 排队已满（HTTP 429）与排队超时不是执行故障：换成面向用户的提示，用提示条而不是错误弹出。
        const queueNotice = streamError ? queueNoticeFor(streamError.code) : httpQueueNotice(error)
        if (!streamError) options.streams.cancelRequest(requestId, 'network')
        // A network failure alone says nothing about execution. Reconcile before
        // exposing retry. Never offer another POST while the server is still live.
        // The POST may already be accepted when the connection dies before
        // the first frame. Explicit HTTP rejections and local file errors differ.
        const interrupted = !streamError && !queueNotice && !!streamedAssistant
          && (!!resume || receivedEvent || !(error instanceof ApiError && error.status > 0))
        if (priorMessages && !receivedEvent) conversation.messages = priorMessages
        if (!interrupted) conversation.status = 'Failed'
        const lastMessage = conversation.messages?.at(-1)
        if (!interrupted && lastMessage?.role === 'assistant') {
          lastMessage.error = {
            title: queueNotice?.title ?? streamError?.title ?? 'Agent 执行失败',
            detail: queueNotice?.detail ?? streamError?.detail ?? (error instanceof Error ? error.message : '执行失败'),
            traceId: streamError?.traceId,
            code: queueNotice?.code ?? streamError?.code,
          }
        }
        try {
          const recovered = await reloadPersistedConversation(conversationId, conversation,
            interrupted ? lastUserMessage(conversation.messages) : undefined)
          if (recovered === 'running' || (interrupted && (recovered === 'Completed' || recovered === 'Cancelled'))) return
        } catch {
          if (interrupted && !receivedDone) {
            conversation.status = 'Running'
            conversation.connectionUnverified = true
            return
          }
        }
        if (options.selectedConversation.value?.conversationId === conversationId) {
          if (queueNotice) ElMessage.warning(queueNotice.detail)
          else options.notifyError(error)
        }
      }
    } finally {
      if (streamedAssistant) delete streamedAssistant.executionStatus
      reducer?.dispose()
      options.streams.finish(requestId)
    }
  }

  function send(): Promise<void> {
    return runTurn()
  }

  function reconnect(conversation: ConversationRecord): Promise<void> {
    if (conversation.status !== 'Running' || options.streams.isStreaming(conversation.conversationId)) return Promise.resolve()
    return runTurn(conversation)
  }

  async function retry(): Promise<void> {
    const conversation = options.selectedConversation.value
    if (!conversation || !canRetry.value) return
    const input = lastUserMessage(conversation.messages)
    if (!input) return
    const last = conversation.messages?.at(-1)
    const stillCurrent = () => options.selectedConversation.value === conversation && canRetry.value
      && conversation.messages?.at(-1) === last
    try {
      const persisted = await api.getConversation(conversation.conversationId)
      if (!stillCurrent()) return
      const persistedInput = lastUserMessage(persisted.messages)
      // Another tab may have advanced the conversation while this tab still shows a failure.
      const superseded = persistedInput && (persistedInput.sequence > input.sequence
        || (persistedInput.sequence === input.sequence && !sameUserInput(persistedInput, input)))
      if (blocksRetry(persisted.turns?.at(-1)) || persisted.status === 'Interrupted' || persisted.status === 'Running'
        || superseded
        || (persisted.status === 'Completed' && persistedInput?.sequence === input.sequence)) {
        await attachPersistedApprovals(persisted, conversation.conversationId, conversation.approvals)
        if (!stillCurrent()) return
        options.replaceConversation(persisted, conversation.conversationId)
        await reconnect(persisted)
        return
      }
    } catch (error) {
      // A rejected first request has no persisted conversation to reload.
      if (!(error && typeof error === 'object' && 'status' in error && error.status === 404)) {
        if (stillCurrent()) options.notifyError(error)
        return
      }
    }
    if (stillCurrent()) await runTurn(undefined, input)
  }

  function sendBranchInput(input: ConversationMessage) {
    return runTurn(undefined, input)
  }

  return { message, reply, send, sendBranchInput, retry, canRetry, reconnect, stopStreaming, clearDraft }
}
