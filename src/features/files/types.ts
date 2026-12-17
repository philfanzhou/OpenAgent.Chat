import type { FileAsset } from '../../shared/contracts/wire'

export type CatalogSource = 'all' | 'uploads' | 'outputs' | 'shares'
export type ShareStatus = 'active' | 'revoked' | 'expired' | 'exhausted'

export interface CatalogItem extends Pick<FileAsset, 'fileId' | 'fileName' | 'mediaType' | 'length' | 'createdAt'> {
  source: CatalogSource
  conversationId?: string | null
  messageId?: string | null
  shareId?: string | null
  expiresAt?: string | null
  status?: ShareStatus | null
}

export * from '../../shared/presentation/pendingFile'
