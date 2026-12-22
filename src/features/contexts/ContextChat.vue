<script setup lang="ts">
import { nextTick, onBeforeUnmount, onMounted, ref } from 'vue'
import { ApiError, send } from '../../shared/api/http'
import { endpoint, revision, type Workspace } from './useContexts'

interface Entry { role: string, content: string, fileIds?: string[] }
interface Thread { title?: string, conversationId: string, messages?: Entry[] }
const props = defineProps<{ workspace: Workspace }>()
const emit = defineEmits<{ expired: [] }>()
// This component is keyed by provider, context and revision. Keep every
// request (including cancellation on unmount) bound to that original tuple.
const base = endpoint(props.workspace)
const headers = revision(props.workspace)
const history = props.workspace.capabilities.includes('history')
const files = props.workspace.capabilities.includes('files')
const log = ref<HTMLElement>()
const entries = ref<Entry[]>([])
const directory = ref<Thread[] | null>(null)
const search = ref('')
const draft = ref('')
const attachment = ref<File>()
const thread = defineModel<string>('thread', { default: '' })
onMounted(() => {
  if (history && thread.value) open(thread.value)
})
const notice = ref('')
const working = ref(false)
const generating = ref(false)
let controller: AbortController | undefined
function identifier(value: string) {
  if (typeof value !== 'string' || !/^[a-zA-Z0-9_-]{1,128}$/.test(value)) throw new Error('Invalid ID')
  return value
}
function stop() {
  controller?.abort()
  if (generating.value && thread.value)
    void send(base + '/conversations/' + thread.value + '/cancel', { method: 'POST', headers }).catch(() => {})
  generating.value = working.value = false
}
onBeforeUnmount(() => {
  stop()
  thread.value = ''
})

function clear() {
  stop()
  directory.value = null
  entries.value = []
  attachment.value = undefined
  draft.value = notice.value = thread.value = ''
}
function scroll() { void nextTick(() => log.value?.scrollTo(0, log.value.scrollHeight)) }
async function perform(task: (signal: AbortSignal) => Promise<void>) {
  if (working.value) return
  working.value = true
  notice.value = ''
  controller = new AbortController()
  const signal = controller.signal
  try { await task(signal) } catch (e) {
    if (signal.aborted) return
    if (e instanceof ApiError && [409, 410].includes(e.status)) emit('expired')
    else notice.value = '操作未完成，请检查连接或重新打开对话。'
  } finally {
    if (!signal.aborted) working.value = generating.value = false
  }
}

function browse(append = false) {
  if (!append) { clear(); directory.value = [] }
  void perform(async signal => {
    const term = search.value.trim()
    const path = term ? '/search?keyword=' + encodeURIComponent(term) + '&' : '?'
    const rows: Thread[] = await (await send(base + '/conversations' + path + 'skip=' + directory.value!.length,
      { headers, signal })).json()
    signal.throwIfAborted()
    directory.value!.push(...rows.filter(row => identifier(row.conversationId)))
  })
}
function open(id: string) {
  clear()
  void perform(async signal => {
    const data: Thread = await (await send(base + '/conversations/' + identifier(id), { headers, signal })).json()
    signal.throwIfAborted()
    thread.value = id
    entries.value = data.messages ?? []
    scroll()
  })
}
function remove(id: string) {
  if (!window.confirm('删除这条对话及其历史消息？')) return
  void perform(async signal => {
    await send(base + '/conversations/' + identifier(id), { method: 'DELETE', headers, signal })
    signal.throwIfAborted()
    directory.value = directory.value!.filter(row => row.conversationId !== id)
  })
}
function pick(event: Event) {
  const input = event.target as HTMLInputElement
  const file = input.files?.[0]
  input.value = ''
  attachment.value = file && file.size > 0 && file.size <= 10485760 ? file : undefined
  notice.value = file && !attachment.value ? '请选择 10 MB 以内的非空文件。' : ''
}
function download(id: string) {
  void perform(async signal => {
    const response = await send(base + '/files/' + identifier(id) + '/download?conversationId=' + identifier(thread.value), { headers, signal })
    const blob = await response.blob()
    signal.throwIfAborted()
    const link = document.createElement('a')
    link.href = URL.createObjectURL(blob)
    link.download = '附件'
    link.click()
    setTimeout(() => URL.revokeObjectURL(link.href), 10000)
  })
}
async function consume(response: Response, signal: AbortSignal) {
  if (!response.body) throw new Error('Missing stream')
  const reader = response.body.pipeThrough(new TextDecoderStream()).getReader()
  const reply = ref<Entry>({ role: 'assistant', content: '' })
  entries.value.push(reply.value)
  let pending = ''
  try {
    while (true) {
      const chunk = await reader.read()
      signal.throwIfAborted()
      if (chunk.done) throw new Error('Interrupted stream')
      const events = (pending + chunk.value).split(/\r?\n\r?\n/)
      pending = events.pop()!
      for (const event of events) {
        const fields = event.split(/\r?\n/)
        const name = fields.find(x => x.startsWith('event:'))?.slice(6).trim()
        const json = fields.find(x => x.startsWith('data:'))?.slice(5)
        if (!json) continue
        const part = JSON.parse(json)
        if (name === 'conversation') thread.value = identifier(part.conversationId)
        if (name === 'error' || part.status === 'failed') throw new Error('Generation failed')
        if (name === 'content') { reply.value.content += part.content; scroll() }
        if (name === 'done') return
      }
    }
  } finally { void reader.cancel().catch(() => {}) }
}
function submit() {
  const message = draft.value.trim()
  if (!message) return
  void perform(async signal => {
    const fileIds: string[] = []
    if (attachment.value) {
      const data = new FormData()
      data.set('file', attachment.value)
      const file = await (await send(base + '/files', { method: 'POST', headers, body: data, signal })).json()
      signal.throwIfAborted()
      fileIds.push(identifier(file.fileId))
    }
    generating.value = true
    const response = await send(base + '/chat/stream', {
      method: 'POST', headers: { ...headers, 'Content-Type': 'application/json' }, signal,
      body: JSON.stringify({ message, fileIds, conversationId: thread.value || undefined }),
    })
    signal.throwIfAborted()
    entries.value.push({ role: 'user', content: message, fileIds })
    draft.value = ''
    attachment.value = undefined
    scroll()
    await consume(response, signal)
  })
}
function resume() {
  void perform(async signal => {
    const response = await send(base + '/conversations/' + identifier(thread.value) + '/stream', { headers, signal })
    signal.throwIfAborted()
    if (response.status === 204) { open(thread.value); return }
    generating.value = true
    if (entries.value.at(-1)?.role === 'assistant') entries.value.pop()
    await consume(response, signal)
  })
}
</script>

