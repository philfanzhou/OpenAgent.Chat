import type { MessageFile } from './conversation'

type InlineMediaCandidate = Pick<MessageFile, 'fileName' | 'mediaType'> & { fileId?: string }

const imageExtensions = new Set(['.jpg', '.jpeg', '.png', '.gif', '.webp', '.bmp', '.avif', '.svg'])
const audioExtensions = new Set(['.mp3', '.wav', '.ogg', '.oga', '.m4a', '.aac', '.flac', '.opus'])

function extensionOf(fileName?: string): string {
  const lower = fileName?.toLowerCase() ?? ''
  const dot = lower.lastIndexOf('.')
  return dot >= 0 ? lower.slice(dot) : ''
}

/** 助手消息里可直接内联展示的图片：image/*（或按扩展名识别的图片），且已有 fileId。 */
export function isInlineImageFile(file: InlineMediaCandidate): boolean {
  if (!file.fileId) return false
  return file.mediaType.startsWith('image/') || imageExtensions.has(extensionOf(file.fileName))
}

/** 助手消息里可直接内联播放的音频：audio/*（或 mp3/wav/ogg/m4a…），且已有 fileId。 */
export function isInlineAudioFile(file: InlineMediaCandidate): boolean {
  if (!file.fileId) return false
  return file.mediaType.startsWith('audio/') || audioExtensions.has(extensionOf(file.fileName))
}

/** 可内联的媒体（图片 + 音频）；HTML 报告另见 isInlineHtmlFile。 */
export function isInlineMediaFile(file: InlineMediaCandidate): boolean {
  return isInlineImageFile(file) || isInlineAudioFile(file)
}

export type InlineMediaKind = 'image' | 'audio'

export function inlineMediaKind(file: InlineMediaCandidate): InlineMediaKind | null {
  if (isInlineImageFile(file)) return 'image'
  if (isInlineAudioFile(file)) return 'audio'
  return null
}
