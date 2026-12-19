<script setup lang="ts">
import { ElMessage } from 'element-plus'
import { computed, ref, watch } from 'vue'
import ReplyCard from './ReplyCard.vue'
import type { ReplySource } from '../../shared/presentation/reply'
import { randomUuid } from '../../shared/browserCrypto'
import { formatFileSize } from './messagePresentation'
import type { PendingFile } from '../../shared/presentation/pendingFile'

const props = defineProps<{
  missingModel?: boolean
  canConfigure?: boolean
  reply?: ReplySource
  modelValue: string
  endpointUrl: string
  endpointLabel: string
  selectedAgentId: string
  loading: boolean
  disconnected?: boolean
  unverified?: boolean
  pendingFiles: PendingFile[]
}>()

const emit = defineEmits<{
  'update:modelValue': [value: string]
  'cancel-reply': []
  'locate-reply': [id: string]
  'dismiss-warning': []
  'configure-model': []
  send: []
  resume: []
  stop: []
  'files-change': [files: PendingFile[]]
  'choose-history': []
  'retry-file': [id: string]
}>()

const editor = ref<{ focus: () => void }>()
watch(() => props.reply, () => editor.value?.focus(), { flush: 'post' })
const fileInput = ref<HTMLInputElement | null>(null)

const BYTES_PER_MB = 1024 * 1024
const maxFileCount = 10
const maxFileSize = 100 * BYTES_PER_MB
const maxFileTotalSize = 1000 * BYTES_PER_MB

function addFiles(files: File[]): void {
  if (!files.length) return
  const currentSize = props.pendingFiles.reduce((total, item) => total + (item.file?.size ?? item.asset?.length ?? 0), 0)
  const availableCount = maxFileCount - props.pendingFiles.length
  if (availableCount <= 0) {
    ElMessage.error(`最多上传 ${maxFileCount} 个文件`)
    return
  }

  const accepted: PendingFile[] = []
  let totalSize = currentSize
  for (const file of files.slice(0, availableCount)) {
    if (file.size > maxFileSize) {
      ElMessage.error(`${file.name} 超过单文件 ${formatFileSize(maxFileSize)} 限制`)
      continue
    }
    if (totalSize + file.size > maxFileTotalSize) {
      ElMessage.error(`文件总大小不能超过 ${formatFileSize(maxFileTotalSize)}`)
      break
    }
    totalSize += file.size
    accepted.push({ id: randomUuid(), file, state: 'uploading' })
  }
  if (accepted.length) emit('files-change', [...props.pendingFiles, ...accepted])
}

function handleFileChange(event: Event): void {
  const input = event.target as HTMLInputElement
  addFiles(Array.from(input.files || []))
  input.value = ''
}

function handlePaste(event: ClipboardEvent): void {
  const images = Array.from(event.clipboardData?.items || [])
    .filter(item => item.kind === 'file')
    .map(item => item.getAsFile())
    .filter((file): file is File => file != null && file.type.startsWith('image/'))
  if (!images.length) return
  event.preventDefault()
  addFiles(images)
}

function removeFile(id: string): void {
  emit('files-change', props.pendingFiles.filter(item => item.id !== id))
}

function handleKeydown(event: KeyboardEvent): void {
  if (event.key !== 'Enter' || event.shiftKey || event.isComposing) return
  event.preventDefault()
  // 与发送按钮的禁用条件保持一致：不满足条件时 Enter 不触发发送，
  // 避免静默失败（未选 Agent / 空消息 / 附件未就绪）。
  if (props.disconnected || props.loading || !canSend.value) return
  emit('send')
}

const canSend = computed(() => !!props.selectedAgentId
  && (!!props.modelValue.trim() || props.pendingFiles.length > 0)
  && props.pendingFiles.every(item => item.state === 'ready'))

function openFilePicker(): void {
  fileInput.value?.click()
}

// —— 拖拽上传：与文件选择器共用 addFiles 校验（数量 / 单文件 / 总量）。 ——
const dragDepth = ref(0)

function carriesFiles(event: DragEvent): boolean {
  return Array.from(event.dataTransfer?.types || []).includes('Files')
}

function handleDragEnter(event: DragEvent): void {
  if (!carriesFiles(event)) return
  event.preventDefault()
  dragDepth.value += 1
}

function handleDragOver(event: DragEvent): void {
  if (!carriesFiles(event)) return
  event.preventDefault()
  if (event.dataTransfer) event.dataTransfer.dropEffect = 'copy'
}

function handleDragLeave(event: DragEvent): void {
  if (!carriesFiles(event)) return
  // enter/leave 在子元素上成对触发，用深度计数避免中途闪烁。
  dragDepth.value = Math.max(0, dragDepth.value - 1)
}

function handleDrop(event: DragEvent): void {
  if (!carriesFiles(event)) return
  event.preventDefault()
  dragDepth.value = 0
  addFiles(Array.from(event.dataTransfer?.files || []))
}
</script>

