<script setup lang="ts">
import { computed } from 'vue'
import type { ContextSummary } from '../../shared/contracts/types'
import { buildCompactionDisplay, buildCompactionTokenDisplay } from '../../shared/presentation/compactionPresentation'
import { formatTokenCount } from '../../shared/presentation/tokenUsage'
import MarkdownContent from '../../shared/presentation/MarkdownContent.vue'

const props = defineProps<{ summary: ContextSummary; displayTime: string }>()
const display = computed(() => buildCompactionDisplay(props.summary))
const tokens = computed(() => buildCompactionTokenDisplay(props.summary))

function tokenText(count: number | null): string {
  return count == null ? '—' : formatTokenCount(count) + ' tokens'
}
</script>

<template>
  <details class="context-summary-message">
    <summary class="context-summary-line">
      <span class="context-summary-chevron" aria-hidden="true">›</span>
      <span class="context-summary-icon" aria-hidden="true">↻</span>
      <strong>{{ summary.status === 'Succeeded' ? '上下文已压缩' : '上下文压缩' }}</strong>
      <span class="context-summary-brief">{{ display.trigger }} · {{ display.strategy }}</span>
      <time>{{ displayTime }}</time>
      <span class="context-summary-status" :class="'is-' + summary.status.toLowerCase()">{{ display.status }}</span>
    </summary>
    <div class="context-summary-expanded">
      <div class="context-summary-meta">
        <span v-if="!summary.isRuntimeEvent">范围 <strong>{{ summary.originalStartSequence || '—' }}–{{ summary.originalEndSequence || '—' }}</strong></span>
        <span>压缩前 <strong>{{ tokenText(tokens.before) }}</strong></span>
        <span>压缩后 <strong>{{ tokenText(tokens.after) }}</strong></span>
        <span>保留 <strong>{{ tokens.retainedPercent }}</strong></span>
      </div>
      <div class="context-summary-body"><MarkdownContent :content="display.detail" /></div>
      <small v-if="display.recovered" class="context-summary-recovered">原始历史已恢复，本次模型上下文未丢失。</small>
    </div>
  </details>
</template>
