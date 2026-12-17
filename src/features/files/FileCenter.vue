<script setup lang="ts">
import WorkspaceIcon from '../../shared/WorkspaceIcon.vue'
import { onBeforeUnmount, ref, watch } from 'vue'
import { ElMessage, ElMessageBox } from 'element-plus'
import { ApiError } from '../../shared/api/http'
import { isDialogDismiss } from '../../shared/dialogDismiss'
import { fileCatalog } from './api'
import type { CatalogItem, CatalogSource } from './types'

const props = defineProps<{ targetId?: string; targetName: string; picking: boolean }>()
const emit = defineEmits<{
  back: []
  locate: [item: CatalogItem]
  attach: [item: CatalogItem, target?: string]
}>()
const tabs = { all: '全部', uploads: '我的上传', outputs: '生成文件', shares: '我的分享' }
const statuses = { active: '有效', revoked: '已撤销', expired: '已过期', exhausted: '次数已用尽' }
const source = ref<CatalogSource>('all')
const keyword = ref('')
const items = ref<CatalogItem[]>([])
const skip = ref(0)
const nextSkip = ref<number | null>()
const loading = ref(false)
const error = ref('')
const busy = ref(false)
const preview = ref<CatalogItem>()
const previewUrl = ref('')
const previewText = ref('')
const previewLoading = ref(false)
const share = ref<{ url: string; expiresAt: string }>()
const sharing = ref<CatalogItem>()
const mode = ref('temporary')
let listing: AbortController | undefined
let content: AbortController | undefined
let disposed = false

function problem(reason: unknown) {
  if (reason instanceof ApiError) {
    if (reason.status === 403) return '没有权限访问此文件或会话'
    if (reason.status === 404) return '文件、会话或分享已失效，请刷新列表'
    if (reason.status === 503) return '文件暂不可用，请稍后重试'
  }
  return reason instanceof Error ? reason.message : '请求失败，请稍后重试'
}

async function load(offset: number) {
  listing?.abort()
  const controller = listing = new AbortController()
  loading.value = true
  error.value = ''
  skip.value = offset
  try {
    const page = await fileCatalog.list(source.value, keyword.value.trim(), offset,
      AbortSignal.any([controller.signal, AbortSignal.timeout(30000)]))
    if (controller.signal.aborted) return
    items.value = page.items
    nextSkip.value = page.nextSkip
  } catch (reason) {
    if (!controller.signal.aborted) error.value = problem(reason)
  } finally {
    if (!controller.signal.aborted) loading.value = false
  }
}

watch([source, keyword], (_, previous, cleanup) => {
  listing?.abort()
  loading.value = true
  const timer = setTimeout(() => void load(0), previous?.[0] === source.value ? 250 : 0)
  cleanup(() => clearTimeout(timer))
}, { immediate: true })

async function action(run: () => Promise<void>) {
  if (busy.value) return
  busy.value = true
  try { await run() }
  catch (reason) {
    if (!disposed && !isDialogDismiss(reason)) ElMessage.error(problem(reason))
  } finally { busy.value = false }
}

function attach(item: CatalogItem) {
  const target = props.targetId
  void action(async () => {
    const reference = await fileCatalog.reference(item.fileId, target)
    if (disposed) return
    if (target !== props.targetId || (reference.conversationId ?? undefined) !== target || reference.fileId !== item.fileId) {
      throw new Error('目标会话或文件已变化，请重新选择')
    }
    emit('attach', reference, target)
  })
}

function createShare(item: CatalogItem) {
  void action(async () => {
    if (disposed) return
    share.value = await fileCatalog.share(item.fileId, mode.value)
    sharing.value = undefined
  })
}

function revoke(item: CatalogItem) {
  if (!item.shareId || item.status !== 'active') return
  const id = item.shareId
  void action(async () => {
    await ElMessageBox.confirm('撤销后，持有此链接的人将无法继续下载「' + item.fileName + '」。', '撤销分享', {
      confirmButtonText: '撤销', cancelButtonText: '取消', type: 'warning',
    })
    if (disposed) return
    try {
      await fileCatalog.revoke(id)
      if (!disposed) ElMessage.success('分享已撤销')
    } finally {
      if (!disposed) await load(skip.value)
    }
  })
}

async function copyLink() {
  try {
    await navigator.clipboard.writeText(share.value!.url)
    ElMessage.success('链接已复制')
  } catch { ElMessage.warning('无法自动复制，请手动选择链接') }
}

