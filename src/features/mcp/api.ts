import { jsonInit, request } from '../../shared/api/http'
import type { McpConnectionTestResult, McpServerConfig } from '../../shared/contracts/types'

const root = '/api/v1/admin/mcp'

function agentQuery(agentId?: string) {
  return agentId ? `?agentId=${encodeURIComponent(agentId)}` : ''
}

function revisionQuery(revision?: string) {
  return revision ? '?revision=' + encodeURIComponent(revision) : ''
}

export const api = {
  listMcpProfiles(agentId?: string): Promise<McpServerConfig[]> {
    return request<McpServerConfig[]>(root + agentQuery(agentId))
  },

  saveMcpProfile(id: string, server: McpServerConfig, expectedExists: boolean): Promise<McpServerConfig> {
    const query = new URLSearchParams({ expectedExists: String(expectedExists) })
    return request<McpServerConfig>(`${root}/${encodeURIComponent(id)}?${query}`, jsonInit('PUT', server))
  },

  deleteMcpProfile(id: string, revision?: string): Promise<void> {
    return request<void>(`${root}/${encodeURIComponent(id)}` + revisionQuery(revision), { method: 'DELETE' })
  },

  setMcpAgents(id: string, agentIds: string[] | null, revision?: string): Promise<McpServerConfig> {
    return request<McpServerConfig>(`${root}/${encodeURIComponent(id)}/agents` + revisionQuery(revision), jsonInit('PUT', { agentIds }))
  },
  testConnection(server: McpServerConfig): Promise<McpConnectionTestResult> {
    return request<McpConnectionTestResult>(`${root}/test-connection`, jsonInit('POST', server))
  }
}
