import type { CatalogItem, PendingFile } from './types'

export function appendReference(files: PendingFile[], asset: CatalogItem): PendingFile[] {
  if (files.some(item => item.asset?.fileId === asset.fileId)) return files
  if (files.length >= 10) throw new Error('最多添加 10 个附件')
  if (asset.length > 100 * 1024 * 1024) throw new Error('单文件不能超过 100 MB')
  return [...files, { id: 'reference-' + asset.fileId, state: 'ready', asset }]
}
