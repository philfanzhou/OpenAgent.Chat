/** 内联图片 ![alt](inner)，inner 支持 url、<url> 及带标题形式。 */
const INLINE_IMAGE_PATTERN = /(!\[[^\]]*\]\()([^)]*)(\))/g
/** 引用式定义行 [id]: src（可选引用块标记）。 */
const REFERENCE_DEF_PATTERN = /^([ \t]*(?:>[ \t]*)?\[[^\]]+\]:[ \t]*)([^\s]+)/gm

/** 从内联图片括号内容中取出纯 src：剥离尖括号与标题。 */
function cleanInlineImageSrc(inner: string): string {
  const trimmed = inner.trim()
  if (trimmed.startsWith('<')) {
    const end = trimmed.indexOf('>')
    return end >= 0 ? trimmed.slice(1, end) : trimmed.slice(1)
  }
  return trimmed.match(/^\S+/)?.[0] ?? ''
}

/** 收集 markdown 源文中全部图片引用（内联 + 引用式定义），去重保序。 */
export function extractImageRefs(markdown: string): string[] {
  const refs: string[] = []
  for (const match of markdown.matchAll(INLINE_IMAGE_PATTERN)) {
    const src = cleanInlineImageSrc(match[2] ?? '')
    if (src && !refs.includes(src)) refs.push(src)
  }
  for (const match of markdown.matchAll(REFERENCE_DEF_PATTERN)) {
    const src = match[2]
    if (src && !refs.includes(src)) refs.push(src)
  }
  return refs
}

/** 用 lookup 命中的 URL 重写 markdown 中命中的图片引用，未命中保持原样。 */
export function rewriteMarkdownImages(
  markdown: string,
  lookup: (src: string) => string | undefined,
): string {
  let result = markdown.replace(INLINE_IMAGE_PATTERN, (whole, lead: string, inner: string, tail: string) => {
    const replacement = lookup(cleanInlineImageSrc(inner))
    return replacement ? `${lead}${replacement}${tail}` : whole
  })
  result = result.replace(REFERENCE_DEF_PATTERN, (whole, lead: string, src: string) => {
    const replacement = lookup(src)
    return replacement ? `${lead}${replacement}` : whole
  })
  return result
}

export function isSelfContainedImageRef(src: string): boolean {
  const candidate = src.trim().toLowerCase()
  return candidate.startsWith('http://')
    || candidate.startsWith('https://')
    || candidate.startsWith('data:')
    || candidate.startsWith('#')
}

/** 构造 markdown 图片缓存键：键为 `${messageId}|${selfObjectKey ?? ''}|${src}`。 */
export function markdownImageCacheKey(messageId: string, selfObjectKey: string | undefined, src: string): string {
  return `${messageId}|${selfObjectKey ?? ''}|${src}`
}
