import { describe, expect, it, vi } from 'vitest'
import type { ConversationRecordDto } from '../../shared/contracts/wire'
import { ApiError, request } from '../../shared/api/http'
import { duration, needsFinalDetail, states, stopTask, taskApproval, taskOrigin, taskPage, type ChatTask } from './tasks'

vi.mock('../../shared/api/http', async importOriginal => ({
  ...await importOriginal<typeof import('../../shared/api/http')>(), request: vi.fn(),
}))
const task: ChatTask = {
  conversationId: 'c', turnId: 'a', traceId: 'same', title: 'hello',
  startedAt: '2026-01-01T00:00:00Z', state: 'running', canStop: true,
}

describe('task center', () => {
  it.each([undefined, 'approve', 'deny'] as const)('routes an approval request with action %s', decision => {
    const path = '/api/v1/agent/conversations/c%26%3F/approvals/a%23%25'
    taskApproval({ ...task, conversationId: 'c&?', approvalId: 'a#%' }, decision)
    expect(request).toHaveBeenLastCalledWith(decision ? path + '/' + decision : path, {
      method: decision ? 'POST' : 'GET',
    })
  })

  it('rejects missing approval IDs before making a request', () => {
    vi.mocked(request).mockClear()
    expect(() => taskApproval(task, 'approve')).toThrow('审批记录不存在')
    expect(request).not.toHaveBeenCalled()
  })

  it.each(['completed', 'cancelled', 'failed', 'interrupted'] as const)('refreshes the open detail once on %s', state => {
    const finished = { ...task, state, canStop: false }
    for (const active of ['queued', 'running', 'waiting_approval'] as const) {
      expect(needsFinalDetail({ ...task, state: active, canStop: false, stopRequested: true }, finished)).toBe(true)
    }
    expect(needsFinalDetail(finished, { ...finished })).toBe(false)
    expect(needsFinalDetail(task, { ...finished, turnId: 'another' })).toBe(false)
    expect(needsFinalDetail(task, undefined)).toBe(false)
    expect(needsFinalDetail(task, { ...task, state: 'waiting_approval' })).toBe(false)
  })

  it('distinguishes a missing task list from a missing task, and allows manual retry', async () => {
    const missing = new ApiError('not found', 404)
    vi.mocked(request).mockRejectedValueOnce(missing).mockRejectedValueOnce(missing)
      .mockResolvedValueOnce({ items: [task], pendingCount: 1 })
    const load = () => taskPage('', '', undefined, new AbortController().signal)
    await expect(load()).rejects.toMatchObject({ status: 404, message: expect.stringContaining('未提供任务列表') })
    await expect(stopTask(task)).rejects.toBe(missing)
    await expect(load()).resolves.toMatchObject({ items: [task] })
  })

  it('pages by cursor and sends the exact stop target', async () => {
    vi.mocked(request).mockResolvedValueOnce({ items: [], pendingCount: 0 })
    await taskPage('waiting_approval', 'id&2', 10, new AbortController().signal)
    expect(request).toHaveBeenCalledWith('/api/v1/agent/tasks?take=25&state=waiting_approval&conversationId=id%262&before=10', expect.anything())
    stopTask(task)
    expect(request).toHaveBeenCalledWith('/api/v1/agent/tasks/a/stop?conversationId=c', { method: 'POST' })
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

  it('refuses a unique trace for a different turn when the requested turn has not been saved', () => {
    const detail = {
      conversationId: 'c', turns: [{ id: 'previous', traceId: 'same' }],
      messages: [{ role: 'user', traceId: 'same' }],
    } as ConversationRecordDto
    expect(taskOrigin({ ...task, turnId: 'new' }, detail)).toBeUndefined()
  })

  it('refuses an ambiguous duplicate exact turn and an assistant row', () => {
    const row = { messageId: 'duplicate', role: 'user' as const, metadata: { extensions: { turnId: 'a' } } }
    const detail = { conversationId: 'c', messages: [row, row] } as unknown as ConversationRecordDto
    expect(taskOrigin(task, detail)).toBeUndefined()
    detail.messages = [{ ...detail.messages![0]!, role: 'assistant' }]
    expect(taskOrigin(task, detail)).toBeUndefined()
  })

  it('does not invent elapsed time for interrupted tasks', () => {
    expect(duration({ ...task, state: 'interrupted', canStop: false }, Date.now())).toBe('—')
    expect(duration({ ...task, endedAt: '2026-01-01T00:01:04Z' }, Date.now())).toBe('1 分 4 秒')
  })
})
