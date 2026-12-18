<script setup lang="ts">
import WorkspaceIcon from '../../shared/WorkspaceIcon.vue'
import { ElMessage, ElTooltip } from 'element-plus'
import { computed, inject, shallowRef, onMounted, nextTick, onBeforeUnmount, ref, watch } from 'vue'
import { around, extend, locateRow } from './messageWindow'
import { chatFilePreview } from './filePreview'
import { buildCompactionDisplay, buildCompactionTokenDisplay } from '../../shared/presentation/compactionPresentation'
import { isMarkdownFile, isTextPreview } from '../../shared/presentation/fileMedia'
import { partitionAssistantFiles } from '../../shared/presentation/inlineHtml'
import { QUEUED_PLACEHOLDER, queueNoticeFor } from './queueNotice'
import { buildConversationTimeline, fileLabel, formatFileSize, toolArgumentsText, toolPresentation } from './messagePresentation'
import { prettyJsonText } from '../../shared/prettyJson'
import { formatContextUsage, reportedUsage, formatTokenBreakdown, formatTokenCount, formatTokenUsage } from '../../shared/presentation/tokenUsage'
import type { BranchOperation } from '../../shared/contracts/wire'
import type { ContextSummary, ConversationMessage, CurrentUserContext, MessageFile, ProcessActivity, ToolActivity } from '../../shared/contracts/types'
import MarkdownContent from '../../shared/presentation/MarkdownContent.vue'
import ApprovalRequests from './ApprovalRequests.vue'
import ReplyCard from './ReplyCard.vue'
import { resolveReplies, type ReplySource } from '../../shared/presentation/reply'
import { pendingResult } from './turns'
import type { ConversationTurnDto, ToolApprovalDto } from '../../shared/contracts/wire'
import PlanChecklist from './PlanChecklist.vue'

