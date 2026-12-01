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

