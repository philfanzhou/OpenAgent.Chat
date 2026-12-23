import type { AgentSummary, ModelChoice } from './contracts/types'

/**
 * Agent 的默认模型连接：只有它仍在当前用户可选的模型列表里才返回其 Id。
 * 默认模型被删除或对该用户不可见时返回 undefined，调用方保留独立于 Agent 的选择。
 */
export function resolveAgentDefaultModel(
  agent: Pick<AgentSummary, 'defaultLlmProfileId'> | null | undefined,
  models: readonly Pick<ModelChoice, 'id'>[],
): string | undefined {
  const id = agent?.defaultLlmProfileId
  if (!id) return undefined
  return models.some(model => model.id === id) ? id : undefined
}