const { InlineMarkdown, FilePreviewDialog, InlineHtmlReport, InlineMedia, clearImagePreviewCache } = inject(chatFilePreview)!
const props = defineProps<{
  canBranch?: boolean
  messages: ConversationMessage[]
  turns?: ConversationTurnDto[]
  approvals?: ToolApprovalDto[]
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
  quote: [message: ReplySource]
  branch: [message: ConversationMessage, operation: BranchOperation]
  retry: []
  approve: [approval: ToolApprovalDto]
  deny: [approval: ToolApprovalDto]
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
const messagesScrollbar = ref<MessagesScrollbar | null>(null)
const stickToBottom = ref(true)
const timelineItems = computed(() => buildConversationTimeline(
  props.messages,
  [...new Map(props.contextSummaries?.map(item => [item.compressionId, item])).values()],
))
type MessageRow = ConversationMessage & {
  timelineKind: 'message'
  attachments?: ReturnType<typeof partitionAssistantFiles<MessageFile>>
}
type TimelineRow =
  | MessageRow
  | { timelineKind: 'summary'; messageId: string; role: 'summary'; timestamp: string; contextSummary: ContextSummary }
const timelineRows = computed<TimelineRow[]>(() => timelineItems.value.map(item => item.kind === 'message'
  ? {
      ...item.message,
      timelineKind: 'message',
      attachments: item.message.role === 'assistant' && item.message.files?.length
        ? partitionAssistantFiles(item.message.files) : undefined,
    }
  : {
      timelineKind: 'summary',
      messageId: `context-summary-${item.summary.compressionId}`,
      role: 'summary',
      timestamp: item.summary.lastCompressedAt,
      contextSummary: item.summary,
    }))
const attention = computed(() => props.turns?.filter(turn => turn.state === 'interrupted'
  || (!['queued', 'running', 'waiting_approval'].includes(turn.state) && pendingResult(turn))) ?? [])
function usageLabel(item: ConversationMessage) {
  const usage = reportedUsage(item)
  if (!usage) {
    const window = item.metadata?.contextWindow
    return window && formatContextUsage([item]) ? `${formatTokenCount(window.used)} tokens` : ''
  }
  return formatTokenCount(usage.totalTokens || usage.promptTokens + usage.completionTokens) + ' tokens'
}
const displayMessages = computed(() => timelineRows.value
  .filter((item): item is MessageRow => item.timelineKind === 'message'))

const replies = computed(() => resolveReplies(displayMessages.value))
function bodyOf(item: ConversationMessage) {
  return replies.value.get(item.messageId)?.body ?? item.content
}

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
  if (reasoningCount > 1) parts.push(`${reasoningCount} 段思考`)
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

function compactionTokenText(summary: ContextSummary, side: 'before' | 'after'): string {
  const count = buildCompactionTokenDisplay(summary)[side]
  return count == null ? '—' : `${formatTokenCount(count)} tokens`
}

function compactionTitle(summary: ContextSummary): string {
  return summary.status === 'Succeeded' ? '上下文已压缩' : '上下文压缩'
}

function compactionStatusClass(summary: ContextSummary): string {
  return `is-${summary.status.toLowerCase()}`
}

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
    || file.mediaType.startsWith('audio/')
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

const range = ref(around(0))
const visibleRows = computed(() => timelineRows.value.slice(range.value.start, range.value.end))
const positions = new Map<string, { id: string; offset: number }>()
let revision = 0
let lastTop = 0
let moving = false
let observer: ResizeObserver | undefined

function anchor() {
  const wrap = messagesScrollbar.value?.wrapRef
  if (!wrap) return
  const top = wrap.getBoundingClientRect().top
  const row = Array.from(wrap.querySelectorAll<HTMLElement>('[data-row-id]'))
    .find(item => item.getBoundingClientRect().bottom > top)
  if (row) return { id: row.dataset.rowId!, offset: row.getBoundingClientRect().top - top }
}

async function align(position?: { id: string; offset: number }) {
  const current = ++revision
  moving = true
  await nextTick()
  if (current !== revision) return
  const wrap = messagesScrollbar.value?.wrapRef
  if (wrap) {
    if (position) {
      const row = wrap.querySelector<HTMLElement>('[data-row-id="' + CSS.escape(position.id) + '"]')
      if (row) wrap.scrollTop += row.getBoundingClientRect().top - wrap.getBoundingClientRect().top - position.offset
    } else if (stickToBottom.value) wrap.scrollTop = wrap.scrollHeight
    lastTop = wrap.scrollTop
  }
  moving = false
}

function page(direction: -1 | 1) {
  if (moving) return
  const position = anchor()
  stickToBottom.value = false
  range.value = extend(range.value, timelineRows.value.length, direction)
  void align(position)
}

function handleScroll() {
  const wrap = messagesScrollbar.value?.wrapRef
  if (!wrap || moving) return
  const delta = wrap.scrollTop - lastTop
  lastTop = wrap.scrollTop
  if (Math.abs(delta) < 1) return
  const distance = wrap.scrollHeight - wrap.clientHeight - wrap.scrollTop
  const atEnd = range.value.end === timelineRows.value.length
  stickToBottom.value = delta > 0 && atEnd && distance <= BOTTOM_STICK_THRESHOLD
  if (delta < 0 && lastTop < 120 && range.value.start) page(-1)
  else if (delta > 0 && distance < 120 && !atEnd) page(1)
}

function handleWheel(event: WheelEvent) {
  if (event.deltaY < 0) stickToBottom.value = false
}

function scrollToBottom(force = false) {
  if (force) {
    stickToBottom.value = true
    range.value = around(timelineRows.value.length)
  }
  if (stickToBottom.value) void align()
}

// The old DOM is still present in a pre-flush watcher, even if the new detail is pending.
watch([() => props.conversationId, () => timelineRows.value.length], ([id, count], previous) => {
  const [oldId, oldCount] = previous
  if (oldId !== id) {
    if (oldId && oldCount) {
      const position = anchor()
      positions.delete(oldId)
      if (position && !stickToBottom.value) positions.set(oldId, position)
      if (positions.size > 100) positions.delete(positions.keys().next().value!)
    }
    clearPreviews()
    images.value = new AbortController()
  }
  if (oldId !== id || !oldCount) {
    const saved = id ? positions.get(id) : undefined
    const index = saved ? timelineRows.value.findIndex(row => row.messageId === saved.id) : -1
    stickToBottom.value = index < 0
    range.value = index < 0 ? around(count) : around(count, index)
    void align(index < 0 ? undefined : saved)
  } else if (stickToBottom.value) {
    range.value = around(count)
    void align()
  } else if (range.value.end > count) {
    range.value = around(count)
  }
}, { immediate: true })

onMounted(() => {
  const content = messagesScrollbar.value?.wrapRef?.firstElementChild
  if (!content) return
  observer = new ResizeObserver(() => scrollToBottom())
  observer.observe(content)
})
onBeforeUnmount(() => observer?.disconnect())

async function locateMessage(id: string, conversationId: string): Promise<boolean> {
  await nextTick()
  if (props.conversationId !== conversationId) return false
  const index = locateRow(timelineRows.value, props.messages, id)
  const row = timelineRows.value[index]
  if (!row) return false
  stickToBottom.value = false
  range.value = around(timelineRows.value.length, index)
  const current = ++revision
  moving = false
  await nextTick()
  if (current !== revision || props.conversationId !== conversationId) return false
  const wrap = messagesScrollbar.value?.wrapRef
  const target = wrap?.querySelector<HTMLElement>('[data-message-id="' + CSS.escape(row.messageId) + '"]')
  if (!wrap || !target) return false
  target.scrollIntoView({ block: 'center' })
  lastTop = wrap.scrollTop
  target.focus({ preventScroll: true })
  if (!matchMedia('(prefers-reduced-motion: reduce)').matches) {
    target.animate([{ backgroundColor: 'rgba(16,163,127,.17)' }, { backgroundColor: 'transparent' }], 1600)
  }
  return true
}

defineExpose({ scrollToBottom, locateMessage })
</script>

<template>
  <el-scrollbar ref="messagesScrollbar" class="messages" wrap-class="messages-wrap" v-loading="props.loading" @scroll="handleScroll" @wheel="handleWheel">
    <div v-if="!props.messages.length && !props.turns?.length" class="welcome">
      <div class="welcome-icon">O</div>
      <h1>今天想处理什么？</h1>
      <p>由 Router 自动选择最合适的 Agent，或在顶部手动指定。</p>
      <div class="prompt-grid">
        <button v-for="item in suggestions" :key="item[0]" type="button" @click="emit('suggest', item[1])">
          <strong>{{ item[0] }}</strong><span>{{ item[1] }}</span>
        </button>
      </div>
    </div>

    <button v-if="range.start" class="earlier" @click="page(-1)">加载更早消息（还剩 {{ range.start }} 条）</button>
    <template v-for="item in visibleRows" :key="item.messageId">
    <div
      v-if="item.timelineKind === 'message'"
      class="message-row"
      tabindex="-1" :data-row-id="item.messageId"
      :data-message-id="item.messageId"
      :data-branch-anchor="item.branchAnchorId"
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

        <details v-if="processActivities(item).length" class="reasoning" :open="isThinking(item) || undefined">
          <summary>
            {{ isThinking(item) ? '正在思考' : '思考过程' }}<small v-if="processSummary(item)">{{ processSummary(item) }}</small><span>›</span>
          </summary>
          <div class="process-bundle-body">
            <template
              v-for="(activity, activityIndex) in processActivities(item)"
              :key="activity.kind === 'tool' ? activity.tool.callId || `${activity.tool.name}-${activityIndex}` : `reasoning-${activityIndex}`"
            >
              <pre v-if="activity.kind === 'reasoning'" class="process-reasoning">{{ activity.content }}</pre>
              <details v-else
                class="process-step"
                :class="{ running: !activity.tool.result && isStreamingItem(item) }"
              >
                <summary class="process-step-head">
                  <span class="process-step-index">{{ activityIndex + 1 }}</span>
                  <span class="process-step-copy">
                    <strong>{{ toolPresentation(activity.tool.name).displayName }}</strong>
                    <small>{{ toolPresentation(activity.tool.name).kind }}</small>
                  </span>
                  <span class="process-step-status" :class="{ done: activity.tool.result != null, running: isStreamingItem(item) && activity.tool.result == null }">
                    {{ toolStatusText(activity.tool, isStreamingItem(item)) }}
                  </span>
                  <span class="process-step-chevron">›</span>
                </summary>
                <div class="process-step-body">
                  <div class="process-tool-body">
                    <div v-if="toolArgumentsText(activity.tool)" class="tool-section"><span>输入</span><pre class="tool-args">{{ toolArgumentsText(activity.tool) }}</pre></div>
                    <div v-if="toolResultText(activity.tool)" class="tool-section"><span>输出</span><pre class="tool-result">{{ toolResultText(activity.tool) }}</pre></div>
                    <div v-else class="tool-waiting"><span class="status-spinner" />{{ isStreamingItem(item) ? '等待工具返回结果…' : '本次调用未返回可展示结果' }}</div>
                  </div>
                </div>
              </details>
            </template>
          </div>
        </details>

        <PlanChecklist
          v-if="item.plan"
          :plan="item.plan"
          :streaming="isStreamingItem(item)"
        />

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
          <ReplyCard v-if="replies.has(item.messageId)" :source="replies.get(item.messageId)!.source"
            @locate="conversationId && locateMessage(replies.get(item.messageId)!.source.messageId, conversationId)" />
          <InlineMarkdown v-if="bodyOf(item)?.includes('![')" :key="conversationId" :content="bodyOf(item)"
            :files="siblings(item.messageId)" :conversation-id="conversationId" :signal="images.signal" :streaming="isStreamingItem(item)" />
          <MarkdownContent v-else :content="bodyOf(item)" :streaming="isStreamingItem(item) && Boolean(bodyOf(item))" />
        </div>

        <div v-if="item.attachments?.inlineHtml.length" class="inline-html-list" data-inline-html>
          <InlineHtmlReport v-for="file in item.attachments.inlineHtml" :key="`inline-${file.fileId || file.fileName}`" :file="file" :conversation-id="conversationId" @download="emit('download', file)" />
        </div>

        <div v-if="item.attachments?.inlineMedia.length" class="inline-media-list" data-inline-media>
          <InlineMedia v-for="file in item.attachments.inlineMedia" :key="`media-${file.fileId || file.fileName}`" :file="file" :conversation-id="conversationId" @download="emit('download', file)" />
        </div>

        <div v-if="item.attachments?.downloads.length" class="generated-files">
          <div class="generated-files-heading"><span>生成的文件</span><small>{{ item.attachments.downloads.length }} 个可下载文件</small></div>
          <div class="message-files assistant-files">
            <!-- div 而非 button：卡片内嵌预览图标按钮，原生 button 不允许交互后代。 -->
            <div v-for="file in item.attachments.downloads" :key="file.fileId || file.fileName" class="message-file output-file" role="button" tabindex="0" @click="emit('download', file)" @keydown.enter.prevent="emit('download', file)">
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
        <div v-if="item.role === 'assistant' || item.role === 'user'" class="branch-actions">
          <template v-if="hasMessageContent(item) && !isStreamingItem(item)">
            <button type="button" v-if="item.content" @click="emit('quote', { messageId: item.messageId, role: item.role, timestamp: item.timestamp, content: bodyOf(item) })" aria-label="引用" title="引用"><WorkspaceIcon name="quote" /></button>
            <template v-if="canBranch && !item.toolCallId && !item.toolName && !messageError(item)
              && (!item.metadata?.executionStatus || item.metadata.executionStatus === 'Completed')">
              <button type="button" @click="emit('branch', item, 'branch')" aria-label="创建分支" title="创建分支"><WorkspaceIcon name="fork" /></button>
              <button type="button" v-if="item.role === 'user'" @click="emit('branch', item, 'edit')" aria-label="编辑重发" title="编辑重发"><WorkspaceIcon name="edit" /></button>
              <button type="button" v-else @click="emit('branch', item, 'regenerate')" aria-label="重新生成" title="重新生成"><WorkspaceIcon name="retry" /></button>
            </template>
          </template>
          <button v-if="props.canRetry && item.messageId === displayMessages.at(-1)?.messageId" type="button"
            :disabled="props.streaming" aria-label="重试" title="重试" @click="emit('retry')"><WorkspaceIcon name="retry" /></button>
          <span v-if="shouldShowUsage(item) && item.modelId" :title="item.modelId">{{ item.modelId }}</span>
          <el-tooltip v-if="shouldShowUsage(item) && usageLabel(item)" placement="top"
            :show-after="0" :hide-after="0" transition=""
            :content="reportedUsage(item)
              ? [formatTokenUsage(item.tokenUsage), formatTokenBreakdown(item.tokenUsage)].filter(Boolean).join(' · ')
              : `窗口占用 ${formatContextUsage([item])}，未记录本轮用量`">
            <span class="token-count" tabindex="0">{{ usageLabel(item) }}</span>
          </el-tooltip>
        </div>
      </div>

      <div v-if="item.role === 'user'" class="user-mark" aria-hidden="true">{{ (props.currentUser?.userId || 'U').slice(0, 1).toUpperCase() }}</div>
    </div>

    <div
      v-else
      class="message-row context-summary-row" :data-row-id="item.messageId"
    >
      <details class="context-summary-message">
        <summary class="context-summary-line">
          <span class="context-summary-chevron" aria-hidden="true">›</span>
          <span class="context-summary-icon" aria-hidden="true">↻</span>
          <strong>{{ compactionTitle(item.contextSummary) }}</strong>
          <span class="context-summary-brief">{{ buildCompactionDisplay(item.contextSummary).trigger }} · {{ buildCompactionDisplay(item.contextSummary).strategy }}</span>
          <time>{{ formatTimestamp(item.contextSummary.lastCompressedAt) }}</time>
          <span class="context-summary-status" :class="compactionStatusClass(item.contextSummary)">{{ buildCompactionDisplay(item.contextSummary).status }}</span>
        </summary>
        <div class="context-summary-expanded">
          <div class="context-summary-meta">
            <span v-if="!item.contextSummary.isRuntimeEvent">范围 <strong>{{ item.contextSummary.originalStartSequence || '—' }}–{{ item.contextSummary.originalEndSequence || '—' }}</strong></span>
            <span>压缩前 <strong>{{ compactionTokenText(item.contextSummary, 'before') }}</strong></span>
            <span>压缩后 <strong>{{ compactionTokenText(item.contextSummary, 'after') }}</strong></span>
            <span>保留 <strong>{{ buildCompactionTokenDisplay(item.contextSummary).retainedPercent }}</strong></span>
          </div>
          <div class="context-summary-body"><MarkdownContent :content="buildCompactionDisplay(item.contextSummary).detail" /></div>
          <small v-if="buildCompactionDisplay(item.contextSummary).recovered" class="context-summary-recovered">原始历史已恢复，本次模型上下文未丢失。</small>
        </div>
      </details>
    </div>
    </template>
    <template v-if="range.end < timelineRows.length">
      <button class="earlier" @click="page(1)">加载后续消息</button>
      <button class="earlier" @click="scrollToBottom(true)">回到最新消息</button>
    </template>
    <div v-for="turn in attention" :key="turn.id" class="attention" role="alert">
      {{ turn.state === 'interrupted' ? '执行中断' : '操作结果待确认' }} · {{ turn.input }}
      <span v-if="pendingResult(turn)">请先核对外部系统中的操作结果，避免重复执行。</span>
    </div>
    <ApprovalRequests v-if="props.approvals?.length" :approvals="props.approvals" :turns="props.turns" @approve="emit('approve', $event)" @deny="emit('deny', $event)" />
  </el-scrollbar>

  <FilePreviewDialog v-if="preview && conversationId" :key="preview.fileId" :file="preview"
    :conversation-id="conversationId" :files="siblings(previewMessageId)" :image-signal="images.signal"
    @close="preview = undefined" @download="emit('download', $event)" />

</template>

<style scoped>

.earlier { display: block; margin: 12px auto; padding: 8px 14px; background: var(--bg-subtle);
  color: var(--text-secondary); border: 1px solid var(--border); border-radius: 16px; cursor: pointer; }
.earlier:hover { background: var(--bg-hover); }

.branch-actions { display: flex; align-items: center; gap: 2px; min-width: 0; max-width: 100%;
  margin-top: 5px; font-size: 12px; color: var(--text-muted); white-space: nowrap; }
.branch-actions span { overflow: hidden; text-overflow: ellipsis; min-width: 0; padding-left: 8px; }
.branch-actions span + span { border-left: 1px solid var(--border-strong); margin-left: 6px; }
.branch-actions .token-count { cursor: help; flex-shrink: 0; }
.branch-actions button { flex-shrink: 0; }
.attention { padding: 12px; border-radius: 9px; background: var(--el-color-warning-light-9); color: var(--el-color-warning); overflow-wrap: anywhere; }
.user .branch-actions { justify-content: flex-end; }
.branch-actions button { display: grid; place-items: center; border: 0; width: 29px; height: 29px;
  cursor: pointer; background: transparent; color: var(--text-muted); border-radius: 8px; }
.branch-actions button:hover, .branch-actions button:focus-visible { background: var(--accent-soft); color: var(--accent-hover); }
.reasoning { width: 100%; color: var(--text-muted); font-size: 13px; margin: 0 0 10px; }
.reasoning > summary { display: inline-flex; align-items: center; gap: 7px; cursor: pointer; list-style: none; font-weight: 550; }
.reasoning > summary svg { color: var(--accent-hover); }
.reasoning > summary small { font-weight: 400; color: var(--text-faint); }
.reasoning > summary span { font-size: 18px; line-height: 1; }
.reasoning[open] > summary span { transform: rotate(90deg); }
.reasoning > summary::-webkit-details-marker { display: none; }
.reasoning .process-bundle-body { margin: 8px 0 0 7px; padding: 0 0 0 10px; border-left: 2px solid var(--accent-border); }
.reasoning .process-step-index { color: var(--accent-hover); background: var(--accent-soft); }

</style>
