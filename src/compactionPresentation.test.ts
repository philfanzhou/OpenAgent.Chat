import { createSSRApp, h } from 'vue'
import { renderToString } from 'vue/server-renderer'
import CompactionMessage from './features/chat/CompactionMessage.vue'
import { describe, expect, it } from 'vitest'
import { buildCompactionDisplay, buildCompactionTokenDisplay } from './shared/presentation/compactionPresentation'
import type { ContextSummary } from './shared/contracts/types'

function summary(overrides: Partial<ContextSummary> = {}): ContextSummary {
  return {
    compressionId: 'compression-1',
    strategy: 'summarization',
    trigger: 'Automatic',
    status: 'Succeeded',
    summary: 'The user selected the production tenant.',
    lastCompressedAt: '2026-08-19T00:00:00Z',
    compressedMessageCount: 8,
    originalStartSequence: 1,
    originalEndSequence: 8,
    originalTokenCount: 240,
    tokenCount: 120,
    originalHistoryRestored: false,
    sourceEndSequence: 8,
    ...overrides,
  }
}

describe('CompactionMessage', () => {
  function render(overrides: Partial<ContextSummary>) {
    return renderToString(createSSRApp({
      render: () => h(CompactionMessage, { summary: summary(overrides), displayTime: '08:00' }),
    }))
  }

  it('keeps legacy ranges and token counts for historical summaries', async () => {
    const html = await render({ originalHistoryRestored: true })
    expect(html).toContain('范围')
    expect(html).toContain('1–8')
    expect(html).toContain('240 tokens')
    expect(html).toContain('120 tokens')
    expect(html).toContain('50%')
    expect(html).toContain('原始历史已恢复')
    expect(html).toContain('<time>08:00</time>')
  })

  it('does not infer a range or retained percentage for an unfinished runtime event', async () => {
    const html = await render({ status: 'InProgress', isRuntimeEvent: true, strategy: 'runtime', trigger: 'Runtime' })
    expect(html).toContain('is-inprogress')
    expect(html).toContain('压缩中')
    expect(html).not.toContain('范围')
    expect(html).not.toContain('50%')
  })
})

describe('buildCompactionDisplay', () => {
  it('shows strategy, trigger and generated summary', () => {
    expect(buildCompactionDisplay(summary())).toEqual({
      strategy: '摘要',
      trigger: '自动',
      status: '已完成',
      detail: 'The user selected the production tenant.',
      recovered: false,
    })
  })

  it('shows failed recovery without hiding the result', () => {
    const display = buildCompactionDisplay(summary({
      trigger: 'Manual',
      status: 'Failed',
      summary: null,
      result: 'Original history restored for model invocation.',
      originalHistoryRestored: true,
    }))

    expect(display).toMatchObject({
      strategy: '摘要',
      trigger: '手动',
      status: '失败',
      recovered: true,
    })
  })

  it('shows a skipped attempt without calling it unnecessary', () => {
    const display = buildCompactionDisplay(summary({
      trigger: 'Manual',
      status: 'Skipped',
      summary: null,
      result: 'Context is already within the compaction target budget.',
    }))

    expect(display).toMatchObject({
      trigger: '手动',
      status: '未执行',
      detail: 'Context is already within the compaction target budget.',
    })
  })
})

describe('buildCompactionTokenDisplay', () => {
  it('shows exact before and after counts with retained ratio', () => {
    expect(buildCompactionTokenDisplay(summary())).toEqual({ before: 240, after: 120, retainedPercent: '50%' })
  })

  it('does not present legacy records without before-count data as zero', () => {
    expect(buildCompactionTokenDisplay(summary({ originalTokenCount: 0 }))).toEqual({ before: null, after: 120, retainedPercent: '—' })
  })
})

describe('native observations', () => {
  const windowBefore = { used: 12000, size: 32000, source: 'acp.usage_update' }
  const windowAfter = { ...windowBefore, used: 4000 }
  const pair = summary({ isRuntimeEvent: true, modelId: 'm', windowBefore, windowAfter })
  it('requires comparable windows and successful completion', () => {
    expect(buildCompactionTokenDisplay(pair)).toEqual({ before: 12000, after: 4000, retainedPercent: '33%' })
    for (const status of ['Failed', 'Cancelled', 'InProgress', 'Interrupted']) {
      expect(buildCompactionTokenDisplay({ ...pair, status }).after).toBeNull()
    }
    for (const size of [0, 64000]) {
      expect(buildCompactionTokenDisplay({ ...pair, windowAfter: { ...windowAfter, size } }).retainedPercent).toBe('—')
    }
  })
  it('does not use legacy counts for missing native observations', () => {
    expect(buildCompactionTokenDisplay(summary({ isRuntimeEvent: true }))).toEqual({ before: null, after: null, retainedPercent: '—' })
  })
})
