import type { FileAsset } from '../../shared/contracts/wire'

export interface PendingFile {
  id: string
  file: File
  state: 'uploading' | 'ready' | 'failed'
  asset?: FileAsset
  error?: string
}
