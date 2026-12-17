<script setup lang="ts">
import { computed } from 'vue'
import type { ConversationTurnDto, ToolApprovalDto } from '../../shared/contracts/wire'

const props = defineProps<{ approvals: ToolApprovalDto[]; turns?: ConversationTurnDto[] }>()
const unresolved = computed(() => new Set(props.turns?.flatMap(turn =>
  turn.steps?.filter(step => step.kind === 'approval' && step.state === 'unknown').map(step => step.id) ?? [])))

function needsReview(approval: ToolApprovalDto) {
  return approval.state === 0 && unresolved.value.has(approval.approvalId)
}
const emit = defineEmits<{ approve: [approval: ToolApprovalDto]; deny: [approval: ToolApprovalDto] }>()

// state 是数字枚举（0=Pending…4=Cancelled），与轮次的字符串状态不同。
const stateLabels: Record<number, string> = { 0: '待批准', 1: '已批准', 2: '已拒绝', 3: '已超时', 4: '已取消' }
const executionLabels: Record<number, string> = { 0: '未执行', 1: '已执行', 2: '执行失败' }

function isPending(approval: ToolApprovalDto): boolean {
  return approval.state === 0 && !needsReview(approval)
}

function previewText(approval: ToolApprovalDto): string {
  try { return JSON.stringify(JSON.parse(approval.previewJson), null, 2) } catch { return approval.previewJson || '' }
}

function expiryText(approval: ToolApprovalDto): string {
  if (!approval.expiresAt) return ''
  const date = new Date(approval.expiresAt)
  if (Number.isNaN(date.getTime())) return ''
  return `过期时间 ${date.toLocaleString()}`
}
</script>

<template>
  <section class="approvals" aria-label="工具审批">
    <details v-for="approval in approvals" :key="approval.approvalId" class="approval-card" :open="isPending(approval) || undefined">
      <summary>
        <strong>{{ approval.toolName }}</strong>
        <span class="approval-state">{{ needsReview(approval) ? '结果待确认' : stateLabels[approval.state] ?? '未知状态' }}</span>
        <time :datetime="approval.createdAt">{{ new Date(approval.createdAt).toLocaleString() }}</time>
      </summary>
      <div class="approval-body">
        <pre class="approval-preview">{{ previewText(approval) }}</pre>
        <p v-if="isPending(approval) && expiryText(approval)" class="approval-expiry">{{ expiryText(approval) }}</p>
        <div v-if="isPending(approval)" class="approval-actions">
          <el-button type="primary" size="small" @click="emit('approve', approval)">批准</el-button>
          <el-button size="small" @click="emit('deny', approval)">拒绝</el-button>
        </div>
        <p v-else-if="needsReview(approval)">本轮已结束，请刷新并核对审批结果。</p>
        <template v-else>
          <p class="approval-execution">执行状态：{{ approval.state === 1 && !approval.execution ? '等待执行结果' : executionLabels[approval.execution] ?? '未执行' }}</p>
          <p v-if="approval.execution === 2 && approval.executionError" class="approval-error">{{ approval.executionError }}</p>
        </template>
      </div>
    </details>
  </section>
</template>

<style scoped>
.approvals { margin: 1rem auto; max-width: 52rem; }
.approval-card { padding: 14px 16px; margin-bottom: 8px; border: 1px solid var(--border); border-radius: 12px; background: var(--bg-subtle); }
.approval-card summary { cursor: pointer; overflow-wrap: anywhere; }
.approval-card time { margin: 0 .5rem; font-size: .85em; }
.approval-state { font-size: .85em; color: var(--text-muted); }
.approval-card[open] .approval-state { color: var(--el-color-primary); }
.approval-preview { overflow: auto; max-height: 20rem; white-space: pre-wrap; overflow-wrap: anywhere; }
.approval-actions { display: flex; gap: .5rem; margin-top: .5rem; }
.approval-execution { font-size: .85em; }
.approval-error { color: var(--el-color-danger); overflow-wrap: anywhere; }
</style>
