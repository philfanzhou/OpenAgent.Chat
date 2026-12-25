import { beforeEach, describe, expect, it, vi } from 'vitest'
import { request } from '../../shared/api/http'
import { parseArguments, useToolCatalog } from './toolCatalog'

vi.mock('../../shared/api/http', () => ({
  request: vi.fn(), jsonInit: (method: string, body: unknown) => ({ method, body }),
}))
const send = vi.mocked(request)
const tool = { name: 'lookup', inputSchema: null, enabled: true, supported: true }
const catalog = { serverId: 'a', revision: 'v1', tools: [tool], agents: [{ agentId: 'agent' }] }

describe('MCP tool catalog and trials', () => {
  beforeEach(() => { send.mockReset() })
  it('checks JSON and declared scalar types', () => {
    expect(() => parseArguments('[]', null)).toThrow()
    expect(() => parseArguments('{"n":{"q":1e999}}', null)).toThrow()
    expect(() => parseArguments('{"a":1,"a":2}', null)).toThrow()
    expect(() => parseArguments(JSON.stringify({ text: 'x'.repeat(16384) }), null)).toThrow()
    expect(() => parseArguments('{"token":"my-private-value",}', null)).toThrow('请检查 JSON 格式、重复字段和数字范围。')
    expect(() => parseArguments('{}', { required: ['q'] })).toThrow()
    expect(() => parseArguments('{"n":1.5}', { properties: { n: { type: 'integer' } } })).toThrow()
  })
  it('keeps previously disabled tools visible but refuses stale trial requests after refresh', async () => {
    const state = useToolCatalog('a')
    send.mockResolvedValueOnce(catalog).mockResolvedValueOnce({ ...catalog, tools: [{ ...tool, enabled: false }] })
    await state.load()
    const previous = state.catalog.value!.tools[0]
    await state.load()
    expect(state.catalog.value?.tools).toEqual([{ ...tool, enabled: false }])
    const confirm = vi.fn(async () => true)
    await state.test(previous, '{}', confirm)
    expect(confirm).not.toHaveBeenCalled()
    expect(send.mock.calls).toEqual([['/api/v1/admin/mcp/a/tools'], ['/api/v1/admin/mcp/a/tools']])
  })
  it('drops stale actions after failed refresh and recovers on a successful reload', async () => {
    const state = useToolCatalog('a')
    send.mockResolvedValueOnce(catalog).mockRejectedValueOnce(new Error('private'))
    await state.load()
    await state.load()
    expect(state.catalog.value).toBeUndefined()
    expect(state.error.value).toContain('工具发现失败')
    const confirm = vi.fn(async () => true)
    await state.test(tool, '{}', confirm)
    expect(confirm).not.toHaveBeenCalled()
    expect(send).toHaveBeenCalledTimes(2)
    send.mockResolvedValueOnce(catalog)
    await state.load()
    expect(state.catalog.value?.tools[0].name).toBe('lookup')
    expect(state.error.value).toBe('')
  })
  it('uses only the trial endpoint to request and confirm an allowed call', async () => {
    const state = useToolCatalog('a')
    send.mockResolvedValueOnce(catalog)
    await state.load()
    const confirm = vi.fn(async () => true)
    send.mockResolvedValueOnce({ approvalId: '1' }).mockResolvedValueOnce({ success: true })
    await state.test(tool, '{}', confirm)
    expect(confirm).toHaveBeenCalledOnce()
    for (const [, init] of send.mock.calls.slice(1)) expect(init?.body).toMatchObject({ revision: 'v1' })
    expect(send.mock.calls.map(([path, init]) => [path, init?.method ?? 'GET'])).toEqual([
      ['/api/v1/admin/mcp/a/tools', 'GET'],
      ['/api/v1/admin/mcp/a/tools/test', 'POST'],
      ['/api/v1/admin/mcp/a/tools/test', 'POST'],
    ])
    expect(state.result.value?.success).toBe(true)
  })
  it('rejects a mismatched catalog and never tests unsupported tools', async () => {
    const state = useToolCatalog('a')
    send.mockResolvedValueOnce({ ...catalog, serverId: 'b' })
    await state.load()
    expect(state.catalog.value).toBeUndefined()
    expect(state.error.value).toBeTruthy()
    send.mockResolvedValueOnce({ ...catalog, tools: [{ ...tool, supported: false }] })
    await state.load()
    await state.test(tool, '{}', async () => true)
    expect(send).toHaveBeenCalledTimes(2)
  })
  it('requires the currently offered Agent and current input schema before requesting approval', async () => {
    const state = useToolCatalog('a')
    send.mockResolvedValueOnce({ ...catalog, tools: [{ ...tool, inputSchema: { required: ['orderId'] } }] })
    await state.load()
    const confirm = vi.fn(async () => true)
    await state.test(tool, '{}', confirm)
    expect(state.error.value).toContain('orderId')
    state.agentId.value = 'unavailable'
    await state.test(tool, '{"orderId":"SO-2"}', confirm)
    expect(send).toHaveBeenCalledOnce()
    expect(confirm).not.toHaveBeenCalled()
  })
  it('never submits an approved call on cancellation and suppresses double clicks', async () => {
    const state = useToolCatalog('a')
    send.mockResolvedValueOnce(catalog)
    await state.load()
    send.mockClear()
    send.mockResolvedValueOnce({ approvalId: '1' }).mockResolvedValueOnce(undefined)
    await state.test(tool, '{}', async () => false)
    expect(send.mock.calls[1][1]?.body).toMatchObject({ confirm: false })
    send.mockResolvedValueOnce({ approvalId: '2' }).mockResolvedValueOnce({ success: true })
    await Promise.all([true, true].map(() => state.test(tool, '{}', async () => true)))
    expect(send).toHaveBeenCalledTimes(4)
    expect(send.mock.calls[3][1]?.body).toMatchObject({ approvalId: '2', confirm: true })
    expect(state.result.value?.success).toBe(true)
  })
})
