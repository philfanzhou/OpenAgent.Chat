import { ref, watch } from 'vue'
import type { MessageFile } from '../../shared/contracts/types'
import { api } from './api'

export function useInlinePreview(props: { file: MessageFile; conversationId?: string }) {
  const url = ref('')
  const failed = ref(false)

  watch(
    [() => props.file.previewUrl, () => props.file.fileId, () => props.conversationId],
    async ([previewUrl, fileId, conversationId], _, onCleanup) => {
      url.value = previewUrl || ''
      failed.value = false
      // The message owns any URL it supplies. Only revoke URLs we fetched here.
      if (previewUrl) return
      if (!fileId || !conversationId) {
        failed.value = true
        return
      }

      let disposed = false
      let ownedUrl: string | undefined
      onCleanup(() => {
        disposed = true
        if (ownedUrl) URL.revokeObjectURL(ownedUrl)
      })
      try {
        ownedUrl = await api.loadFilePreview(fileId, conversationId)
        if (disposed) URL.revokeObjectURL(ownedUrl)
        else url.value = ownedUrl
      } catch {
        if (!disposed) failed.value = true
      }
    },
    { immediate: true },
  )

  function openInNewTab(): void {
    if (url.value) window.open(url.value, '_blank', 'noopener')
  }

  return { url, failed, openInNewTab }
}
