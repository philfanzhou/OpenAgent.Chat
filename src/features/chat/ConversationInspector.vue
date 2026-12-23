<script setup lang="ts">
import { ref, computed, watch } from 'vue'
import { AUTO_AGENT_ID, type AgentSummary, type ConversationRecord } from '../../shared/contracts/types'
import { formatCacheHitRate, formatTokenCount, summarizeConversationUsage } from '../../shared/presentation/tokenUsage'
import WorkspaceIcon from '../../shared/WorkspaceIcon.vue'
import ContextOverview from './ContextOverview.vue'
import TurnDetail from './TurnDetail.vue'
import { stateLabel } from './turns'

const props = defineProps<{
  selectedConversation: ConversationRecord | null
  selectedAgent?: AgentSummary
  selectedAgentId: string
  modelId?: string
  visibleMessageCount: number
  conversationStatusText: string | number
  panelOpen: boolean
}>()
const emit = defineEmits<{ close: []; resize: [event: PointerEvent]; health: []; debug: []; locate: [id: string] }>()
const currentMessages = computed(() => props.selectedConversation?.messages ?? [])
const lastAssistant = computed(() => {
  const rows = currentMessages.value
  for (let i = rows.length - 1; i >= 0; i--) {
    if (rows[i]?.role === 'user') break
    if (rows[i]?.role === 'assistant') return rows[i]
  }
})
const currentUsageSummary = computed(() => summarizeConversationUsage(currentMessages.value))
const usage = computed(() => currentUsageSummary.value.usage)
const routeMode = computed(() => props.selectedAgentId === AUTO_AGENT_ID ? '自动意图路由' : '显式 Agent')
const conversationFiles = computed(() => {
  const byId = new Map<string, { fileName: string; messageId: string }>()
  for (const row of currentMessages.value) {
    for (const file of row.files ?? []) {
      if (file.fileId && !byId.has(file.fileId)) byId.set(file.fileId, { fileName: file.fileName, messageId: row.messageId })
    }
  }
  return Array.from(byId, ([id, file]) => ({ id, ...file }))
})

const panels = { overview: '概览', context: '上下文', execution: '执行', files: '文件' }
const panel = ref<keyof typeof panels>('overview')
const inspectedId = ref('')
const turns = computed(() => props.selectedConversation?.turns || [])
const inspected = computed(() => inspectedId.value
  ? turns.value.find(turn => turn.id === inspectedId.value) : turns.value.at(-1))

watch(() => props.selectedConversation?.conversationId, () => {
  inspectedId.value = ''
  panel.value = 'overview'
})
</script>

