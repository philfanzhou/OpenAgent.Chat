import { effectScope, ref } from 'vue'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { useTaskBadge } from './useTaskBadge'

beforeEach(() => {
  vi.useFakeTimers()
  vi.stubGlobal('window', globalThis)
  vi.stubGlobal('document', { hidden: false })
})

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

it('pauses missing task lists, retries after a center visit and resets for another user', async () => {
  const fetch = vi.fn()
    .mockResolvedValueOnce(new Response(null, { status: 404 }))
    .mockResolvedValueOnce(new Response(null, { status: 404 }))
    .mockResolvedValueOnce(Response.json({ items: [], pendingCount: 3 }))
    .mockResolvedValueOnce(Response.json({ items: [], pendingCount: 1 }))
  vi.stubGlobal('fetch', fetch)
  const owner = ref<string | undefined>('tenant/one')
  const open = ref(false)
  const scope = effectScope()
  const badge = scope.run(() => useTaskBadge(() => owner.value, () => open.value, ref(0)))!
  await vi.advanceTimersByTimeAsync(90_000)
  expect(fetch).toHaveBeenCalledTimes(1)
  expect(fetch.mock.calls[0][1].headers.get('X-OpenAgent-Background')).toBe('1')
  expect(badge.value).toBe(0)
  open.value = true
  await vi.advanceTimersByTimeAsync(30_000)
  expect(fetch).toHaveBeenCalledTimes(1)
  open.value = false
  await vi.advanceTimersByTimeAsync(90_000)
  expect(fetch).toHaveBeenCalledTimes(2)

  owner.value = 'tenant/two'
  await vi.advanceTimersByTimeAsync(0)
  expect(badge.value).toBe(3)
  await vi.advanceTimersByTimeAsync(30_000)
  expect(badge.value).toBe(1)
  owner.value = undefined
  await vi.advanceTimersByTimeAsync(60_000)
  expect(badge.value).toBe(0)
  expect(fetch).toHaveBeenCalledTimes(4)
  scope.stop()
})

it('continues polling after a temporary failure and ignores a previous user’s late response', async () => {
  let release!: (response: Response) => void
  const fetch = vi.fn()
    .mockImplementationOnce(() => new Promise<Response>(resolve => { release = resolve }))
    .mockResolvedValueOnce(new Response(null, { status: 503 }))
    .mockResolvedValueOnce(Response.json({ items: [], pendingCount: 4 }))
    .mockResolvedValueOnce(Response.json({ items: [], pendingCount: 2 }))
  vi.stubGlobal('fetch', fetch)
  const owner = ref('tenant/one')
  const scope = effectScope()
  const badge = scope.run(() => useTaskBadge(() => owner.value, () => false, ref(0)))!
  owner.value = 'tenant/two'
  await vi.advanceTimersByTimeAsync(30_000)
  expect(badge.value).toBe(4)
  release(new Response(null, { status: 404 }))
  await vi.advanceTimersByTimeAsync(0)
  expect(badge.value).toBe(4)
  await vi.advanceTimersByTimeAsync(30_000)
  expect(badge.value).toBe(2)
  scope.stop()
  await vi.advanceTimersByTimeAsync(30_000)
  expect(fetch).toHaveBeenCalledTimes(4)
})
