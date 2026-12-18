<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'
import { cachedInlineImage } from '../features/files/markdownAssets'
import { api } from '../features/files/api'
import { schedulePreview } from '../features/files/previewQueue'
import { isHtmlFile, isMarkdownFile } from '../features/files/useFileHandling'
import { formatFileSize } from '../features/chat/messagePresentation'
import type { MessageFile } from '../shared/contracts/types'
import InlineMarkdown from './InlineMarkdown.vue'

const props = defineProps<{ file: MessageFile; conversationId: string; files: MessageFile[]; imageSignal: AbortSignal }>()
const emit = defineEmits<{ download: [file: MessageFile]; close: [] }>()
const loading = ref(true)
const previewFailed = ref(false)
const previewText = ref<string>()
const previewImageUrl = ref<string>()
const previewAudioUrl = ref<string>()
const previewHtmlUrl = ref<string>()
const previewIsMarkdown = computed(() => isMarkdownFile(props.file.mediaType, props.file.fileName))
const previewIsHtml = computed(() => isHtmlFile(props.file.mediaType, props.file.fileName))
const previewDialogWidth = computed(() => previewIsHtml.value
  ? 'min(1100px, calc(100vw - 40px))' : 'min(880px, calc(100vw - 40px))')
const controller = new AbortController()
let ownedUrl: string | undefined

onMounted(async () => {
  const { file, conversationId } = props
  const { signal } = controller
  try {
    const id = file.fileId!
    if (file.mediaType.startsWith('audio/')) {
      ownedUrl = await schedulePreview(() => api.loadFilePreview(id, conversationId, signal), signal)
      if (signal.aborted) { URL.revokeObjectURL(ownedUrl); return }
      previewAudioUrl.value = ownedUrl
    } else if (file.mediaType.startsWith('image/') || previewIsHtml.value) {
      const existing = file.previewUrl ?? (previewIsHtml.value ? undefined : await cachedInlineImage(conversationId, id))
      if (!existing) {
        ownedUrl = await schedulePreview(() => api.loadFilePreview(id, conversationId, signal), signal)
        if (signal.aborted) { URL.revokeObjectURL(ownedUrl); return }
      }
      if (previewIsHtml.value) previewHtmlUrl.value = existing ?? ownedUrl
      else previewImageUrl.value = existing ?? ownedUrl
    } else {
      previewText.value = file.previewText ?? await schedulePreview(() => api.readFileText(id, conversationId, signal), signal)
    }
  } catch {
    previewFailed.value = !signal.aborted
  } finally {
    loading.value = false
  }
})
onBeforeUnmount(() => {
  controller.abort()
  if (ownedUrl) URL.revokeObjectURL(ownedUrl)
})
</script>

<template>
  <el-dialog :model-value="true" @closed="emit('close')" class="file-preview-dialog" append-to-body destroy-on-close :width="previewDialogWidth" top="6vh">
    <template #header>
      <div class="file-preview-head">
        <strong>{{ file?.fileName }}</strong>
        <small v-if="file">{{ formatFileSize(file.length) }} · {{ file.mediaType }}</small>
      </div>
    </template>
    <div v-loading="loading" class="file-preview-body">
      <img v-if="previewImageUrl" :src="previewImageUrl" :alt="file?.fileName" />
      <audio v-else-if="previewAudioUrl" :src="previewAudioUrl" class="file-preview-audio" controls autoplay />
      <iframe
        v-else-if="previewHtmlUrl"
        :src="previewHtmlUrl"
        class="file-preview-frame"
        sandbox="allow-scripts"
        referrerpolicy="no-referrer"
        :title="file?.fileName || 'HTML 预览'"
      />
      <InlineMarkdown v-else-if="previewIsMarkdown && previewText != null" :content="previewText"
        :conversation-id="conversationId" :self-object-key="file.objectKey" :files="files" :signal="imageSignal" />
      <pre v-else-if="previewText != null" class="file-preview-text">{{ previewText }}</pre>
      <p v-else-if="previewFailed" class="file-preview-hint">预览加载失败，请下载后查看。</p>
      <p v-else class="file-preview-hint">该文件暂无可预览的内容，可直接下载查看。</p>
    </div>
    <template #footer>
      <el-button size="small" :disabled="!file" @click="file && emit('download', file)">下载文件</el-button>
    </template>
  </el-dialog>
</template>
