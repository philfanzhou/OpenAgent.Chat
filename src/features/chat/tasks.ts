import { request } from '../../shared/api/http'
import type { ConversationRecordDto } from '../../shared/contracts/wire'

export const states = ['queued', 'running', 'waiting_approval', 'completed', 'failed', 'cancelled', 'interrupted'] as const
export interface ChatTask {
  turnId: string
  conversationId: string
  instanceId: string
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
interface ChatTaskPage { items: ChatTask[]; nextCursor?: number; pendingCount: number }
interface Approval { approvalId: string; toolName: string; previewJson: string; state: string | number }
const root = '/api/v1/agent'

export function taskPage(state: string, conversation: string, before: number | undefined, signal: AbortSignal, take = 25) {
  const params = new URLSearchParams({ take: String(take) })
  if (state) params.set('state', state)
  if (conversation) params.set('conversationId', conversation)
  if (before != null) params.set('before', String(before))
  return request<ChatTaskPage>(root + '/tasks?' + params, { signal: AbortSignal.any([signal, AbortSignal.timeout(15000)]) })
}

export function stopTask(task: ChatTask) {
  const params = new URLSearchParams({ conversationId: task.conversationId, instanceId: task.instanceId })
  return request<{ status: string }>(root + '/tasks/' + encodeURIComponent(task.turnId) + '/stop?' + params, { method: 'POST' })
}

export function taskApproval(task: ChatTask, decision?: 'approve' | 'deny') {
  if (!task.approvalId) throw new Error('审批记录不存在')
  const path = root + '/conversations/' + encodeURIComponent(task.conversationId) + '/approvals/' + encodeURIComponent(task.approvalId)
  return request<Approval>(decision ? path + '/' + decision : path, { method: decision ? 'POST' : 'GET' })
}

export function taskOrigin(task: ChatTask, detail: ConversationRecordDto) {
  if (detail.conversationId !== task.conversationId) return
  const input = detail.messages?.filter(message => message.role === 'user') ?? []
  const exact = input.find(message => message.metadata?.extensions?.turnId === task.turnId)
  if (exact) return exact
  const legacy = input.filter(message => !message.metadata?.extensions?.turnId && task.traceId && task.traceId === message.traceId)
  if (legacy.length === 1 && detail.turns?.filter(turn => turn.traceId === task.traceId).length === 1) return legacy[0]
}

export function duration(task: ChatTask, now: number) {
  if (!task.endedAt && !task.canStop && !task.stopRequested) return '—'
  const elapsed = (task.endedAt ? Date.parse(task.endedAt) : now) - Date.parse(task.startedAt)
  if (!Number.isFinite(elapsed) || elapsed < 0) return '—'
  const seconds = Math.floor(elapsed / 1000)
  return seconds < 60 ? seconds + ' 秒' : Math.floor(seconds / 60) + ' 分 ' + seconds % 60 + ' 秒'
}
