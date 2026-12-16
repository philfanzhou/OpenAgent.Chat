import { watch, type Ref } from 'vue'
import type { ConversationRecord, ModelChoice, PendingFile, RuntimeProfile } from '../types'
import { resolveConversationModelProfile } from '../features/models/conversationModelProfile'

interface Draft {
  text: string
  files: PendingFile[]
  model: string
  runtime: string
}

// Scoped to one authenticated workspace. Files stay in memory, including in-flight uploads.
export function useConversationDrafts(options: {
  selected: Ref<ConversationRecord | null>
  text: Ref<string>
  files: Ref<PendingFile[]>
  model: Ref<string>
  runtime: Ref<string>
  models: Ref<ModelChoice[]>
  runtimes: Ref<RuntimeProfile[]>
}) {
  const drafts = new Map<string | undefined, Draft>()
  const { selected, text, files, model, runtime, models, runtimes } = options

  function restoreSelection(record: ConversationRecord | null) {
    const saved = drafts.get(record?.conversationId)
    const lastRuntime = [...(record?.messages ?? [])].reverse()
      .find(m => m.role === 'assistant' && m.metadata?.extensions?.runtimeProfileId != null)
      ?.metadata?.extensions?.runtimeProfileId
    const modelId = saved?.model ?? resolveConversationModelProfile(record ?? undefined, models.value) ?? ''
    const runtimeId = saved?.runtime ?? lastRuntime ?? ''
    model.value = models.value.some(p => p.id === modelId) ? modelId : ''
    runtime.value = runtimes.value.some(p => p.id === runtimeId) ? runtimeId : ''
  }

  watch(() => selected.value?.conversationId, (id, previous) => {
    drafts.set(previous, { text: text.value, files: files.value, model: model.value, runtime: runtime.value })
    const draft = drafts.get(id)
    text.value = draft?.text ?? ''
    files.value = draft?.files ?? []
    restoreSelection(selected.value)
  }, { flush: 'sync' })

  return {
    loaded(record: ConversationRecord) {
      if (selected.value?.conversationId === record.conversationId) restoreSelection(record)
    },
    forget(id: string) { drafts.delete(id) },
    reset() {
      drafts.clear()
      text.value = ''
      files.value = []
      model.value = ''
      runtime.value = ''
    },
  }
}
