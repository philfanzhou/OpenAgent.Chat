import { AUTO_AGENT_ID, type AgentSummary, type ConnectionMode } from './contracts/types'

/**
 * Agent 选择是否需要回退到列表首个 Agent：Engine 直连不认自动路由；
 * 已选 Agent 从刷新后的列表中消失时也不能继续沿用。
 */
export function shouldFallbackAgentSelection(
  connectionMode: ConnectionMode,
  selectedAgentId: string,
  agents: AgentSummary[],
): boolean {
  if (connectionMode === 'engine' && selectedAgentId === AUTO_AGENT_ID) return true
  return selectedAgentId !== AUTO_AGENT_ID && !agents.some(item => item.agentId === selectedAgentId)
}
