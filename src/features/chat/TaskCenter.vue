<script setup lang="ts">
import WorkspaceIcon from '../../shared/WorkspaceIcon.vue'
import ApprovalPreview from './ApprovalPreview.vue'
import { computed, h, onBeforeUnmount, ref, watch } from 'vue'
import { ElMessage, ElMessageBox } from 'element-plus'
import { request, ApiError } from '../../shared/api/http'
import { isDialogDismiss } from '../../shared/dialogDismiss'
import type { ConversationRecordDto } from '../../shared/contracts/wire'
import { duration, isActiveTask, needsFinalDetail, states, stopTask, taskApproval, taskPage, type ChatTask } from './tasks'
import { stateLabel } from './turns'
import TurnDetail from './TurnDetail.vue'

const props = defineProps<{ conversations: ConversationRecordDto[]; turnId: string; targetConversation: string; revision: number }>()
const emit = defineEmits<{ back: []; locate: [task: ChatTask]; pending: [count: number]; inspect: [id: string, conversation?: string]; changed: [task: ChatTask] }>()
const filter = ref('')
const conversation = ref('')
const cursors = ref<number[]>([])
const next = ref<number>()
const items = ref<ChatTask[]>([])
const loading = ref(false)
const failure = ref('')
const busy = ref('')
const now = ref(Date.now())
const opened = computed(() => props.turnId)
const detail = ref<ConversationRecordDto>()
const detailError = ref('')
const selected = computed(() => items.value.find(item => item.turnId === opened.value))
const turn = computed(() => detail.value?.turns?.find(item => item.id === opened.value))
let alive = true
let listRequest: AbortController | undefined
let detailRequest: AbortController | undefined

async function refresh(silent = false) {
  listRequest?.abort()
  const current = listRequest = new AbortController()
  if (!silent) loading.value = true
  try {
    const page = await taskPage(filter.value, conversation.value, cursors.value.at(-1), current.signal, 25, silent)
    if (current.signal.aborted) return
    const previous = selected.value
    items.value = page.items
    next.value = page.nextCursor
    now.value = Date.now()
    emit('pending', page.pendingCount)
    failure.value = ''
    if ((!previous && selected.value) || needsFinalDetail(previous, selected.value)
      || (opened.value && !selected.value && !detailRequest && !detail.value)) reloadDetail(silent)
  } catch (error) {
    if (current.signal.aborted) return
    if (error instanceof ApiError && error.status === 404) {
      items.value = []
      next.value = undefined
      if (opened.value) emit('inspect', '')
      emit('pending', 0)
    }
    failure.value = error instanceof Error ? error.message : '任务加载失败'
  } finally {
    if (!current.signal.aborted) loading.value = false
  }
}

async function loadDetail(background: boolean) {
  detailRequest?.abort()
  detailRequest = undefined
  const task = selected.value
  const conversationId = task?.conversationId || props.targetConversation
  const turnId = opened.value
  if (!conversationId || !turnId) return
  const current = detailRequest = new AbortController()
  try {
    const result = await request<ConversationRecordDto>('/api/v1/agent/conversations/' + encodeURIComponent(conversationId),
      { headers: background ? { 'X-OpenAgent-Background': '1' } : undefined, signal: AbortSignal.any([current.signal, AbortSignal.timeout(15000)]) })
    if (current.signal.aborted || turnId !== opened.value) return
    const snapshot = result.turns?.find(item => item.id === turnId)
    if (snapshot && task && !isActiveTask(task.state) && isActiveTask(snapshot.state)) {
      detail.value = undefined
      detailError.value = '本轮已结束，执行步骤尚未同步。'
      return
    }
    detail.value = result
    detailError.value = turn.value ? '' : '此轮暂无可回读的步骤，请稍后刷新。'
  } catch {
    if (!current.signal.aborted) detailError.value = '暂时无法读取本轮详情'
  } finally {
    if (current === detailRequest) detailRequest = undefined
  }
}

function reloadDetail(background = false) {
  detail.value = undefined
  detailError.value = ''
  void loadDetail(background)
}
watch([opened, () => props.targetConversation], () => reloadDetail())
watch(() => props.revision, () => { if (!busy.value) void refresh(true) })
watch([filter, conversation], () => { cursors.value = [] })
watch([filter, conversation, () => cursors.value.length], () => {
  if (items.value.length && opened.value) emit('inspect', '')
  items.value = []
  next.value = undefined
  void refresh()
}, { immediate: true })

