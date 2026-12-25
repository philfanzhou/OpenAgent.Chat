import { beforeEach, describe, expect, it, vi } from 'vitest'
import { request } from '../../shared/api/http'
import { parseArguments, useToolCatalog } from './toolCatalog'

vi.mock('../../shared/api/http', () => ({
  request: vi.fn(), jsonInit: (method: string, body: unknown) => ({ method, body }),
}))
const send = vi.mocked(request)
const tool = { name: 'lookup', inputSchema: null, enabled: true, supported: true }
const catalog = { serverId: 'a', revision: 'original', tools: [tool], agents: [{ agentId: 'agent' }] }

describe('MCP control', () => {
  beforeEach(() => { send.mockReset() })
  it('checks JSON and declared scalar types', () => {
    expect(() => parseArguments('[]', null)).toThrow()
    expect(() => parseArguments('{}', { required: ['q'] })).toThrow()
    expect(() => parseArguments('{"n":1.5}', { properties: { n: { type: 'integer' } } })).toThrow()
  })
  it('scopes duplicate names by server, reloads actual policy and keeps state on rejection', async () => {
    const state = useToolCatalog('a')
    send.mockResolvedValueOnce(catalog)
    await state.load()
    send.mockRejectedValueOnce(new Error('private'))
    await state.toggle(tool, async () => true)
    expect(send.mock.calls[1][1]?.body).toMatchObject({ revision: 'original' })
    expect(state.error.value).not.toContain('private')
    expect(state.catalog.value?.tools[0].enabled).toBe(true)
    send.mockResolvedValueOnce(undefined).mockResolvedValueOnce({ ...catalog, tools: [{ ...tool, enabled: false }] })
    await state.toggle(tool, async () => true)
    expect(state.catalog.value?.tools[0].enabled).toBe(false)
    expect(send.mock.calls.every(([path]) => path === '/api/v1/admin/mcp/a/tools')).toBe(true)
  })
  it('drops stale actions after failed refresh and recovers on a successful reload', async () => {
    const state = useToolCatalog('a')
    send.mockResolvedValueOnce(catalog).mockRejectedValueOnce(new Error('private'))
    await state.load()
    await state.load()
    expect(state.catalog.value).toBeUndefined()
    expect(state.error.value).toContain('工具发现失败')
    const confirm = vi.fn(async () => true)
    await state.toggle(tool, confirm)
    await state.test(tool, '{}', confirm)
    expect(confirm).not.toHaveBeenCalled()
    expect(send).toHaveBeenCalledTimes(2)
    send.mockResolvedValueOnce(catalog)
    await state.load()
    expect(state.catalog.value?.tools[0].name).toBe('lookup')
    expect(state.error.value).toBe('')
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
  it('never submits an approved call on cancellation and suppresses double clicks', async () => {
    const state = useToolCatalog('a')
    send.mockResolvedValueOnce(catalog)
    await state.load()
    send.mockClear()
    send.mockResolvedValueOnce({ approvalId: '1' }).mockResolvedValueOnce(undefined)
    await state.test(tool, '{}', async () => false)
    expect(send.mock.calls[0][1]?.body).toMatchObject({ revision: 'original' })
    expect(send.mock.calls[1][1]?.body).toMatchObject({ confirm: false, revision: 'original' })
    send.mockResolvedValueOnce({ approvalId: '2' }).mockResolvedValueOnce({ success: true })
    await Promise.all([true, true].map(() => state.test(tool, '{}', async () => true)))
    expect(send).toHaveBeenCalledTimes(4)
    expect(send.mock.calls[3][1]?.body).toMatchObject({ approvalId: '2', confirm: true })
    expect(state.result.value?.success).toBe(true)
  })
})
