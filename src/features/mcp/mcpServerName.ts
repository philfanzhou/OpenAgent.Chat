// 与后端规则保持一致：https://github.com/philfanzhou/OpenAgent/blob/dev/Backend/src/OpenAgent.Contracts/Configuration/McpServerName.cs
export const MCP_NAME_MAX_LENGTH = 32

/**
 * Validate an MCP server name against the backend rules (length, allowed
 * characters and the reserved `openagent` prefix); returns the first issue
 * message, or null when the name is valid.
 */
export function mcpNameIssue(name: string): string | null {
  if (!name) return '请输入 MCP 名称'
  if (name.length > MCP_NAME_MAX_LENGTH) return `MCP 名称不能超过 ${MCP_NAME_MAX_LENGTH} 个字符`
  if (!/^[A-Za-z0-9_-]+$/.test(name)) return 'MCP 名称只能包含字母、数字、下划线和短横线'
  if (/^openagent([_-]|$)/i.test(name)) return 'MCP 名称不能是 openagent，也不能以 openagent- 或 openagent_ 开头'
  return null
}

/**
 * Validate a legacy MCP server name and append a remediation hint to the first
 * name issue; returns null when the name is valid.
 */
export function mcpLegacyNameIssue(name: string): string | null {
  const issue = mcpNameIssue(name)
  return issue ? `${issue}。该配置无法继续编辑，请用合规名称新建配置并在 Agent 中重新选用` : null
}
