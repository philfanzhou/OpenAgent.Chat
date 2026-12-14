import { describe, expect, it, vi } from 'vitest'
import type { ConversationRecordDto } from '../../shared/contracts/wire'
import { request } from '../../shared/api/http'
import { duration, states, stopTask, taskOrigin, taskPage, type ChatTask } from './tasks'

vi.mock('../../shared/api/http', () => ({ request: vi.fn() }))
const task: ChatTask = {
  conversationId: 'c', turnId: 'a', instanceId: 'instance', traceId: 'same', title: 'hello',
  startedAt: '2026-01-01T00:00:00Z', state: 'running', canStop: true,
}

describe('task center', () => {
  it('pages by cursor and sends the exact stop target', () => {
    taskPage('waiting_approval', 'id&2', 10, new AbortController().signal)
    expect(request).toHaveBeenCalledWith('/api/v1/agent/tasks?take=25&state=waiting_approval&conversationId=id%262&before=10', expect.anything())
    stopTask(task)
    expect(request).toHaveBeenCalledWith('/api/v1/agent/tasks/a/stop?conversationId=c&instanceId=instance', { method: 'POST' })
    expect(states).toHaveLength(7)
  })

  it('avoids matching a recycled trace or another conversation', () => {
    const detail = {
      conversationId: 'c',
      turns: [{ id: 'a', traceId: 'same' }, { id: 'b', traceId: 'same' }],
      messages: [{ role: 'user', traceId: 'same' }, { role: 'user', metadata: { extensions: { turnId: 'a' } } }],
    } as ConversationRecordDto
    expect(taskOrigin(task, detail)).toBe(detail.messages![1])
    expect(taskOrigin({ ...task, turnId: 'b' }, detail)).toBeUndefined()
    expect(taskOrigin({ ...task, conversationId: 'another' }, detail)).toBeUndefined()
  })

  it('does not make up elapsed time for expired owners', () => {
    expect(duration({ ...task, state: 'interrupted', canStop: false }, Date.now())).toBe('—')
    expect(duration({ ...task, endedAt: '2026-01-01T00:01:04Z' }, Date.now())).toBe('1 分 4 秒')
  })
})
