import type { ConversationMessage } from './conversation'

export type ReplySource = Pick<ConversationMessage, 'role' | 'timestamp' | 'content' | 'messageId'>

// Keep the wire format readable to the model and older clients. No internal IDs in prompts.
function replyHeader(source: ReplySource) {
  return '> **' + (source.role === 'assistant' ? 'OpenAgent' : '用户') + '** · ' + source.timestamp
}

export function replyText(source: ReplySource, text: string) {
  const body = source.content.replaceAll('\r\n', '\n').split('\n').map(line => '> ' + line).join('\n')
  return replyHeader(source) + '\n' + body + '\n\n' + text
}

export function resolveReplies(messages: ConversationMessage[]) {
  const replies = new Map<string, { source: ReplySource; body: string }>()
  if (!messages.some(row => row.role === 'user' && row.content?.startsWith('> **'))) return replies
  const sources = new Map<string, ReplySource[]>()
  for (const message of messages) {
    if (message.role !== 'assistant' && message.role !== 'user') continue
    let content = message.content || ''
    if (message.role === 'user' && content.startsWith('> **')) {
      const end = content.indexOf('\n\n')
      const header = content.slice(0, content.indexOf('\n'))
      const matches = sources.get(header)?.filter(source => content.startsWith(replyText(source, '')))
      const source = matches?.length === 1 ? matches[0] : undefined
      if (source && end > 0) {
        content = content.slice(end + 2)
        replies.set(message.messageId, { source, body: content })
      }
    }
    if (content) {
      const source = { messageId: message.messageId, content, timestamp: message.timestamp, role: message.role }
      const header = replyHeader(source)
      if (!sources.has(header)) sources.set(header, [])
      sources.get(header)!.push(source)
    }
  }
  return replies
}
