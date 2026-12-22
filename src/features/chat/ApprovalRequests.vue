<script setup lang="ts">
import { computed } from 'vue'
import type { ConversationTurnDto, ToolApprovalDto } from '../../shared/contracts/wire'
import WorkspaceIcon from '../../shared/WorkspaceIcon.vue'
import ApprovalPreview from './ApprovalPreview.vue'

const props = defineProps<{
  approvals: ToolApprovalDto[]
  turns?: ConversationTurnDto[]
  deciding?: ReadonlyMap<string, 'approve' | 'deny'>
}>()
const emit = defineEmits<{ approve: [approval: ToolApprovalDto]; deny: [approval: ToolApprovalDto] }>()
const unresolved = computed(() => new Set(props.turns?.flatMap(turn =>
  turn.steps?.filter(step => step.kind === 'approval' && step.state === 'unknown').map(step => step.id) ?? [])))

const states = ['待批准', '已批准', '已拒绝', '已超时', '已取消']
const dateFormat = new Intl.DateTimeFormat('zh-CN', { month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })
function formatTime(value?: string | null) {
  const date = Date.parse(value ?? '')
  return Number.isFinite(date) ? dateFormat.format(date) : ''
}

// Keep actionable requests next to the composer when history is present.
const cards = computed(() => props.approvals.map(approval => {
  const review = approval.state === 0 && unresolved.value.has(approval.approvalId)
  const pending = approval.state === 0 && !review
  const execution = approval.state === 1 && !approval.execution ? '等待执行结果'
    : ['未执行', '已执行', '执行失败'][approval.execution] ?? '执行状态未知'
  return {
    approval, review, pending, execution,
    state: review ? '结果待确认' : states[approval.state] ?? '未知状态',
    action: props.deciding?.get(approval.approvalId),
    created: formatTime(approval.createdAt), expiry: formatTime(approval.expiresAt),
  }
}).sort((a, b) => Number(a.pending) - Number(b.pending)))
</script>

<template>
  <section class="approvals" aria-label="工具审批">
    <details v-for="{ approval, review, pending, execution, state, action, created, expiry } in cards"
      :key="approval.approvalId" class="approval-card" :class="{ pending, failed: approval.execution === 2 }"
      :open="pending || review || approval.execution === 2">
      <summary>
        <WorkspaceIcon class="shield" name="roles" />
        <span class="heading">
          <strong>{{ approval.toolName === 'send_email' ? '发送邮件' : '工具审批' }}</strong>
          <code>{{ approval.toolName }}</code>
        </span>
        <span class="result" role="status">
          <span class="state" :class="{ approved: approval.state === 1, attention: pending || review }">{{ state }}</span>
          <span v-if="!pending && !review" class="execution">{{ execution }}</span>
        </span>
        <WorkspaceIcon class="chevron" name="down" />
      </summary>
      <div class="preview">
        <ApprovalPreview :tool-name="approval.toolName" :preview-json="approval.previewJson" />
      </div>
      <footer>
        <div class="meta">
          <time v-if="created" :datetime="approval.createdAt">发起于 {{ created }}</time>
          <time v-if="pending && expiry" :datetime="approval.expiresAt || undefined">{{ expiry }} 到期</time>
          <span v-if="review">本轮已结束，请刷新并核对审批结果。</span>
        </div>
        <div v-if="pending" class="actions" :aria-busy="!!action">
          <el-button :disabled="!!action" :loading="action === 'deny'" @click="emit('deny', approval)">拒绝</el-button>
          <el-button type="primary" :disabled="!!action" :loading="action === 'approve'" @click="emit('approve', approval)">
            {{ approval.toolName === 'send_email' ? '批准发送' : '批准执行' }}
          </el-button>
        </div>
      </footer>
      <p v-if="approval.execution === 2 && approval.executionError" class="error" role="alert">{{ approval.executionError }}</p>
    </details>
  </section>
</template>

<style scoped>
.approvals { container-type: inline-size; max-width: 1080px; margin: 16px auto; }
.approval-card {
  margin: 8px 0 0 40px; max-width: 720px; color: var(--text);
  border: 1px solid var(--border); border-radius: var(--r-lg); background: var(--bg);
}
summary, .heading, .result, footer, .actions, .meta { display: flex; align-items: center; gap: 8px; }
summary { padding: 12px 16px; cursor: pointer; list-style: none; border-radius: inherit; }
summary::-webkit-details-marker { display: none; }
summary:hover, footer { background: var(--bg-subtle); }
summary:focus-visible { outline: 2px solid var(--border-focus); }
.shield, .chevron { flex: none; color: var(--text-muted); }
.shield { width: 18px; height: 18px; }
.pending .shield, .attention { color: var(--warn); }
[open] .chevron { transform: rotate(180deg); }
.heading { min-width: 0; flex-wrap: wrap; gap: 2px 10px; font-size: 14px; }
code { font: 12px/1.5 var(--font-mono); color: var(--text-muted); overflow-wrap: anywhere; }
.result { margin-left: auto; flex: none; font-size: 12px; color: var(--text-muted); }
.state { font-weight: 500; }
.attention { padding: 2px 8px; background: var(--warn-soft); border-radius: var(--r-xs); }
.approved { color: var(--accent-hover); }
.failed .execution, .error { color: var(--danger); }
.preview { margin: 0 16px; padding: 12px 0; border-top: 1px solid var(--border); }
footer { padding: 10px 16px; border-radius: 0 0 var(--r-lg) var(--r-lg); flex-wrap: wrap; }
.meta { flex: 1 1 150px; flex-wrap: wrap; gap: 3px 14px; color: var(--text-muted); font-size: 12px; }
.actions { margin-left: auto; }
.actions .el-button { margin: 0; min-height: 32px; padding: 0 14px; font-size: 13px; }
.actions .el-button--primary { background: var(--text); color: var(--bg); border-color: var(--text); }
.actions .el-button--primary:hover { opacity: .85; }
.error { margin: 0; padding: 8px 16px 12px; font-size: 13px; overflow-wrap: anywhere; }
@container (max-width: 520px) {
  .approval-card { margin-left: 0; }
  summary, footer { padding: 10px 12px; }
  .preview { margin-inline: 12px; }
  .result { flex-direction: column; align-items: flex-end; gap: 2px; }
}
</style>
