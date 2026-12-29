import { ApiError, fetchObjectUrl, jsonInit, request, send, uploadForm } from '../../shared/api/http'
import type { FileAsset } from '../../shared/contracts/types'
import type { CatalogItem, CatalogSource } from './types'

const base = '/api/v1/agent/files'

export const fileCatalog = {
  async list(source: CatalogSource, keyword: string, skip: number, signal: AbortSignal) {
    const query = new URLSearchParams({ source, keyword, skip: String(skip), take: '20' })
    try {
      const page = await request<{ items: CatalogItem[]; nextSkip?: number | null }>(base + '/catalog?' + query, { signal })
      if (!Array.isArray(page?.items)) throw new Error('文件列表响应无效，请刷新后重试。')
      return page
    } catch (error) {
      // Older Engines interpret "catalog" as the ID of an individual file.
      if (error instanceof ApiError && error.status === 404) {
        throw new Error('当前服务未提供文件中心，可返回原对话查看附件。', { cause: error })
      }
      throw error
    }
  },
  reference(fileId: string, conversationId?: string) {
    return request<CatalogItem>(base + '/' + encodeURIComponent(fileId) + '/reference',
      jsonInit('POST', { conversationId: conversationId ?? null }))
  },
  share(fileId: string, mode: string) {
    return request<{ shareId: string; url: string; expiresAt: string }>(
      base + '/' + encodeURIComponent(fileId) + '/share', jsonInit('POST', { mode }))
  },
  revoke(shareId: string) {
    return request<void>(base + '/shares/' + encodeURIComponent(shareId), { method: 'DELETE' })
  },
  async content(fileId: string, signal: AbortSignal, preview = false) {
    const response = await send(base + '/catalog/' + encodeURIComponent(fileId) + '/content' + (preview ? '?preview=true' : ''), { signal })
    return response.blob()
  },
}

function fileContentUrl(fileId: string, conversationId: string): string {
  return `/api/v1/agent/files/${encodeURIComponent(fileId)}/content?conversationId=${encodeURIComponent(conversationId)}`
}

export const api = {
  uploadFile(file: File): Promise<FileAsset> {
    return uploadForm<FileAsset>('/api/v1/agent/files', file)
  },

  loadFilePreview(fileId: string, conversationId: string, signal?: AbortSignal): Promise<string> {
    return fetchObjectUrl(fileContentUrl(fileId, conversationId), signal)
  },

  async loadPdfPreview(fileId: string, conversationId: string, signal: AbortSignal): Promise<string> {
    const response = await send(fileContentUrl(fileId, conversationId), { signal })
    const blob = await response.blob()
    const type = blob.type.split(';', 1)[0].trim()
    if ((type !== 'application/pdf' && type !== 'application/octet-stream')
      || await blob.slice(0, 5).text() !== '%PDF-') {
      throw new Error('文件内容与 PDF 格式不符')
    }
    // 避免浏览器将按扩展名识别的二进制文件当成下载。
    return URL.createObjectURL(blob.slice(0, blob.size, 'application/pdf'))
  },

  async loadObjectPreview(objectKey: string, conversationId?: string, signal?: AbortSignal): Promise<string> {
    const query = new URLSearchParams({ path: objectKey })
    if (conversationId) query.set('conversationId', conversationId)
    return fetchObjectUrl(`/api/v1/agent/files/object?${query.toString()}`, signal)
  },

  async readFileText(fileId: string, conversationId: string, signal?: AbortSignal): Promise<string> {
    const response = await send(fileContentUrl(fileId, conversationId), { signal })
    return await response.text()
  },

  async downloadFile(fileId: string, fileName: string, conversationId: string): Promise<void> {
    const response = await send(
      `/api/v1/agent/files/${encodeURIComponent(fileId)}/download?conversationId=${encodeURIComponent(conversationId)}`,
    )
    const url = URL.createObjectURL(await response.blob())
    const anchor = document.createElement('a')
    anchor.href = url
    anchor.download = fileName
    anchor.click()
    URL.revokeObjectURL(url)
  }
}
