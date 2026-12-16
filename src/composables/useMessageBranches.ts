import { computed, ref, watch, type Ref } from 'vue'
import { ElMessage } from 'element-plus'
import { api, toMessageFile } from '../features/conversations/api'
import { mayBranch, prepareBranch } from '../features/conversations/branch'
import { randomUuid } from '../shared/browserCrypto'
import type { BranchOperation } from '../shared/contracts/wire'
import type { ConversationMessage, ConversationRecord } from '../types'

export function useMessageBranches(options: {
  selected: Ref<ConversationRecord | null>
  streaming: Ref<boolean>
  open: (record: ConversationRecord) => Promise<void>
  sendInput: (input: ConversationMessage) => Promise<void>
  locate: (id: string, conversationId: string) => Promise<boolean>
  notify: (error: unknown) => void
}) {
  const pending = ref<ReturnType<typeof prepareBranch>>()
  const busy = ref(false)
  const available = computed(() => !busy.value && !options.streaming.value && mayBranch(options.selected.value))
  let key = ''
  watch(() => options.selected.value?.conversationId, () => { pending.value = undefined }, { flush: 'sync' })

  function begin(anchor: ConversationMessage, operation: BranchOperation) {
    const record = options.selected.value
    if (!record || !available.value) return
    pending.value = prepareBranch(record, anchor, operation)
    if (!pending.value) ElMessage.warning('无法确定原消息，请刷新会话后重试')
    key = randomUuid()
  }

  async function confirm() {
    const plan = pending.value
    if (!plan || !available.value) return
    const resend = plan.source.operation !== 'branch'
    const attachments = plan.question.files ?? plan.question.metadata?.files?.map(toMessageFile) ?? []
    const expected = new Set(plan.question.fileIds ?? [])
    for (const file of attachments) if (file.fileId) expected.add(file.fileId)
    if (resend && !plan.text.trim() && !expected.size) {
      ElMessage.warning('请填写消息或携带附件')
      return
    }
    busy.value = true
    try {
      const result = await api.createBranch(plan.source, key)
      if (plan !== pending.value) return
      const target = await api.getConversation(result.conversationId)
      if (plan !== pending.value) return
      if (target.conversationId !== result.conversationId || target.conversationId === plan.source.conversationId
        || target.branchSource?.conversationId !== plan.source.conversationId
        || target.branchSource.messageId !== plan.source.messageId || target.branchSource.operation !== plan.source.operation) {
        throw new Error('分支来源不一致，已停止操作')
      }
      await options.open(target)
      if (!resend || options.selected.value?.conversationId !== target.conversationId) return
      if (!result.created || target.version !== 1 || !mayBranch(target)
        || options.selected.value.version !== 1 || !mayBranch(options.selected.value) || options.streaming.value) {
        ElMessage.warning('已打开已有分支，请先核对执行结果。没有再次发送消息。')
        return
      }
      const ids = result.fileIds ?? []
      if (ids.length !== expected.size || new Set(ids).size !== ids.length || ids.some(id => !expected.has(id)))
        throw new Error('分支附件不一致，未发送消息')
      const files = ids.map(id => {
        const file = attachments.find(f => f.fileId === id)
        if (!file) throw new Error('无法确认附件信息，未发送消息')
        return file
      })
      await options.sendInput({ ...plan.question, content: plan.text.trim(), files })
    } catch (error) {
      options.notify(error)
    } finally {
      busy.value = false
    }
  }

  async function returnToSource() {
    const branch = options.selected.value
    const source = branch?.branchSource
    if (!source || busy.value) return
    busy.value = true
    try {
      const original = await api.getConversation(source.conversationId)
      if (options.selected.value !== branch) return
      await options.open(original)
      if (options.selected.value?.conversationId === original.conversationId && !await options.locate(source.messageId, source.conversationId))
        ElMessage.warning('已打开原会话，无法定位原消息')
    } catch (error) {
      options.notify(error)
    } finally {
      busy.value = false
    }
  }

  return { pending, busy, available, begin, confirm, returnToSource }
}
