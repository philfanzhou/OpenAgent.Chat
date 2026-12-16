import { schedulePreview } from './previewQueue'
export { extractImageRefs, rewriteMarkdownImages } from '../../shared/presentation/markdownImages'
import { api } from './api'
import type { MessageFile } from '../../shared/presentation/conversation'

import { isSelfContainedImageRef } from '../../shared/presentation/markdownImages'
export { isSelfContainedImageRef } from '../../shared/presentation/markdownImages'


/**
 * 以 baseKey 的父目录为基准解析相对引用，得到对象键。
 * 引用越出键根目录（.. 超出顶层）或为绝对路径时返回 undefined；
 * 租户分区校验由服务端 /files/object 端点最终强制执行。
 */
export function resolveRelativeObjectKey(baseKey: string, ref: string): string | undefined {
  if (!baseKey || !ref || ref.trim().startsWith('/')) return undefined
  const segments = baseKey.split('/').slice(0, -1)
  for (const segment of ref.replaceAll('\\', '/').split('/')) {
    if (!segment || segment === '.') continue
    if (segment === '..') {
      if (!segments.length) return undefined
      segments.pop()
      continue
    }
    segments.push(segment)
  }
  const resolved = segments.join('/')
  return resolved && resolved !== baseKey ? resolved : undefined
}

function basename(path: string): string {
  const normalized = path.replaceAll('\\', '/')
  const last = normalized.lastIndexOf('/')
  return last >= 0 ? normalized.slice(last + 1) : normalized
}

/** blob URL 缓存：同一 fileId/objectKey 在会话内只拉取一次；失败条目移除以便重试。 */
const blobUrlCache = new Map<string, Promise<string>>()

/** Reuse an inline preview when opening its attachment. The conversation owns that URL. */
export function cachedInlineImage(conversationId: string, fileId: string) {
  return blobUrlCache.get(`file:${conversationId}:${fileId}`)
}

/** 清理鉴权图片的 blob URL，切换身份时避免旧会话内容残留在页面内存中。 */
export function clearImagePreviewCache(): void {
  for (const pending of blobUrlCache.values()) {
    void pending.then(url => URL.revokeObjectURL(url)).catch(() => undefined)
  }
  blobUrlCache.clear()
}

async function cacheBlob(key: string, loader: () => Promise<string>): Promise<string> {
  let cached = blobUrlCache.get(key)
  if (!cached) {
    cached = loader().catch(error => {
      if (blobUrlCache.get(key) === cached) blobUrlCache.delete(key)
      throw error
    })
    blobUrlCache.set(key, cached)
  }
  return cached
}

export interface MarkdownImageResolverContext {
  signal?: AbortSignal
  conversationId?: string
  /** 被预览 markdown 自身的对象键，相对引用以它的父目录为基准解析。 */
  selfObjectKey?: string
  /** 同消息/会话内的候选文件，按文件名匹配引用。 */
  siblingFiles: MessageFile[]
}

export interface MarkdownImageResolver {
  resolve(src: string): Promise<string | undefined>
}

/**
 * 将 markdown 图片引用解析为带鉴权 fetch 得到的 blob URL：
 * 1) http(s)/data/锚点原样保留（返回 undefined 表示不重写）；
 * 2) 文件名匹配会话文件 → /files/{id}/content；
 * 3) 相对路径基于 selfObjectKey 解析对象键 → /files/object；
 * 4) 均失败返回 undefined，渲染保留原引用。
 */
export function createImageResolver(context: MarkdownImageResolverContext): MarkdownImageResolver {
  const byName = new Map<string, MessageFile>()
  for (const file of context.siblingFiles) {
    const name = basename(file.fileName).toLowerCase()
    if (name && !byName.has(name)) byName.set(name, file)
  }

  async function resolve(src: string): Promise<string | undefined> {
    if (!src || isSelfContainedImageRef(src)) return undefined

    const sibling = byName.get(basename(src).toLowerCase())
    if (sibling?.fileId && context.conversationId) {
      return cacheBlob(`file:${context.conversationId}:${sibling.fileId}`, () =>
        schedulePreview(() => api.loadFilePreview(sibling.fileId!, context.conversationId!, context.signal), context.signal))
    }

    if (context.selfObjectKey) {
      const objectKey = resolveRelativeObjectKey(context.selfObjectKey, src)
      if (objectKey) {
        return cacheBlob(`obj:${context.conversationId}:${objectKey}`, () =>
          schedulePreview(() => api.loadObjectPreview(objectKey, context.conversationId, context.signal), context.signal))
      }
    }
    return undefined
  }

  return { resolve }
}
