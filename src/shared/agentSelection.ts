import { AUTO_AGENT_ID, type AgentSummary } from './contracts/types'

export function shouldFallbackAgentSelection(
  selectedAgentId: string,
  agents: AgentSummary[],
): boolean {
  return selectedAgentId !== AUTO_AGENT_ID && !agents.some(item => item.agentId === selectedAgentId)
}
