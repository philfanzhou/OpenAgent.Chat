import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { MemoryStorage } from '../test-utils/memoryStorage'
import { useContexts } from '../features/contexts/useContexts'

vi.mock('vue', async importOriginal => ({ ...await importOriginal<typeof import('vue')>(), onBeforeUnmount: vi.fn() }))
function directory(name: string, at: number, revision = 'v1') {
  const item = { contextId: name, displayName: name, revision, agentId: 'agent',
    source: { id: name, displayName: name }, capabilities: ['chat'] }
  return Response.json({ version: 1, items: [item], preferred: name, selectedAt: at })
}
const fetchMock = vi.fn()
beforeEach(() => {
  vi.stubGlobal('location', { hash: '' })
  vi.stubGlobal('sessionStorage', new MemoryStorage())
  vi.stubGlobal('window', new EventTarget())
  vi.stubGlobal('fetch', fetchMock.mockReset())
})
afterEach(() => vi.unstubAllGlobals())

it('uses the latest provider for new tabs and preserves a pinned context on refresh', async () => {
  const contexts = useContexts()
  fetchMock.mockResolvedValueOnce(directory('one', 2)).mockResolvedValueOnce(directory('two', 1))
  await contexts.initialize(2)
  expect(contexts.active.value?.contextId).toBe('one')
  fetchMock.mockResolvedValueOnce(directory('one', 2)).mockResolvedValueOnce(directory('two', 3))
  contexts.refresh()
  await vi.waitFor(() => expect(contexts.preferred.value).toBe('1.two.v1'))
  expect(contexts.active.value?.contextId).toBe('one')
  fetchMock.mockResolvedValueOnce(directory('one', 2, 'v2')).mockResolvedValueOnce(directory('two', 3))
  contexts.refresh()
  await vi.waitFor(() => expect(contexts.selection.value).toBe('choose'))
  expect(contexts.active.value).toBeUndefined()
  contexts.clear()
})

it('validates launch hints and does not silently fall back if activation fails', async () => {
  location.hash = '#context=one'
  const contexts = useContexts()
  fetchMock.mockResolvedValueOnce(directory('one', 2)).mockResolvedValueOnce(directory('two', 3))
  await contexts.initialize(2)
  expect(contexts.active.value?.contextId).toBe('one')
  fetchMock.mockResolvedValueOnce(new Response('', { status: 410 }))
  await contexts.choose('1.two.v1')
  expect(contexts.selection.value).toBe('choose')
  expect(fetchMock.mock.calls[2]?.[0]).toBe('/api/v1/contexts/1/two/activate')
  await contexts.choose('')
  expect(contexts.selection.value).toBe('')
  contexts.clear()
})

it('drops late directory responses after logout and leaves independent deployments alone', async () => {
  const contexts = useContexts()
  await contexts.initialize()
  expect(fetchMock).not.toHaveBeenCalled()
  let resolve!: (response: Response) => void
  const delayed = new Promise<Response>(done => { resolve = done })
  fetchMock.mockReturnValueOnce(delayed)
  const loading = contexts.initialize(1)
  contexts.clear()
  resolve(directory('expired', 1))
  await loading
  expect(contexts.items.value).toHaveLength(0)
})
