import type { Component, InjectionKey } from 'vue'

export const chatFilePreview: InjectionKey<{
  InlineMarkdown: Component
  FilePreviewDialog: Component
  /** 在消息正文位置内嵌渲染 HTML 产物（如行情图表），见 components/InlineHtmlArtifact.vue。 */
  InlineHtmlArtifact: Component
  clearImagePreviewCache: () => void
}> = Symbol('chatFilePreview')
