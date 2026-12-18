import type { MessageFile } from './types'
import { isInlineMediaFile } from './inlineMedia'

type InlineHtmlCandidate = Pick<MessageFile, 'fileName' | 'mediaType'> & { fileId?: string }

/** 助手消息里可直接内联渲染的 HTML 文件判定：text/html，或 .html/.htm 命名的 text/plain。 */
export function isInlineHtmlFile(file: InlineHtmlCandidate): boolean {
  if (!file.fileId) return false
  const name = (file.fileName || '').toLowerCase()
  return file.mediaType === 'text/html'
    || (file.mediaType === 'text/plain' && (name.endsWith('.html') || name.endsWith('.htm')))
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

/** 把助手消息的文件分成「内联 HTML」与「可下载卡片」两组，HTML 不再重复出现在附件区。 */
export function partitionAssistantFiles(
  files: InlineHtmlCandidate[] | undefined,
): { inlineHtml: InlineHtmlCandidate[]; inlineMedia: InlineHtmlCandidate[]; downloads: InlineHtmlCandidate[] } {
  const list = files ?? []
  return {
    inlineHtml: list.filter(isInlineHtmlFile),
    inlineMedia: list.filter(file => !isInlineHtmlFile(file) && isInlineMediaFile(file)),
    downloads: list.filter(file => !isInlineHtmlFile(file) && !isInlineMediaFile(file)),
  }
}
