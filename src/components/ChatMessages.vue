<script setup lang="ts">
import { ElMessage } from 'element-plus'
import { computed, nextTick, onBeforeUnmount, ref, watch, shallowRef, defineAsyncComponent, onMounted } from 'vue'
import InlineMarkdown from './InlineMarkdown.vue'
import { clearImagePreviewCache } from '../markdownAssets'
import { buildCompactionDisplay, buildCompactionTokenDisplay } from '../compactionPresentation'
import { isMarkdownFile, isTextPreview } from '../composables/useFileHandling'
import { QUEUED_PLACEHOLDER, queueNoticeFor } from '../features/chat/queueNotice'
import { buildConversationTimeline, fileLabel, formatFileSize, toolArgumentsText, toolPresentation } from '../messagePresentation'
import { prettyJsonText } from '../shared/prettyJson'
import { formatTokenBreakdown, formatTokenCount, formatTokenUsage } from '../tokenUsage'
import type { ContextSummary, ConversationMessage, CurrentUserContext, MessageFile, ProcessActivity, ToolActivity } from '../types'
import MarkdownContent from './MarkdownContent.vue'
import PlanChecklist from './PlanChecklist.vue'

const props = defineProps<{
  messages: ConversationMessage[]
  contextSummaries?: ContextSummary[]
  loading: boolean
  currentUser: CurrentUserContext | null
  streaming: boolean
  canRetry?: boolean
  /** 当前会话 ID：文件预览弹窗懒加载内容时需要。 */
  conversationId?: string
}>()

const emit = defineEmits<{
  suggest: [value: string]
  download: [file: MessageFile]
  retry: []
}>()

const suggestions = [
  ['分析一个需求', '帮我拆解这个需求，并给出可执行计划。'],
  ['检查服务状态', '检查当前服务状态和可用 Agent。'],
  ['总结技术方案', '请用简洁的结构总结当前技术方案。'],
]

interface MessagesScrollbar {
  setScrollTop: (value: number) => void
  wrapRef?: HTMLElement | null
}

// 距底部小于该阈值视为“贴着底部”，继续自动跟随新内容。
const BOTTOM_STICK_THRESHOLD = 48
// 向上滚动后的冷却期：期间不允许贴底判定重新接管，避免小幅上滑被抵消。
const REENGAGE_COOLDOWN_MS = 400

const messagesScrollbar = ref<MessagesScrollbar | null>(null)
const stickToBottom = ref(true)
const timelineItems = computed(() => buildConversationTimeline(
  props.messages,
  props.contextSummaries || [],
))
type TimelineRow =
  | (ConversationMessage & { timelineKind: 'message' })
  | { timelineKind: 'summary'; messageId: string; role: 'summary'; timestamp: string; contextSummary: ContextSummary }
const timelineRows = computed<TimelineRow[]>(() => timelineItems.value.map(item => item.kind === 'message'
  ? { ...item.message, timelineKind: 'message' }
  : {
      timelineKind: 'summary',
      messageId: `context-summary-${item.summary.compressionId}`,
      role: 'summary',
      timestamp: item.summary.lastCompressedAt,
      contextSummary: item.summary,
    }))
const displayMessages = computed(() => timelineRows.value
  .filter((item): item is ConversationMessage & { timelineKind: 'message' } => item.timelineKind === 'message'))

function hasMessageContent(message: ConversationMessage): boolean {
  return Boolean(message.content || message.files?.length)
}

function isStreamingItem(message: ConversationMessage): boolean {
  const last = displayMessages.value[displayMessages.value.length - 1]
  return props.streaming && message.role === 'assistant' && last?.messageId === message.messageId
}

/** 思考阶段：消息正在流式生成，且尚未输出正文内容。 */
function isThinking(message: ConversationMessage): boolean {
  return isStreamingItem(message) && !message.content
}

function shouldShowRuntime(message: ConversationMessage): boolean {
  return shouldShowUsage(message) && Boolean(message.metadata?.extensions?.runtimeProvider)
}

/** 实际运行时标识 tag：Provider + 对端版本；不展示用户侧 Runtime 配置名称。 */
function runtimeLabel(message: ConversationMessage): string {
  const ext = message.metadata?.extensions ?? {}
  const provider = ext.runtimeProvider ?? ''
  return ext.runtimeAgentVersion ? `${provider} ${ext.runtimeAgentVersion}` : provider
}

