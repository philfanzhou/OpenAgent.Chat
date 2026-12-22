import { createSSRApp, h } from 'vue'
import { renderToString } from 'vue/server-renderer'
import { expect, it } from 'vitest'
import TurnDetail from './TurnDetail.vue'
import type { ConversationTurnDto } from '../../shared/contracts/wire'

function render(state: string, receipt: 'pending' | 'unknown') {
  const turn: ConversationTurnDto = {
    id: 'turn', traceId: 'trace', input: '创建工单', startedAt: '2026-01-02T00:00:00Z', state,
    operations: [
      { id: 'a', name: 'create_a', state: 'completed', result: 'TICKET-1' },
      { id: 'b', name: 'create_b', state: receipt },
      { id: 'c', name: 'create_c', state: 'error', result: 'DENIED' },
    ],
  }
  return renderToString(createSSRApp({ render: () => h(TurnDetail, { turn, turns: [turn] }) }))
}

it.each([
  ['interrupted', 'unknown'], ['failed', 'unknown'], ['completed', 'pending'],
] as const)('shows the %s turn with a %s receipt and one verification prompt', async (state, receipt) => {
  const html = await render(state, receipt)
  expect(html).toContain('有操作结果待确认')
  expect(html).toMatch(/create_a[\s\S]*已完成[\s\S]*TICKET-1/)
  expect(html.match(/外部系统核对/g)).toHaveLength(1)
  expect(html).toMatch(/create_b[\s\S]*?结果待确认/)
  expect(html).toMatch(/create_c[\s\S]*工具返回错误[\s\S]*DENIED/)
})

it.each(['running', 'waiting_approval'])('waits for a pending receipt while %s', async state => {
  const html = await render(state, 'pending')
  expect(html).toContain('等待返回结果')
  expect(html).not.toContain('结果待确认')
})
