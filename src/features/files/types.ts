import type { FileAsset } from '../../shared/contracts/wire'

export type CatalogSource = 'uploads' | 'outputs' | 'shares'
export type ShareStatus = 'active' | 'revoked' | 'expired' | 'exhausted'

export interface CatalogItem extends Pick<FileAsset, 'fileId' | 'fileName' | 'mediaType' | 'length' | 'createdAt'> {
  source: CatalogSource
  conversationId?: string | null
  messageId?: string | null
  shareId?: string | null
  expiresAt?: string | null
  status?: ShareStatus | null
}

export interface PendingFile {
  id: string
  /** 历史引用没有本地副本，不构造空的 File 或重新上传。 */
  file?: File
  state: 'uploading' | 'ready' | 'failed'
  asset?: FileAsset | CatalogItem
  error?: string
}