const timer = window.setInterval(() => {
  if (!document.hidden && !loading.value && !busy.value && !failure.value) void refresh(true)
}, 10000)
onBeforeUnmount(() => {
  alive = false
  listRequest?.abort()
  detailRequest?.abort()
  window.clearInterval(timer)
})

async function act(task: ChatTask, action: 'stop' | 'approve' | 'deny') {
  if (busy.value) return
  busy.value = task.turnId
  try {
    if (action === 'stop') {
      await ElMessageBox.confirm('仅停止所选轮次。已执行的外部操作不会撤销。', '停止任务', { type: 'warning' })
      if (!alive) return
      const result = await stopTask(task)
      if (alive) emit('changed', task)
      ElMessage.info(result.status === 'finished' ? '任务已结束' : '已请求停止这一轮')
    } else {
      const approval = await taskApproval(task)
      if (!alive) return
      if (approval.approvalId !== task.approvalId || ![0, 'Pending'].includes(approval.state)) {
        ElMessage.info('审批已结束，请刷新')
        return
      }
      const email = approval.toolName === 'send_email'
      const label = (action === 'approve' ? '批准' : '拒绝') + (email ? '发送' : '执行')
      await ElMessageBox.confirm(
        h(ApprovalPreview, { toolName: approval.toolName, previewJson: approval.previewJson }),
        label + (email ? '邮件' : ' ' + approval.toolName),
        { confirmButtonText: label, cancelButtonText: '返回', customClass: 'approval-confirm' },
      )
      if (!alive) return
      const result = await taskApproval(task, action)
      if (alive) emit('changed', task)
      const state = typeof result.state === 'number' ? ['Pending', 'Approved', 'Denied', 'Timeout', 'Cancelled'][result.state] : result.state
      ElMessage.info('审批结果 · ' + stateLabel(state?.toLowerCase() || 'unknown'))
    }
  } catch (error) {
    if (!isDialogDismiss(error) && alive) ElMessage.error(error instanceof ApiError && error.status === 409
      ? '这一轮目前不可停止，请刷新列表' : error instanceof Error ? error.message : '操作失败')
  } finally {
    busy.value = ''
    if (alive) void refresh(true)
  }
}
</script>

