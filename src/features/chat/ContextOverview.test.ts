import { createSSRApp, h } from 'vue'
import { renderToString } from 'vue/server-renderer'
import { expect, it } from 'vitest'
import ContextOverview from './ContextOverview.vue'
import type { ContextSummary } from '../../shared/contracts/types'

const windowBefore = { used: 29000, size: 32000, source: 'acp.usage_update' }
const summary: ContextSummary = {
  compressionId: 'id', strategy: 'runtime', trigger: 'Runtime', status: 'Succeeded',
  isRuntimeEvent: true, modelId: 'original', lastCompressedAt: '2026-01-01T00:00:00Z',
  compressedMessageCount: 0, originalStartSequence: 0, originalEndSequence: 0,
  originalTokenCount: 0, tokenCount: 0, originalHistoryRestored: false, sourceEndSequence: 0,
  windowBefore,
}
function render(summaries: ContextSummary[]) {
  return renderToString(createSSRApp({
    render: () => h(ContextOverview, { messages: [], summaries, selectedModel: 'next' }),
  }))
}

it('clears the warning after compression and keeps the observed model when selection changes', async () => {
  const before = await render([summary])
  expect(before).toContain('90.6%')
  expect(before).toContain('警戒线')
  expect(before).not.toContain('保留')
  const after = await render([summary, { ...summary, windowAfter: { ...windowBefore, used: 4000 } }])
  expect(after).toContain('12.5%')
  expect(after).toContain('original')
  expect(after).toContain('next')
  expect(after).not.toContain('警戒线')
  expect(after.match(/最近压缩/g)).toHaveLength(1)
})
