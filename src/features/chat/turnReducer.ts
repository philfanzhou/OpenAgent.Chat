import type { ConversationMessage, ConversationRecord, StreamEvent, ToolApprovalDto } from '../../shared/contracts/types'
import { observeTurn } from './turns'
import { appendStreamingReasoning, appendStreamingTool, parsePlanSnapshot } from './messagePresentation'
import { PLACEHOLDER_TOOL_NAME } from '../../shared/toolPlaceholder'
import { createStreamingAssistantContentState, enqueueAssistantContent, markAssistantPhaseBoundary } from '../../shared/streaming/streamingAssistantContent'
import { createTypewriterQueue } from '../../shared/streaming/typewriterQueue'

/** approval_resolved 事件的状态名 → ToolApprovalDto 数字枚举。 */
const approvalStateNumbers: Record<string, ToolApprovalDto['state']> = {
  Approved: 1, Denied: 2, Timeout: 3, Cancelled: 4,
}

function upsertApproval(conversation: ConversationRecord, approval: ToolApprovalDto): void {
  const approvals = conversation.approvals ||= []
  const index = approvals.findIndex(item => item.approvalId === approval.approvalId)
  if (index >= 0) {
    if (approvals[index]!.state !== 0 && approval.state === 0) return
    approvals[index] = { ...approvals[index]!, ...approval }
  }
  else approvals.unshift(approval)
}

// One reducer per subscription. Only the controller owns transport and navigation.
export function createTurnReducer(conversation: ConversationRecord, userInput: ConversationMessage | undefined,
  assistantMessage: ConversationMessage, model: string, resume: boolean, invalidateTasks?: () => void) {
  const assistantContentState = createStreamingAssistantContentState()
  let reasoning = ''
  let lastFlush = 0
  const contentQueue = createTypewriterQueue(content => {
    assistantMessage.content += content
  }, { intervalMs: 48 })

  function flush() {
    contentQueue.flush()
    assistantMessage.reasoning = reasoning || undefined
    lastFlush = performance.now()
  }

  function apply(event: StreamEvent) {
    const conversationId = conversation.conversationId
    observeTurn(conversation, userInput, assistantMessage, event)
    if (event.type === 'execution_status') {
      if (event.status === 'queued' || event.status === 'started') assistantMessage.executionStatus = event.status
    } else if (event.type === 'content') {
      enqueueAssistantContent(assistantContentState, content => contentQueue.enqueue(content), event.content || '')
    } else if (event.type === 'reasoning') {
      const reasoningContent = event.content || ''
      reasoning += reasoningContent
      appendStreamingReasoning(assistantMessage, reasoningContent)
      if (performance.now() - lastFlush > 100) {
        assistantMessage.reasoning = reasoning
        lastFlush = performance.now()
      }
    } else if (event.type === 'tool_call') {
      markAssistantPhaseBoundary(assistantContentState)
      appendStreamingTool(assistantMessage, {
        name: event.toolName || PLACEHOLDER_TOOL_NAME,
        callId: event.toolCallId,
        arguments: event.toolArguments,
      })
    } else if (event.type === 'tool_result') {
      // 工具结果随流即时回填到对应调用行，无需等整轮结束重载历史。
      const tool = assistantMessage.toolActivities?.find(item => item.callId === event.toolCallId)
      appendStreamingTool(assistantMessage, {
        // 并非所有提供方都会先下发调用事件；结果事件自带的工具名兜底，
        // 避免调用行退化成占位的“工具”。调用行已带占位名时同样让位给真实名。
        name: (tool?.name && tool.name !== PLACEHOLDER_TOOL_NAME ? tool.name : undefined)
          || event.toolName
          || tool?.name
          || PLACEHOLDER_TOOL_NAME,
        callId: event.toolCallId,
        result: event.content ?? '',
      })
    } else if (event.type === 'plan_updated') {
      // 每次事件携带完整计划快照，直接整体替换即可就位更新。
      const snapshot = parsePlanSnapshot(event.content)
      if (snapshot) assistantMessage.plan = snapshot
    } else if (event.type === 'approval_requested') {
      // 工具审批请求：落为 Pending 记录，等待用户在审批卡片上批准/拒绝。
      upsertApproval(conversation, {
        approvalId: event.approvalId || event.toolCallId || '',
        conversationId,
        tenantId: conversation.tenantId,
        userId: conversation.userId,
        toolName: event.toolName || '工具',
        callId: event.toolCallId || '',
        previewJson: event.content || '',
        state: 0,
        execution: 0,
        createdAt: new Date().toISOString(),
        expiresAt: event.expiresAt ?? null,
      })
    } else if (event.type === 'approval_resolved' && event.approvalId) {
      const resolved = conversation.approvals?.find(item => item.approvalId === event.approvalId
        || (event.toolCallId ? item.callId === event.toolCallId : false))
      const state = approvalStateNumbers[event.approvalState ?? '']
      if (resolved && state != null) {
        upsertApproval(conversation, { ...resolved, state, decidedAt: new Date().toISOString() })
      }
    } else if (event.type === 'compaction' && event.compaction) {
      const summaries = conversation.contextSummaries ||= []
      const index = summaries.findIndex(item => item.compressionId === event.compaction!.compressionId)
      if (index >= 0) summaries[index] = event.compaction
      else summaries.push(event.compaction)
    } else if (event.type === 'runtime' && event.runtime) {
      const runtime = event.runtime
      assistantMessage.metadata = {
        ...assistantMessage.metadata,
        extensions: {
          ...assistantMessage.metadata?.extensions,
          runtimeProvider: runtime.provider,
          runtimeProfileId: runtime.profileId || '',
          runtimeProfileName: runtime.profileName || '',
          runtimeAgentName: runtime.agentName || '',
          runtimeAgentVersion: runtime.agentVersion || '',
        },
      }
    } else if (event.type === 'done') {
      delete assistantMessage.executionStatus
      flush()
      // 后端流式失败帧携带 status:"error"，映射为持久化的 Failed 状态，
      // 不能把非法字面量直接写进会话状态。
      const doneStatus = event.status === 'error' ? 'Failed' : (event.status || 'Completed')
      conversation.status = doneStatus as ConversationRecord['status']
      assistantMessage.traceId = event.traceId || assistantMessage.traceId
      assistantMessage.tokenUsage = event.usage ?? undefined
      assistantMessage.metadata = {
        ...assistantMessage.metadata,
        contextWindow: event.contextWindow,
        ...(!resume && { llmProfileId: model }),
      }
      assistantMessage.modelId = event.modelId ?? undefined
    }
    if (['approval_requested', 'approval_resolved', 'done', 'error'].includes(event.type)) invalidateTasks?.()
  }

  return { apply, flush, dispose: () => contentQueue.clear() }
}
