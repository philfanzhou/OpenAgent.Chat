import { useConversationDirectory } from './useConversationDirectory'
import { computed, ref, shallowReactive, type Ref } from 'vue'
import { ElMessageBox } from 'element-plus'
import { api } from './api'
import { hasStaleDetail, mergeConversationRecords, replaceConversationRecord, selectionMatchesConversation } from './conversationCollection'
import { isDialogDismiss } from '../../shared/dialogDismiss'
import type { ConversationRecord } from '../../shared/contracts/types'
import { SELECTED_CONVERSATION_KEY } from '../../shared/sessionStorageKeys'

export interface ConversationStateOptions {
  selectedAgentId: Ref<string>
  selectedLlmProfileId: Ref<string>
  streams: {
    activeConversationIds(): string[]
    isStreaming(id: string | undefined): boolean
    cancelConversation(id: string, reason: 'delete'): Promise<void> | undefined
  }
  notifyError: (error: unknown) => void
  onSelectedConversationDeleted: () => void
  onDeleted?: (id: string) => void
  onConversationLoaded?: (conversation: ConversationRecord) => void
  onConversationRefreshed?: (conversation: ConversationRecord) => void
}

/**
 * Conversation list state: tracks the conversation collection, selection and
 * loading status, and exposes refresh, select and delete actions.
 */
