import { afterEach, describe, expect, it, vi } from 'vitest'
import { isHtmlFile, isTextPreview, toMessageFile } from '../features/files/useFileHandling'
import type { PendingFile } from '../shared/presentation/pendingFile'

function readyFile(mediaType: string, content = 'hello', fileName = 'sample.txt'): PendingFile {
  const file = new File([content], fileName, { type: mediaType })
  return {
    id: 'pending-1',
    file,
    state: 'ready',
    asset: {
      fileId: 'file-1',
      tenantId: 'tenant-1',
      ownerUserId: 'user-1',
      fileName: file.name,
      mediaType,
      length: file.size,
      sha256: 'hash',
      objectKey: 'tenant-1/file-1',
      source: 'UserUpload',
      state: 'Ready',
      createdAt: '2026-08-20T00:00:00.000Z',
    },
  }
}

describe('file handling', () => {
  afterEach(() => {
    vi.restoreAllMocks()
  })

  it.each([
    ['text/plain', true],
    ['application/json', true],
    ['application/xml', true],
    ['text/xml', true],
    ['image/svg+xml', true],
    ['application/vnd.jgraph.mxfile', true],
    ['application/pdf', false],
    ['image/png', false],
  ])('classifies %s preview support', (mediaType, expected) => {
    expect(isTextPreview(mediaType)).toBe(expected)
  })

  it.each([
    ['text/html', 'report.html', true],
    ['text/html', undefined, true],
    ['text/plain', 'report.html', true],
    ['text/plain', 'report.htm', true],
    ['text/plain', 'REPORT.HTML', true],
    ['text/plain', 'sample.txt', false],
    ['text/markdown', 'note.html', false],
    ['application/pdf', 'report.html', false],
  ])('classifies html file %s %s', (mediaType, fileName, expected) => {
    expect(isHtmlFile(mediaType, fileName)).toBe(expected)
  })

  it('sends a history reference as metadata without creating a local file or fetching it', async () => {
    const create = vi.spyOn(URL, 'createObjectURL')
    const asset = { fileName: 'a.png', fileId: 'id-a', mediaType: 'image/png', length: 512 }
    const projected = await toMessageFile({
      id: 'ref', state: 'ready', asset,
    })
    expect(projected).toEqual(asset)
    expect(create).not.toHaveBeenCalled()
  })

  it('creates an object URL for html previews without eager text', async () => {
    const createObjectURL = vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:preview')

    const result = await toMessageFile(readyFile('text/html', '<p>hello</p>', 'report.html'))

    expect(result.previewUrl).toBe('blob:preview')
    expect(result.previewText).toBeUndefined()
    expect(createObjectURL).toHaveBeenCalledOnce()
  })

  it('preserves uploaded asset metadata and text preview', async () => {
    const result = await toMessageFile(readyFile('text/plain'))

    expect(result).toMatchObject({
      fileId: 'file-1',
      fileName: 'sample.txt',
      mediaType: 'text/plain',
      previewText: 'hello',
    })
  })

  it('rejects a missing history reference instead of sending an empty file', async () => {
    await expect(toMessageFile({ id: 'failed', state: 'failed' })).rejects.toThrow('文件尚未上传完成')
  })

  it('creates an object URL for image previews', async () => {
    const createObjectURL = vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:preview')

    const result = await toMessageFile(readyFile('image/png'))

    expect(result.previewUrl).toBe('blob:preview')
    expect(createObjectURL).toHaveBeenCalledOnce()
  })

  it('keeps the uploaded image metadata when the browser cannot create a preview URL', async () => {
    vi.spyOn(URL, 'createObjectURL').mockImplementationOnce(() => { throw new Error('preview unavailable') })
    const result = await toMessageFile(readyFile('image/png'))
    expect(result).toEqual({ fileId: 'file-1', fileName: 'sample.txt', mediaType: 'image/png', length: 5 })
  })

  it('rejects files that have not completed uploading', async () => {
    const pending = readyFile('text/plain')
    pending.asset = undefined

    await expect(toMessageFile(pending)).rejects.toThrow('文件尚未上传完成')
  })
})
