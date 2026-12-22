import { decideApproval, getApproval } from '../../shared/api/approvals'
import { ApiError, request } from '../../shared/api/http'
import type { ConversationRecordDto } from '../../shared/contracts/wire'

export const states = ['queued', 'running', 'waiting_approval', 'completed', 'failed', 'cancelled', 'interrupted'] as const
export interface ChatTask {
  turnId: string
  conversationId: string
  traceId?: string
  title: string
  agentId?: string
  state: typeof states[number]
  startedAt: string
  endedAt?: string
  canStop: boolean
  stopRequested?: boolean
  approvalId?: string
}
export function isActiveTask(state: string) {
  return state === 'running' || state === 'queued' || state === 'waiting_approval'
}

export function needsFinalDetail(previous?: ChatTask, current?: ChatTask) {
  return !!previous && !!current && previous.turnId === current.turnId
    && isActiveTask(previous.state) && !isActiveTask(current.state)
}

interface ChatTaskPage { items: ChatTask[]; nextCursor?: number; pendingCount: number }
interface Approval { approvalId: string; toolName: string; previewJson: string; state: string | number }
const root = '/api/v1/agent'

export async function taskPage(state: string, conversation: string, before: number | undefined, signal: AbortSignal, take = 25, background = false) {
  const params = new URLSearchParams({ take: String(take) })
  if (state) params.set('state', state)
  if (conversation) params.set('conversationId', conversation)
  if (before != null) params.set('before', String(before))
  try {
    const page = await request<ChatTaskPage>(root + '/tasks?' + params, { headers: background ? { 'X-OpenAgent-Background': '1' } : undefined, signal: AbortSignal.any([signal, AbortSignal.timeout(15000)]) })
    if (!Array.isArray(page?.items)) throw new Error('任务列表响应无效，请刷新后重试。')
    return page
  } catch (error) {
    if (error instanceof ApiError && error.status === 404) {
      throw new ApiError('当前服务未提供任务列表，可返回对话查看消息。', error.status, error.code)
    }
    throw error
  }
}

export function stopTask(task: ChatTask) {
  const params = new URLSearchParams({ conversationId: task.conversationId })
  return request<{ status: string }>(root + '/tasks/' + encodeURIComponent(task.turnId) + '/stop?' + params, { method: 'POST' })
}

export function taskApproval(task: ChatTask, decision?: 'approve' | 'deny'): Promise<Approval> {
  if (!task.approvalId) throw new Error('审批记录不存在')
  return decision
    ? decideApproval(task.conversationId, task.approvalId, decision)
    : getApproval(task.conversationId, task.approvalId)
}

export function taskOrigin(task: ChatTask, detail: ConversationRecordDto) {
  if (detail.conversationId !== task.conversationId) return
  const input = detail.messages?.filter(message => message.role === 'user') ?? []
  // A trace can be reused; PC09 tasks always have a durable, exact TurnId.
  const exact = input.filter(message => message.metadata?.extensions?.turnId === task.turnId)
  if (exact.length === 1) return exact[0]
}

export function duration(task: ChatTask, now: number) {
  if (task.state === 'interrupted' || (!task.endedAt && !task.canStop && !task.stopRequested)) return '—'
  const elapsed = (task.endedAt ? Date.parse(task.endedAt) : now) - Date.parse(task.startedAt)
  if (!Number.isFinite(elapsed) || elapsed < 0) return '—'
  const seconds = Math.floor(elapsed / 1000)
  return seconds < 60 ? seconds + ' 秒' : Math.floor(seconds / 60) + ' 分 ' + seconds % 60 + ' 秒'
}
