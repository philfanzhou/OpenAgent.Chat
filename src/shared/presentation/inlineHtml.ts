import type { MessageFile } from './conversation'
import { isHtmlFile } from './fileMedia'
import { isInlineMediaFile } from './inlineMedia'

type InlineHtmlCandidate = Pick<MessageFile, 'fileName' | 'mediaType'> & { fileId?: string }

/** 助手消息里可直接内联渲染的 HTML 文件：text/html（或 .html/.htm 的 text/plain）且已有 fileId。 */
export function isInlineHtmlFile(file: InlineHtmlCandidate): boolean {
  return Boolean(file.fileId) && isHtmlFile(file.mediaType, file.fileName)
}

export const INLINE_HTML_MESSAGE_SOURCE = 'openagent.inline-html'
export const INLINE_HTML_DEFAULT_HEIGHT = 560
export const INLINE_HTML_MIN_HEIGHT = 160
export const INLINE_HTML_MAX_HEIGHT = 4000

/**
 * 解析内联 HTML 通过 postMessage 上报的高度：
 *   parent.postMessage({ source: 'openagent.inline-html', type: 'height', height: 1200 }, '*')
 * 非法/越界值返回 null，由调用方忽略。
 */
export function parseInlineHtmlHeight(data: unknown): number | null {
  if (!data || typeof data !== 'object') return null
  const message = data as { source?: unknown; type?: unknown; height?: unknown }
  if (message.source !== INLINE_HTML_MESSAGE_SOURCE || message.type !== 'height') return null
  const height = message.height
  if (typeof height !== 'number' || !Number.isFinite(height) || height <= 0) return null
  return clampInlineHtmlHeight(height)
}

export function clampInlineHtmlHeight(height: number): number {
  return Math.min(INLINE_HTML_MAX_HEIGHT, Math.max(INLINE_HTML_MIN_HEIGHT, Math.ceil(height)))
}

/** 把助手消息的文件分成「内联 HTML」「内联媒体（图片/音频）」与「可下载卡片」三组，内联的不再重复出现在附件区。 */
export function partitionAssistantFiles<T extends InlineHtmlCandidate>(files?: readonly T[]) {
  const inlineHtml: T[] = []
  const inlineMedia: T[] = []
  const downloads: T[] = []
  for (const file of files ?? []) {
    if (isInlineHtmlFile(file)) inlineHtml.push(file)
    else if (isInlineMediaFile(file)) inlineMedia.push(file)
    else downloads.push(file)
  }
  return { inlineHtml, inlineMedia, downloads }
}
