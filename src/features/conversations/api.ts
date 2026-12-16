import { ApiError, jsonInit, getTenantId, request } from '../../shared/api/http'
import { randomUuid } from '../../shared/browserCrypto'
import type { BranchSource, ConversationRecordDto, MessageFileMetadata, ToolApprovalDto } from '../../shared/contracts/wire'
import type { ConversationMessage, ConversationRecord, MessageFile } from '../../shared/presentation/conversation'

/** 本地会话标题的最大字符数。 */
const LOCAL_TITLE_MAX_LENGTH = 40

function normalizeConversation(record: ConversationRecordDto): ConversationRecord {
  return {
    ...record,
    status: typeof record.status === 'number'
      ? (['Running', 'Completed', 'Failed', 'Cancelled', 'Interrupted'] as const)[record.status] ?? record.status
      : record.status,
    // 附件清单与思考链已由后端以强类型 metadata 下发，这里仅做顶层 UI 投影。
    messages: record.messages?.map(message => {
      const { files, reasoning } = message.metadata ?? {}
      if (!files?.length && !reasoning) return message
      return {
        ...message,
        ...(files?.length ? { files: files.map(toMessageFile) } : {}),
        ...(reasoning ? { reasoning } : {}),
      }
    }),
  }
}

export function toMessageFile(file: MessageFileMetadata): MessageFile {
  return {
    fileId: file.fileId,
    fileName: file.fileName,
    mediaType: file.mediaType,
    length: file.length,
    ...(file.objectKey ? { objectKey: file.objectKey } : {}),
  }
}

export interface ConversationChange {
  title?: string
  pinned?: boolean
  archived?: boolean
  favorite?: boolean
  delete?: boolean
}
const directoryPath = '/api/v1/agent/conversation-directory'
type Page = { items: ConversationRecordDto[]; nextCursor?: string | null }

export const api = {
  async directory(keyword: string, filter: string, cursor?: string) {
    const params = new URLSearchParams({ keyword, archived: String(filter === 'archived'), favorite: String(filter === 'favorite') })
    if (cursor) params.set('cursor', cursor)
    try {
      const page = await request<Page>(directoryPath + '?' + params)
      return { items: page.items.map(normalizeConversation), next: page.nextCursor, legacy: false }
    } catch (error) {
      if (!(error instanceof ApiError && error.status === 404)) throw error
      // Rolling upgrades retain the old list and single delete until the directory route is deployed.
      return { items: await api.listConversations(), next: null, legacy: true }
    }
  },

  changeConversations(conversationIds: string[], change: ConversationChange) {
    return request<{ conversationId: string; error?: string }[]>(
      directoryPath, jsonInit('POST', { conversationIds, ...change }),
    )
  },


  listConversations(): Promise<ConversationRecord[]> {
    return request<ConversationRecordDto[]>('/api/v1/agent/conversations?skip=0&take=1000').then(records => records.map(normalizeConversation))
  },

  getConversation(id: string): Promise<ConversationRecord> {
    return request<ConversationRecordDto>(`/api/v1/agent/conversations/${encodeURIComponent(id)}`).then(normalizeConversation)
  },

  async createBranch(source: BranchSource, requestId: string) {
    const { conversationId, messageId, operation } = source
    try {
      return await request<{ conversationId: string; source: BranchSource; created: boolean; fileIds?: string[] }>(
        `/api/v1/agent/conversations/${encodeURIComponent(conversationId)}/branches`,
        jsonInit('POST', { messageId, operation, requestId }),
      )
    } catch (error) {
      if (error instanceof ApiError && error.status === 404) throw new Error('原会话不可访问，或当前服务尚不支持创建分支。')
      throw error
    }
  },

  deleteConversation(id: string): Promise<void> {
    return request<void>(`/api/v1/agent/conversations/${encodeURIComponent(id)}`, { method: 'DELETE' })
  },

  listApprovals(conversationId: string): Promise<ToolApprovalDto[]> {
    return request<ToolApprovalDto[]>(`/api/v1/agent/conversations/${encodeURIComponent(conversationId)}/approvals`)
  },

  // 后端幂等：已终态的审批直接返回既有记录（applied=false），不会二次执行。
  approveApproval(conversationId: string, approvalId: string): Promise<ToolApprovalDto> {
    return request<ToolApprovalDto>(`/api/v1/agent/conversations/${encodeURIComponent(conversationId)}/approvals/${encodeURIComponent(approvalId)}/approve`, { method: 'POST' })
  },

  denyApproval(conversationId: string, approvalId: string): Promise<ToolApprovalDto> {
    return request<ToolApprovalDto>(`/api/v1/agent/conversations/${encodeURIComponent(conversationId)}/approvals/${encodeURIComponent(approvalId)}/deny`, { method: 'POST' })
  },
}

export function makeLocalConversation(agentId: string, message: string): ConversationRecord {
  const now = new Date().toISOString()
  const userMessage: ConversationMessage = {
    messageId: randomUuid(),
    sequence: 1,
    role: 'user',
    content: message,
    timestamp: now,
  }
  return {
    conversationId: randomUuid(),
    tenantId: getTenantId(),
    userId: 'local',
    agentId,
    type: 0,
    status: 'Running',
    version: 1,
    isDeletedByUser: false,
    createdAt: now,
    updatedAt: now,
    lastMessageAt: now,
    messageCount: 1,
    title: message.slice(0, LOCAL_TITLE_MAX_LENGTH),
    messages: [userMessage],
  }
}
