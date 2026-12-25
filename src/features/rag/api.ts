import { jsonInit, request } from '../../shared/api/http'
import type { AgentRagInstance, RagInstanceConfig, RagTestResult } from '../../shared/contracts/types'

const root = '/api/v1/admin/rag'

function ragInstanceUrl(id: string, agentId: string): string {
  return `${root}/${encodeURIComponent(id)}?agentId=${encodeURIComponent(agentId)}`
}

export const api = {
  /** 当前用户可见的全部 Agent 的 RAG 实例（内嵌在各 Agent 配置里）。 */
  listRagInstances(agentId?: string): Promise<AgentRagInstance[]> {
    return request<AgentRagInstance[]>(root + '/instances' + (agentId ? '?agentId=' + encodeURIComponent(agentId) : ''))
  },

  saveRag(id: string, agentId: string, instance: RagInstanceConfig, version?: string): Promise<RagInstanceConfig> {
    const init = jsonInit('PUT', instance)
    if (version) init.headers = { ...init.headers, 'If-Match': version }
    return request<RagInstanceConfig>(ragInstanceUrl(id, agentId), init)
  },

  deleteRag(id: string, agentId: string, version?: string): Promise<void> {
    return request<void>(ragInstanceUrl(id, agentId), { method: 'DELETE', headers: version ? { 'If-Match': version } : {} })
  },

  testRag(instance: RagInstanceConfig): Promise<RagTestResult> {
    return request<RagTestResult>('/api/v1/admin/rag/test-connection', jsonInit('POST', instance))
  }
}
