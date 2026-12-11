import type { InjectionKey } from 'vue'

export const chatFilePreview: InjectionKey<{
  loadFilePreview(fileId: string, conversationId: string): Promise<string>
  readFileText(fileId: string, conversationId: string): Promise<string>
}> = Symbol('chatFilePreview')
