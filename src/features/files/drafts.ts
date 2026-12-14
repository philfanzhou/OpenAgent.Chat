import { watch, type Ref } from 'vue'
import type { CatalogItem, PendingFile } from './types'

export function useFileDrafts(currentId: () => string | undefined, text: Ref<string>, files: Ref<PendingFile[]>) {
  const drafts = new Map<string | undefined, { text: string; files: PendingFile[] }>()
  watch(currentId, (id, previous) => {
    if (text.value || files.value.length) drafts.set(previous, { text: text.value, files: files.value })
    else drafts.delete(previous)
    const draft = drafts.get(id)
    text.value = draft?.text ?? ''
    files.value = draft?.files ?? []
    drafts.delete(id)
  }, { flush: 'sync' })

  return {
    clear() {
      drafts.clear()
      text.value = ''
      files.value = []
    },
    discard(id: string) { drafts.delete(id) },
  }
}

export function appendReference(files: PendingFile[], asset: CatalogItem): PendingFile[] {
  if (files.some(item => item.asset?.fileId === asset.fileId)) return files
  if (files.length >= 10) throw new Error('最多添加 10 个附件')
  if (asset.length > 100 * 1024 * 1024) throw new Error('单文件不能超过 100 MB')
  return [...files, { id: 'reference-' + asset.fileId, state: 'ready', asset }]
}
