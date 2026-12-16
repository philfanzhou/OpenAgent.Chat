import { jsonInit, request } from '../../shared/api/http'
import type { RagConfig, RagInstanceConfig, RagTestResult } from '../../shared/contracts/types'

function ragInstanceUrl(id: string, agentId: string): string {
  return `/api/v1/admin/rag/${encodeURIComponent(id)}?agentId=${encodeURIComponent(agentId)}`
}

export const api = {
  getRagConfig(agentId: string): Promise<RagConfig> {
    return request<RagConfig>(`/api/v1/admin/rag?agentId=${encodeURIComponent(agentId)}`)
  },

  saveRag(id: string, agentId: string, instance: RagInstanceConfig): Promise<RagInstanceConfig> {
    return request<RagInstanceConfig>(ragInstanceUrl(id, agentId), jsonInit('PUT', instance))
  },

  deleteRag(id: string, agentId: string): Promise<void> {
    return request<void>(ragInstanceUrl(id, agentId), { method: 'DELETE' })
  },

  testRag(instance: RagInstanceConfig): Promise<RagTestResult> {
    return request<RagTestResult>('/api/v1/admin/rag/test-connection', jsonInit('POST', instance))
  }
}