<template>
  <main class="external-chat">
    <header>
      <strong>{{ workspace.agentId }}</strong>
      <button v-if="history" @click="browse()">历史对话</button>
      <button @click="clear">新对话</button>
    </header>
    <section v-if="directory" class="threads">
      <form @submit.prevent="browse()">
        <input v-model="search" type="search" placeholder="搜索历史对话" maxlength="100" />
        <button>搜索</button>
      </form>
      <p v-if="!working && !directory.length">暂无对话</p>
      <div v-for="row in directory" :key="row.conversationId">
        <button @click="open(row.conversationId)">{{ row.title || '未命名对话' }}</button>
        <button :disabled="working" @click="remove(row.conversationId)">删除</button>
      </div>
      <button v-if="directory.length && directory.length % 30 === 0" :disabled="working" @click="browse(true)">加载更多</button>
    </section>
    <section v-else ref="log" aria-live="polite">
      <div v-if="!entries.length" class="welcome">
        <h2>{{ workspace.displayName }}</h2>
        <p>{{ workspace.source.displayName }} · 消息和附件仅在当前工作区使用</p>
      </div>
      <article v-for="(entry, i) in entries" :key="i" :class="{ own: entry.role === 'user' }">
        {{ entry.content || (working ? '正在思考…' : '回复已中断') }}
        <template v-if="files && thread">
          <button v-for="(id, n) in entry.fileIds" :key="id" @click="download(id)">附件 {{ n + 1 }}</button>
        </template>
      </article>
    </section>
    <p v-if="notice" role="alert">{{ notice }}
      <button v-if="thread" :disabled="working" @click="resume">恢复对话</button>
    </p>
    <form v-if="!directory" class="composer" @submit.prevent="submit">
      <textarea v-model="draft" :disabled="working" maxlength="8000" rows="3" aria-label="输入消息" placeholder="输入消息" @keydown.ctrl.enter.prevent="submit" />
      <footer>
        <template v-if="files">
          <button v-if="attachment" type="button" :disabled="working" @click="attachment = undefined">{{ attachment.name }} ×</button>
          <label v-else>＋ 添加附件<input type="file" :disabled="working" accept="image/jpeg,image/png,application/pdf" @change="pick" /></label>
        </template>
        <button v-if="working" type="button" @click="stop">停止</button>
        <button v-else class="primary" :disabled="!draft.trim()">发送</button>
      </footer>
    </form>
  </main>
</template>

<style scoped>
.external-chat { display: flex; flex-direction: column; height: calc(100dvh - 48px); width: min(100%, 840px); margin: auto; padding: 12px 16px 20px; color: var(--text); }
header, footer, .threads div, .threads form { display: flex; gap: 8px; align-items: center; }
strong, .threads div button:first-child { flex: 1; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; text-align: left; }
section { flex: 1; overflow-y: auto; padding: 16px 0; }
.welcome { text-align: center; margin: 16vh auto 0; }
p { font-size: 14px; color: var(--text-muted); }
article { margin: 18px 0; line-height: 1.8; white-space: pre-wrap; overflow-wrap: anywhere; }
.own { margin-left: auto; width: fit-content; max-width: 85%; background: var(--bg-sink); border-radius: 18px; padding: 10px 16px; }
button, label, input { border: 1px solid var(--border); background: var(--bg); color: inherit; padding: 8px 14px; border-radius: 18px; font: inherit; cursor: pointer; }
button:hover, label:hover { background: var(--bg-hover); }
button:disabled { opacity: .5; cursor: default; }
.composer { border: 1px solid var(--border-strong); padding: 12px; border-radius: 20px; }
textarea, input { width: 100%; min-width: 0; font: inherit; color: inherit; background: transparent; }
textarea { border: none; resize: none; padding: 6px; }
footer button:last-child { margin-left: auto; flex-shrink: 0; }
footer button:first-child:not(:last-child) { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
footer .primary { background: var(--accent); color: white; }
label { position: relative; overflow: hidden; }
label input { position: absolute; inset: 0; opacity: 0; }
.threads div { margin-top: 12px; }
</style>