function shouldShowUsage(message: ConversationMessage): boolean {
  return message.role === 'assistant' && !message.toolName && !isStreamingItem(message)
}

function processActivities(message: ConversationMessage): ProcessActivity[] {
  if (message.processActivities?.length) return message.processActivities
  return [
    ...(message.reasoning ? [{ kind: 'reasoning' as const, content: message.reasoning }] : []),
    ...(message.toolActivities || []).map(tool => ({ kind: 'tool' as const, tool })),
  ]
}

function processSummary(message: ConversationMessage): string {
  const activities = processActivities(message)
  const reasoningCount = activities.filter(activity => activity.kind === 'reasoning').length
  const toolCount = activities.length - reasoningCount
  const parts = []
  if (reasoningCount) parts.push(`${reasoningCount} 段思考`)
  if (toolCount) parts.push(`${toolCount} 项操作`)
  return parts.join(' · ')
}

function incompleteResponseText(message: ConversationMessage): string {
  if (message.metadata?.executionStatus === 'Cancelled') return '响应已取消'
  if (message.metadata?.executionStatus === 'Failed') return '响应失败'
  return '响应未完成'
}

/**
 * 消息级失败原因：优先流式期间即时写入的内存错误，其次持久化元数据里的错误
 * （后端把失败原因随消息落库，刷新重载后错误卡片仍可展示）。
 */
function messageError(message: ConversationMessage) {
  return message.error ?? message.metadata?.error ?? undefined
}

/**
 * 错误严重级别：后端 AgentErrorCode 决定样式。配置/凭据/限流/超时类（warn）
 * 用户或管理员可自行修复，用琥珀色区别于真正的执行故障（danger）。
 * 无 code 的历史数据按 danger 处理。
 */
const WARN_ERROR_CODES = new Set([
  'LlmContextOverflow',
  'LlmAuthFailed',
  'LlmQuotaExceeded',
  'LlmModelNotFound',
  'LlmTimeout',
  'LlmConnectionFailed',
  'ConfigurationError',
  'DependencyUnavailable',
  'InvalidRequest',
])

function errorSeverity(error?: { code?: string | null }): 'warn' | 'danger' {
  return error?.code && (WARN_ERROR_CODES.has(error.code) || queueNoticeFor(error.code)) ? 'warn' : 'danger'
}

function toolResultText(tool: ToolActivity): string | undefined {
  if (tool.result == null) return undefined
  return prettyJsonText(tool.result)
}

function toolStatusText(tool: ToolActivity, streaming: boolean): string {
  if (tool.result != null) return '已完成'
  return streaming ? '运行中' : '已调用'
}

function formatTimestamp(value: string): string {
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return ''
  return date.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
}

function compactionDisplay(summary: ContextSummary) {
  return buildCompactionDisplay(summary)
}

function compactionTokens(summary: ContextSummary) {
  return buildCompactionTokenDisplay(summary)
}

function compactionBeforeTokenText(summary: ContextSummary): string {
  const before = compactionTokens(summary).before
  return before == null ? '—' : `${formatTokenCount(before)} tokens`
}

function compactionTitle(summary: ContextSummary): string {
  return summary.status === 'Succeeded' ? '上下文已压缩' : '上下文压缩'
}

function compactionStatusClass(summary: ContextSummary): string {
  return `is-${summary.status.toLowerCase()}`
}

const FilePreviewDialog = defineAsyncComponent(() => import('./FilePreviewDialog.vue'))
const preview = shallowRef<MessageFile>()
const previewMessageId = ref('')
const images = shallowRef(new AbortController())
const allFiles = computed(() => props.messages.flatMap(item => item.files ?? []))
function siblings(id: string) {
  const own = displayMessages.value.find(item => item.messageId === id)?.files ?? []
  return [...own, ...allFiles.value]
}

function clearPreviews() {
  preview.value = undefined
  images.value.abort()
  clearImagePreviewCache()
}

watch(allFiles, (files, previous) => {
  const retained = new Set(files.map(file => file.previewUrl))
  for (const file of previous) {
    if (file.previewUrl && !retained.has(file.previewUrl)) {
      URL.revokeObjectURL(file.previewUrl)
      delete file.previewUrl
    }
  }
})
onBeforeUnmount(() => {
  clearPreviews()
  for (const file of allFiles.value) {
    if (file.previewUrl) URL.revokeObjectURL(file.previewUrl)
    delete file.previewUrl
  }
})

