import { describe, expect, it } from 'vitest'
import { ref } from 'vue'
import { appendReference, useFileDrafts } from './drafts'
import type { CatalogItem, PendingFile } from './types'

const item: CatalogItem = {
  fileId: 'file-a', fileName: 'report.txt', length: 4, mediaType: 'text/plain', source: 'uploads',
  createdAt: '2026-12-01T12:00:00Z',
}

describe('file center drafts', () => {
  it('keeps the unsent, A and B drafts separate across navigation, uploads and logout', () => {
    const id = ref<string>()
    const text = ref('new')
    const files = ref<PendingFile[]>([])
    const drafts = useFileDrafts(() => id.value, text, files)
    id.value = 'a'
    text.value = 'draft A'
    files.value = [{ id: 'local', file: new File(['text'], 'report.txt'), state: 'uploading' }]
    const uploading = files.value[0]!
    id.value = 'b'
    expect(text.value).toBe('')
    expect(files.value).toHaveLength(0)
    files.value = appendReference(files.value, item)
    uploading.state = 'failed'
    expect(files.value[0]?.state).toBe('ready')
    id.value = 'a'
    expect(text.value).toBe('draft A')
    expect(files.value[0]?.state).toBe('failed')
    id.value = undefined
    expect(text.value).toBe('new')
    id.value = 'b'
    expect(files.value[0]?.asset?.fileId).toBe('file-a')
    drafts.clear()
    id.value = 'a'
    expect(files.value).toEqual([])
    expect(text.value).toBe('')
  })

  it('deduplicates by ID and enforces the composer limits for historical files', () => {
    const first = appendReference([], item)
    expect(appendReference(first, item)).toBe(first)
    expect(appendReference(first, { ...item, fileId: 'b' })).toHaveLength(2)
    expect(() => appendReference([], { ...item, length: 100 * 1024 ** 2 + 1 })).toThrow('100 MB')
    expect(() => appendReference(Array(10).fill(first[0]), { ...item, fileId: 'b' })).toThrow('10')
  })
})
