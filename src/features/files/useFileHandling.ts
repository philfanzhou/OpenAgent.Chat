import { ref } from 'vue'
import { api } from './api'
import type { ConversationRecord, MessageFile } from '../../shared/presentation/conversation'
import type { PendingFile } from './types'

interface FileHandlingOptions {
  getSelectedConversation: () => ConversationRecord | null
  notifyError: (error: unknown) => void
}

import { isHtmlFile, isTextPreview } from '../../shared/presentation/fileMedia'
export { isHtmlFile, isMarkdownFile, isTextPreview } from '../../shared/presentation/fileMedia'

/** Text preview support, excluding HTML attachments that are rendered in a sandboxed iframe instead. */
function isPlainTextPreview(mediaType: string, fileName?: string): boolean {
  return isTextPreview(mediaType) && !isHtmlFile(mediaType, fileName)
}

export async function toMessageFile(item: PendingFile): Promise<MessageFile> {
  const asset = item.asset
  if (!asset?.fileId || item.state !== 'ready') throw new Error('文件尚未上传完成')
  const { fileId, fileName, mediaType, length } = asset
  const messageFile: MessageFile = { fileId, fileName, mediaType, length }
  if (!item.file) return messageFile
  try {
    if (mediaType.startsWith('image/') || isHtmlFile(mediaType, fileName)) {
      messageFile.previewUrl = URL.createObjectURL(item.file)
    }
    if (length <= 256 * 1024 && isPlainTextPreview(mediaType, fileName)) {
      messageFile.previewText = await item.file.text()
    }
  } catch {
    // The upload is complete. A missing local preview must not discard the user's message.
  }
  return messageFile
}

/**
 * Pending file upload state and conversation file helpers: tracks uploads,
 * downloads files on demand.
 */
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
    if (!file?.file || file.state === 'uploading') return
    file.state = 'uploading'
    file.error = undefined
    void uploadPendingFile(id)
  }

  async function uploadPendingFile(id: string): Promise<void> {
    const pending = pendingFiles.value.find(item => item.id === id)
    if (!pending?.file) return
    try {
      const asset = await api.uploadFile(pending.file)
      // The draft can be parked in another conversation while this upload completes.
      pending.asset = asset
      pending.state = 'ready'
    } catch (error) {
      pending.state = 'failed'
      pending.error = error instanceof Error ? error.message : '上传失败'
      if (pendingFiles.value.includes(pending)) options.notifyError(error)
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
