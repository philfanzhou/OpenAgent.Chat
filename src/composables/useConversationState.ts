import { api } from '../api'
import { useConversationState as createState, type ConversationStateOptions } from '../features/conversations/useConversationState'

export function useConversationState(options: ConversationStateOptions) {
  return createState(options, api)
}
