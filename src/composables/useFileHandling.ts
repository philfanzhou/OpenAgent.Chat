import { ref } from 'vue'
import { api } from '../api'
import type { ConversationRecord, MessageFile, PendingFile } from '../types'

interface FileHandlingOptions {
  getSelectedConversation: () => ConversationRecord | null
  notifyError: (error: unknown) => void
}

const textPreviewMediaTypes = new Set([
  'application/json',
  'application/xml',
  'text/xml',
  'image/svg+xml',
  'application/vnd.jgraph.mxfile',
])

export function isTextPreview(mediaType: string): boolean {
  return mediaType.startsWith('text/') || textPreviewMediaTypes.has(mediaType)
}

export function isMarkdownFile(mediaType: string, fileName?: string): boolean {
  return mediaType === 'text/markdown'
    || (!!fileName && mediaType === 'text/plain' && fileName.toLowerCase().endsWith('.md'))
}

export function isHtmlFile(mediaType: string, fileName?: string): boolean {
  const lower = fileName?.toLowerCase() ?? ''
  return mediaType === 'text/html'
    || (mediaType === 'text/plain' && (lower.endsWith('.html') || lower.endsWith('.htm')))
}

/** Text preview support, excluding HTML attachments that are rendered in a sandboxed iframe instead. */
function isPlainTextPreview(mediaType: string, fileName?: string): boolean {
  return isTextPreview(mediaType) && !isHtmlFile(mediaType, fileName)
}

export async function toMessageFile(item: PendingFile): Promise<MessageFile> {
  const asset = item.asset
  if (!asset) throw new Error('文件尚未上传完成')
  return {
    fileId: asset.fileId,
    fileName: asset.fileName,
    mediaType: asset.mediaType,
    length: asset.length,
    previewUrl: asset.mediaType.startsWith('image/') || isHtmlFile(asset.mediaType, asset.fileName)
      ? URL.createObjectURL(item.file)
      : undefined,
    previewText: asset.length <= 256 * 1024 && isPlainTextPreview(asset.mediaType, asset.fileName)
      ? await item.file.text()
      : undefined,
  }
}

export function useFileHandling(options: FileHandlingOptions) {
  const pendingFiles = ref<PendingFile[]>([])

  function handleFilesChange(files: PendingFile[]): void {
    const existing = new Map(pendingFiles.value.map(item => [item.id, item]))
    pendingFiles.value = files.map(item => existing.get(item.id) || item)
    for (const item of pendingFiles.value.filter(item => item.state === 'uploading' && !existing.has(item.id))) {
      void uploadPendingFile(item.id)
    }
  }

  function retryPendingFile(id: string): void {
    const file = pendingFiles.value.find(item => item.id === id)
    if (!file || file.state === 'uploading') return
    file.state = 'uploading'
    file.error = undefined
    void uploadPendingFile(id)
  }

  async function uploadPendingFile(id: string): Promise<void> {
    const pending = pendingFiles.value.find(item => item.id === id)
    if (!pending) return
    try {
      const asset = await api.uploadFile(pending.file)
      const current = pendingFiles.value.find(item => item.id === id)
      if (!current) return
      current.asset = asset
      current.state = 'ready'
    } catch (error) {
      const current = pendingFiles.value.find(item => item.id === id)
      if (!current) return
      current.state = 'failed'
      current.error = error instanceof Error ? error.message : '上传失败'
      options.notifyError(error)
    }
  }

  async function downloadFile(file: MessageFile): Promise<void> {
    const conversation = options.getSelectedConversation()
    if (!file.fileId || !conversation) return
    try {
      await api.downloadFile(file.fileId, file.fileName, conversation.conversationId)
    } catch (error) {
      options.notifyError(error)
    }
  }

  function clearPendingFiles(): void {
    pendingFiles.value = []
  }

  return {
    pendingFiles,
    handleFilesChange,
    retryPendingFile,
    downloadFile,
    clearPendingFiles,
  }
}