<template>
  <section class="task-center workspace-center">
    <header><h1><WorkspaceIcon name="pulse" />任务中心</h1><el-button text @click="emit('back')">返回对话 ↗</el-button></header>
    <p class="hint">查看每轮对话的执行状态，处理待审批请求，或返回原对话。</p>
    <div class="filters center-toolbar">
      <nav aria-label="常用状态">
        <button v-for="(label, key) in { '': '全部', running: '执行中', waiting_approval: '待审批', completed: '已完成' }"
          :key="key" :aria-pressed="filter === key" @click="filter = key">{{ label }}</button>
      </nav>
      <select :value="['running', 'waiting_approval', 'completed'].includes(filter) ? '' : filter"
        @change="filter = ($event.target as HTMLSelectElement).value" aria-label="其他任务状态">
        <option value="">其他状态</option>
        <option v-for="state in states.filter(s => !['running', 'waiting_approval', 'completed'].includes(s))" :key="state" :value="state">{{ stateLabel(state) }}</option>
      </select>
      <el-select v-model="conversation" clearable filterable allow-create placeholder="全部会话" aria-label="所属会话">
        <el-option v-for="item in conversations" :key="item.conversationId" :value="item.conversationId" :label="item.title || item.conversationId" />
      </el-select>
      <el-button :loading="loading" @click="refresh()">刷新</el-button>
    </div>
    <p v-if="failure" role="alert">{{ failure }} <el-button @click="refresh()">重试</el-button></p>
    <p v-else-if="loading" role="status">正在加载任务…</p>
    <p v-else-if="!items.length">没有符合条件的任务</p>
    <article v-if="opened && !selected && !loading" class="center-row">
      <el-button text @click="emit('inspect', '')">收起详情</el-button>
      <TurnDetail v-if="turn" :turn="turn" :turns="detail?.turns || []" :messages="detail?.messages" />
      <p v-else role="status">{{ detailError || (targetConversation ? '正在读取执行过程…' : '当前列表没有该轮次，请重新选择任务。') }}</p>
    </article>
    <article class="center-row" v-for="task in items" :key="task.turnId">
      <div class="task-row">
        <div class="task-info">
          <strong>{{ task.title || '未命名任务' }}</strong>
          <small>{{ task.agentId || '自动路由' }} · {{ new Date(task.startedAt).toLocaleString() }} · {{ duration(task, now) }}</small>
        </div>
        <span class="state" :class="task.state">{{ task.stopRequested ? '停止请求已提交' : stateLabel(task.state) }}</span>
        <div class="actions">
        <el-button text size="small" @click="emit('inspect', opened === task.turnId ? '' : task.turnId, task.conversationId)">{{ opened === task.turnId ? '收起详情' : '执行过程' }}</el-button>
        <el-button text size="small" @click="emit('locate', task)">原消息</el-button>
        <el-button v-if="task.canStop" size="small" :disabled="!!busy" @click="act(task, 'stop')">停止</el-button>
        <template v-if="task.approvalId && task.state === 'waiting_approval' && !task.stopRequested">
          <el-button type="primary" size="small" :disabled="!!busy" @click="act(task, 'approve')">审批</el-button>
          <el-button size="small" :disabled="!!busy" @click="act(task, 'deny')">拒绝</el-button>
        </template>
        </div>
      </div>
      <div v-if="opened === task.turnId" class="detail">
        <p v-if="detailError">{{ detailError }} <el-button size="small" @click="loadDetail(false)">重试</el-button></p>
        <template v-else-if="turn">
          <el-button v-if="task.canStop" text size="small" @click="loadDetail(false)">刷新步骤</el-button>
          <TurnDetail :turn="turn" :turns="detail?.turns || []" :messages="detail?.messages" />
        </template>
        <p v-else>正在读取执行过程…</p>
      </div>
    </article>
    <footer v-if="cursors.length || next != null">
      <el-button :disabled="loading || !cursors.length" @click="cursors.pop()">上一页</el-button>
      <span>第 {{ cursors.length + 1 }} 页</span>
      <el-button :disabled="loading || next == null" @click="next != null && cursors.push(next)">下一页</el-button>
    </footer>
  </section>
</template>

<style scoped>
:global(.el-message-box.approval-confirm) {
  --el-messagebox-width: min(540px, 92vw);
  border-radius: var(--r-lg); padding: 18px;
}
:global(.approval-confirm .el-message-box__title) { font-size: 16px; font-weight: 600; }
:global(.approval-confirm .el-message-box__message) { width: 100%; min-width: 0; }
:global(.approval-confirm .el-message-box__content) { padding: 14px 0; border-block: 1px solid var(--border); }

.task-center { margin: 0 auto; max-width: 900px; padding: clamp(14px, 3vw, 40px); color: var(--text); font-size: 14px }
header, .filters, .task-row, .actions, footer { display: flex; align-items: center; gap: 10px; flex-wrap: wrap }
.hint { color: var(--text-muted); font-size: 13px; }
.task-row { justify-content: space-between }
h1 { margin: 0; font-size: 22px }
.filters { margin: 24px 0 12px }
.filters select { padding: 6px 10px; background: var(--bg); color: inherit; border: 1px solid var(--border); border-radius: 5px }
.filters .el-select { width: clamp(130px, 15vw, 220px); max-width: 100% }
article { border-top: 1px solid var(--border); padding: 18px 0 }
.task-info { min-width: 0; flex: 1 1 240px; overflow-wrap: anywhere }
small { display: block; margin-top: 7px; color: var(--text-muted) }
.state { display: inline-flex; align-items: center; gap: 6px; padding: 4px 10px; background: var(--bg-subtle); color: var(--text-muted); font-size: 12px; border-radius: 20px; }
.state::before { content: ""; background: currentColor; width: 6px; height: 6px; border-radius: 50%; }
.completed { color: var(--accent-hover); background: var(--accent-soft); }
.running { color: var(--el-color-primary); background: var(--el-color-primary-light-9); }
.waiting_approval { color: var(--el-color-warning); }
.failed { color: var(--el-color-danger); }
.actions { min-width: 196px; justify-content: flex-end; gap: 4px; margin-left: auto }
.actions .el-button { margin: 0 }
.detail { margin-top: 14px; padding: 12px; background: var(--bg-subtle); border-radius: 8px }
footer { justify-content: center; margin: 18px 0 }
</style>
