import type { AgentOwnershipFields, AgentSummary } from './contracts/types'

/** Omit untouched bindings on edits so the server keeps the latest owners. */
export function sameOwners(initial: readonly string[], current?: string[] | null): boolean {
  const owners = [...(current ?? [])].sort()
  return initial.length === owners.length && [...initial].sort().every((id, index) => id === owners[index])
}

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
  if (!resource.agentIds?.length) return '通用'
  const names = new Map(agents.map(agent => [agent.agentId, agent.name || agent.agentId]))
  return resource.agentIds.map(id => names.get(id) ?? id).join('、')
}

export function matchesScope(item: AgentOwnershipFields, scope: string): boolean {
  if (scope === 'all') return true
  if (scope === 'generic') return isGenericResource(item)
  if (scope === 'bound') return !isGenericResource(item)
  return scope.startsWith('agent:') && ownsResource(item, scope.slice(6))
}
