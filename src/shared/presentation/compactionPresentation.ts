import type { ContextSummary } from '../contracts/types'

export interface CompactionDisplay {
  strategy: string
  trigger: string
  status: string
  tagType: 'success' | 'warning' | 'danger'
  detail: string
  recovered: boolean
}

export interface CompactionTokenDisplay {
  before: number | null
  after: number | null
  retainedPercent: string
}

export function buildCompactionTokenDisplay(summary: ContextSummary): CompactionTokenDisplay {
  if (summary.isRuntimeEvent) {
    const before = observed(summary.windowBefore)
    const after = summary.status === 'Succeeded' ? observed(summary.windowAfter) : null
    const comparable = summary.modelId && summary.windowBefore?.size && summary.windowBefore.size > 0
      && summary.windowBefore.size === summary.windowAfter?.size
      && summary.windowBefore.source === summary.windowAfter?.source
    return {
      before,
      after,
      retainedPercent: comparable && before && after != null ? `${Math.round(100 * after / before)}%` : '—',
    }
  }
  const before = summary.originalTokenCount > 0 ? summary.originalTokenCount : null
  const after = Math.max(summary.tokenCount || 0, 0)
  return {
    before,
    after,
    retainedPercent: before != null ? `${Math.round((after / before) * 100)}%` : '—',
  }
}

function resolveStrategyLabel(strategy: string): string {
  if (strategy === 'runtime') return '运行时压缩'
  if (strategy === 'summarization') return '摘要'
  return strategy
}

function resolveTriggerLabel(trigger: string): string {
  if (trigger === 'Manual') return '手动'
  if (trigger === 'Runtime') return '运行时'
  return '自动'
}

function resolveStatusLabel(status: string): string {
  if (status === 'Succeeded') return '已完成'
  if (status === 'Skipped') return '未执行'
  if (status === 'InProgress') return '压缩中'
  if (status === 'Cancelled') return '已取消'
  if (status === 'Interrupted') return '已中断'
  if (status === 'Failed') return '失败'
  return '状态未知'
}

function resolveStatusTagType(status: string): CompactionDisplay['tagType'] {
  if (status === 'Succeeded') return 'success'
  if (status === 'Failed') return 'danger'
  return 'warning'
}

export function buildCompactionDisplay(summary: ContextSummary): CompactionDisplay {
  return {
    strategy: resolveStrategyLabel(summary.strategy),
    trigger: resolveTriggerLabel(summary.trigger),
    status: resolveStatusLabel(summary.status),
    tagType: resolveStatusTagType(summary.status),
    detail: summary.error || summary.summary || summary.result || (summary.isRuntimeEvent ? '运行时未提供可展示的压缩摘要' : '暂无压缩结果'),
    recovered: summary.originalHistoryRestored,
  }
}

export function observed(snapshot: ContextSummary['windowBefore']): number | null {
  return snapshot?.source && Number.isSafeInteger(snapshot.used) && snapshot.used >= 0 ? snapshot.used : null
}
