import { describe, expect, it } from 'vitest'
import { MCP_NAME_MAX_LENGTH, mcpLegacyNameIssue, mcpNameIssue } from './mcpServerName'

describe('mcpNameIssue', () => {
  it.each(['a', 'local-tools', 'My_MCP-2', 'openagentx', 'x'.repeat(MCP_NAME_MAX_LENGTH)])('accepts %j', name => {
    expect(mcpNameIssue(name)).toBeNull()
  })

  it('reports a missing name', () => {
    expect(mcpNameIssue('')).toBe('请输入 MCP 名称')
  })

  it('reports a name longer than the limit', () => {
    expect(mcpNameIssue('x'.repeat(MCP_NAME_MAX_LENGTH + 1))).toBe(`MCP 名称不能超过 ${MCP_NAME_MAX_LENGTH} 个字符`)
  })

  it.each(['mcp.server', 'my server', '天气服务', 'a/b'])('rejects %j', name => {
    expect(mcpNameIssue(name)).toBe('MCP 名称只能包含字母、数字、下划线和短横线')
  })

  it.each(['openagent', 'OpenAgent', 'openagent_docs', 'openagent-docs'])('rejects the reserved name %j', name => {
    expect(mcpNameIssue(name)).toBe('MCP 名称不能是 openagent，也不能以 openagent- 或 openagent_ 开头')
  })

  it('tells the owner of a stored non-compliant name to recreate the configuration', () => {
    expect(mcpLegacyNameIssue('mcp.server')).toBe('MCP 名称只能包含字母、数字、下划线和短横线。该配置无法继续编辑，请用合规名称新建配置并在 Agent 中重新选用')
    expect(mcpLegacyNameIssue('local-tools')).toBeNull()
  })
})
