import { jsonInit, request } from '../../shared/api/http'
import type { AgentSummary } from '../../shared/contracts/types'

export interface AccessRole {
  id: string
  name: string
}

export interface UserRoleAssignment {
  id: string
  issuer: string
  subject: string
  username: string
  roleId: string | null
  revision: number
}

export interface UserRolePage {
  users: UserRoleAssignment[]
  hasMore: boolean
}

export interface AgentRolePolicy {
  restricted: boolean
  roleIds: string[]
  revision: number
}

export interface RoleAccessConfiguration {
  roles: AccessRole[]
  agents: AgentSummary[]
  policies: Array<AgentRolePolicy & { agentId: string }>
}

const root = '/api/v1/admin/role-access'

export const roleAccessApi = {
  getConfiguration(): Promise<RoleAccessConfiguration> {
    return request(`${root}/configuration`)
  },

  listUsers(search: string, skip: number): Promise<UserRolePage> {
    const query = new URLSearchParams({ search, skip: String(skip) })
    return request(`${root}/users?${query}`)
  },

  createRole(name: string): Promise<AccessRole> {
    return request(`${root}/roles`, jsonInit('POST', { name }))
  },

  setUserRole(user: UserRoleAssignment, roleId: string | null): Promise<void> {
    return request(`${root}/users/${encodeURIComponent(user.id)}`, jsonInit('PUT', {
      roleId,
      revision: user.revision,
    }))
  },

  savePolicy(agentId: string, policy: AgentRolePolicy): Promise<void> {
    return request(`${root}/agents/${encodeURIComponent(agentId)}`, jsonInit('PUT', policy))
  },
}
