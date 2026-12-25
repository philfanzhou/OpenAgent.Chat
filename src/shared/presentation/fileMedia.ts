const textPreviewMediaTypes = new Set([
  'application/json',
  'application/xml',
  'text/xml',
  'image/svg+xml',
  'application/vnd.jgraph.mxfile',
])

export function isTextPreview(mediaType: string): boolean {
  return mediaType.startsWith('text/') || textPreviewMediaTypes.has(mediaType)
}

export function isMarkdownFile(mediaType: string, fileName?: string): boolean {
  return mediaType === 'text/markdown'
    || (!!fileName && mediaType === 'text/plain' && fileName.toLowerCase().endsWith('.md'))
}

export function isHtmlFile(mediaType: string, fileName?: string): boolean {
  const lower = fileName?.toLowerCase() ?? ''
  return mediaType === 'text/html'
    || (mediaType === 'text/plain' && (lower.endsWith('.html') || lower.endsWith('.htm')))
}

/** PDF 由浏览器内置阅读器渲染，用 iframe + blob URL 即可完整预览。 */
export function isPdfFile(mediaType: string, fileName?: string): boolean {
  const lower = fileName?.toLowerCase() ?? ''
  return mediaType === 'application/pdf'
    || (mediaType === 'application/octet-stream' && lower.endsWith('.pdf'))
}

const officeExtensions = new Set(['.doc', '.docx', '.xls', '.xlsx', '.ppt', '.pptx', '.odt', '.ods', '.odp'])
const officeMediaPrefixes = [
  'application/vnd.openxmlformats-officedocument.',
  'application/vnd.ms-excel',
  'application/vnd.ms-powerpoint',
  'application/msword',
  'application/vnd.oasis.opendocument.',
]

/** Office 文档浏览器无法原生渲染：可上传、可下载、Agent 可读，但不提供在线预览。 */
export function isOfficeFile(mediaType: string, fileName?: string): boolean {
  const lower = fileName?.toLowerCase() ?? ''
  const ext = lower.slice(lower.lastIndexOf('.'))
  return officeMediaPrefixes.some(prefix => mediaType.startsWith(prefix))
    || (mediaType === 'application/octet-stream' && officeExtensions.has(ext))
}
