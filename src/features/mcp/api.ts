import { jsonInit, request } from '../../shared/api/http'
import type { McpConnectionTestResult, McpServerConfig } from '../../shared/contracts/types'

const root = '/api/v1/admin/mcp'

function revisionQuery(revision?: string): string {
  return revision ? `?revision=${encodeURIComponent(revision)}` : ''
}

export const api = {
  listMcpProfiles(): Promise<McpServerConfig[]> {
    return request<McpServerConfig[]>(root)
  },

  saveMcpProfile(id: string, server: McpServerConfig, createOnly: boolean): Promise<McpServerConfig> {
    return request<McpServerConfig>(`${root}/${encodeURIComponent(id)}?createOnly=${createOnly}`, jsonInit('PUT', server))
  },

  deleteMcpProfile(id: string, revision?: string): Promise<void> {
    return request<void>(`${root}/${encodeURIComponent(id)}${revisionQuery(revision)}`, { method: 'DELETE' })
  },

  /** 设置归属：空数组与 null 均恢复通用。 */
  setMcpAgents(id: string, agentIds: string[] | null, revision?: string): Promise<McpServerConfig> {
    return request<McpServerConfig>(`${root}/${encodeURIComponent(id)}/agents${revisionQuery(revision)}`, jsonInit('PUT', { agentIds }))
  },
  testConnection(server: McpServerConfig): Promise<McpConnectionTestResult> {
    return request<McpConnectionTestResult>(`${root}/test-connection`, jsonInit('POST', server))
  }
}