function isPreviewable(file: MessageFile): boolean {
  return Boolean(file.fileId) && (
    file.mediaType.startsWith('image/')
    || isTextPreview(file.mediaType)
    || isMarkdownFile(file.mediaType, file.fileName))
}

function openFilePreview(messageId: string, file: MessageFile): void {
  if (!file.fileId) return
  previewMessageId.value = messageId
  preview.value = file
}

async function copyTraceId(traceId: string): Promise<void> {
  try {
    await navigator.clipboard.writeText(traceId)
    ElMessage.success('TraceId 已复制')
  } catch {
    ElMessage.warning('无法复制，请手动选择 TraceId')
  }
}

let lastObservedTop: number | null = null
let lastUpwardAt = 0
// 程序化滚动后的短暂窗口内忽略方向判定，避免与浏览器滚动事件竞态产生误判。
const PROGRAMMATIC_SCROLL_WINDOW_MS = 80
let programmaticUntil = 0

function handleScroll(): void {
  const wrap = messagesScrollbar.value?.wrapRef
  if (!wrap) return
  const now = Date.now()
  const suppressed = now < programmaticUntil
  let movedUp = false
  if (!suppressed && lastObservedTop != null && wrap.scrollTop < lastObservedTop - 1) {
    movedUp = true
    stickToBottom.value = false
    lastUpwardAt = now
  }
  lastObservedTop = wrap.scrollTop
  if (suppressed) return
  if (wrap.scrollTop < 120 && movedUp) void revealEarlier()
  const distance = wrap.scrollHeight - wrap.scrollTop - wrap.clientHeight
  // 冷却期内贴底判定不得夺权，否则小幅上滑会被高频输出立即抵消。
  const cooling = now - lastUpwardAt < REENGAGE_COOLDOWN_MS
  if (!movedUp && !cooling && distance <= BOTTOM_STICK_THRESHOLD) stickToBottom.value = true
}

// 流式输出会高频把视口钉回底部，仅靠“距底阈值”永远攒不够上滑位移；
// 直接以向上滚动的意图（滚轮 deltaY<0）立即解除跟随。
function handleWheel(event: WheelEvent): void {
  if (event.deltaY < 0) {
    lastUpwardAt = Date.now()
    stickToBottom.value = false
  }
}

function scrollToBottom(force = false): void {
  if (force) stickToBottom.value = true
  if (!stickToBottom.value) return
  const attempt = () => {
    if (!stickToBottom.value) return
    programmaticUntil = Date.now() + PROGRAMMATIC_SCROLL_WINDOW_MS
    messagesScrollbar.value?.setScrollTop(Number.MAX_SAFE_INTEGER)
  }
  attempt()
  requestAnimationFrame(attempt)
}
// Expand complete display rows, keeping tool groups and compaction boundaries intact.
const batchSize = 40
const first = ref(0)
const visibleRows = computed(() => timelineRows.value.slice(first.value))
let expanding = false
let view: ResizeObserver | undefined

async function revealEarlier() {
  const wrap = messagesScrollbar.value?.wrapRef
  if (!wrap || !first.value || expanding) return
  expanding = true
  stickToBottom.value = false
  const anchor = wrap.querySelector<HTMLElement>('[data-timeline-row]')
  const top = anchor?.getBoundingClientRect().top
  first.value = Math.max(0, first.value - batchSize)
  await nextTick()
  // Use the actual retained element so native overflow anchoring is never applied twice.
  if (anchor?.isConnected && top != null) {
    wrap.scrollTop += anchor.getBoundingClientRect().top - top
    lastObservedTop = wrap.scrollTop
  }
  expanding = false
}

async function locateMessage(id: string): Promise<boolean> {
  const conversation = props.conversationId
  const source = props.messages.find(message => message.messageId === id)
  if (!source) return false
  // An assistant display row spans all its merged source and tool sequences.
  const index = timelineRows.value.findIndex(row => row.timelineKind === 'message'
    && (row.messageId === id || row.sequence >= source.sequence))
  if (index < 0) return false
  stickToBottom.value = false
  first.value = Math.min(first.value, Math.max(0, index - 5))
  await nextTick()
  await new Promise(resolve => requestAnimationFrame(resolve))
  if (props.conversationId !== conversation) return false
  const rowId = timelineRows.value[index]?.messageId
  if (!rowId) return false
  const target = messagesScrollbar.value?.wrapRef?.querySelector<HTMLElement>('[data-message-id="' + CSS.escape(rowId) + '"]')
  if (!target) return false
  target.scrollIntoView({ block: 'center' })
  target.focus({ preventScroll: true })
  target.animate([{ backgroundColor: 'rgba(16,163,127,.17)' }, { backgroundColor: 'transparent' }], 1600)
  return true
}

