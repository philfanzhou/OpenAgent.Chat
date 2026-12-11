import { jsonInit, request } from '../../shared/api/http'
import type { McpConnectionTestResult, McpServerConfig } from '../../shared/contracts/types'

const root = '/api/v1/admin/mcp'

export const api = {
  listMcpProfiles(): Promise<McpServerConfig[]> {
    return request<McpServerConfig[]>(root)
  },

  getMcpProfile(id: string): Promise<McpServerConfig> {
    return request<McpServerConfig>(`${root}/${encodeURIComponent(id)}`)
  },

  saveMcpProfile(id: string, server: McpServerConfig): Promise<McpServerConfig> {
    return request<McpServerConfig>(`${root}/${encodeURIComponent(id)}`, jsonInit('PUT', server))
  },

  deleteMcpProfile(id: string): Promise<void> {
    return request<void>(`${root}/${encodeURIComponent(id)}`, { method: 'DELETE' })
  },
  testConnection(server: McpServerConfig): Promise<McpConnectionTestResult> {
    return request<McpConnectionTestResult>(`${root}/test-connection`, jsonInit('POST', server))
  }
}
