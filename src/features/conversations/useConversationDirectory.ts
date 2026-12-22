import { computed, onScopeDispose, ref, watch, type Ref } from 'vue'
import { ElMessageBox } from 'element-plus'
import { api as defaultApi, type ConversationChange } from './api'
import { isDialogDismiss } from '../../shared/dialogDismiss'
import type { ConversationRecord } from '../../shared/contracts/types'

export function useConversationDirectory(
  conversations: Ref<ConversationRecord[]>,
  merge: (items: ConversationRecord[]) => void | Promise<void>,
  remove: (id: string) => void,
  notifyError: (error: unknown) => void,
  api = defaultApi,
) {
  const search = ref('')
  const filter = ref('active')
  const legacy = ref(false)
  const ids = ref<string[]>([])
  const next = ref<string | null>()
  const loading = ref(false)
  const failed = ref(false)
  const busy = ref(false)
  const failures = ref<string[]>([])
  let retryPatch: ConversationChange | undefined
  let view = 0
  function clearFailures() {
    view++
    failures.value = []
    retryPatch = undefined
  }

  let generation = 0
  let workspace = 0
  let timer: ReturnType<typeof setTimeout> | undefined
  const visible = computed(() => {
    const keyword = search.value.trim().toLowerCase()
    if (legacy.value) return conversations.value.filter(c => (c.title + ' ' + c.conversationId).toLowerCase().includes(keyword))
    const shown = new Set(ids.value)
    return conversations.value.filter(c => shown.has(c.conversationId)
      || (!keyword && filter.value === 'active' && c.status === 'Running' && !c.archived))
  })

  async function load(append = false, showError = true) {
    clearTimeout(timer)
    const id = ++generation
    loading.value = true
    failed.value = false
    try {
      const page = await api.directory(search.value.trim(), filter.value, append ? next.value ?? undefined : undefined)
      if (id !== generation) return
      const items = new Map<string, ConversationRecord>()
      if (append) {
        for (const item of visible.value) items.set(item.conversationId, item)
      }
      for (const item of page.items) items.set(item.conversationId, item)
      ids.value = Array.from(items.keys())
      next.value = page.next
      legacy.value = page.legacy
      await merge(Array.from(items.values()))
    } catch (error) {
      if (id !== generation) return
      failed.value = true
      if (showError) notifyError(error)
    } finally {
      if (id === generation) loading.value = false
    }
  }

  watch([search, filter], () => {
    clearFailures()
    generation++
    clearTimeout(timer)
    ids.value = []
    next.value = null
    failed.value = false
    loading.value = true
    timer = setTimeout(() => void load(), 260)
  }, { flush: 'sync' })

  function retryFailed() {
    if (retryPatch) return submit([...failures.value], { ...retryPatch }, true)
  }

  function change(ids: string[], patch: ConversationChange) {
    return submit([...ids], { ...patch }, false)
  }

  async function submit(selected: string[], patch: ConversationChange, retry: boolean) {
    if (!selected.length || busy.value) return
    const session = workspace
    const startView = view
    busy.value = true
    try {
      if (patch.delete) await ElMessageBox.confirm(retry
        ? '确认重新删除以下会话？' + selected.join('、')
        : '确认删除选中的 ' + selected.length + ' 个会话吗？', '删除会话', { type: 'warning' })
      if (patch.title !== undefined) {
        const input = await ElMessageBox.prompt('会话名称', '重命名', {
          inputValue: patch.title, inputValidator: text => Boolean(text?.trim() && text.length <= 512) || '请填写 1–512 个字符',
        })
        patch.title = input.value.trim()
      }
      if (session !== workspace || startView !== view) return
      if (!retry) {
        const shown = new Set(visible.value.map(item => item.conversationId))
        if (selected.some(id => !shown.has(id))) return
      }
      const results = await api.changeConversations(selected, patch)
      if (session !== workspace) return
      if (startView === view) {
        failures.value = results.filter(r => r.error && selected.includes(r.conversationId)).map(r => r.conversationId)
        retryPatch = failures.value.length ? patch : undefined
      }
      for (const { conversationId, error } of results) {
        if (error) continue
        if (patch.delete) remove(conversationId)
        else {
          const item = conversations.value.find(c => c.conversationId === conversationId)
          if (item) Object.assign(item, patch)
        }
      }
      await load()
    } catch (error) {
      if (session === workspace && !isDialogDismiss(error)) notifyError(error)
    } finally {
      if (session === workspace) busy.value = false
    }
  }

  function reset() {
    workspace++
    search.value = ''
    filter.value = 'active'
    ids.value = []
    clearFailures()
    next.value = null
    failed.value = busy.value = loading.value = legacy.value = false
    generation++
    clearTimeout(timer)
  }
  onScopeDispose(() => { generation++; workspace++; clearTimeout(timer) }, true)
  return { visible, search, filter, next, loading, failed, busy, failures, legacy, change, retryFailed, load, reset }
}
