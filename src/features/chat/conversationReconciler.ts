import { sameUserInput } from '../../shared/presentation/conversation'
import type { ConversationMessage, ConversationRecord, ToolApprovalDto } from '../../shared/contracts/types'
import { mergeAssistantSnapshot } from './messagePresentation'
import type { api as chatApi } from './api'
import type { PendingFile } from '../../shared/presentation/pendingFile'
import type { MessageFile } from '../../shared/contracts/types'

export function lastUserMessage(messages: ConversationMessage[] = []): ConversationMessage | undefined {
  for (let index = messages.length - 1; index >= 0; index--) {
    if (messages[index]?.role === 'user') return messages[index]
  }
  return undefined
}

export interface ChatServices {
  api: typeof chatApi & {
    getConversation: (id: string) => Promise<ConversationRecord>
    listApprovals: (id: string) => Promise<ToolApprovalDto[]>
  }
  makeLocalConversation: (agentId: string, message: string) => ConversationRecord
  mergeOptimisticUserMessages: (persisted: ConversationMessage[], optimistic: ConversationMessage[]) => ConversationMessage[]
  toMessageFile: (file: PendingFile) => Promise<MessageFile>
  rememberSelection: (id: string) => void
}

function sortApprovals(list: ToolApprovalDto[]): ToolApprovalDto[] {
  return [...list].sort((a, b) => b.createdAt.localeCompare(a.createdAt))
}

/** 与后端持久化快照合并：远端为准，本地独有（如流里刚到达、尚未落库的请求）补齐。 */
function mergePersistedApprovals(persisted: ConversationRecord, local: ToolApprovalDto[] | undefined, remote: ToolApprovalDto[]): void {
  const merged = [...remote]
  for (const item of local || []) {
    if (!merged.some(entry => entry.approvalId === item.approvalId)) merged.push(item)
  }
  persisted.approvals = sortApprovals(merged)
}

export function createConversationReconciler({ api, mergeOptimisticUserMessages }: ChatServices) {
  /** 刷新会话详情后顺带拉取 approvals 列表合并：后端已持久化，刷新页面后仍能看到待批准项。 */
  async function attachPersistedApprovals(persisted: ConversationRecord, conversationId: string, local: ToolApprovalDto[] | undefined): Promise<void> {
    try {
      mergePersistedApprovals(persisted, local, await api.listApprovals(conversationId))
    } catch {
      // 审批列表拉取失败不阻塞会话回填：保留流内已维护的内存状态。
      persisted.approvals = local
    }
  }

  async function reconcile(id: string, current: ConversationRecord, snapshot?: ConversationMessage, expectedInput?: ConversationMessage) {
    const persisted = await api.getConversation(id)
    // Verify the raw terminal snapshot before adding optimistic rows. An older
    // Completed record must not make a truncated answer look final.
    if (expectedInput && persisted.status !== 'Running') {
      const input = lastUserMessage(persisted.messages)
      const turn = expectedInput.metadata?.extensions?.turnId
      const remoteTurn = input?.metadata?.extensions?.turnId
      const matches = turn && remoteTurn ? turn === remoteTurn : input && (input.messageId === expectedInput.messageId
        || (input.sequence === expectedInput.sequence && sameUserInput(input, expectedInput)))
      if (!matches) throw new Error('本轮执行结果尚未同步')
    }
    await attachPersistedApprovals(persisted, id, current.approvals)
    // A live snapshot may be partial. Never merge a local failure into a still running turn.
    if (snapshot && persisted.status !== 'Running') {
      persisted.messages = mergeAssistantSnapshot(
        mergeOptimisticUserMessages(persisted.messages || [], current.messages || []), snapshot,
      )
    }
    return persisted
  }
  return { reconcile, attachPersistedApprovals }
}
