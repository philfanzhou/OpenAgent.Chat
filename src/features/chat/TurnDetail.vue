<script setup lang="ts">
import WorkspaceIcon from '../../shared/WorkspaceIcon.vue'
import TurnReceipts from './TurnReceipts.vue'
import { computed } from 'vue'
import type { ExecutionTurn } from '../../shared/contracts/turns'
import type { ConversationMessageDto } from '../../shared/contracts/wire'
import { errorLabel, isLive, pendingResult, stateLabel, turnForMessage } from './turns'

const props = defineProps<{ turn: ExecutionTurn; turns: ExecutionTurn[]; messages?: ConversationMessageDto[] }>()
const artifacts = computed(() => props.messages?.filter(message => message.role === 'assistant'
  && turnForMessage(props.turns, message)?.id === props.turn.id)
  .flatMap(message => message.metadata?.files || []) || [])

const elapsed = computed(() => {
  const { startedAt, endedAt } = props.turn
  if (!startedAt || !endedAt) return
  const duration = Date.parse(endedAt) - Date.parse(startedAt)
  if (duration >= 0) return formatDuration(duration)
})
function formatDuration(ms: number) {
  return ms < 1000 ? ms + ' ms' : (ms / 1000).toFixed(1) + ' 秒'
}
const started = computed(() => {
  const value = Date.parse(props.turn.startedAt || '')
  return Number.isFinite(value) ? new Date(value).toLocaleTimeString('zh-CN', { hour12: false }) : ''
})
const steps = computed(() => [...(props.turn.steps ?? [])].sort((a, b) => a.sequence - b.sequence))
</script>
<template>
  <div class="turn-detail">
    <header>
      <div v-if="turn.input" class="question" :title="turn.input">{{ turn.input }}</div>
      <div class="summary-line">
        <span class="status" :class="turn.state">{{ stateLabel(turn.state) }}</span>
        <time v-if="started" :datetime="turn.startedAt"><WorkspaceIcon name="clock" />{{ started }}</time>
        <span v-if="elapsed">用时 {{ elapsed }}</span>
      </div>
    </header>
    <div v-if="turn.errorCode" role="alert" class="notice error">
      <WorkspaceIcon name="alert" />{{ errorLabel(turn.errorCode) }}
    </div>
    <div v-if="!isLive(turn) && pendingResult(turn)" role="status" class="notice">
      <WorkspaceIcon name="alert" />
      <div><strong>有操作结果待确认</strong>请先到外部系统核对，避免重复执行。</div>
    </div>
    <div v-if="steps.length" class="steps">
      <h4>执行步骤 <span>{{ steps.length }}</span></h4>
      <ol class="timeline" aria-label="执行步骤">
        <li v-for="step in steps" :key="step.kind + step.id" :class="step.state">
          <span class="marker" aria-hidden="true">
            <WorkspaceIcon v-if="step.kind === 'plan'" name="select" />
            <WorkspaceIcon v-else-if="step.state === 'completed' || step.state === 'approved'" name="steps" />
            <WorkspaceIcon v-else-if="step.state === 'waiting'" name="clock" />
            <WorkspaceIcon v-else-if="step.state === 'running'" name="pulse" />
            <WorkspaceIcon v-else name="alert" />
          </span>
          <template v-if="step.kind === 'plan'">
            <strong>执行计划</strong>
            <ul>
              <li v-for="(item, i) in step.plan" :key="i" :class="item.status">
                <WorkspaceIcon v-if="item.status === 'completed'" name="steps" />
                <span v-else class="flag" />
                <span class="plan-item">{{ item.step }}</span>
                <small v-if="item.status !== 'completed'">{{ stateLabel(item.status) }}</small>
              </li>
            </ul>
          </template>
          <template v-else>
            <div class="step-heading">
              <strong>{{ step.name || (step.kind === 'approval' ? '审批' : '调用工具') }}</strong>
              <small v-if="step.durationMilliseconds != null">{{ formatDuration(step.durationMilliseconds) }}</small>
            </div>
            <small class="step-status">{{ step.kind === 'approval' ? '审批' : '工具' }} · {{ stateLabel(step.state) }}</small>
          </template>
        </li>
      </ol>
    </div>
    <TurnReceipts v-if="turn.operations?.length" :turn="turn" />
    <div v-if="artifacts.length">
      <h4>生成文件 <span>{{ artifacts.length }}</span></h4>
      <div v-for="file in artifacts" :key="file.fileId" class="artifact"><WorkspaceIcon name="file" />{{ file.fileName }}</div>
    </div>
    <details class="diagnostics">
      <summary><WorkspaceIcon name="runtime" />技术详情<WorkspaceIcon name="down" /></summary>
      <div v-if="turn.queueMilliseconds != null">排队 <code>{{ turn.queueMilliseconds }} ms</code></div>
      <div>轮次 <code>{{ turn.id }}</code></div>
      <div v-if="turn.traceId">Trace <code>{{ turn.traceId }}</code></div>
      <div v-for="step in steps" :key="step.kind + step.id">步骤 {{ step.sequence }} <code>{{ step.id }}</code></div>
    </details>
  </div>
