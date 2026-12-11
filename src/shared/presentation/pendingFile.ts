import type { FileAsset } from '../contracts/wire'

export interface PendingFile {
  id: string
  file: File
  state: 'uploading' | 'ready' | 'failed'
  asset?: FileAsset
  error?: string
}
