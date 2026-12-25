import { jsonInit, request } from '../../shared/api/http'
import type { McpConnectionTestResult, McpServerConfig } from '../../shared/contracts/types'

const root = '/api/v1/admin/mcp'

function agentQuery(agentId?: string) {
  return agentId ? `?agentId=${encodeURIComponent(agentId)}` : ''
}

export const api = {
  listMcpProfiles(agentId?: string): Promise<McpServerConfig[]> {
    return request<McpServerConfig[]>(root + agentQuery(agentId))
  },

  saveMcpProfile(id: string, server: McpServerConfig, expectedExists: boolean, agentId?: string): Promise<McpServerConfig> {
    const query = new URLSearchParams({ expectedExists: String(expectedExists) })
    if (agentId) query.set('agentId', agentId)
    return request<McpServerConfig>(`${root}/${encodeURIComponent(id)}?${query}`, jsonInit('PUT', server))
  },

  deleteMcpProfile(id: string): Promise<void> {
    return request<void>(`${root}/${encodeURIComponent(id)}`, { method: 'DELETE' })
  },

  /** 设置归属：空数组与 null 均恢复通用。 */
  setMcpAgents(id: string, agentIds: string[] | null, agentId?: string): Promise<McpServerConfig> {
    return request<McpServerConfig>(`${root}/${encodeURIComponent(id)}/agents${agentQuery(agentId)}`, jsonInit('PUT', { agentIds }))
  },
  testConnection(server: McpServerConfig, agentId?: string): Promise<McpConnectionTestResult> {
    return request<McpConnectionTestResult>(`${root}/test-connection${agentQuery(agentId)}`, jsonInit('POST', server))
  }
}
