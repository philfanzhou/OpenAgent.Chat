import type { Component, InjectionKey } from 'vue'

export const chatFilePreview: InjectionKey<{
  InlineMarkdown: Component
  FilePreviewDialog: Component
  InlineHtmlReport: Component
  InlineMedia: Component
  clearImagePreviewCache: () => void
}> = Symbol('chatFilePreview')
