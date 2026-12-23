import { MemoryStorage } from './test-utils/memoryStorage'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { loadHealthCheckCache, mergeChecksWithSeed, saveHealthCheckCache, type CheckItem, type HealthCheckCache } from './features/diagnostics/healthCheckCache'

beforeEach(() => {
  vi.stubGlobal('sessionStorage', new MemoryStorage())
})

const sampleCache: HealthCheckCache = {
  ranAt: '2026-08-13T06:30:00.000Z',
  checks: [
    { key: 'engine', group: 'services', name: 'Engine 服务', detail: 'http://localhost:5208 · 总耗时 8 ms', status: 'ok', latencyMs: 8 },
    { key: 'catalog', group: 'data', name: 'Agent 目录', detail: '2 个可见 Agent', status: 'ok', latencyMs: 4 },
  ],
}

describe('health check cache', () => {
  it('round-trips the last run through storage', () => {
    saveHealthCheckCache('alice', sampleCache)

    expect(loadHealthCheckCache('alice')).toEqual(sampleCache)
  })

  it('ignores results from another account and unscoped legacy entries', () => {
    saveHealthCheckCache('alice', sampleCache)
    expect(loadHealthCheckCache('bob')).toBeNull()
    sessionStorage.setItem('openagent.health-check.cache', JSON.stringify(sampleCache))
    expect(loadHealthCheckCache('alice')).toBeNull()
  })

  it('tolerates blocked storage access', () => {
    Object.defineProperty(globalThis, 'sessionStorage', { configurable: true, get() { throw new Error('denied') } })
    try {
      saveHealthCheckCache('alice', sampleCache)
      expect(loadHealthCheckCache('alice')).toBeNull()
    } finally {
      vi.unstubAllGlobals()
    }
  })

  it('returns null when nothing has been cached', () => {
    expect(loadHealthCheckCache('alice')).toBeNull()
  })

  it('returns null for corrupted JSON', () => {
    sessionStorage.setItem('openagent.health-check.cache', '{not json')

    expect(loadHealthCheckCache('alice')).toBeNull()
  })

  it('returns null for an unexpected shape', () => {
    sessionStorage.setItem('openagent.health-check.cache', JSON.stringify({ ranAt: 42, checks: 'nope' }))

    expect(loadHealthCheckCache('alice')).toBeNull()
  })

  it('aligns cached checks with the current seed items', () => {
    const seed: CheckItem[] = [
      { key: 'engine', group: 'services', name: 'Engine 服务', detail: '待检测', status: 'idle' },
      { key: 'router', group: 'services', name: 'Router 服务', detail: '待检测', status: 'idle' },
      { key: 'catalog', group: 'data', name: 'Agent 目录', detail: '待检测', status: 'idle' },
    ]
    const cached: CheckItem[] = [
      { key: 'engine', group: 'services', name: 'Engine 服务', detail: 'http://localhost:5208 · 总耗时 8 ms', status: 'ok', latencyMs: 8 },
      { key: 'legacy', group: 'services', name: 'Legacy', detail: 'gone', status: 'error' },
    ]

    const merged = mergeChecksWithSeed(seed, cached)

    expect(merged).toEqual([
      { key: 'engine', group: 'services', name: 'Engine 服务', detail: 'http://localhost:5208 · 总耗时 8 ms', status: 'ok', latencyMs: 8 },
      { key: 'router', group: 'services', name: 'Router 服务', detail: '待检测', status: 'idle' },
      { key: 'catalog', group: 'data', name: 'Agent 目录', detail: '待检测', status: 'idle' },
    ])
    expect(merged.some(item => item.key === 'legacy')).toBe(false)
  })
})
