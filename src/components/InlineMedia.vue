<script setup lang="ts">
import { computed, onBeforeUnmount, ref } from 'vue'
import { api } from '../features/files/api'
import { inlineMediaKind } from '../shared/presentation/inlineMedia'
import type { MessageFile } from '../shared/contracts/types'

/**
 * 助手消息里的图片 / 音频文件直接在消息下方展示：图片用 <img>（点击新窗口看原图），
 * 音频用 <audio controls> 就地播放；两者都不再出现在"生成的文件"附件卡片里。
 */
const props = defineProps<{
  file: MessageFile
  /** 当前会话 ID：拉取文件预览 blob 时需要。 */
  conversationId?: string
}>()

const emit = defineEmits<{ download: [file: MessageFile] }>()

const kind = computed(() => inlineMediaKind(props.file) ?? 'image')
const label = computed(() => (kind.value === 'audio' ? '音频 · 内联播放' : '图片 · 内联展示'))
const url = ref(props.file.previewUrl || '')
const failed = ref(false)

function load(): void {
  const fileId = props.file.fileId
  if (url.value || failed.value || !fileId || !props.conversationId) return
  void api.loadFilePreview(fileId, props.conversationId)
    .then((blobUrl) => { url.value = blobUrl })
    .catch(() => { failed.value = true })
}

if (!url.value) {
  if (props.file.fileId && props.conversationId) load()
  else failed.value = true
}

function openInNewTab(): void {
  if (url.value) window.open(url.value, '_blank', 'noopener')
}

onBeforeUnmount(() => {
  if (url.value && !props.file.previewUrl) URL.revokeObjectURL(url.value)
})
</script>

<template>
  <div class="inline-media" :class="`inline-media--${kind}`" data-inline-media>
    <div class="inline-html-bar">
      <strong :title="file.fileName">{{ file.fileName }}</strong>
      <small>{{ label }}</small>
      <div class="inline-html-actions">
        <button v-if="kind === 'image'" type="button" class="inline-html-btn" title="新窗口打开" aria-label="新窗口打开" :disabled="!url" @click="openInNewTab">↗</button>
        <button type="button" class="inline-html-btn" title="下载" :aria-label="`下载 ${file.fileName}`" @click="emit('download', file)">↓</button>
      </div>
    </div>
    <img
      v-if="kind === 'image' && url"
      :src="url"
      :alt="file.fileName"
      :data-file-id="file.fileId"
      class="inline-media-image"
      title="点击新窗口查看原图"
      @click="openInNewTab"
    />
    <audio
      v-else-if="kind === 'audio' && url"
      :src="url"
      :data-file-id="file.fileId"
      class="inline-media-audio"
      controls
      preload="metadata"
    >
      您的浏览器不支持音频播放，请下载后收听。
    </audio>
    <div v-else-if="failed" class="inline-html-failed">媒体加载失败，请下载后查看。</div>
    <div v-else class="inline-html-loading">正在加载…</div>
  </div>
</template>
