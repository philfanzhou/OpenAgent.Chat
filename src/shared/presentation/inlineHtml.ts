import type { ConversationMessage, MessageFile } from './conversation'

/** 是否为可在消息内直接以 iframe 渲染的 HTML 文件。 */
export function isInlinableHtmlFile(file: MessageFile): boolean {
  if (!file.fileId) return false
  const lower = file.fileName?.toLowerCase() ?? ''
  return file.mediaType === 'text/html'
    || (file.mediaType === 'text/plain' && (lower.endsWith('.html') || lower.endsWith('.htm')))
}

/** 消息中需要内嵌渲染的 HTML 文件，保持原顺序。 */
export function inlineHtmlFiles(message: ConversationMessage): MessageFile[] {
  return (message.files ?? []).filter(isInlinableHtmlFile)
}

/** 仍以卡片形式列出的文件（已内嵌的 HTML 不重复出现在下载列表）。 */
export function downloadableFiles(message: ConversationMessage): MessageFile[] {
  return (message.files ?? []).filter(file => !isInlinableHtmlFile(file))
}

/**
 * 内嵌 HTML（iframe）高度自适应：沙箱文档无法被父页面测量，
 * 约定由文档通过 postMessage 主动上报内容高度。
 *
 * 消息格式：{ source: 'openagent.inline-html', type: 'height', height: <px> }
 * 第三方 HTML 不上报时，iframe 保持 CSS 默认高度。
 */
export const INLINE_HTML_HEIGHT_MESSAGE = 'openagent.inline-html'
export const INLINE_HTML_HEIGHT_EVENT = 'height'

/** 内嵌 iframe 的最小/最大高度，防止异常上报把消息撑坏。 */
export const INLINE_HTML_MIN_HEIGHT = 160
export const INLINE_HTML_MAX_HEIGHT = 4000
/** 文档未上报高度时的默认高度（第三方 HTML / 旧文件）：按一屏可见的常见报告尺寸取值。 */
export const INLINE_HTML_DEFAULT_HEIGHT = 560

export interface InlineHtmlHeightMessage {
  source: typeof INLINE_HTML_HEIGHT_MESSAGE
  type: typeof INLINE_HTML_HEIGHT_EVENT
  height: number
}

/** 解析 postMessage 数据；非约定格式返回 undefined。 */
export function parseInlineHtmlHeight(data: unknown): number | undefined {
  if (!data || typeof data !== 'object') return undefined
  const message = data as Partial<InlineHtmlHeightMessage>
  if (message.source !== INLINE_HTML_HEIGHT_MESSAGE || message.type !== INLINE_HTML_HEIGHT_EVENT) return undefined
  if (typeof message.height !== 'number' || !Number.isFinite(message.height) || message.height <= 0) return undefined
  return clampInlineHtmlHeight(message.height)
}

export function clampInlineHtmlHeight(height: number): number {
  return Math.min(INLINE_HTML_MAX_HEIGHT, Math.max(INLINE_HTML_MIN_HEIGHT, Math.ceil(height)))
}
