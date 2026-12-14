import { describe, expect, it, vi } from 'vitest'
import { createPreviewQueue } from './previewQueue'

describe('attachment preview queue', () => {
  it('limits concurrency and releases slots even after a failed load', async () => {
    const schedule = createPreviewQueue()
    let active = 0
    let peak = 0
    const results = await Promise.allSettled(Array.from({ length: 15 }, (_, i) => schedule(async () => {
      peak = Math.max(++active, peak)
      await Promise.resolve()
      active--
      if (!i) throw new Error('failed')
      return i
    })))
    expect(peak).toBe(3)
    expect(results.filter(item => item.status === 'fulfilled')).toHaveLength(14)
  })

  it('discards queued requests from a previous conversation', async () => {
    const schedule = createPreviewQueue(1)
    const scope = new AbortController()
    const stale = vi.fn()
    let release!: () => void
    const first = schedule(() => new Promise<void>(resolve => { release = resolve }))
    const second = schedule(stale, scope.signal)
    const third = schedule(async () => 'new')
    scope.abort()
    release()
    await expect(second).rejects.toMatchObject({ name: 'AbortError' })
    await first
    expect(stale).not.toHaveBeenCalled()
    await expect(third).resolves.toBe('new')
  })
})
