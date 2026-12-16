import { describe, expect, it } from 'vitest'
import { blocksRetry, errorLabel, observeTurn, pendingResult, turnForMessage } from './turns'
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
      expect(selected?.steps?.map(item => item.state)).toEqual(['failed', 'unknown'])
      expect(pendingResult(selected)).toBe(true)
    }
    expect(turnForMessage(conversation.turns!, { traceId: 'same' } as ConversationMessageDto)).toBeUndefined()
  })

  it.each(['Cancelled', 'Interrupted', 'Failed'])('marks unresolved approvals unknown after %s', status => {
    const conversation = {} as ConversationRecordDto
    const assistant = {} as ConversationMessageDto
    const event = { type: 'approval_requested', turnId: 't',
      step: { kind: 'approval' as const, id: 'a', state: 'waiting', sequence: 1 } }
    observeTurn(conversation, undefined, assistant, event)
    const turn = conversation.turns![0]!
    expect(turn.state).toBe('waiting_approval')
    expect(blocksRetry(turn)).toBe(true)
    observeTurn(conversation, undefined, assistant, { type: 'done', status })
    observeTurn(conversation, undefined, assistant, event)
    expect(turn.state).toBe(status.toLowerCase())
    expect(turn.steps?.[0]?.state).toBe('unknown')
    expect(pendingResult(turn)).toBe(true)
  })

  it('distinguishes queue timeout, memory and pending receipts', () => {
    expect(errorLabel('RuntimeMemoryLimitExceeded')).toContain('内存')
    expect(errorLabel('RuntimeQueueTimeout')).toContain('排队')
    expect(errorLabel('RuntimeExecutionTimeout')).toContain('执行超时')
    expect(pendingResult({ id: 'tid', state: 'interrupted', operations: [{ id: 'a', name: 'write', state: 'pending' }] })).toBe(true)
  })
})
