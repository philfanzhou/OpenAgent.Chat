import { expect, it } from 'vitest'
import { replyText, resolveReplies } from './reply'

const source = { role: 'assistant', content: '第一行\n\n第二行', timestamp: '2026-12-17T05:00:00Z', messageId: 'origin', sequence: 1 }
const answer = { role: 'user', content: replyText(source, '继续'), timestamp: '2026-12-17T05:01:00Z', messageId: 'reply', sequence: 2 }

it('keeps a multiline reply readable on the wire and resolves it after copying history to another branch', () => {
  expect(answer.content).not.toContain(source.messageId)
  const replies = resolveReplies([{ ...source, messageId: 'copy' }, answer])
  expect(replies.get('reply')?.source.messageId).toBe('copy')
  expect(replies.get('reply')?.body).toBe('继续')
})

it('does not create links to missing, ambiguous or unrelated source messages', () => {
  expect(resolveReplies([answer, source]).size).toBe(0)
  expect(resolveReplies([source, { ...source, messageId: 'other' }, answer]).size).toBe(0)
  expect(resolveReplies([source, { ...answer, content: '> 普通引用\n\n继续' }]).size).toBe(0)
})