watch(() => props.conversationId, () => {
  clearPreviews()
  images.value = new AbortController()
  lastObservedTop = null
  stickToBottom.value = true
  first.value = Math.max(0, timelineRows.value.length - batchSize)
  void nextTick(() => scrollToBottom())
}, { immediate: true })

watch(() => timelineRows.value.length, (count, previous) => {
  if (!previous || first.value >= count) first.value = Math.max(0, count - batchSize)
  void nextTick(() => scrollToBottom())
}, { immediate: true })

// Covers streamed tokens, code folding, late image decodes and changes to the footer.
onMounted(() => {
  const content = messagesScrollbar.value?.wrapRef?.firstElementChild
  if (!content) return
  view = new ResizeObserver(() => scrollToBottom())
  view.observe(content)
})
onBeforeUnmount(() => view?.disconnect())

defineExpose({ scrollToBottom, locateMessage })
</script>

<template>
  <el-scrollbar ref="messagesScrollbar" class="messages" wrap-class="messages-wrap" v-loading="props.loading" @scroll="handleScroll" @wheel="handleWheel">
    <div v-if="!props.messages.length" class="welcome">
      <div class="welcome-icon">O</div>
      <h1>今天想处理什么？</h1>
      <p>由 Router 自动选择最合适的 Agent，或在顶部手动指定。</p>
      <div class="prompt-grid">
        <button v-for="item in suggestions" :key="item[0]" type="button" @click="emit('suggest', item[1])">
          <strong>{{ item[0] }}</strong><span>{{ item[1] }}</span>
        </button>
      </div>
    </div>

    <button v-if="first" class="earlier" type="button" @click="revealEarlier">加载更早消息（还剩 {{ first }} 条）</button>
    <template v-for="item in visibleRows" :key="item.messageId">
    <div
      v-if="item.timelineKind === 'message'"
      class="message-row" data-timeline-row :data-message-id="item.messageId" tabindex="-1"
      :class="[item.role, { 'process-only': !hasMessageContent(item) && processActivities(item).length > 0 }]"
    >
      <div v-if="item.role === 'assistant'" class="assistant-mark" aria-hidden="true">
        <svg viewBox="0 0 24 24" fill="none"><circle cx="6" cy="6" r="2.2" /><circle cx="18" cy="8" r="2.2" /><circle cx="11" cy="18" r="2.2" /><path d="M7.9 7.2 16 8M7 7.9l3.2 8.1M16.7 9.8l-4.3 6.5" /></svg>
      </div>

      <div class="message-content-column">
        <div v-if="item.role === 'assistant'" class="message-author">
          <strong>OpenAgent</strong>
          <span v-if="formatTimestamp(item.timestamp)">{{ formatTimestamp(item.timestamp) }}</span>
        </div>

        <PlanChecklist
          v-if="item.plan"
          :plan="item.plan"
          :streaming="isStreamingItem(item)"
        />

        <details
          v-if="processActivities(item).length"
          class="process-activity process-bundle"
          :class="{ running: isThinking(item) }"
        >
          <summary>
            <span class="activity-icon thinking-icon"><i /><i /><i /></span>
            <span class="process-title">{{ isThinking(item) ? '正在执行' : '执行过程' }}</span>
            <small>{{ processSummary(item) }} · {{ isThinking(item) ? '进行中' : '已折叠' }}</small>
          </summary>
          <div class="process-bundle-body">
            <details
              v-for="(activity, activityIndex) in processActivities(item)"
              :key="activity.kind === 'tool' ? activity.tool.callId || `${activity.tool.name}-${activityIndex}` : `reasoning-${activityIndex}`"
              class="process-step"
              :class="{ running: activity.kind === 'tool' && !activity.tool.result && isStreamingItem(item) }"
            >
              <summary class="process-step-head">
                <span class="process-step-index">{{ activityIndex + 1 }}</span>
                <span class="process-step-copy">
                  <strong>{{ activity.kind === 'reasoning' ? '思考' : toolPresentation(activity.tool.name).displayName }}</strong>
                  <small>{{ activity.kind === 'reasoning' ? '模型推理' : toolPresentation(activity.tool.name).kind }}</small>
                </span>
                <span v-if="activity.kind === 'tool'" class="process-step-status" :class="{ done: activity.tool.result != null, running: isStreamingItem(item) && activity.tool.result == null }">
                  {{ toolStatusText(activity.tool, isStreamingItem(item)) }}
                </span>
                <span class="process-step-chevron">›</span>
              </summary>
              <div class="process-step-body">
                <pre v-if="activity.kind === 'reasoning'" class="process-reasoning">{{ activity.content }}</pre>
                <div v-else class="process-tool-body">
                  <div v-if="toolArgumentsText(activity.tool)" class="tool-section"><span>输入</span><pre class="tool-args">{{ toolArgumentsText(activity.tool) }}</pre></div>
                  <div v-if="toolResultText(activity.tool)" class="tool-section"><span>输出</span><pre class="tool-result">{{ toolResultText(activity.tool) }}</pre></div>
                  <div v-else class="tool-waiting"><span class="status-spinner" />{{ isStreamingItem(item) ? '等待工具返回结果…' : '本次调用未返回可展示结果' }}</div>
                </div>
              </div>
            </details>
          </div>
        </details>

        <div v-if="item.role === 'user' && item.files?.length" class="message-files user-files">
          <!-- div 而非 button：卡片内嵌预览图标按钮，原生 button 不允许交互后代。 -->
          <div v-for="file in item.files" :key="file.fileId || file.fileName" class="message-file upload-file" role="button" tabindex="0" @click="emit('download', file)" @keydown.enter.prevent="emit('download', file)">
            <img v-if="file.previewUrl" :src="file.previewUrl" :alt="file.fileName" />
            <span v-else class="message-file-type">{{ fileLabel(file) }}</span>
            <span class="message-file-meta"><strong>{{ file.fileName }}</strong><small>已上传 · {{ formatFileSize(file.length) }}</small></span>
            <button v-if="isPreviewable(file)" type="button" class="message-file-preview-btn" title="预览文件" aria-label="预览文件" @click.stop="openFilePreview(item.messageId, file)">
              <svg viewBox="0 0 24 24" fill="none"><path d="M2.5 12S6 5.5 12 5.5 21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12Z" /><circle cx="12" cy="12" r="3" /></svg>
            </button>
          </div>
        </div>

        <div v-if="item.content || isStreamingItem(item)" class="message-bubble">
          <InlineMarkdown v-if="item.content?.includes('![')" :key="conversationId" :content="item.content"
            :files="siblings(item.messageId)" :conversation-id="conversationId" :signal="images.signal" :streaming="isStreamingItem(item)" />
          <MarkdownContent v-else :content="item.content" :streaming="isStreamingItem(item) && Boolean(item.content)" />
        </div>

        <div v-if="shouldShowRuntime(item) || shouldShowUsage(item)" class="message-usage" aria-label="运行时与 Token 用量">
          <span v-if="shouldShowRuntime(item)" class="message-model" :title="'实际运行时 ' + runtimeLabel(item)">{{ runtimeLabel(item) }}</span>
          <span v-if="item.modelId" class="message-model">{{ item.modelId }}</span>
          <span :class="{ unavailable: !item.tokenUsage }">Token · {{ formatTokenUsage(item.tokenUsage) }}</span>
          <small v-if="formatTokenBreakdown(item.tokenUsage)">{{ formatTokenBreakdown(item.tokenUsage) }}</small>
        </div>

        <div v-if="item.role === 'assistant' && item.files?.length" class="generated-files">
          <div class="generated-files-heading"><span>生成的文件</span><small>{{ item.files.length }} 个可下载文件</small></div>
          <div class="message-files assistant-files">
            <!-- div 而非 button：卡片内嵌预览图标按钮，原生 button 不允许交互后代。 -->
            <div v-for="file in item.files" :key="file.fileId || file.fileName" class="message-file output-file" role="button" tabindex="0" @click="emit('download', file)" @keydown.enter.prevent="emit('download', file)">
              <img v-if="file.previewUrl" :src="file.previewUrl" :alt="file.fileName" />
              <span v-else class="message-file-type">{{ fileLabel(file) }}</span>
              <span class="message-file-meta"><strong>{{ file.fileName }}</strong><small>{{ formatFileSize(file.length) }} · 点击下载</small></span>
              <button v-if="isPreviewable(file)" type="button" class="message-file-preview-btn" title="预览文件" aria-label="预览文件" @click.stop="openFilePreview(item.messageId, file)">
                <svg viewBox="0 0 24 24" fill="none"><path d="M2.5 12S6 5.5 12 5.5 21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12Z" /><circle cx="12" cy="12" r="3" /></svg>
              </button>
              <span v-else class="message-file-action">↓</span>
            </div>
          </div>
        </div>

        <div v-if="!hasMessageContent(item) && !processActivities(item).length && !messageError(item)" class="message-thinking-placeholder" aria-live="polite">
          <span v-if="isStreamingItem(item)" class="thinking-dots"><i /><i /><i /></span><span>{{ isStreamingItem(item) ? (item.executionStatus === 'queued' ? QUEUED_PLACEHOLDER : '正在生成回复') : incompleteResponseText(item) }}</span>
        </div>

        <div v-if="messageError(item)" class="message-error" :class="`message-error--${errorSeverity(messageError(item))}`" role="alert">
          <span class="message-error-icon">
            <svg viewBox="0 0 20 20" fill="none"><path d="M10 6v4.5M10 14h.01" /><circle cx="10" cy="10" r="7.5" /></svg>
          </span>
          <div class="message-error-body">
            <strong>{{ messageError(item)?.title || 'Agent 执行失败' }}</strong>
            <p>{{ messageError(item)?.detail }}</p>
            <button v-if="messageError(item)?.traceId" type="button" class="message-error-trace" title="复制 TraceId" @click="copyTraceId(messageError(item)!.traceId!)">TraceId · {{ messageError(item)?.traceId }}</button>
          </div>
        </div>
        <el-button v-if="props.canRetry && item.messageId === displayMessages.at(-1)?.messageId" size="small" :disabled="props.streaming" @click="emit('retry')">重试</el-button>
      </div>

      <div v-if="item.role === 'user'" class="user-mark" aria-hidden="true">{{ (props.currentUser?.userId || 'U').slice(0, 1).toUpperCase() }}</div>
    </div>

    <div
      v-else
      class="message-row context-summary-row"
    >
      <details class="context-summary-message" data-timeline-row>
        <summary class="context-summary-line">
          <span class="context-summary-chevron" aria-hidden="true">›</span>
          <span class="context-summary-icon" aria-hidden="true">↻</span>
          <strong>{{ compactionTitle(item.contextSummary) }}</strong>
          <span class="context-summary-brief">{{ compactionDisplay(item.contextSummary).trigger }} · {{ compactionDisplay(item.contextSummary).strategy }}</span>
          <time>{{ formatTimestamp(item.contextSummary.lastCompressedAt) }}</time>
          <span class="context-summary-status" :class="compactionStatusClass(item.contextSummary)">{{ compactionDisplay(item.contextSummary).status }}</span>
        </summary>
        <div class="context-summary-expanded">
          <div v-if="!item.contextSummary.isRuntimeEvent" class="context-summary-meta">
            <span>范围 <strong>{{ item.contextSummary.originalStartSequence || '—' }}–{{ item.contextSummary.originalEndSequence || '—' }}</strong></span>
            <span>压缩前 <strong>{{ compactionBeforeTokenText(item.contextSummary) }}</strong></span>
            <span>压缩后 <strong>{{ formatTokenCount(compactionTokens(item.contextSummary).after) }} tokens</strong></span>
            <span>保留 <strong>{{ compactionTokens(item.contextSummary).retainedPercent }}</strong></span>
          </div>
          <div class="context-summary-body"><MarkdownContent :content="compactionDisplay(item.contextSummary).detail" /></div>
          <small v-if="compactionDisplay(item.contextSummary).recovered" class="context-summary-recovered">原始历史已恢复，本次模型上下文未丢失。</small>
        </div>
      </details>
    </div>
    </template>
  </el-scrollbar>

  <FilePreviewDialog v-if="preview && conversationId" :key="preview.fileId" :file="preview"
    :conversation-id="conversationId" :files="siblings(previewMessageId)" :image-signal="images.signal"
    @close="preview = undefined" @download="emit('download', $event)" />
</template>

<style scoped>
.earlier { display: block; margin: 12px auto; padding: 8px 14px; background: var(--bg-subtle);
  color: var(--text-secondary); border: 1px solid var(--border); border-radius: 16px; cursor: pointer; }
.earlier:hover { background: var(--bg-hover); }
</style>
