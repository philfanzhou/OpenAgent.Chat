import type { ConversationRecord, LlmProviderProfile } from '../../shared/contracts/types'

/**
 * 从会话最后一条带模型标识的助手消息反推该会话使用的模型配置：
 * 切回历史会话时，顶部模型选择栏应恢复为该会话之前实际使用的模型，
 * 而不是停留在全局默认选择（用户反馈：切走再切回后模型栏回落到 GLM5.2）。
 *
 * 匹配规则：按 profile.modelId 与消息 modelId 忽略大小写精确匹配；
 * 无助手消息、消息缺 modelId 或无可匹配配置时返回 undefined（保持当前选择不变）。
 */
export function resolveConversationModelProfile(
  conversation: Pick<ConversationRecord, 'messages'> | undefined,
  profiles: readonly LlmProviderProfile[],
): string | undefined {
  const lastModelId = (conversation?.messages ?? [])
    .filter(message => message.role === 'assistant' && !!message.modelId)
    .at(-1)?.modelId
  if (!lastModelId) return undefined
  const needle = lastModelId.toLowerCase()
  return profiles.find(profile => profile.modelId.toLowerCase() === needle)?.id
}
