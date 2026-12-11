import type { RagConfig } from './contracts/types'

/** 空的 RAG 配置：未启用，且没有绑定任何实例。 */
export function createEmptyRagConfig(): RagConfig {
  return { enabled: false, enabledRagInstanceIds: [], instances: [] }
}