export function useConversationState(options: ConversationStateOptions) {
  const conversations = ref<ConversationRecord[]>([])
  const selectedConversation = ref<ConversationRecord | null>(null)
  const conversationDetailRequests = shallowReactive(new Map<string, { onLoaded: ConversationStateOptions['onConversationLoaded'] }>())

  const currentMessages = computed(() => selectedConversation.value?.messages || [])
  const streamingConversationIds = computed(() => options.streams.activeConversationIds())
  const loadingConversation = computed(() => selectedConversation.value
    ? conversationDetailRequests.has(selectedConversation.value.conversationId)
    : false)
  const selectedConversationStreaming = computed(() => options.streams.isStreaming(selectedConversation.value?.conversationId))
  const conversationStatusText = computed(() => {
    if (!selectedConversation.value) return '新建'
    if (selectedConversation.value.status === 'Running' && !selectedConversationStreaming.value) {
      if (selectedConversation.value.connectionUnverified) return '连接已断开，执行结果待确认'
      return '运行中，连接已断开'
    }
    return selectedConversation.value.status === 'Interrupted' ? '已中断' : selectedConversation.value.status
  })

  async function mergeConversationList(refreshed: ConversationRecord[]): Promise<void> {
    const selected = selectedConversation.value
    const previousVersion = selected?.version
    conversations.value = mergeConversationRecords(
      conversations.value,
      refreshed,
      new Set(options.streams.activeConversationIds()),
      selected?.conversationId,
    )
    if (!selected || !hasStaleDetail(selected) || options.streams.isStreaming(selected.conversationId)) return
    if (previousVersion === selected.version && (conversationDetailRequests.has(selected.conversationId)
      || !refreshed.some(item => item.conversationId === selected.conversationId))) return
    // A newer directory page can also supersede the initial selection request.
    const pending = conversationDetailRequests.get(selected.conversationId)
    await loadDetail(selected, pending ? pending.onLoaded : options.onConversationRefreshed)
  }

  function replaceConversation(detail: ConversationRecord, previousConversationId = detail.conversationId): void {
    conversationDetailRequests.delete(previousConversationId)
    const selectionMatches = selectionMatchesConversation(
      selectedConversation.value?.conversationId,
      detail.conversationId,
      previousConversationId,
    )
    conversations.value = replaceConversationRecord(conversations.value, detail, previousConversationId)
    if (selectionMatches) {
      selectedConversation.value = detail
      sessionStorage.setItem(SELECTED_CONVERSATION_KEY, detail.conversationId)
    }
  }

  function remove(id: string) {
    conversationDetailRequests.delete(id)
    conversations.value = conversations.value.filter(item => item.conversationId !== id)
    if (selectedConversation.value?.conversationId === id) options.onSelectedConversationDeleted()
    options.onDeleted?.(id)
  }

  const directory = useConversationDirectory(conversations, mergeConversationList, remove, options.notifyError, api)

  function refreshConversations(showError = true): Promise<void> {
    return directory.load(false, showError)
  }

  /** 审批不在会话详情 wire 契约上：加载/选中会话时单独拉取并挂到视图模型。 */
  async function hydrateApprovals(conversation: ConversationRecord): Promise<void> {
    try {
      conversation.approvals = await api.listApprovals(conversation.conversationId)
    } catch {
      // 审批列表拉取失败不阻塞会话加载；待批准项会随流事件或下次刷新补齐。
    }
  }

  async function restoreSelectedConversation(): Promise<void> {
    if (selectedConversation.value) return
    const storedConversationId = sessionStorage.getItem(SELECTED_CONVERSATION_KEY)
    if (!storedConversationId) return
    const stored = conversations.value.find(item => item.conversationId === storedConversationId)
    if (stored) {
      await selectConversation(stored)
    } else {
      try {
        const detail = await api.getConversation(storedConversationId)
        await hydrateApprovals(detail)
        if (selectedConversation.value || sessionStorage.getItem(SELECTED_CONVERSATION_KEY) !== storedConversationId) return
        selectedConversation.value = detail
        options.selectedAgentId.value = detail.agentId || options.selectedAgentId.value
        replaceConversation(detail)
        options.onConversationLoaded?.(detail)
      } catch (error) {
        options.notifyError(error)
      }
    }
  }

  async function selectConversation(item: ConversationRecord, freshDetail = false): Promise<void> {
    selectedConversation.value = item
    if (freshDetail) replaceConversation(item)
    else sessionStorage.setItem(SELECTED_CONVERSATION_KEY, item.conversationId)
    options.selectedAgentId.value = item.agentId || options.selectedAgentId.value
    if (freshDetail || item.connectionUnverified || options.streams.isStreaming(item.conversationId)
      || (item.messages?.length && item.status !== 'Running' && !hasStaleDetail(item))) {
      if (!item.approvals) await hydrateApprovals(selectedConversation.value)
      if (selectedConversation.value?.conversationId === item.conversationId && !hasStaleDetail(item)) {
        options.onConversationLoaded?.(item)
      }
      return
    }
    await loadDetail(item, options.onConversationLoaded)
  }

  async function loadDetail(item: ConversationRecord, onLoaded: ConversationStateOptions['onConversationLoaded']): Promise<void> {
    const request = { onLoaded }
    conversationDetailRequests.set(item.conversationId, request)
    try {
      const detail = await api.getConversation(item.conversationId)
      await hydrateApprovals(detail)
      if (conversationDetailRequests.get(item.conversationId) !== request
        || options.streams.isStreaming(item.conversationId)) return
      if (detail.version < item.version) throw new Error('会话详情尚未同步，请稍后刷新。')
      replaceConversation(detail, item.conversationId)
      if (selectedConversation.value?.conversationId === detail.conversationId) onLoaded?.(detail)
    } catch (error) {
      if (conversationDetailRequests.get(item.conversationId) === request
        && selectedConversation.value?.conversationId === item.conversationId) options.notifyError(error)
    } finally {
      if (conversationDetailRequests.get(item.conversationId) === request) {
        conversationDetailRequests.delete(item.conversationId)
      }
    }
  }

  function clearSelectedConversation(): void {
    selectedConversation.value = null
    sessionStorage.removeItem(SELECTED_CONVERSATION_KEY)
  }

  async function deleteConversation(item: ConversationRecord): Promise<void> {
    try {
      await ElMessageBox.confirm('确认删除这个会话吗？', '删除会话', { type: 'warning' })
      conversationDetailRequests.delete(item.conversationId)
      const settled = options.streams.cancelConversation(item.conversationId, 'delete')
      if (settled) await settled
      await api.deleteConversation(item.conversationId)
      remove(item.conversationId)
    } catch (error) {
      if (!isDialogDismiss(error)) options.notifyError(error)
    }
  }

  function resetConversations(): void {
    directory.reset()
    conversations.value = []
    selectedConversation.value = null
    conversationDetailRequests.clear()
  }

  return {
    conversations,
    selectedConversation,
    conversationDetailRequests,
    currentMessages,
    streamingConversationIds,
    loadingConversation,
    selectedConversationStreaming,
    conversationStatusText,
    directory,
    mergeConversationList,
    replaceConversation,
    refreshConversations,
    restoreSelectedConversation,
    selectConversation,
    clearSelectedConversation,
    deleteConversation,
    resetConversations,
  }
}
