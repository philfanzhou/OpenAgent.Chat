import { jsonInit, request, send } from '../../shared/api/http'
import type { AgentSummary } from '../../shared/contracts/types'

export interface AccessRole {
  isAdministrator?: boolean
  id: string
  name: string
}

/** 一行是一个已登录的 SSO 用户，或一条等待对方首次登录的预分配（pending）。 */
export interface UserRoleAssignment {
  id: string
  username: string
  /** 只保存身份提供方已验证的邮箱；没有则为 null。 */
  email?: string | null
  roleId: string | null
  revision: number
  pending?: boolean
  issuer?: string | null
  subject?: string | null
}

export interface UserRolePage {
  users: UserRoleAssignment[]
  hasMore: boolean
}

export interface UserFilter {
  search: string
  /** 只看持有该角色的用户。 */
  roleId?: string
  /** 只看没有角色的用户。 */
  unassigned?: boolean
}

export interface UserRoleSummary {
  total: number
  unassigned: number
  pending: number
  roles: Array<{ roleId: string; count: number }>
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

function invitationUrl(user: UserRoleAssignment): string {
  return `${root}/invitations/${encodeURIComponent(user.id)}`
}

export const roleAccessApi = {
  getConfiguration(): Promise<RoleAccessConfiguration> {
    return request(`${root}/configuration`)
  },

  getUserSummary(): Promise<UserRoleSummary> {
    return request(`${root}/users/summary`)
  },

  listUsers(filter: UserFilter, skip: number): Promise<UserRolePage> {
    const query = new URLSearchParams({ search: filter.search, skip: String(skip) })
    if (filter.roleId) query.set('roleId', filter.roleId)
    if (filter.unassigned) query.set('unassigned', 'true')
    return request(`${root}/users?${query}`)
  },

  matchUsers(login: string): Promise<UserRoleAssignment[]> {
    return request(`${root}/users/match?${new URLSearchParams({ login })}`)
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

  deleteUser(user: UserRoleAssignment): Promise<void> {
    return request(`${root}/users/${encodeURIComponent(user.id)}?revision=${user.revision}`, { method: 'DELETE' })
  },

  /** 成功时后端返回不带正文的 201。 */
  async createInvitation(login: string, roleId: string): Promise<void> {
    const response = await send(`${root}/invitations`, jsonInit('POST', { login, roleId }))
    await response.body?.cancel()
  },

  setInvitationRole(user: UserRoleAssignment, roleId: string): Promise<void> {
    return request(invitationUrl(user), jsonInit('PUT', { roleId }))
  },

  deleteInvitation(user: UserRoleAssignment): Promise<void> {
    return request(invitationUrl(user), { method: 'DELETE' })
  },

  savePolicy(agentId: string, policy: AgentRolePolicy): Promise<void> {
    return request(`${root}/agents/${encodeURIComponent(agentId)}`, jsonInit('PUT', policy))
  },
}
