<script setup lang="ts">
import { computed } from 'vue'
import type { ContextSummary, ConversationMessage } from '../../shared/contracts/types'
import { buildCompactionDisplay, buildCompactionTokenDisplay, observed } from '../../shared/presentation/compactionPresentation'
import { formatTokenCount } from '../../shared/presentation/tokenUsage'

const props = defineProps<{ messages: ConversationMessage[]; summaries?: ContextSummary[]; selectedModel?: string }>()
const latest = computed(() => props.summaries?.filter(item => item.isRuntimeEvent).at(-1))
const change = computed(() => latest.value && buildCompactionTokenDisplay(latest.value))
const snapshot = computed(() => {
  const message = [...props.messages].reverse().find(item =>
    item.role === 'assistant' && !item.toolName && observed(item.metadata?.contextWindow) !== null)
  const summary = latest.value
  const after = summary?.status === 'Succeeded' ? summary.windowAfter : null
  const native = observed(after) !== null ? after : summary?.windowBefore
  if (summary && observed(native) !== null && (!message || (summary.traceId !== message.traceId
    && Date.parse(summary.lastCompressedAt) > Date.parse(message.timestamp)))) {
    return { model: summary.modelId, window: native }
  }
  return { model: message?.modelId, window: message?.metadata?.contextWindow }
})
const percent = computed(() => {
  const window = snapshot.value.window
  return window && Number.isSafeInteger(window.size) && window.size > 0 ? 100 * window.used / window.size : null
})
</script>

<template>
  <section class="context-overview">
    <span class="context-label">上下文窗口</span>
    <strong v-if="snapshot.window">
      {{ formatTokenCount(snapshot.window.used) }}
      <template v-if="percent != null"> / {{ formatTokenCount(snapshot.window.size) }} · {{ percent.toFixed(1) }}%</template>
      <template v-else> tokens · 上限未知</template>
    </strong>
    <p v-else>运行时尚未报告窗口占用</p>
    <meter v-if="percent != null" min="0" max="100" high="85" optimum="0" :value="percent" aria-label="上下文占用百分比" />
    <p v-if="percent != null && percent >= 85" role="status">窗口占用已达 85% 警戒线，运行时可能压缩历史。</p>
    <dl>
      <div><dt>观测模型</dt><dd>{{ snapshot.model || '未知' }}</dd></div>
      <div><dt>当前选择</dt><dd>{{ selectedModel || 'Agent 默认' }}</dd></div>
    </dl>
    <template v-if="latest && change">
      <p>最近压缩 · {{ buildCompactionDisplay(latest).status }} · {{ new Date(latest.lastCompressedAt).toLocaleString() }}</p>
      <strong>{{ change.before == null ? '未知' : formatTokenCount(change.before) }} → {{ change.after == null ? '未知' : formatTokenCount(change.after) }}</strong>
      <small v-if="change.retainedPercent !== '—'"> · 保留 {{ change.retainedPercent }}</small>
    </template>
  </section>
</template>

<style scoped>
meter { width: 100%; display: block; margin-top: 6px; }
.context-overview p[role=status] { color: var(--el-color-warning); }
</style>
