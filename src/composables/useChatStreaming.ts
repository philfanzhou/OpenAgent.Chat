import { SELECTED_CONVERSATION_KEY, tabStorage } from '../shared/sessionStorageKeys'
import { api as chatApi } from '../features/chat/api'
import { api as conversations, makeLocalConversation } from '../features/conversations/api'
import { useChatStreaming as createStream, type ChatStreamingOptions } from '../features/chat/useChatStreaming'
import { mergeOptimisticUserMessages } from '../features/conversations/conversationCollection'
import { toMessageFile } from '../features/files/useFileHandling'

export function useChatStreaming(options: ChatStreamingOptions) {
  return createStream(options, {
    api: { ...chatApi, getConversation: conversations.getConversation, listApprovals: conversations.listApprovals },
    makeLocalConversation, mergeOptimisticUserMessages, toMessageFile,
    rememberSelection: id => tabStorage.setItem(SELECTED_CONVERSATION_KEY, id),
  })
}
