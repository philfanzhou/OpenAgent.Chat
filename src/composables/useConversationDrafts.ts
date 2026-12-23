import type { PendingFile } from '../shared/presentation/pendingFile'
import type { ReplySource } from '../shared/presentation/reply'
import { watch, type Ref } from 'vue'
import type { ConversationRecord, ModelChoice, RuntimeProfile } from '../shared/contracts/types'
import { resolveConversationModelProfile } from '../features/models/conversationModelProfile'

interface Draft {
  reply?: ReplySource
  text: string
  files: PendingFile[]
  model: string
  runtime: string
}

// Scoped to one authenticated workspace. Files stay in memory, including in-flight uploads.
export function useConversationDrafts(options: {
  selected: Ref<ConversationRecord | null>
  reply?: Ref<ReplySource | undefined>
  text: Ref<string>
  files: Ref<PendingFile[]>
  draftModel?: () => string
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
    // A blank draft returns to Auto, so do not pin an Agent default to it.
    const savedModel = previous ? model.value : options.draftModel?.() ?? model.value
    drafts.set(previous, { reply: options.reply?.value, text: text.value, files: files.value, model: savedModel, runtime: runtime.value })
    const draft = drafts.get(id)
    if (options.reply) options.reply.value = draft?.reply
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
      if (options.reply) options.reply.value = undefined
      text.value = ''
      files.value = []
      model.value = ''
      runtime.value = ''
    },
  }
}
