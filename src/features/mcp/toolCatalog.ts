import { computed, ref } from 'vue'
import { jsonInit, request } from '../../shared/api/http'
import { matchesArgumentType, readJson } from './toolArguments'

export interface InputSchema {
  type?: string
  properties?: Record<string, InputSchema | null>
  items?: InputSchema | null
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
  let parsed
  try { parsed = readJson(text) }
  catch { throw new Error('请检查 JSON 格式、重复字段和数字范围。') }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error('请输入 JSON 对象')
  const value = parsed as Record<string, unknown>
  if (JSON.stringify(value).length > 16384) throw new Error('参数过长，请缩减至 16384 个字符以内。')
  for (const key of schema?.required ?? []) {
    if (typeof key === 'string' && !Object.hasOwn(value, key)) throw new Error(`请填写必填参数「${key}」。`)
  }
  for (const [key, spec] of Object.entries(schema?.properties ?? {})) {
    if (!Object.hasOwn(value, key) || !spec?.type) continue
    if (!matchesArgumentType(spec.type, value[key])) throw new Error(`参数「${key}」需要 ${spec.type} 类型。`)
  }
  return value
}

export function useToolCatalog(id: string, canEditDefinition = () => true) {
  const path = '/api/v1/admin/mcp/' + encodeURIComponent(id) + '/tools'
  const catalog = ref<Catalog>()
  const action = ref<'load' | 'toggle' | 'test'>()
  const busy = computed(() => !!action.value)
  const error = ref('')
  const result = ref<Result>()
  const agentId = ref('')
  let disposed = false

  async function run(kind: NonNullable<typeof action.value>, perform: () => Promise<void>, failure: string) {
    if (busy.value || disposed) return
    action.value = kind
    error.value = ''
    result.value = undefined
    try { await perform() }
    catch { error.value = failure }
    finally { action.value = undefined }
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
  const load = () => run('load', read, '工具发现失败或超时，请检查服务和管理权限后重试。')
  const toggle = (tool: Tool, confirm: () => Promise<boolean>) => run('toggle', async () => {
    if (!canEditDefinition() || current(tool)?.enabled !== tool.enabled || !await confirm() || disposed || !canEditDefinition()) return
    await request(path, jsonInit('PUT', { name: tool.name, enabled: !tool.enabled }))
    await read()
  }, '未能确认保存结果，请刷新工具列表。')

  const test = (tool: Tool, input: string, confirm: () => Promise<boolean>) => run('test', async () => {
    const available = current(tool)
    if (!available?.enabled || !agentId.value || !catalog.value?.agents.some(a => a.agentId === agentId.value)) return
    let args
    try { args = parseArguments(input, available.inputSchema) }
    catch (e) { error.value = e instanceof Error ? e.message : '请检查调用参数。'; return }
    const body = { name: tool.name, agentId: agentId.value, arguments: args }
    const { approvalId } = await request<{ approvalId: string }>(path + '/test', jsonInit('POST', body))
    if (!approvalId) throw new Error()
    const approved = !disposed && await confirm() && !disposed
    const response = await request<Result>(path + '/test', jsonInit('POST', { ...body, approvalId, confirm: approved }))
    if (approved) result.value = response
  }, '授权未通过、审批已过期或网络异常。结果未确认，请先核对外部系统。')

  return { catalog, busy, action, error, result, agentId, load, toggle, test, dispose: () => { disposed = true } }
}
