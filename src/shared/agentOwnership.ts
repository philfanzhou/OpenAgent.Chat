import type { AgentOwnershipFields, AgentSummary } from './contracts/types'

export function isGenericResource(resource: AgentOwnershipFields): boolean {
  return !resource.agentIds?.length
}

export function ownsResource(resource: AgentOwnershipFields, agentId: string): boolean {
  return resource.agentIds?.includes(agentId) ?? false
}

export function describeResourceOwners(
  resource: AgentOwnershipFields,
  agents: readonly Pick<AgentSummary, 'agentId' | 'name'>[],
): string {
  if (!resource.agentIds?.length) return '全部 Agent'
  const names = new Map(agents.map(agent => [agent.agentId, agent.name || agent.agentId]))
  return resource.agentIds.map(id => names.get(id) ?? id).join('、')
}
