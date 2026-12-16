import { createSSRApp, h } from 'vue'
import { renderToString } from 'vue/server-renderer'
import { expect, it } from 'vitest'
import TurnReceipts from './TurnReceipts.vue'
import type { ConversationTurnDto } from '../../shared/contracts/wire'

it('shows each saved receipt under its turn and leaves uncertain operations pending', async () => {
  const turn: ConversationTurnDto = {
    id: 'turn', traceId: 'trace', input: '创建工单', startedAt: '2026-01-02T00:00:00Z', state: 'interrupted',
    operations: [
      { id: 'a', name: 'create_a', state: 'completed', result: 'TICKET-1' },
      { id: 'b', name: 'create_b', state: 'pending' },
    ],
  }
  const render = (state: ConversationTurnDto['state']) => renderToString(createSSRApp({
    render: () => h(TurnReceipts, { turns: [{ ...turn, state }] }),
  }))
  const interrupted = await render('interrupted')
  expect(interrupted).toMatch(/已中断[\s\S]*创建工单[\s\S]*create_a[\s\S]*已完成[\s\S]*TICKET-1[\s\S]*create_b[\s\S]*结果待确认/)
  expect(interrupted).toContain('外部系统核对')
  expect(await render('running')).toContain('等待回执')
  expect(await render('completed')).toMatch(/<strong[^>]*>已完成<\/strong>/)
})