</template>

<style scoped>
.turn-detail {
  --ok-text: color-mix(in srgb, var(--accent-hover) 82%, var(--text));
  --warn-text: color-mix(in srgb, var(--warn) 82%, var(--text));
  display: grid; grid-template-columns: minmax(0, 1fr); gap: 16px; min-width: 0;
  color: var(--text); font-size: 13px; line-height: 1.55; overflow-wrap: anywhere; font-variant-numeric: tabular-nums;
}
.question { font-size: 15px; font-weight: 600; max-height: 6.2em; overflow: auto; white-space: pre-wrap; margin-bottom: 7px; }
.summary-line, .status, time, .artifact, .step-heading, ul li, h4 { display: flex; align-items: center; gap: 6px; }
.summary-line, small, .diagnostics { font-size: 12px; color: var(--text-muted); }
.summary-line { flex-wrap: wrap; gap: 4px 12px; }
.status { font-weight: 550; color: var(--tone, var(--text-secondary)); }
.status::before, .flag { content: ''; width: 7px; height: 7px; border-radius: 50%; background: currentColor; }
time svg, ul svg { width: 14px; height: 14px; }
.completed, .approved, .running, .in_progress { --tone: var(--ok-text); }
.failed, .error, .denied { --tone: var(--danger); }
.waiting_approval, .waiting, .unknown, .interrupted { --tone: var(--warn-text); }
.notice {
  display: flex; align-items: flex-start; gap: 8px; padding: 10px 11px; color: var(--text-secondary);
  font-size: 12px; background: var(--warn-soft); border: 1px solid var(--warn-border); border-radius: var(--r-sm);
}
.notice svg, .artifact svg { margin-top: 2px; color: var(--warn); flex: none; }
.notice strong { display: block; margin-bottom: 2px; color: var(--text); font-size: 13px; }
.notice.error { background: var(--danger-soft); border-color: var(--danger-border); }
.notice.error svg { color: var(--danger); }
.steps, .diagnostics { border-top: 1px solid var(--border); padding-top: 12px; }
h4 { margin: 0 0 10px; font-size: 13px; font-weight: 600; }
h4 span, .turn-detail :deep(summary .count) {
  font-size: 11px; font-weight: 500; padding: 0 5px; border-radius: 5px;
  color: var(--text-secondary); background: var(--bg-hover);
}
ol, ul { padding: 0; margin: 0; list-style: none; }
.timeline > li { position: relative; padding: 0 0 14px 28px; }
.timeline > li:last-child { padding-bottom: 0; }
.timeline > li:not(:last-child)::before {
  content: ''; position: absolute; top: 23px; left: 9px; bottom: 3px; border-left: 1px solid var(--border-strong);
}
.marker {
  position: absolute; top: 0; left: 0; display: grid; place-items: center; width: 20px; height: 20px;
  border-radius: 50%; color: var(--tone, var(--text-secondary)); background: color-mix(in srgb, currentColor 10%, transparent);
}
.marker svg { width: 14px; height: 14px; stroke-width: 2; }
strong { font-weight: 550; }
.step-heading, ul li { align-items: baseline; justify-content: space-between; }
.step-heading small, ul small { flex: none; }
.step-status { color: var(--tone); }
.completed .step-status { color: var(--text-muted); }
ul li { margin-top: 6px; align-items: center; color: var(--text-secondary); }
ul li > :first-child { flex: none; color: var(--tone, var(--text-muted)); }
ul li .plan-item { flex: 1; }
.flag { margin: 0 3.5px; background: transparent; border: 1px solid currentColor; }
.in_progress .flag { background: currentColor; }
.artifact { align-items: flex-start; margin-top: 6px; }
.artifact svg { color: var(--text-muted); }
.turn-detail :deep(summary) { display: flex; align-items: center; gap: 7px; cursor: pointer; list-style: none; }
.turn-detail :deep(summary::-webkit-details-marker) { display: none; }
.turn-detail :deep(summary svg:last-child) { margin-left: auto; color: var(--text-muted); }
.turn-detail :deep(details[open] > summary svg:last-child) { transform: rotate(180deg); }
.diagnostics summary:hover { color: var(--text); }
.diagnostics div { display: grid; grid-template-columns: 50px 1fr; gap: 6px; margin-top: 8px; }
.diagnostics code { font-family: var(--font-mono); color: var(--text-secondary); }
</style>
