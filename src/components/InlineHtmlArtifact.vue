<script setup lang="ts">
/**
 * 在消息正文位置内嵌渲染一个 HTML 产物（行情图表、可视化报告等）。
 *
 * 设计要点（与 FilePreviewDialog 保持同一模式）：
 * - 组件自己持有 blob URL 与 AbortController，挂载时按需加载、卸载时 revoke，
 *   因此天然适配长会话的分段渲染：只有真正进入渲染窗口的报告才会被下载。
 * - 复用 previewQueue 限流，避免一条消息里多个报告同时打满网络。
 * - 高度自适应：沙箱文档无法被父页面测量，约定由文档 postMessage 上报自身
 *   内容高度（见 shared/presentation/inlineHtml），未上报时保持默认高度。
 */
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'
import { api } from '../features/files/api'
import { schedulePreview } from '../features/files/previewQueue'
import { INLINE_HTML_DEFAULT_HEIGHT, parseInlineHtmlHeight } from '../shared/presentation/inlineHtml'
import type { MessageFile } from '../types'

const props = defineProps<{ file: MessageFile; conversationId: string }>()
const emit = defineEmits<{ download: [file: MessageFile] }>()

const url = ref<string>()
const failed = ref(false)
const height = ref<number>()
const frame = ref<HTMLIFrameElement>()
const controller = new AbortController()
let ownedUrl: string | undefined

const frameStyle = computed(() => ({ height: `${height.value ?? INLINE_HTML_DEFAULT_HEIGHT}px` }))

async function load() {
  const { file, conversationId } = props
  if (!file.fileId || !conversationId) return
  try {
    const existing = file.previewUrl
    if (existing) {
      url.value = existing
      return
    }
    const { signal } = controller
    ownedUrl = await schedulePreview(() => api.loadFilePreview(file.fileId!, conversationId, signal), signal)
    if (signal.aborted) { URL.revokeObjectURL(ownedUrl); ownedUrl = undefined; return }
    url.value = ownedUrl
  } catch {
    failed.value = !controller.signal.aborted
  }
}

// 按 event.source 精确匹配到本组件的 iframe，避免同页多个内嵌互相串扰。
function onMessage(event: MessageEvent) {
  const reported = parseInlineHtmlHeight(event.data)
  if (reported === undefined || !event.source) return
  if (!frame.value || frame.value.contentWindow !== event.source) return
  height.value = reported
}

function openInNewTab() {
  if (url.value) window.open(url.value, '_blank', 'noopener')
}

onMounted(() => {
  window.addEventListener('message', onMessage)
  void load()
})

onBeforeUnmount(() => {
  window.removeEventListener('message', onMessage)
  controller.abort()
  if (ownedUrl) URL.revokeObjectURL(ownedUrl)
})
</script>

<template>
  <div class="inline-html">
    <div class="inline-html-bar">
      <strong :title="file.fileName">{{ file.fileName }}</strong>
      <small v-if="!url && !failed">加载中…</small>
      <span class="inline-html-actions">
        <button type="button" class="inline-html-btn" title="新窗口打开" aria-label="新窗口打开" :disabled="!url" @click.stop="openInNewTab">↗</button>
        <button type="button" class="inline-html-btn" title="下载" aria-label="下载" @click.stop="emit('download', file)">↓</button>
      </span>
    </div>
    <iframe
      v-if="url"
      ref="frame"
      :src="url"
      :style="frameStyle"
      class="inline-html-frame"
      sandbox="allow-scripts"
      referrerpolicy="no-referrer"
      :title="file.fileName"
      loading="lazy"
    />
    <div v-else-if="failed" class="inline-html-failed">内嵌预览加载失败，请下载后查看。</div>
    <div v-else class="inline-html-loading">正在加载预览…</div>
  </div>
</template>