function closePreview() {
  content?.abort()
  if (previewUrl.value) URL.revokeObjectURL(previewUrl.value)
  previewUrl.value = ''
  previewText.value = ''
  preview.value = undefined
}

function read(item: CatalogItem, download = false) {
  void action(async () => {
    closePreview()
    const controller = content = new AbortController()
    if (!download) {
      preview.value = item
      previewLoading.value = true
    }
    try {
      const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(300000)])
      const blob = await fileCatalog.content(item.fileId, signal, !download && !item.mediaType.startsWith('image/'))
      if (controller.signal.aborted) return
      if (download) {
        const link = document.createElement('a')
        link.href = URL.createObjectURL(blob)
        link.download = item.fileName
        try { link.click() } finally { URL.revokeObjectURL(link.href) }
      } else if (item.mediaType.startsWith('image/')) {
        previewUrl.value = URL.createObjectURL(blob)
      } else {
        const text = await blob.slice(0, 512 * 1024).text()
        if (!controller.signal.aborted) previewText.value = text + (Math.max(item.length, blob.size) > 512 * 1024 ? '\n…仅展示前 512 KB' : '')
      }
    } catch (reason) {
      if (!controller.signal.aborted) {
        closePreview()
        throw reason
      }
    } finally { previewLoading.value = false }
  })
}

function size(bytes: number) {
  if (bytes < 1024) return bytes + ' B'
  return bytes < 1024 ** 2 ? Math.ceil(bytes / 1024) + ' KB' : (bytes / 1024 ** 2).toFixed(1) + ' MB'
}

function date(value: string) {
  return new Date(value).toLocaleString('zh-CN', { dateStyle: 'medium', timeStyle: 'short' })
}

onBeforeUnmount(() => {
  disposed = true
  listing?.abort()
  closePreview()
})
</script>

<template>
  <section class="center workspace-center" aria-labelledby="file-title">
    <header>
      <h1 id="file-title"><WorkspaceIcon name="file" />{{ picking ? '从文件中心选择' : '文件中心' }}</h1>
      <span v-if="picking" class="target" :title="targetName">添加到 · {{ targetName }}</span>
      <el-button text @click="emit('back')">返回对话 ↗</el-button>
    </header>
    <p>从对话中查找文件，预览、下载或添加到当前草稿。</p>
    <div class="tools center-toolbar">
      <nav aria-label="文件来源">
        <button v-for="(label, key) in tabs" :key="key" type="button" :aria-pressed="source === key" @click="source = key">{{ label }}</button>
      </nav>
      <el-input v-model="keyword" maxlength="256" clearable placeholder="搜索文件名、类型或 ID" aria-label="搜索文件" />
      <el-button @click="load(skip)" :disabled="loading">刷新</el-button>
    </div>
    <el-dialog :model-value="!!sharing" title="创建分享" width="min(440px, 90vw)" @close="sharing = undefined">
      <p>获得链接的人无需登录即可下载「{{ sharing?.fileName }}」。</p>
      <fieldset class="policy"><legend>分享方式</legend>
        <label v-for="(label, key) in {temporary: '临时链接', singleUse: '仅限一次', longTerm: '长期链接'}" :key="key">
          <input v-model="mode" type="radio" :value="key">{{ label }}
        </label>
      </fieldset>
      <template #footer>
        <el-button @click="sharing = undefined">取消</el-button>
        <el-button type="primary" :loading="busy" @click="sharing && createShare(sharing)">创建链接</el-button>
      </template>
    </el-dialog>
    <p v-if="loading" role="status">正在加载…</p>
    <p v-else-if="error" role="alert">{{ error }} <el-button @click="load(skip)">重试</el-button></p>
    <p v-else-if="!items.length">{{ keyword ? '没有匹配的文件' : '暂无记录' }}</p>
    <ul v-else>
      <li class="center-row" v-for="item in items" :key="item.shareId || item.fileId">
        <span class="file-type" :class="{ uploaded: item.source === 'uploads' }">
          {{ item.fileName.includes('.') ? item.fileName.split('.').pop()?.slice(0, 5).toUpperCase() : 'FILE' }}
        </span>
        <div class="meta">
          <strong :title="item.mediaType">{{ item.fileName }}</strong>
          <small>{{ tabs[item.source] }} · {{ size(item.length) }} · {{ date(item.createdAt) }}</small>
          <details><summary>查看 ID</summary><code>{{ item.shareId || item.fileId }}</code></details>
          <small v-if="item.status && item.expiresAt" :class="{ active: item.status === 'active' }">
            {{ statuses[item.status] }} · {{ item.status === 'revoked' ? '撤销于' : '到期于' }} {{ date(item.expiresAt) }}
          </small>
        </div>
        <div class="actions">
          <el-button v-if="/^(image\/|text\/|application\/(json|xml))/.test(item.mediaType)" text :disabled="busy" @click="read(item)">预览</el-button>
          <el-button text :disabled="busy" @click="read(item, true)">下载</el-button>
          <el-button v-if="item.shareId" text type="danger" :disabled="busy || item.status !== 'active'" @click="revoke(item)">撤销</el-button>
          <el-button v-else text :disabled="busy" @click="mode = 'temporary'; sharing = item">分享</el-button>
          <el-button type="primary" plain :disabled="busy" @click="attach(item)">＋ 添加到草稿</el-button>
          <el-button text :disabled="busy" @click="emit('locate', item)">原消息 ↗</el-button>
        </div>
      </li>
    </ul>
    <footer v-if="!loading && !error && (skip || nextSkip != null)">
      <el-button :disabled="!skip" @click="load(Math.max(0, skip - 20))">上一页</el-button>
      第 {{ skip / 20 + 1 }} 页
      <el-button :disabled="nextSkip == null" @click="load(nextSkip ?? 0)">下一页</el-button>
    </footer>
    <el-dialog :model-value="!!preview" :title="preview?.fileName" width="min(800px, 90vw)" @close="closePreview">
      <p v-if="previewLoading">正在加载…</p>
      <img v-else-if="previewUrl" :src="previewUrl" :alt="preview?.fileName" />
      <pre v-else>{{ previewText }}</pre>
    </el-dialog>
    <el-dialog :model-value="!!share" title="分享链接已创建" width="min(520px, 90vw)" @close="share = undefined">
      <template v-if="share">
        <p>请现在复制链接，关闭后无法再次查看。有效期至 {{ date(share.expiresAt) }}</p>
        <el-input readonly aria-label="分享链接" :model-value="share.url" />
        <el-button class="copy" type="primary" @click="copyLink">复制链接</el-button>
      </template>
    </el-dialog>
  </section>
