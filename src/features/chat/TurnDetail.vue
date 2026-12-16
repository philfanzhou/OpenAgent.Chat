<script setup lang="ts">
import { computed } from 'vue'
import type { ExecutionTurn } from '../../shared/contracts/turns'
import type { ConversationMessageDto } from '../../shared/contracts/wire'
import { errorLabel, pendingResult, stateLabel, turnForMessage } from './turns'

const props = defineProps<{ turn: ExecutionTurn; turns: ExecutionTurn[]; messages?: ConversationMessageDto[] }>()
const artifacts = computed(() => props.messages?.filter(message => message.role === 'assistant'
  && turnForMessage(props.turns, message)?.id === props.turn.id)
  .flatMap(message => message.metadata?.files || []) || [])
</script>

<template>
  <div class="turn-detail">
    <strong>{{ stateLabel(turn.state) }}</strong>
    <small v-if="turn.queueMilliseconds != null">排队 {{ turn.queueMilliseconds }} ms</small>
    <p v-if="turn.errorCode" role="alert">{{ errorLabel(turn.errorCode) }}</p>
    <p v-if="pendingResult(turn)" role="status">有操作结果待确认，请核对外部状态，避免重复执行。</p>
    <template v-for="step in turn.steps" :key="step.kind + step.id">
      <ol v-if="step.kind === 'plan'" aria-label="执行计划">
        <li v-for="(item, i) in step.plan" :key="i">{{ item.step }} · {{ stateLabel(item.status) }}</li>
      </ol>
      <details v-else>
        <summary>{{ step.sequence }}. {{ step.kind === 'approval' ? '审批' : '工具' }} {{ step.name }} · {{ stateLabel(step.state) }}</summary>
        <code>{{ step.id }}</code>
      </details>
    </template>
    <details v-if="turn.operations?.length">
      <summary>平台工具回执 · {{ turn.operations.length }}</summary>
      <div v-for="op in turn.operations" :key="op.id">
        {{ op.name }} · {{ op.state === 'pending' ? '结果待确认' : stateLabel(op.state) }}
      </div>
    </details>
    <div v-for="file in artifacts" :key="file.fileId">产物 · {{ file.fileName }}</div>
    <details>
      <summary>轮次标识</summary>
      <code>{{ turn.id }}</code>
      <div v-if="turn.traceId">Trace · {{ turn.traceId }}</div>
    </details>
  </div>
</template>

<style scoped>
.turn-detail { display: grid; gap: 10px; font-size: 13px; overflow-wrap: anywhere; color: var(--text); line-height: 1.55 }
summary { cursor: pointer }
code, small { color: var(--text-muted) }
p { color: var(--el-color-warning); margin: 0 }
ol { padding-left: 20px; margin: 0 }
</style>
