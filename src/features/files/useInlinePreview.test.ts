import { afterEach, describe, expect, it, vi } from 'vitest'
import { effectScope, nextTick, reactive } from 'vue'
import { api } from './api'
import { useInlinePreview } from './useInlinePreview'

const file = { fileId: 'asset', fileName: 'a.png', mediaType: 'image/png', length: 24 }

afterEach(() => { vi.restoreAllMocks() })

describe('useInlinePreview', () => {
  it('leaves a supplied preview URL with its owner', () => {
    const load = vi.spyOn(api, 'loadFilePreview')
    const revoke = vi.spyOn(URL, 'revokeObjectURL')
    const scope = effectScope()
    const preview = scope.run(() => useInlinePreview({ file: { ...file, previewUrl: 'blob:message' } }))!
    expect(preview.url.value).toBe('blob:message')
    scope.stop()
    expect(load).not.toHaveBeenCalled()
    expect(revoke).not.toHaveBeenCalled()
  })

  it('releases a late response after unmount without publishing it', async () => {
    vi.spyOn(api, 'loadFilePreview').mockResolvedValue('blob:late')
    const revoke = vi.spyOn(URL, 'revokeObjectURL')
    const scope = effectScope()
    const preview = scope.run(() => useInlinePreview({ file, conversationId: 'a' }))!
    scope.stop()
    await nextTick()
    expect(preview.url.value).toBe('')
    expect(revoke).toHaveBeenCalledExactlyOnceWith('blob:late')
  })

  it('releases the previous URL on conversation change and the current one on unmount', async () => {
    const load = vi.spyOn(api, 'loadFilePreview').mockResolvedValueOnce('blob:a').mockResolvedValueOnce('blob:b')
    const revoke = vi.spyOn(URL, 'revokeObjectURL')
    const props = reactive({ file, conversationId: 'a' })
    const scope = effectScope()
    const preview = scope.run(() => useInlinePreview(props))!
    await nextTick()
    expect(preview.url.value).toBe('blob:a')
    props.conversationId = 'b'
    await nextTick()
    expect(load).toHaveBeenLastCalledWith('asset', 'b')
    expect(preview.url.value).toBe('blob:b')
    expect(revoke).toHaveBeenCalledExactlyOnceWith('blob:a')
    scope.stop()
    expect(revoke.mock.calls).toEqual([['blob:a'], ['blob:b']])
  })

  it('reports missing context and failed loads', async () => {
    const load = vi.spyOn(api, 'loadFilePreview').mockRejectedValue(new Error('failed'))
    const props = reactive({ file, conversationId: '' })
    const scope = effectScope()
    const preview = scope.run(() => useInlinePreview(props))!
    expect(preview.failed.value).toBe(true)
    expect(load).not.toHaveBeenCalled()
    props.conversationId = 'a'
    await nextTick()
    expect(load).toHaveBeenCalledOnce()
    expect(preview.failed.value).toBe(true)
    scope.stop()
  })
})