</template>

<style scoped>
.center { max-width: 1120px; margin: 0 auto; padding: 20px clamp(14px, 3vw, 44px); color: var(--text); }
header, .tools, nav, .policy, li, .actions, footer { display: flex; align-items: center; flex-wrap: wrap; gap: 10px; }
header { margin: 0 0 28px 10px; }
h1 { margin: 0; font-size: 21px; }
.target, .identifier { white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.target { margin-left: auto; max-width: 46%; }
.tools .el-input { width: min(100%, 270px); }
nav { margin-right: auto; gap: 3px; border-radius: 10px; background: var(--bg-subtle); padding: 4px; }
nav button, select { background: transparent; color: var(--text-secondary); cursor: pointer; border-radius: 7px; border: 1px solid transparent; padding: 7px 12px; }
nav button[aria-pressed=true], select { background: var(--bg); border-color: var(--border); color: var(--text); }
.policy, p, small, .target, footer { font-size: 13px; color: var(--text-muted); }
.policy { padding: 0; border: none; margin: 20px 0 6px; }
.policy label { flex: auto; display: flex; justify-content: center; align-items: center; gap: 4px; cursor: pointer;
  border: 1px solid var(--border); padding: 12px 4px; border-radius: 9px; }
.policy legend { margin-bottom: 8px; }
.policy input { accent-color: var(--accent); }
.policy label:has(:checked) { color: var(--accent-hover); background: var(--accent-soft); border-color: var(--accent-border); }
ul { padding: 0; list-style: none; }
li { padding: 18px 0; border-bottom: 1px solid var(--border); }
.meta { display: grid; flex: 1 1 250px; gap: 5px; min-width: 0; overflow-wrap: anywhere; }
details { color: var(--text-muted); font-size: 11px; }
summary { cursor: pointer; }
.file-type { display: grid; place-items: center; width: 44px; height: 50px; font-weight: 650; border-radius: 9px;
  font-size: 12px; color: var(--accent-hover); background: var(--accent-soft); }
.uploaded { color: var(--el-color-primary); background: var(--el-color-primary-light-9); }
.actions { gap: 4px; }
.actions .el-button { margin: 0; padding: 7px; }
.active { color: var(--accent); }
footer { justify-content: center; }
img, pre { max-width: 100%; max-height: 64vh; display: block; margin: auto; overflow: auto; white-space: pre-wrap; overflow-wrap: anywhere; }
.copy { margin-top: 14px; }
</style>
