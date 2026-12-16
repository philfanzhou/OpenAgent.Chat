import type { ConversationMessage, TokenUsage } from '../contracts/types'

export interface ConversationUsageSummary {
  available: boolean
  responseCount: number
  unavailableCount: number
  estimatedOutput: number
  usage?: TokenUsage
}

export function formatTokenUsage(usage?: TokenUsage | null): string {
  if (!usage) return '暂不可用'
  const parts: string[] = []
  if (usage.promptTokens > 0) parts.push(`输入 ${formatTokenCount(usage.promptTokens)}`)
  if (usage.completionTokens > 0) parts.push(`输出 ${formatTokenCount(usage.completionTokens)}`)
  if (usage.totalTokens > 0 || !parts.length) parts.push(`总计 ${formatTokenCount(usage.totalTokens)}`)
  return parts.join(' · ')
}

export function formatContextUsage(messages: ConversationMessage[]): string | undefined {
  const latest = [...messages].reverse().find(isAssistantResponse)
  const window = latest?.metadata?.contextWindow
  if (!window?.source || !(window.size > 0 && window.used >= 0)) return undefined
  return `${formatTokenCount(window.used)} / ${formatTokenCount(window.size)} (${(100 * window.used / window.size).toFixed(1)}%)`
}

// Older ACP records overloaded prompt and total with window occupancy. Without a
// breakdown those values are ambiguous and must never inflate conversation totals.
export function reportedUsage(message: ConversationMessage): TokenUsage | undefined {
  const usage = message.tokenUsage
  if (!usage || (usage.completionTokens === 0 && usage.totalTokens === usage.promptTokens
    && usage.cachedInputTokens == null && usage.reasoningTokens == null)) return undefined
  return usage
}

export function formatTokenBreakdown(usage?: TokenUsage | null): string | undefined {
  if (!usage) return undefined
  const details: string[] = []
  if (usage.cachedInputTokens != null) details.push(`缓存输入 ${formatTokenCount(usage.cachedInputTokens)}`)
  if (usage.reasoningTokens != null) details.push(`思考 ${formatTokenCount(usage.reasoningTokens)}`)
  return details.length ? details.join(' · ') : undefined
}

const CJK_CHARACTER = /[぀-ヿ㐀-䶿一-鿿가-힯豈-﫿]/

/** CJK 字符的平均 token 数 (0.75)。 */
const CJK_TOKENS_PER_CHAR = 0.75
/** 非 CJK 字符每个 token 覆盖的字符数 (4)。 */
const OTHER_CHARS_PER_TOKEN = 4

/**
 * 粗略 token 估算：CJK ≈0.75 token/字符（约 1.3 字符/token），
 * 其他脚本 ≈0.25 token/字符（约 4 字符/token）。仅用于 Provider 未上报时的兜底展示。
 */
export function estimateTokens(text: string): number {
  let cjk = 0
  let total = 0
  for (const character of text) {
    total += 1
    if (CJK_CHARACTER.test(character)) cjk += 1
  }
  return Math.ceil(cjk * CJK_TOKENS_PER_CHAR + (total - cjk) / OTHER_CHARS_PER_TOKEN)
}

export function summarizeConversationUsage(messages: ConversationMessage[]): ConversationUsageSummary {
  const responses = messages.filter(isAssistantResponse)
  const uniqueResponses = Array.from(new Map(responses.map(message => [message.traceId || message.messageId, message])).values())
  const actual: TokenUsage[] = []
  let estimatedOutput = 0
  for (const message of uniqueResponses) {
    const usage = reportedUsage(message)
    if (usage) actual.push(usage)
    else estimatedOutput += estimateTokens(message.content)
  }
  const usage = actual.reduce<TokenUsage>((total, item) => ({
    promptTokens: total.promptTokens + item.promptTokens,
    completionTokens: total.completionTokens + item.completionTokens,
    totalTokens: total.totalTokens + item.totalTokens,
  }), { promptTokens: 0, completionTokens: 0, totalTokens: 0 })
  usage.cachedInputTokens = sumOptional(actual.map(item => item.cachedInputTokens))
  usage.reasoningTokens = sumOptional(actual.map(item => item.reasoningTokens))
  return {
    available: actual.length > 0,
    responseCount: uniqueResponses.length,
    unavailableCount: uniqueResponses.length - actual.length,
    estimatedOutput,
    usage: actual.length ? usage : undefined,
  }
}

function isAssistantResponse(message: ConversationMessage): boolean {
  return message.role === 'assistant' && !message.toolName
}

function sumOptional(counts: Array<number | null | undefined>): number | undefined {
  // 空数组（尚无任何真实上报）应视为不可用而非 0。
  if (!counts.length || counts.some(count => count == null)) return undefined
  return counts.reduce<number>((total, count) => total + count!, 0)
}

export function formatTokenCount(count: number): string {
  return count.toLocaleString('zh-CN')
}

export function formatCacheHitRate(
  cachedInputTokens?: number | null,
  promptTokens?: number | null,
): string | undefined {
  if (cachedInputTokens == null || !promptTokens) return undefined
  if (cachedInputTokens < 0 || cachedInputTokens > promptTokens) return undefined
  const rate = (cachedInputTokens / promptTokens) * 100
  return `${rate.toFixed(1)}%`
}