<template>
  <div class="composer" :class="{ 'drag-over': dragDepth > 0 }" @paste="handlePaste" @dragenter="handleDragEnter" @dragover="handleDragOver" @dragleave="handleDragLeave" @drop="handleDrop">
    <div v-if="props.pendingFiles.length" class="file-list">
      <div class="file-list-heading"><span>附件</span><small>{{ props.pendingFiles.length }} / {{ maxFileCount }}</small></div>
      <div v-for="item in props.pendingFiles" :key="item.id" class="file-chip">
        <span class="file-icon" :class="item.state"><svg v-if="item.state === 'ready'" viewBox="0 0 20 20" fill="none"><path d="m5 10 3 3 7-7" /></svg><svg v-else-if="item.state === 'failed'" viewBox="0 0 20 20" fill="none"><path d="M10 5v6m0 3h.01" /></svg><span v-else class="status-spinner" /></span>
        <span class="file-copy"><strong class="file-name" :title="item.file?.name ?? item.asset?.fileName">{{ item.file?.name ?? item.asset?.fileName }}</strong><small>{{ formatFileSize((item.file?.size ?? item.asset?.length ?? 0)) }} · <span class="file-status" :class="item.state">{{ item.state === 'ready' ? (item.file ? '已上传' : '已引用') : item.state === 'failed' ? '上传失败' : '上传中' }}</span></small></span>
        <el-button v-if="item.state === 'failed'" link class="file-retry" @click="emit('retry-file', item.id)">重试</el-button>
        <el-button link class="file-remove" aria-label="移除附件" @click="removeFile(item.id)">×</el-button>
      </div>
    </div>
    <div v-if="disconnected" class="model-warning" role="status">
      <strong>连接已断开</strong><span>{{ unverified ? '暂时无法确认执行结果，请恢复连接。' : '任务仍在运行，恢复连接不会重复发送。' }}</span>
      <button @click="emit('resume')">恢复连接</button>
    </div>
    <div v-if="missingModel" role="alert" class="model-warning">
      <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true">
        <circle cx="12" cy="12" r="9"/><path stroke-linecap="round" d="M12 7.5v5M12 16v.25"/>
      </svg>
      <strong>无可用模型</strong>
      <span>{{ canConfigure ? '添加模型后即可继续发送。' : '请联系管理员配置模型或开通访问权限。' }}</span>
      <button v-if="canConfigure" @click="emit('configure-model')">去配置 →</button>
      <button aria-label="关闭提示" class="dismiss-warning" @click="emit('dismiss-warning')">×</button>
    </div>
    <div class="composer-box">
      <div v-if="dragDepth > 0" class="composer-drop-hint"><svg viewBox="0 0 20 20" fill="none"><path d="M7 10.8 11.8 6a2.1 2.1 0 1 1 3 3l-6.2 6.2a3.5 3.5 0 0 1-5-5L10 3.8" /></svg>松开鼠标添加附件</div>
      <ReplyCard v-if="reply" :source="reply" removable @remove="emit('cancel-reply')" @locate="emit('locate-reply', reply.messageId)" />
      <el-input ref="editor" :model-value="props.modelValue" type="textarea" :autosize="{ minRows: 2, maxRows: 10 }" resize="none" placeholder="向 Agent 发送消息（Shift+Enter 换行）" @update:model-value="emit('update:modelValue', $event)" @keydown="handleKeydown" />
      <input ref="fileInput" class="file-input" type="file" multiple @change="handleFileChange" />
      <div class="composer-footer">
        <div class="composer-hints"><el-button text class="file-button" aria-label="添加附件" @click="openFilePicker"><svg viewBox="0 0 20 20" fill="none"><path d="M7 10.8 11.8 6a2.1 2.1 0 1 1 3 3l-6.2 6.2a3.5 3.5 0 0 1-5-5L10 3.8" /></svg><span>添加附件</span></el-button><el-button text @click="emit('choose-history')" title="最多 10 个附件，单文件 100 MB">从文件中心选择</el-button></div>
        <div class="composer-actions"><span class="connection-caption">{{ props.endpointLabel }} · {{ props.endpointUrl || '未配置' }}</span><span class="keyboard-hint">{{ props.loading ? '再次点击停止' : 'Enter 发送' }}</span><el-button type="primary" circle :aria-label="props.loading ? '停止生成' : '发送'" :disabled="props.loading ? false : props.disconnected || !props.selectedAgentId || (!props.modelValue.trim() && !props.pendingFiles.length) || props.pendingFiles.some(item => item.state !== 'ready')" @click="props.loading ? emit('stop') : emit('send')"><svg v-if="!props.loading" viewBox="0 0 20 20" fill="none"><path d="M10 15V5m0 0L6 9m4-4 4 4" /></svg><span v-else class="stop-icon" aria-hidden="true"></span></el-button></div>
      </div>
    </div>
  </div>
</template>
