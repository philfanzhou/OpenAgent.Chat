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
  expect(html).toMatch(/收件人[\s\S]*ops@example.com/)
  expect(html).toMatch(/主题[\s\S]*工单升级/)
  expect(html).toContain('到期')
  expect(html).toContain('批准发送')
  expect(html).toContain('拒绝')
})

it('presents all email fields and escapes HTML instead of rendering it', async () => {
  const previewJson = JSON.stringify({ isBodyHtml: true, body: '<img src="tracking">', to: ['a@example.com', 'b@example.com'], cc: [], subject: '确认', extra: '保留' })
  const html = await renderWith([makeApproval({ previewJson })])
  expect(html).toMatch(/收件人[\s\S]*a@example.com，b@example.com[\s\S]*抄送[\s\S]*无[\s\S]*主题[\s\S]*正文/)
  expect(html).toContain('&lt;img')
  expect(html).not.toContain('<img')
  expect(html).toMatch(/正文格式[\s\S]*HTML[\s\S]*extra[\s\S]*保留/)
})

it('handles empty, nested and plain text previews without guessing a tool action', async () => {
  const html = await renderWith(['{}', '{"limit":0,"options":{"enabled":false}}', '没有返回 JSON'].map((previewJson, i) =>
    makeApproval({ toolName: 'custom_tool', approvalId: String(i), previewJson, createdAt: 'invalid' })))
  expect(html).toContain('没有可预览的参数')
  expect(html).toMatch(/limit[\s\S]*>0<[\s\S]*options[\s\S]*enabled&quot;: false/)
  expect(html).toContain('没有返回 JSON')
  expect(html).toContain('批准执行')
  expect(html).not.toContain('Invalid Date')
})

it('keeps pending actions below history, separate from the execution result', async () => {
  const html = await renderWith([makeApproval({}), makeApproval({ approvalId: 'old', state: 1, execution: 1 })])
  expect(html).toMatch(/已批准[\s\S]*已执行[\s\S]*待批准/)
  expect(html.match(/<button/g)).toHaveLength(2)
})

it('hides the decision buttons once the approval leaves the pending state', async () => {
  const html = await renderWith([makeApproval({ state: 1 })])
  expect(html).toContain('已批准')
  expect(html).not.toContain('<button')
})

it.each([
  [1, '已批准'],
  [2, '已拒绝'],
  [3, '已超时'],
  [4, '已取消'],
] as const)('shows the resolved state %i as %s with its execution status', async (state, label) => {
  const html = await renderWith([makeApproval({ state, execution: 0 })])
  expect(html).toMatch(new RegExp(`>${label}<`))
  expect(html).toContain(state === 1 ? '等待执行结果' : '未执行')
  expect(html).not.toContain('<button')
})

it('reports a failed execution with its error message', async () => {
  const html = await renderWith([makeApproval({ state: 1, execution: 2, executionError: 'SMTP 网关拒绝连接' })])
  expect(html).toContain('已批准')
  expect(html).toContain('执行失败')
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