<template>
  <aside class="context-panel" :class="{ inspecting: panelOpen }">
    <div class="context-panel-head">
      <nav class="inspector-tabs" aria-label="会话详情">
        <button v-for="(name, key) in panels" :key="key" type="button" :class="{ 'turn-tab': key === 'execution' }"
          :aria-pressed="panel === key" @click="panel = key"><WorkspaceIcon v-if="key === 'execution'" name="pulse" />{{ name }}</button>
      </nav>
      <button class="panel-toggle" type="button" aria-label="收起会话详情" title="收起会话详情" @click="emit('close')"><WorkspaceIcon name="rightPanel" /></button>
    </div>
    <section v-if="panel === 'execution'">
      <label v-if="turns.length > 1" class="turn-picker">
        <select v-model="inspectedId" aria-label="执行轮次">
          <option value="">第 {{ turns.length }} 轮 · 最新</option>
          <option v-for="(turn, i) in turns.slice(0, -1)" :key="turn.id" :value="turn.id">第 {{ i + 1 }} 轮 · {{ turn.input?.slice(0, 36) }}</option>
        </select>
        <WorkspaceIcon name="down" />
      </label>
      <TurnDetail v-if="inspected" :key="inspected.id" :turn="inspected" :turns="turns" :messages="currentMessages" />
      <p v-else>暂无可回读的执行记录</p>
    </section>
    <section v-else-if="panel === 'files'">
      <span class="context-label">文件 · {{ conversationFiles.length }}</span>
      <p v-if="!conversationFiles.length">当前会话暂无附件</p>
      <button v-for="file in conversationFiles" :key="file.id" class="context-file" type="button"
        :title="file.fileName + ' · ' + file.id" @click="emit('locate', file.messageId)">
        {{ file.fileName }} · {{ file.id.slice(-6) }}
      </button>
    </section>
    <template v-else-if="panel === 'context'">
      <ContextOverview
        :messages="currentMessages"
        :summaries="selectedConversation?.contextSummaries"
        :selected-model="modelId"
      />
      <section>
        <div class="conversation-usage">
          <div class="token-usage-head"><span>Token 实报</span><span class="token-usage-status">
            覆盖 {{ currentUsageSummary.responseCount - currentUsageSummary.unavailableCount }}/{{ currentUsageSummary.responseCount }} 轮
          </span></div>
          <template v-if="usage">
            <div class="token-usage-total"><strong>{{ formatTokenCount(usage.totalTokens) }}</strong><small>已知合计</small></div>
            <dl class="token-usage-grid">
              <div><dt>输入</dt><dd>{{ formatTokenCount(usage.promptTokens) }}</dd></div>
              <div><dt>输出</dt><dd>{{ formatTokenCount(usage.completionTokens) }}</dd></div>
              <div><dt>缓存命中</dt><dd>{{ usage.cachedInputTokens != null ? formatTokenCount(usage.cachedInputTokens) : '—' }}</dd></div>
              <div><dt>命中率</dt><dd>{{ formatCacheHitRate(usage.cachedInputTokens, usage.promptTokens) ?? '—' }}</dd></div>
              <div><dt>思考</dt><dd>{{ usage.reasoningTokens != null ? formatTokenCount(usage.reasoningTokens) : '—' }}</dd></div>
            </dl>
          </template>
          <small v-else>当前会话尚无实报消耗</small>
          <div v-if="currentUsageSummary.estimatedOutput" class="context-usage-row" title="仅估算未上报轮次的回复正文，不计入已知合计">
            <span>未上报轮次 · 文本估算</span><strong>≈ {{ formatTokenCount(currentUsageSummary.estimatedOutput) }}</strong>
          </div>
        </div>
      </section>
    </template>
    <template v-else>
      <section><span class="context-label">路由</span><strong>{{ routeMode }}</strong><p>{{ selectedAgentId === AUTO_AGENT_ID ? '由意图识别 Agent 分析请求并选择目标。' : (selectedAgent?.description || selectedAgentId) }}</p><dl><div><dt>Agent</dt><dd>{{ selectedAgentId === AUTO_AGENT_ID ? '自动选择' : (selectedAgent?.name || selectedAgentId) }}</dd></div><div><dt>模型</dt><dd>{{ modelId || 'Agent 配置的模型' }}</dd></div></dl></section>
      <section>
        <span class="context-label">最新执行</span>
        <dl>
          <div><dt>执行状态</dt><dd>{{ turns.length ? stateLabel(turns.at(-1)!.state) : conversationStatusText }}</dd></div>
          <div><dt>运行时</dt><dd>{{ lastAssistant?.metadata?.extensions?.runtimeProfileName || lastAssistant?.metadata?.extensions?.runtimeProvider || '未上报' }}</dd></div>
          <div><dt>实际模型</dt><dd>{{ lastAssistant?.modelId || '未上报' }}</dd></div>
          <div><dt>待审批</dt><dd>{{ selectedConversation?.approvals?.filter(row => !row.state).length || 0 }}</dd></div>
          <div><dt>文件</dt><dd>{{ conversationFiles.length }}</dd></div>
        </dl>
      </section>
      <section><span class="context-label">当前会话</span><dl><div><dt>消息</dt><dd>{{ visibleMessageCount }}</dd></div><div><dt>状态</dt><dd>{{ conversationStatusText }}</dd></div><div><dt>ID</dt><dd class="conversation-id" :title="selectedConversation?.conversationId">{{ selectedConversation?.conversationId || '尚未创建' }}</dd></div></dl>
      </section>
      <section class="inspector-actions"><span class="context-label">操作</span><div class="inspector-action-grid"><el-button class="inspector-action" size="small" @click="emit('health')"><span class="inspector-action-mark" aria-hidden="true"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M3 12h4l2-5 4 10 2-5h6" /></svg></span><span>健康检查</span></el-button><el-button class="inspector-action" size="small" :disabled="!selectedConversation" :title="selectedConversation ? '查看本次会话的全部 LLM 交互记录' : '发送首条消息创建会话后可用'" @click="emit('debug')"><span class="inspector-action-mark" aria-hidden="true"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M4 6h16M4 12h10M4 18h7" /></svg></span><span>会话记录</span></el-button></div></section>
    </template>
    <div class="context-resize" @pointerdown="emit('resize', $event)" />
  </aside>
</template>

<style scoped>
.inspector-tabs { flex: 1; display: flex; gap: clamp(4px, 4cqi, 12px); white-space: nowrap; }
.context-panel { container-type: inline-size; }
@container (max-width: 212px) {
  .context-panel-head { padding-inline: 0; }
  .inspector-tabs { justify-content: space-between; gap: 3px; margin-right: 4px; }
  .inspector-tabs button[aria-pressed] { font-size: 12px; gap: 1px; padding-inline: 0; }
  .inspector-action-grid { grid-template-columns: 1fr; }
  .turn-tab svg { width: 12px; }
}
.inspector-tabs button { display: inline-flex; align-items: center; gap: 3px; cursor: pointer; padding: 7px 1px; color: var(--text-muted); font-size: 13px; background: none; border: 0; border-bottom: 2px solid transparent; }
.inspector-tabs button[aria-pressed=true] { color: var(--accent-hover); border-color: currentColor; }
.turn-picker { display: flex; align-items: center; position: relative; margin-bottom: 12px; }
.turn-picker select {
  appearance: none; width: 100%; min-width: 0; padding: 6px 30px 6px 10px; cursor: pointer;
  font: inherit; font-size: 12px; border: 1px solid var(--border); border-radius: var(--r-sm);
  background: var(--bg); color: var(--text-secondary); text-overflow: ellipsis;
}
.turn-picker select:hover { border-color: var(--border-strong); }
.turn-picker svg { position: absolute; right: 8px; pointer-events: none; color: var(--text-muted); }
.context-file {
  cursor: pointer; color: var(--text); background: none; display: block; font-size: 12px;
  text-align: left; padding: 6px 0; border: 0; overflow-wrap: anywhere;
}
.context-file:hover { color: var(--accent); }
</style>
