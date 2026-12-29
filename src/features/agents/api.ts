import { jsonInit, request } from '../../shared/api/http'
import type { AgentConfigEntity, AgentSummary } from '../../shared/contracts/types'

const root = '/api/v1/admin/agents'

export const api = {
  listAgents(): Promise<AgentSummary[]> {
    return request<AgentSummary[]>('/api/v1/agent/agents')
  },

  getAgentConfig(id: string): Promise<AgentConfigEntity> {
    return request<AgentConfigEntity>(`${root}/${encodeURIComponent(id)}`)
  },

  saveAgentConfig(id: string, config: AgentConfigEntity, createOnly = false): Promise<AgentConfigEntity> {
    return request<AgentConfigEntity>(`${root}/${encodeURIComponent(id)}/config${createOnly ? '?createOnly=true' : ''}`, jsonInit('PUT', config))
  }
}
