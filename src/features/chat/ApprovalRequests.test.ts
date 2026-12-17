import { createSSRApp, defineComponent, h } from 'vue'
import { renderToString } from 'vue/server-renderer'
import { expect, it } from 'vitest'
import ApprovalRequests from './ApprovalRequests.vue'
import type { ToolApprovalDto } from '../../shared/contracts/wire'

// 运行时 ElButton 由 app.use(ElementPlus) 全局注册；SSR 测试里用同构的 button 桩替换。
const ElButtonStub = defineComponent({
  inheritAttrs: false,
  setup(_, { slots, attrs }) {
    return () => h('button', { type: 'button', ...attrs }, slots.default?.())
  },
})

function makeApproval(partial: Partial<ToolApprovalDto>): ToolApprovalDto {
  return {
    approvalId: 'ap-1',
    toolName: 'send_email',
    previewJson: '{"to":"ops@example.com","subject":"工单升级"}',
    state: 0,
    execution: 0,
    createdAt: '2026-12-01T00:00:00Z',
    ...partial,
  }
}

function renderWith(approvals: ToolApprovalDto[]): Promise<string> {
  return renderToString(createSSRApp({
    render: () => h(ApprovalRequests, { approvals }),
  }).component('ElButton', ElButtonStub))
}

it('shows the preview and both decision buttons on a pending approval card', async () => {
  const html = await renderWith([makeApproval({ expiresAt: '2026-12-02T00:00:00Z' })])
  expect(html).toMatch(/send_email[\s\S]*待批准/)
  // SSR 输出会把引号转义成 &quot;；pretty-print 后的键值仍可按序断言。
  expect(html).toContain('&quot;to&quot;: &quot;ops@example.com&quot;')
  expect(html).toContain('&quot;subject&quot;: &quot;工单升级&quot;')
  expect(html).toContain('过期时间')
  expect(html).toContain('批准')
  expect(html).toContain('拒绝')
})

it('hides the decision buttons once the approval leaves the pending state', async () => {
  const html = await renderWith([makeApproval({ state: 1 })])
  expect(html).toContain('已批准')
  expect(html).not.toMatch(/<button[^>]*>批准</)
  expect(html).not.toMatch(/<button[^>]*>拒绝</)
})

it.each([
  [1, '已批准'],
  [2, '已拒绝'],
  [3, '已超时'],
  [4, '已取消'],
] as const)('shows the resolved state %i as %s with its execution status', async (state, label) => {
  const html = await renderWith([makeApproval({ state, execution: 0 })])
  expect(html).toMatch(new RegExp(`>${label}<`))
  expect(html).toContain(state === 1 ? '执行状态：等待执行结果' : '执行状态：未执行')
})

it('reports a failed execution with its error message', async () => {
  const html = await renderWith([makeApproval({ state: 1, execution: 2, executionError: 'SMTP 网关拒绝连接' })])
  expect(html).toContain('已批准')
  expect(html).toContain('执行状态：执行失败')
  expect(html).toContain('SMTP 网关拒绝连接')
})

it('does not offer a decision on an unresolved approval after cancellation', async () => {
  const html = await renderToString(createSSRApp({
    render: () => h(ApprovalRequests, {
      approvals: [makeApproval({})],
      turns: [{ id: 't', state: 'cancelled', steps: [
        { kind: 'approval', id: 'ap-1', state: 'unknown', sequence: 1 },
      ] }],
    }),
  }).component('ElButton', ElButtonStub))
  expect(html).toContain('结果待确认')
  expect(html).not.toContain('<button')
})
