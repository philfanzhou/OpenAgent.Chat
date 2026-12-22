import { shallowReactive } from 'vue'
import type { useConversationState } from '../features/conversations/useConversationState'
import { api as conversationsApi } from '../features/conversations/api'
import type { useConversationStreams } from '../features/chat/useConversationStreams'
import type { ChatTask } from '../features/chat/tasks'
import type { ToolApprovalDto } from '../shared/contracts/types'

// Task center, chat cards and the sidebar share one invalidation signal.
// Never replace a streaming record, because its reducer still owns the object.
export function useExecutionActions(
  { conversations, selectedConversation, replaceConversation }: ReturnType<typeof useConversationState>,
  streams: ReturnType<typeof useConversationStreams>,
  invalidateTasks: () => void,
  notifyError: (error: unknown) => void,
) {
  const requests = new WeakMap<object, symbol>()
  async function syncTask(task: ChatTask) {
    invalidateTasks()
    const current = conversations.value.find(item => item.conversationId === task.conversationId)
    if (!current) return
    const token = Symbol()
    requests.set(current, token)
    const valid = () => requests.get(current) === token && conversations.value.includes(current)
    try {
      const approvals = await conversationsApi.listApprovals(task.conversationId)
      if (!valid()) return
      current.approvals = approvals
      if (current.connectionUnverified || streams.isStreaming(task.conversationId)) return
      const record = await conversationsApi.getConversation(task.conversationId)
      if (!valid() || streams.isStreaming(task.conversationId)) return
      replaceConversation({ ...record, approvals })
    } catch (error) {
      if (valid()) notifyError(error)
    }
  }

  const deciding = shallowReactive(new Map<string, 'approve' | 'deny'>())
  async function decideApproval(approval: ToolApprovalDto, decision: 'approve' | 'deny') {
    const conversation = selectedConversation.value
    if (!conversation || approval.state !== 0 || deciding.has(approval.approvalId)) return
    deciding.set(approval.approvalId, decision)
    try {
      const updated = await conversationsApi.decideApproval(conversation.conversationId, approval.approvalId, decision)
      const current = conversations.value.find(item => item.conversationId === conversation.conversationId) ?? conversation
      requests.delete(current)
      const index = current.approvals?.findIndex(item => item.approvalId === updated.approvalId) ?? -1
      if (index >= 0 && current.approvals) current.approvals[index] = updated
      invalidateTasks()
    } catch (error) {
      notifyError(error)
    } finally {
      deciding.delete(approval.approvalId)
    }
  }

  return { syncTask, decideApproval, deciding }
}
