import { jsonInit, request } from '../../shared/api/http'
import type { AgentRagInstance, RagInstanceConfig, RagTestResult } from '../../shared/contracts/types'

function ragInstanceUrl(id: string, agentId: string): string {
  return `/api/v1/admin/rag/${encodeURIComponent(id)}?agentId=${encodeURIComponent(agentId)}`
}

export const api = {
  /** 当前用户可见的全部 Agent 的 RAG 实例（内嵌在各 Agent 配置里）。 */
  listRagInstances(): Promise<AgentRagInstance[]> {
    return request<AgentRagInstance[]>('/api/v1/admin/rag/instances')
  },

  saveRag(id: string, agentId: string, instance: RagInstanceConfig, createOnly: boolean): Promise<RagInstanceConfig> {
    return request<RagInstanceConfig>(`${ragInstanceUrl(id, agentId)}&createOnly=${createOnly}`, jsonInit('PUT', instance))
  },

  deleteRag(id: string, agentId: string, revision?: string): Promise<void> {
    const suffix = revision ? `&revision=${encodeURIComponent(revision)}` : ''
    return request<void>(ragInstanceUrl(id, agentId) + suffix, { method: 'DELETE' })
  },

  testRag(instance: RagInstanceConfig): Promise<RagTestResult> {
    return request<RagTestResult>('/api/v1/admin/rag/test-connection', jsonInit('POST', instance))
  }
}
