<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref } from 'vue'
import { api } from '../features/files/api'
import { INLINE_HTML_DEFAULT_HEIGHT, parseInlineHtmlHeight } from '../shared/presentation/inlineHtml'
import type { MessageFile } from '../shared/contracts/types'

/**
 * 助手消息里的 text/html 文件直接在消息下方用沙箱 iframe 渲染（不是附件卡片）。
 * 报告页通过 parent.postMessage({ source: 'openagent.inline-html', type: 'height', height }) 自适应高度。
 */
const props = defineProps<{
  file: MessageFile
  /** 当前会话 ID：拉取文件预览 blob 时需要。 */
  conversationId?: string
}>()

const emit = defineEmits<{ download: [file: MessageFile] }>()

const frame = ref<HTMLIFrameElement | null>(null)
const url = ref(props.file.previewUrl || '')
const failed = ref(false)
const height = ref(INLINE_HTML_DEFAULT_HEIGHT)

function load(): void {
  const fileId = props.file.fileId
  if (url.value || failed.value || !fileId || !props.conversationId) return
  void api.loadFilePreview(fileId, props.conversationId)
    .then((blobUrl) => { url.value = blobUrl })
    .catch(() => { failed.value = true })
}

// 首次渲染即触发加载；无 fileId/会话时保持失败态而不是空白。
if (!url.value) {
  if (props.file.fileId && props.conversationId) load()
  else failed.value = true
}

function openInNewTab(): void {
  if (url.value) window.open(url.value, '_blank', 'noopener')
}

function onMessage(event: MessageEvent): void {
  if (!frame.value || frame.value.contentWindow !== event.source) return
  const next = parseInlineHtmlHeight(event.data)
  if (next != null) height.value = next
}

onMounted(() => window.addEventListener('message', onMessage))
onBeforeUnmount(() => {
  window.removeEventListener('message', onMessage)
  if (url.value && !props.file.previewUrl) URL.revokeObjectURL(url.value)
})
</script>

<template>
  <div class="inline-html" data-inline-html>
    <div class="inline-html-bar">
      <strong :title="file.fileName">{{ file.fileName }}</strong>
      <small>HTML 报告 · 内联预览</small>
      <div class="inline-html-actions">
        <button type="button" class="inline-html-btn" title="新窗口打开" aria-label="新窗口打开" :disabled="!url" @click="openInNewTab">↗</button>
        <button type="button" class="inline-html-btn" title="下载" aria-label="下载 HTML" @click="emit('download', file)">↓</button>
      </div>
    </div>
    <iframe
      v-if="url"
      :key="file.fileId"
      ref="frame"
      :src="url"
      :data-file-id="file.fileId"
      class="inline-html-frame"
      :style="{ height: `${height}px` }"
      sandbox="allow-scripts"
      referrerpolicy="no-referrer"
      :title="file.fileName"
      loading="lazy"
    />
    <div v-else-if="failed" class="inline-html-failed">报告预览加载失败，请下载后查看。</div>
    <div v-else class="inline-html-loading">正在加载报告…</div>
  </div>
</template>
