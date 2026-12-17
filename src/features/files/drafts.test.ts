import { describe, expect, it } from 'vitest'
import { appendReference } from './drafts'
import type { CatalogItem } from './types'

const item: CatalogItem = {
  fileId: 'file-a', fileName: 'report.txt', length: 4, mediaType: 'text/plain', source: 'uploads',
  createdAt: '2026-12-01T12:00:00Z',
}

describe('file center drafts', () => {
  it('deduplicates by ID and enforces the composer limits for historical files', () => {
    const first = appendReference([], item)
    expect(appendReference(first, item)).toBe(first)
    expect(appendReference(first, { ...item, fileId: 'b' })).toHaveLength(2)
    expect(() => appendReference([], { ...item, length: 100 * 1024 ** 2 + 1 })).toThrow('100 MB')
    expect(() => appendReference(Array(10).fill(first[0]), { ...item, fileId: 'b' })).toThrow('10')
  })
})
