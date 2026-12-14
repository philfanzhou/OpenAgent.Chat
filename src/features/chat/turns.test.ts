import { describe, expect, it } from 'vitest'
import { errorLabel, observeTurn, pendingResult, turnForMessage } from './turns'
import type { ConversationMessageDto, ConversationRecordDto } from '../../shared/contracts/wire'

describe('turn details', () => {
  it('keeps replay order and terminal states even when names and trace ids collide', () => {
    const conversation = {} as ConversationRecordDto
    for (const turnId of ['one', 'two']) {
      const assistant = {} as ConversationMessageDto
      for (const [id, sequence, state] of [['a', 1, 'running'], ['b', 2, 'running'], ['a', 1, 'failed'], ['a', 1, 'running']] as const) {
        observeTurn(conversation, undefined, assistant, {
          type: 'tool_call', turnId, traceId: 'same', step: { kind: 'tool', name: 'read', id, sequence, state },
        })
      }
      observeTurn(conversation, undefined, assistant, { type: 'done' })
      observeTurn(conversation, undefined, assistant, { type: 'execution_status', status: 'queued' })
      const selected = turnForMessage(conversation.turns!, assistant)
      expect(selected?.id).toBe(turnId)
      expect(selected?.state).toBe('completed')
      expect(selected?.steps?.map(item => item.state)).toEqual(['failed', 'running'])
      expect(pendingResult(selected)).toBe(true)
    }
    expect(turnForMessage(conversation.turns!, { traceId: 'same' } as ConversationMessageDto)).toBeUndefined()
  })

  it('distinguishes queue timeout, memory and pending receipts', () => {
    expect(errorLabel('RuntimeMemoryLimitExceeded')).toContain('内存')
    expect(errorLabel('RuntimeQueueTimeout')).toContain('排队')
    expect(errorLabel('RuntimeExecutionTimeout')).toContain('执行超时')
    expect(pendingResult({ id: 'tid', state: 'interrupted', operations: [{ id: 'a', name: 'write', state: 'pending' }] })).toBe(true)
  })
})
