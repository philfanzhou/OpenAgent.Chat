<script setup lang="ts">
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
      <span class="status" :class="turn.state">{{ stateLabel(turn.state) }}</span>
      <time v-if="started">{{ started }}<template v-if="elapsed"> · {{ elapsed }}</template></time>
    </header>
    <div v-if="turn.input" class="question" :title="turn.input">{{ turn.input }}</div>
    <p v-if="turn.errorCode" role="alert">{{ errorLabel(turn.errorCode) }}</p>
    <p v-if="!isLive(turn) && pendingResult(turn)" role="status">有操作结果待确认，请核对外部状态，避免重复执行。</p>
    <small v-if="turn.queueMilliseconds != null">排队 {{ formatDuration(turn.queueMilliseconds) }}</small>
    <ol v-if="steps.length" class="timeline" aria-label="执行步骤">
      <li v-for="(step, index) in steps" :key="step.kind + step.id" :class="step.state">
        <span class="marker">{{ step.state === 'completed' ? '✓' : index + 1 }}</span>
        <template v-if="step.kind === 'plan'">
          <strong>执行计划</strong>
          <ul>
            <li v-for="(item, i) in step.plan" :key="i" :class="item.status">
              <span class="check">{{ item.status === 'completed' ? '✓' : '○' }}</span>
              <span>{{ item.step }}<small v-if="item.status !== 'completed'"> · {{ stateLabel(item.status) }}</small></span>
            </li>
          </ul>
        </template>
        <template v-else>
          <strong>{{ step.name || (step.kind === 'approval' ? '等待审批' : '调用工具') }}</strong>
          <small>{{ step.kind === 'approval' ? '审批' : '工具' }} · {{ stateLabel(step.state) }}
            <template v-if="step.durationMilliseconds != null"> · {{ formatDuration(step.durationMilliseconds) }}</template>
          </small>
        </template>
      </li>
    </ol>
    <TurnReceipts v-if="turn.operations?.length" :turns="[turn]" />
    <div v-for="file in artifacts" :key="file.fileId">生成文件 · {{ file.fileName }}</div>
    <details class="diagnostics">
      <summary>技术详情</summary>
      <div v-if="turn.queueMilliseconds != null">排队 {{ turn.queueMilliseconds }} ms</div>
      <div>轮次 <code>{{ turn.id }}</code></div>
      <div v-if="turn.traceId">Trace <code>{{ turn.traceId }}</code></div>
      <div v-for="step in steps" :key="step.kind + step.id">步骤 {{ step.sequence }} <code>{{ step.id }}</code></div>
    </details>
  </div>
</template>

<style scoped>
.turn-detail { display: grid; gap: 12px; font-size: 13px; overflow-wrap: anywhere; color: var(--text); line-height: 1.6; }
header { display: flex; align-items: center; justify-content: space-between; gap: 6px; }
time, small, .diagnostics { font-size: 12px; color: var(--text-muted); }
.status, .marker { background: var(--bg-hover); color: var(--text-secondary); border-radius: 20px; }
.status { display: inline-flex; gap: 6px; align-items: center; padding: 3px 10px; font-weight: 550; }
.status::before { content: ''; width: 6px; height: 6px; background: currentColor; border-radius: 50%; }
.status.completed, .completed > .marker { background: var(--accent-soft); color: var(--accent-hover); }
.status.running, .running > .marker { background: var(--el-color-primary-light-9); color: var(--el-color-primary); }
.status.failed, .failed > .marker, .error > .marker { color: var(--el-color-danger); background: var(--el-color-danger-light-9); }
.question { font-weight: 600; font-size: 14px; max-height: 6.4em; overflow: auto; white-space: pre-wrap; }
ol, ul { padding: 0; margin: 0; list-style: none; }
.timeline > li { position: relative; padding: 0 0 18px 32px; }
.timeline > li:last-child { padding-bottom: 0; }
.timeline > li:not(:last-child)::before { content: ''; position: absolute; top: 24px; left: 10px; bottom: 3px; border-left: 1px solid var(--border-strong); }
.marker { position: absolute; top: 0; left: 0; width: 21px; height: 21px; text-align: center; font-size: 13px; font-weight: 600; }
strong { display: block; font-weight: 550; }
ul li { display: flex; align-items: baseline; gap: 6px; margin-top: 6px; color: var(--text-secondary); }
.completed > .check { color: var(--accent-hover); }
summary { cursor: pointer; }
.diagnostics { padding-top: 10px; border-top: 1px solid var(--border); }
p { color: var(--el-color-warning); margin: 0; }
</style>
