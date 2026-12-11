import { api, makeLocalConversation } from '../api'
import { useChatStreaming as createStream, type ChatStreamingOptions } from '../features/chat/useChatStreaming'
import { mergeOptimisticUserMessages } from '../features/conversations/conversationCollection'
import { toMessageFile } from '../features/files/useFileHandling'

export function useChatStreaming(options: ChatStreamingOptions) {
  return createStream(options, {
    api, makeLocalConversation, mergeOptimisticUserMessages, toMessageFile,
    rememberSelection: id => sessionStorage.setItem('openagent.chat.selected-conversation-id', id),
  })
}
