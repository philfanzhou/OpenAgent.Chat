import { ref } from 'vue'
import { jsonInit, request } from '../../shared/api/http'

export interface InputSchema {
  type?: string
  properties?: Record<string, InputSchema>
  required?: string[]
}
export interface Tool {
  name: string
  enabled: boolean
  supported: boolean
  inputSchema: InputSchema | null
}
interface Catalog {
  serverId: string
  revision?: string
  tools: Tool[]
  agents: { agentId: string; name: string }[]
  piSupported: boolean
}
interface Result {
  success: boolean
  blocks: number
  latencyMs: number
  error?: string
}

export function parseArguments(text: string, schema: InputSchema | null): Record<string, unknown> {
  const value = JSON.parse(text)
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('请输入 JSON 对象')
  for (const key of schema?.required ?? []) {
    if (!Object.hasOwn(value, key)) throw new Error('缺少必填参数')
  }
  for (const [key, spec] of Object.entries(schema?.properties ?? {})) {
    if (!Object.hasOwn(value, key) || !spec?.type) continue
    const item = value[key]
    const valid = spec.type === 'integer' ? Number.isInteger(item)
      : spec.type === 'array' ? Array.isArray(item)
      : spec.type === 'null' ? item === null
      : typeof item === spec.type && item !== null && !Array.isArray(item)
    if (!valid) throw new Error('参数类型与工具定义不一致')
  }
  return value
}

export function useToolCatalog(id: string) {
  const path = '/api/v1/admin/mcp/' + encodeURIComponent(id) + '/tools'
  const catalog = ref<Catalog>()
  const busy = ref(false)
  const error = ref('')
  const result = ref<Result>()
  const agentId = ref('')
  let disposed = false

  async function run(action: () => Promise<void>, failure: string) {
    if (busy.value || disposed) return
    busy.value = true
    error.value = ''
    result.value = undefined
    try { await action() }
    catch { error.value = failure }
    finally { busy.value = false }
  }

  async function read() {
    catalog.value = undefined
    const data = await request<Catalog>(path)
    if (disposed) return
    if (data.serverId !== id) throw new Error('MCP server mismatch')
    catalog.value = data
    if (!data.agents.some(agent => agent.agentId === agentId.value)) agentId.value = data.agents[0]?.agentId ?? ''
  }

  const current = (tool: Tool) => catalog.value?.tools.find(item => item.name === tool.name && item.supported)
  const load = () => run(read, '工具发现失败或超时，请检查服务和管理权限后重试。')
  const toggle = (tool: Tool, confirm: () => Promise<boolean>) => run(async () => {
    if (current(tool)?.enabled !== tool.enabled || !await confirm() || disposed) return
    await request(path, jsonInit('PUT', { name: tool.name, enabled: !tool.enabled, revision: catalog.value?.revision }))
    await read()
  }, '未能确认保存结果，请刷新工具列表。')

  const test = (tool: Tool, input: string, confirm: () => Promise<boolean>) => run(async () => {
    if (!current(tool)?.enabled || !agentId.value) return
    let args
    try { args = parseArguments(input, tool.inputSchema) }
    catch { error.value = '请检查 JSON、必填参数和参数类型。'; return }
    const body = { name: tool.name, agentId: agentId.value, arguments: args, revision: catalog.value?.revision }
    const { approvalId } = await request<{ approvalId: string }>(path + '/test', jsonInit('POST', body))
    if (!approvalId) throw new Error()
    const approved = !disposed && await confirm() && !disposed
    const response = await request<Result>(path + '/test', jsonInit('POST', { ...body, approvalId, confirm: approved }))
    if (approved) result.value = response
  }, '授权未通过、审批已过期或网络异常。结果未确认，请先核对外部系统。')

  return { catalog, busy, error, result, agentId, load, toggle, test, dispose: () => { disposed = true } }
}
