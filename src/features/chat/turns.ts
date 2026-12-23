import type { ExecutionTurn, TurnStep } from '../../shared/contracts/turns'
import type { ConversationMessageDto, ConversationRecordDto, StreamEvent } from '../../shared/contracts/wire'

const labels: Record<string, string> = {
  queued: '排队中', running: '执行中', waiting_approval: '待审批', waiting: '待审批',
  completed: '已完成', interrupted: '已中断', failed: '执行失败', error: '失败',
  cancelled: '已取消', timeout: '已超时', denied: '已拒绝', approved: '已批准',
  pending: '待处理', in_progress: '进行中', unknown: '结果待确认',
}

export function stateLabel(state: string): string {
  return labels[state] || '状态未知'
}

export function errorLabel(code?: string | null): string | undefined {
  if (!code) return
  if (code === 'RuntimeMemoryLimitExceeded') return '内存占用超过限制，执行已停止'
  if (code === 'RuntimeCpuTimeLimitExceeded') return '处理器时间超过限制，执行已停止'
  if (code === 'RuntimeQueueTimeout') return '排队等待超时'
  if (code.endsWith('Timeout')) return '执行超时'
  return '执行失败 · ' + code
}

export function turnForMessage(turns: ExecutionTurn[], message: ConversationMessageDto) {
  const id = message.metadata?.extensions?.turnId
  if (id) return turns.find(turn => turn.id === id)
  const matching = message.traceId && turns.filter(turn => turn.traceId === message.traceId)
  return matching && matching.length === 1 ? matching[0] : undefined
}

export function hasToolResult(state: string) {
  return state === 'completed' || state === 'error'
}

export function pendingResult(turn?: ExecutionTurn) {
  return turn?.operations?.some(op => !hasToolResult(op.state))
    || turn?.steps?.some(step => step.state === 'unknown' || (!isLive(turn) && ['running', 'waiting'].includes(step.state)))
}

export function blocksRetry(turn?: ExecutionTurn) {
  return turn && (turn.state === 'interrupted' || pendingResult(turn)
    || turn.steps?.some(step => step.state === 'running' || step.state === 'waiting'))
}

export function isLive(turn: ExecutionTurn) {
  return ['queued', 'running', 'waiting_approval'].includes(turn.state)
}

function mergeStep(turn: ExecutionTurn, next: TurnStep) {
  const steps = turn.steps ||= []
  const index = steps.findIndex(item => item.kind === next.kind && item.id === next.id)
  if (index < 0) steps.push(next)
  else if (['running', 'waiting', 'snapshot'].includes(steps[index]!.state)) steps[index] = next
  steps.sort((a, b) => a.sequence - b.sequence)
  turn.state = steps.some(item => item.state === 'waiting') ? 'waiting_approval' : 'running'
}

export function observeTurn(conversation: ConversationRecordDto, user: ConversationMessageDto | undefined,
  assistant: ConversationMessageDto, event: StreamEvent) {
  const id = event.turnId || assistant.metadata?.extensions?.turnId
  if (!id || !(event.step || ['conversation', 'execution_status', 'done', 'error'].includes(event.type))) return
  const turns = conversation.turns ||= []
  let turn = turns.find(item => item.id === id)
  if (!turn) {
    turns.push({ id, state: 'running', input: user?.content, traceId: event.traceId })
    turn = turns.at(-1)!
  }
  for (const message of [user, assistant]) {
    if (!message) continue
    message.metadata ||= {}
    message.metadata.extensions ||= {}
    message.metadata.extensions.turnId = id
    message.traceId ||= event.traceId
  }
  if (!isLive(turn)) return
  if (event.step) mergeStep(turn, event.step)
  if (event.type === 'execution_status') {
    if (!turn.steps?.length) turn.state = event.status === 'queued' ? 'queued' : 'running'
    turn.queueMilliseconds = event.queueMilliseconds ?? turn.queueMilliseconds
  }
  if (event.type === 'done') finishTurn(turn, event.status === 'error' ? 'failed' : event.status?.toLowerCase() || 'completed')
  if (event.type === 'error') {
    finishTurn(turn, 'failed')
    turn.errorCode = event.error?.code
  }
}

export function finishTurn(turn: ExecutionTurn | undefined, state: string) {
  if (!turn || !isLive(turn)) return
  turn.state = state
  for (const step of turn.steps ?? []) {
    if (step.state === 'running' || step.state === 'waiting') step.state = 'unknown'
  }
}
