import { createSSRApp, h } from 'vue'
import { renderToString } from 'vue/server-renderer'
import { expect, it } from 'vitest'
import MessageProcess from './MessageProcess.vue'
import type { ProcessActivity } from '../../shared/contracts/types'

function render(activities: ProcessActivity[], streaming: boolean) {
  return renderToString(createSSRApp({
    render: () => h(MessageProcess, { activities, thinking: streaming, streaming }),
  }))
}

it('keeps activity order while streaming and distinguishes an empty result from a pending call', async () => {
  const html = await render([
    { kind: 'reasoning', content: '读取文件' },
    { kind: 'tool', tool: { name: 'read_file', result: '' } },
    { kind: 'reasoning', content: '生成摘要' },
    { kind: 'tool', tool: { name: 'write_summary' } },
  ], true)
  expect(html).toMatch(/^<details[^>]* open/)
  expect(html).toContain('2 段思考 · 2 项操作')
  expect(html).toMatch(/读取文件[\s\S]*已返回[\s\S]*生成摘要[\s\S]*运行中/)
  expect(html.match(/等待工具返回结果/g)).toHaveLength(1)
})

it('does not show a spinner or claim a result for a past call without output', async () => {
  const html = await render([{ kind: 'tool', tool: { name: 'read_file' } }], false)
  expect(html).toContain('已调用')
  expect(html).not.toContain('status-spinner')
  expect(html).not.toContain('已返回')
})
