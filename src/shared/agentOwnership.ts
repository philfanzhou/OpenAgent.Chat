import type { AgentOwnershipFields, AgentSummary } from './contracts/types'

/** 分组键：通用与未归类不是真实的 Agent。 */
export const GENERIC_GROUP_ID = '__generic__'
export const UNASSIGNED_GROUP_ID = '__unassigned__'

export const GENERIC_LABEL = '通用'
export const UNASSIGNED_LABEL = '未归类'

/** 空数组 = 通用：对租户内所有 Agent 可用。 */
export function isGenericResource(resource: AgentOwnershipFields): boolean {
  return Array.isArray(resource.agentIds) && resource.agentIds.length === 0
}

/** null = 未归类：不对任何 Agent 生效。 */
export function isUnassignedResource(resource: AgentOwnershipFields): boolean {
  return resource.agentIds == null
}

export function ownsResource(resource: AgentOwnershipFields, agentId: string): boolean {
  return resource.agentIds?.includes(agentId) ?? false
}

export interface ResourceGroup<T> {
  key: string
  title: string
  description: string
  items: T[]
}

export interface GroupOptions {
  /** 为 true 时每个 Agent 都占一个分组，即使它名下没有资源。 */
  includeEmpty?: boolean
}

/**
 * 按 Agent 归属把资源分组：通用、各 Agent（沿用传入顺序）、未归类。
 * 专属资源会同时出现在它归属的每个 Agent 分组里；归属里不在 agents 名单内的 Agent 会被忽略
 * （服务端不会返回当前用户无权限的 Agent）。
 */
export function groupResourcesByAgent<T extends AgentOwnershipFields>(
  items: readonly T[],
  agents: readonly Pick<AgentSummary, 'agentId' | 'name' | 'description'>[],
  options: GroupOptions = {},
): ResourceGroup<T>[] {
  const groups: ResourceGroup<T>[] = []
  const push = (key: string, title: string, description: string) => {
    const group = { key, title, description, items: [] as T[] }
    groups.push(group)
    return group
  }

  const generic = push(GENERIC_GROUP_ID, GENERIC_LABEL, '未指定 Agent，对所有 Agent 可用')
  const byAgent = new Map(agents.map(agent => [
    agent.agentId,
    push(agent.agentId, agent.name || agent.agentId, agent.description || agent.agentId),
  ]))
  const unassigned = push(UNASSIGNED_GROUP_ID, UNASSIGNED_LABEL, '未指定归属，当前不对任何 Agent 生效')

  for (const item of items) {
    if (item.agentIds == null) {
      unassigned.items.push(item)
    } else if (item.agentIds.length === 0) {
      generic.items.push(item)
    } else {
      const seen = new Set<string>()
      for (const agentId of item.agentIds) {
        if (seen.has(agentId)) continue
        seen.add(agentId)
        byAgent.get(agentId)?.items.push(item)
      }
    }
  }

  return groups.filter((group, index) =>
    group.items.length > 0 || (options.includeEmpty && index > 0 && index < groups.length - 1))
}

/** 资源归属的可读名称，用于在列表里标注。 */
export function describeResourceOwners(
  resource: AgentOwnershipFields,
  agents: readonly Pick<AgentSummary, 'agentId' | 'name'>[],
): string {
  if (resource.agentIds == null) return UNASSIGNED_LABEL
  if (resource.agentIds.length === 0) return GENERIC_LABEL
  const names = new Map(agents.map(agent => [agent.agentId, agent.name || agent.agentId]))
  return resource.agentIds.map(agentId => names.get(agentId) ?? agentId).join('、')
}
