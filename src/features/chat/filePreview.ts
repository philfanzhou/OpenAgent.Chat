import type { Component, InjectionKey } from 'vue'

export const chatFilePreview: InjectionKey<{
  InlineMarkdown: Component
  FilePreviewDialog: Component
  clearImagePreviewCache: () => void
}> = Symbol('chatFilePreview')
