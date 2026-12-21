<script setup lang="ts">
import { SELECTED_CONVERSATION_KEY } from './shared/sessionStorageKeys'
import { computed, h, getCurrentInstance, defineAsyncComponent, onBeforeUnmount, onMounted, provide, ref, watch } from 'vue'
import { useContexts } from './features/contexts/useContexts'
import ContextBar from './features/contexts/ContextBar.vue'
import { ElMessage } from 'element-plus'
import { api as agentsApi } from './features/agents/api'
import { api as conversationsApi } from './features/conversations/api'
import { api as modelsApi } from './features/models/api'
import { chatFilePreview } from './features/chat/filePreview'
import ChatHeader from './components/ChatHeader.vue'
import ContextOverview from './features/chat/ContextOverview.vue'
import WorkspaceIcon from './shared/WorkspaceIcon.vue'
import TurnDetail from './features/chat/TurnDetail.vue'
import type { ConversationRecordDto } from './shared/contracts/wire'
import { useMessageBranches } from './composables/useMessageBranches'
import { actionNames } from './features/conversations/branch'
import ChatMessages from './features/chat/ChatMessages.vue'
import ChatSidebar from './features/conversations/ChatSidebar.vue'
import MessageComposer from './features/chat/MessageComposer.vue'
import { useWorkspacePage } from './app/useWorkspacePage'
import { appendReference } from './features/files/drafts'
import type { CatalogItem } from './features/files/types'
import { useTaskBadge } from './app/useTaskBadge'
import { taskOrigin, type ChatTask } from './features/chat/tasks'
import { useAuthentication } from './features/auth/useAuthentication'
import { useChatStreaming } from './composables/useChatStreaming'
import { useConversationState } from './features/conversations/useConversationState'
import { useConversationDrafts } from './composables/useConversationDrafts'
import { useConversationStreams } from './features/chat/useConversationStreams'
import { useFileHandling } from './features/files/useFileHandling'
import { usePanelLayout } from './app/usePanelLayout'
import { useSettings } from './app/useSettings'
import { buildDisplayMessages } from './features/chat/messagePresentation'
import { shouldFallbackAgentSelection } from './shared/agentSelection'
import { resolveAgentDefaultModel } from './shared/agentDefaultModel'
import { errorMessage } from './shared/errorMessage'
import { formatCacheHitRate, formatTokenCount } from './shared/presentation/tokenUsage'
import { AUTO_AGENT_ID, type AgentSummary, type CurrentUserContext, type ToolApprovalDto, type ModelChoice } from './shared/contracts/types'

import InlineMarkdown from './components/InlineMarkdown.vue'
import InlineHtmlReport from './components/InlineHtmlReport.vue'
import InlineMedia from './components/InlineMedia.vue'
import { clearImagePreviewCache } from './features/files/markdownAssets'

provide(chatFilePreview, {
  InlineMarkdown,
  InlineHtmlReport,
  InlineMedia,
  FilePreviewDialog: defineAsyncComponent(() => import('./components/FilePreviewDialog.vue')),
  clearImagePreviewCache,
})

const app = getCurrentInstance()!.appContext.app
let controls: Promise<void> | undefined
function prepareControls() {
  return controls ??= import('./app/dialogControls').then(module => module.installDialogControls(app))
}
const LoginPage = defineAsyncComponent(() => import('./features/auth/LoginPage.vue'))
const SettingsDialog = defineAsyncComponent(async () => {
  const [dialog] = await Promise.all([import('./app/SettingsDialog.vue'), prepareControls()])
  return dialog
})
const InteractionDebugDialog = defineAsyncComponent(async () => {
  const [dialog] = await Promise.all([import('./features/diagnostics/InteractionDebugDialog.vue'), prepareControls()])
  return dialog
})

const FileCenter = defineAsyncComponent(() => import('./features/files/FileCenter.vue'))
const pickingFile = ref(false)
const TaskCenter = defineAsyncComponent(() => import('./features/chat/TaskCenter.vue'))
const { page, openPage, returnToChat } = useWorkspacePage()
const agents = ref<AgentSummary[]>([])
const currentUser = ref<CurrentUserContext | null>(null)
const selectedAgentId = ref(AUTO_AGENT_ID)
const selectedLlmProfileId = ref('')
const selectedRuntimeId = ref('')
const modelChoices = ref<ModelChoice[]>([])
let workspaceVersion = 0
const workspaceLoading = ref(false)
const themeMode = ref<'light' | 'dark'>(localStorage.getItem('openagent.ui.theme') === 'dark' ? 'dark' : 'light')
const conversationStreams = useConversationStreams()
const { sidebarCollapsed, contextCollapsed, toggleSidebar, toggleContext, startSidebarResize, startContextResize } = usePanelLayout()

const ContextChat = defineAsyncComponent(() => import('./features/contexts/ContextChat.vue'))
const contexts = useContexts()
const { active: context, selection, pending: contextLoading } = contexts
const showContexts = computed(() => authView.value === 'workspace' && !!authSession.value?.contextProviders)

const currentThread = ref('')
async function initializeWorkspace(resume?: { selection: string, thread: string }) {
  currentThread.value = resume?.thread ?? ''
  await contexts.initialize(authSession.value?.contextProviders, resume?.selection)
  if (selection.value !== resume?.selection) currentThread.value = ''
  if (!selection.value && authView.value === 'workspace') {
    if (resume && !resume.selection && /^[a-zA-Z0-9_-]{1,128}$/.test(resume.thread))
      sessionStorage.setItem(SELECTED_CONVERSATION_KEY, resume.thread)
    await loadWorkspace()
  }
}

async function selectWorkspace(key: string) {
  if (key === selection.value) return
  if (!selection.value) {
    void Promise.allSettled(conversationStreams.cancelAll('unload'))
    resetPersonal()
  }
  await contexts.choose(key)
  if (!selection.value && authView.value === 'workspace') await loadWorkspace()
}

const authentication = useAuthentication({
  currentUser,
  snapshot: () => ({ selection: selection.value, thread: selection.value ? currentThread.value : selectedConversation.value?.conversationId ?? '' }),
  loadWorkspace: initializeWorkspace,
  resetWorkspace: () => resetWorkspace(),
  cancelStreams: async reason => {
    await Promise.allSettled(conversationStreams.cancelAll(reason))
  },
  closeSettings: () => {
    showSettings.value = false
  },
  notifyError,
})
const {
  statusText,
  authSession,
  authLoading,
  authView,
  authError,
  authReason,
  loginWithPassword,
  loginWithOidc,
  returnToWorkspace,
  detectAuthentication,
  logout,
  initializeAuthentication,
  disposeAuthentication,
} = authentication

const endpoint = window.location.origin

const pendingTasks = useTaskBadge(
  () => authView.value === 'workspace' && currentUser.value
    ? JSON.stringify([endpoint, currentUser.value.tenantId, currentUser.value.userId]) : undefined,
  () => page.value === 'tasks',
)

const settings = useSettings({
  agents,
  selectedAgentId,
  selectedLlmProfileId,
  selectedRuntimeId,
  notifyError,
})
const {
  showSettings,
  refreshingCatalog,
  config,
  llmProfiles,
  refreshAgents,
  handleAgentChange: resetAgentCapabilities,
  openSettings,
  resetSettings,
} = settings

const settingsDialogContext = {
  endpoint,
  ...settings,
  statusText,
  authSession,
  currentUser,
  agents,
  logout,
}

const files = useFileHandling({
  getSelectedConversation: () => selectedConversation.value,
  notifyError,
})
const {
  pendingFiles,
  handleFilesChange,
  retryPendingFile,
  downloadFile,
  clearPendingFiles,
} = files

const conversationState = useConversationState({
  selectedAgentId,
  selectedLlmProfileId,
  streams: conversationStreams,
  notifyError,
  onSelectedConversationDeleted: () => newConversation(),
  onDeleted: id => drafts.forget(id),
  onConversationLoaded: conversation => {
    drafts.loaded(conversation)
    void chatStreaming.reconnect(conversation)
  },
})
const {
  conversations,
  selectedConversation,
  currentMessages,
  streamingConversationIds,
  loadingConversation,
  selectedConversationStreaming,
  conversationStatusText,
  currentUsageSummary,
  directory,
  replaceConversation,
  refreshConversations,
  restoreSelectedConversation,
  selectConversation,
  clearSelectedConversation,
  deleteConversation,
  resetConversations,
} = conversationState

const showModelWarning = ref(false)
const noAvailableModel = computed(() => !modelChoices.value.length &&
  !agents.value.some(agent => (selectedAgentId.value === AUTO_AGENT_ID || agent.agentId === selectedAgentId.value) && agent.hasEmbeddedModel))
watch([selectedAgentId, selectedConversation, noAvailableModel], () => { showModelWarning.value = false })
const chatStreaming = useChatStreaming({
  onMissingModel: () => { showModelWarning.value = true },
  noAvailableModel,
  selectedAgentId,
  selectedLlmProfileId,
  selectedRuntimeId,
  agents,
  conversations,
  selectedConversation,
  selectedConversationStreaming,
  pendingFiles,
  streams: conversationStreams,
  replaceConversation,
  refreshConversations,
  notifyError,
})
const { visible, search, filter, loading, failed, next, busy, failures, legacy } = directory
const { message, reply, send, retry, canRetry, stopStreaming } = chatStreaming
const drafts = useConversationDrafts({
  selected: selectedConversation, text: message, reply, files: pendingFiles,
  model: selectedLlmProfileId, runtime: selectedRuntimeId,
  models: modelChoices, runtimes: settings.runtimeSettings.selectableProfiles,
})
// Refresh selectable models through the authorized chat catalog after changes.
watch(llmProfiles, () => {
  if (authView.value === 'workspace') void loadChoices().catch(notifyError)
}, { deep: true })

const chatMessagesRef = ref<InstanceType<typeof ChatMessages> | null>(null)
const { pending, busy: branchBusy, available, begin, confirm, returnToSource } = useMessageBranches({
  selected: selectedConversation,
  streaming: selectedConversationStreaming,
  open: async (record, inheritSelection) => {
    const model = selectedLlmProfileId.value
    const runtime = selectedRuntimeId.value
    const live = conversations.value.find(c => c.conversationId === record.conversationId && conversationStreams.isStreaming(c.conversationId))
    if (!live) replaceConversation(record)
    await selectConversation(live ?? record)
    // The first edited or regenerated turn has no prior assistant message to restore from.
    if (inheritSelection && selectedConversation.value?.conversationId === record.conversationId) {
      selectedLlmProfileId.value = model
      selectedRuntimeId.value = runtime
    }
  },
  sendInput: chatStreaming.sendBranchInput,
  locate: (id, conversationId) => chatMessagesRef.value?.locateMessage(id, conversationId) ?? Promise.resolve(false),
  notify: notifyError,
})

const showInteractionDebug = ref(false)

let locating = 0
const conversationFiles = computed(() => {
  const byId = new Map<string, { fileName: string; messageId: string }>()
  for (const row of currentMessages.value) {
    for (const file of row.files ?? []) {
      if (file.fileId && !byId.has(file.fileId)) byId.set(file.fileId, { fileName: file.fileName, messageId: row.messageId })
    }
  }
  return Array.from(byId, ([id, file]) => ({ id, ...file }))
})

function openFiles(picking = false) {
  locating++
  pickingFile.value = picking
  openPage('files')
}

function attachReference(item: CatalogItem, target?: string) {
  if (target !== selectedConversation.value?.conversationId || page.value !== 'files') return
  try {
    pendingFiles.value = appendReference(pendingFiles.value, item)
    returnToChat()
  } catch (error) { notifyError(error) }
}

async function locateFile(item: CatalogItem) {
  if (!item.conversationId || !item.messageId) {
    ElMessage.info('该文件没有可定位的原消息')
    return
  }
  const request = ++locating
  try {
    const record = conversations.value.find(c => c.conversationId === item.conversationId)
      ?? await conversationsApi.getConversation(item.conversationId)
    if (request !== locating || page.value !== 'files') return
    returnToChat()
    if (selectedConversation.value?.conversationId !== item.conversationId) await selectConversation(record)
    if (request !== locating || selectedConversation.value?.conversationId !== item.conversationId) return
    if (!await chatMessagesRef.value?.locateMessage(item.messageId, item.conversationId)) ElMessage.info('原消息已不可见')
  } catch (error) { notifyError(error) }
}


function showChat() {
  locating++
  returnToChat()
}
function showTasks() {
  locating++
  openPage('tasks')
}
async function selectChat(record: ConversationRecordDto) {
  showChat()
  await selectConversation(record)
}

async function locateTask(task: ChatTask) {
  const request = ++locating
  try {
    const active = conversations.value.find(record => record.conversationId === task.conversationId)
    const record = active && conversationStreams.isStreaming(task.conversationId)
      ? active : await conversationsApi.getConversation(task.conversationId)
    if (page.value !== 'tasks' || locating !== request) return
    const input = taskOrigin(task, record)
    if (!input) return ElMessage.info('该轮次还没有可定位的原消息')
    returnToChat()
    if (selectedConversation.value?.conversationId !== task.conversationId) await selectConversation(record)
    if (locating !== request || selectedConversation.value?.conversationId !== task.conversationId) return
    const located = await chatMessagesRef.value?.locateMessage(input.messageId, task.conversationId)
    if (!located && locating === request) ElMessage.info('原消息已不可见')
  } catch (error) {
    if (locating === request) notifyError(error)
  }
}

const panels = { overview: '概览', context: '上下文', execution: '执行', files: '文件' }
const panel = ref<keyof typeof panels>('overview')
const panelOpen = ref(false)
function openDetails() {
  if (window.matchMedia('(max-width: 860px)').matches) panelOpen.value = true
  else if (contextCollapsed.value) toggleContext()
}
const inspectedId = ref('')
const turns = computed(() => selectedConversation.value?.turns || [])
const inspected = computed(() => inspectedId.value
  ? turns.value.find(turn => turn.id === inspectedId.value) : turns.value.at(-1))

watch(() => selectedConversation.value?.conversationId, () => {
  inspectedId.value = ''
  panelOpen.value = false
  panel.value = 'overview'
})

function handleSend(): void {
  // 发送后强制回到底部并恢复自动跟随；流式期间用户上滑阅读不会被拉回。
  chatMessagesRef.value?.scrollToBottom(true)
  void send()
}

// 审批卡片只渲染 + emit；决策调用由容器层执行（后端幂等：已终态直接返回既有记录）。
const deciding = new Set<string>()
async function decideApproval(approval: ToolApprovalDto, decision: 'approve' | 'deny'): Promise<void> {
  const conversation = selectedConversation.value
  if (!conversation || approval.state !== 0 || deciding.has(approval.approvalId)) return
  deciding.add(approval.approvalId)
  try {
    const updated = await conversationsApi.decideApproval(conversation.conversationId, approval.approvalId, decision)
    const index = conversation.approvals?.findIndex(item => item.approvalId === updated.approvalId) ?? -1
    if (index >= 0 && conversation.approvals) conversation.approvals[index] = updated
  } catch (error) {
    notifyError(error)
  } finally {
    deciding.delete(approval.approvalId)
  }
}

function handleApprove(approval: ToolApprovalDto): void {
  void decideApproval(approval, 'approve')
}

function handleDeny(approval: ToolApprovalDto): void {
  void decideApproval(approval, 'deny')
}

const selectedAgent = computed(() => agents.value.find(agent => agent.agentId === selectedAgentId.value) || null)
const routeMode = computed(() => selectedAgentId.value === AUTO_AGENT_ID ? '自动意图路由' : '显式 Agent')

// 切换 Agent：清掉上一个 Agent 的能力草稿，并切到新 Agent 的默认模型。
// 默认模型不在当前用户可选的模型列表里（已删除或无权限）时保持当前选择不切换。
function handleAgentChange(): void {
  resetAgentCapabilities()
  const next = resolveAgentDefaultModel(selectedAgent.value, modelChoices.value)
  if (next) selectedLlmProfileId.value = next
}

const visibleMessageCount = computed(() => buildDisplayMessages(currentMessages.value)
  .filter(m => m.role === 'user' || m.role === 'assistant').length)
const usage = computed(() => currentUsageSummary.value.usage)


let errorToast: ReturnType<typeof ElMessage> | undefined
function notifyError(error: unknown): void {
  const message = errorMessage(error, '请求失败，请稍后重试。')
  const status = error instanceof Error && 'status' in error ? error.status : undefined
  const [detail, trace] = message.split(' (TraceId: ')
  const title = status === 403 ? '没有操作权限' : status === 0 ? '连接失败' : '操作未完成'
  const reason = status === 403 ? '请刷新页面确认当前权限。如仍无法操作，请联系管理员。' : detail
  errorToast?.close()
  errorToast = ElMessage({
    type: 'error', customClass: 'workspace-error', showClose: true, duration: 6500, offset: 24,
    message: h('div', { class: 'error-copy' }, [
      h('strong', title), h('div', reason),
      trace ? h('small', '请求编号 ' + trace.replace(/\)$/, '')) : null,
    ]),
  })
}

function applyTheme(): void {
  document.documentElement.dataset.theme = themeMode.value
  // Element Plus dark mode depends on both the data attribute and the dark class.
  document.documentElement.classList.toggle('dark', themeMode.value === 'dark')
  localStorage.setItem('openagent.ui.theme', themeMode.value)
}

function toggleTheme(): void {
  themeMode.value = themeMode.value === 'dark' ? 'light' : 'dark'
  applyTheme()
}

function newConversation(): void {
  showChat()
  clearSelectedConversation()
  // 新会话强制回到 Auto 意图路由，避免继承上一个会话选中的 Agent。
  selectedAgentId.value = AUTO_AGENT_ID
}

function resetWorkspace(): void {
  contexts.clear()
  currentUser.value = null
  resetPersonal()
}

function resetPersonal(): void {
  showChat()
  workspaceVersion++
  showSettings.value = false
  pending.value = undefined
  agents.value = []
  selectedLlmProfileId.value = ''
  selectedRuntimeId.value = ''
  resetConversations()
  drafts.reset()
  modelChoices.value = []
  clearPendingFiles()
  showInteractionDebug.value = false
  clearImagePreviewCache()
  message.value = ''
  resetSettings()
}

async function loadChoices(): Promise<void> {
  const version = workspaceVersion
  const catalog = await modelsApi.availableModels()
  if (version !== workspaceVersion) return
  if (!modelChoices.value.length && !selectedConversation.value && !selectedLlmProfileId.value) {
    selectedLlmProfileId.value = resolveAgentDefaultModel(selectedAgent.value, catalog.models) ?? catalog.models[0]?.id ?? ''
  }
  modelChoices.value = catalog.models
  if (selectedLlmProfileId.value && !catalog.models.some(item => item.id === selectedLlmProfileId.value)) {
    selectedLlmProfileId.value = ''
  }
  await settings.runtimeSettings.load(currentUser.value?.canManageSettings === true)
}

async function refreshCatalog(): Promise<void> {
  try {
    await Promise.all([refreshAgents(false), loadChoices()])
  } catch (error) { notifyError(error) }
}

async function loadWorkspace(): Promise<void> {
  const version = workspaceVersion
  workspaceLoading.value = true
  try {
    const [agentResult, llmResult] = await Promise.allSettled([
      agentsApi.listAgents(),
      loadChoices(),
      refreshConversations(),
    ])
    if (version !== workspaceVersion) return
    if (agentResult.status === 'fulfilled') agents.value = agentResult.value
    else notifyError(agentResult.reason)
    if (llmResult.status === 'rejected') notifyError(llmResult.reason)
    if (shouldFallbackAgentSelection(selectedAgentId.value, agents.value)) {
      selectedAgentId.value = agents.value[0]?.agentId || ''
      config.value = null
      // 兜底切换等同于用户切换 Agent：清掉旧 Agent 的能力草稿并套用新 Agent 的默认模型。
      handleAgentChange()
    }
    await restoreSelectedConversation()
  } catch (error) {
    notifyError(error)
  } finally {
    workspaceLoading.value = false
  }
}

function handlePageUnload(): void {
  conversationStreams.cancelAll('unload')
}

// 窗口级拖拽守卫：文件落到消息输入框之外时阻止浏览器默认行为
// （默认会直接导航打开该文件，导致当前页面被替换、会话与登录态丢失）。
function preventWindowFileNavigation(event: DragEvent): void {
  event.preventDefault()
}

onMounted(async () => {
  applyTheme()
  window.addEventListener('beforeunload', handlePageUnload)
  window.addEventListener('dragover', preventWindowFileNavigation)
  window.addEventListener('drop', preventWindowFileNavigation)
  await initializeAuthentication()
})

onBeforeUnmount(() => {
  disposeAuthentication()
  window.removeEventListener('beforeunload', handlePageUnload)
  window.removeEventListener('dragover', preventWindowFileNavigation)
  window.removeEventListener('drop', preventWindowFileNavigation)
  handlePageUnload()
})
</script>

<template>
  <ContextBar v-if="showContexts" :items="contexts.items.value" :selected="selection" :preferred="contexts.preferred.value"
    :busy="contextLoading" :offline="contexts.unavailable.value" @select="selectWorkspace" @refresh="contexts.refresh" @logout="logout" />
  <LoginPage v-if="authView === 'login'" :auth-session="authSession" :loading="authLoading" :error="authError" :reason="authReason" @basic-login="loginWithPassword" @oidc-login="loginWithOidc" @retry="detectAuthentication" />
  <main v-else-if="authView === 'restoring'" class="auth-state-page" aria-live="polite" aria-busy="true"><span class="auth-state-spinner" aria-hidden="true" /><h1>正在恢复登录状态</h1><p>正在安全验证当前会话，请稍候。</p></main>
  <main v-else-if="authView === 'forbidden'" class="auth-state-page"><span class="auth-state-code">403</span><h1>无权访问此内容</h1><p>身份验证有效，但当前账号不具备所请求资源的权限。权限由服务端策略决定。</p><div><el-button @click="returnToWorkspace">返回工作台</el-button><el-button type="primary" @click="logout">退出登录</el-button></div></main>
  <main v-else-if="contextLoading || (selection && !context)" class="context-state" role="status">
    {{ contextLoading ? '正在加载工作区…' : '请在上方选择可用工作区，或返回来源应用重新登录。' }}
  </main>
  <ContextChat v-else-if="context" :key="selection" :workspace="context" v-model:thread="currentThread" @expired="contexts.expired" />
  <el-container v-else class="app-shell" :class="{ 'sidebar-collapsed': sidebarCollapsed }">
    <ChatSidebar :conversations="visible" v-model:filter="filter" :has-more="Boolean(next)" :failed="failed"
      :busy="busy" :failures="failures" :legacy="legacy" @change="directory.change" @retry-failed="directory.retryFailed"
      @more="directory.load(true)" @retry="directory.load(Boolean(next))" :selected-conversation-id="selectedConversation?.conversationId" :streaming-conversation-ids="streamingConversationIds" :search="search" :loading="workspaceLoading || loading" :status-text="statusText" :current-user="currentUser" @update:search="search = $event" @new="newConversation" @settings="openSettings('gateway')" @logout="logout" @refresh="loadWorkspace" :pending-tasks="pendingTasks" @tasks="showTasks" @files="openFiles()" @select="selectChat" @delete="deleteConversation" @toggle-collapse="toggleSidebar" @resize-start="startSidebarResize" />
    <el-main v-if="page === 'files'" class="task-panel">
      <FileCenter :picking="pickingFile" :target-id="selectedConversation?.conversationId" :target-name="selectedConversation?.title || '新对话'"
        @back="showChat" @locate="locateFile" @attach="attachReference" />
    </el-main>
    <el-main v-if="page === 'tasks'" class="task-panel">
      <TaskCenter :conversations="conversations" @back="showChat" @locate="locateTask" @pending="pendingTasks = $event" />
    </el-main>
    <el-main v-show="page === 'chat'" class="main-panel">
      <ChatHeader :no-available-model="noAvailableModel" :runtime-profiles="settings.runtimeSettings.selectableProfiles.value" :selected-runtime-id="selectedRuntimeId" @update:selected-runtime-id="selectedRuntimeId = $event" :status-text="statusText" :agents="agents" :selected-agent-id="selectedAgentId" :llm-profiles="modelChoices" :selected-llm-profile-id="selectedLlmProfileId" allow-auto :refreshing-agents="refreshingCatalog" :title="selectedConversation?.title || '新对话'" :theme-mode="themeMode" @update:selected-agent-id="selectedAgentId = $event" @update:selected-llm-profile-id="selectedLlmProfileId = $event" @agent-change="handleAgentChange" @refresh-agents="refreshCatalog" @settings="openSettings('gateway')" @toggle-theme="toggleTheme">
        <template v-if="sidebarCollapsed" #leading>
          <button class="panel-toggle open-sidebar" type="button" aria-label="展开侧栏" title="展开侧栏" @click="toggleSidebar"><WorkspaceIcon name="leftPanel" /></button>
        </template>
        <template v-if="sidebarCollapsed" #shortcuts>
          <el-dropdown-item @click="showTasks">任务中心{{ pendingTasks ? ' · ' + pendingTasks : '' }}</el-dropdown-item>
          <el-dropdown-item @click="openFiles()">文件中心</el-dropdown-item>
        </template>
        <template #trailing>
          <button class="panel-toggle open-details" :class="{ collapsed: contextCollapsed }" type="button"
            aria-label="展开会话详情" title="展开会话详情" @click="openDetails"><WorkspaceIcon name="rightPanel" /></button>
        </template>
      </ChatHeader>

      <div class="workspace-grid" :class="{ 'context-collapsed': contextCollapsed }">
        <section class="chat-card" :class="{ branched: selectedConversation?.branchSource }">
          <el-button v-if="selectedConversation?.branchSource" text :disabled="branchBusy" @click="returnToSource">
            {{ actionNames[selectedConversation.branchSource.operation] }} · 返回原消息 ↗
          </el-button>
          <ChatMessages :can-branch="available" @branch="begin" @quote="reply = $event" ref="chatMessagesRef" :messages="currentMessages" :turns="selectedConversation?.turns" :context-summaries="selectedConversation?.contextSummaries" :loading="loadingConversation" :current-user="currentUser" :streaming="selectedConversationStreaming" :can-retry="canRetry" :conversation-id="selectedConversation?.conversationId" :approvals="selectedConversation?.approvals" @suggest="message = $event" @download="downloadFile" @retry="retry" @approve="handleApprove" @deny="handleDeny" />
          <MessageComposer :missing-model="showModelWarning && noAvailableModel" :can-configure="currentUser?.canManageSettings"
            @dismiss-warning="showModelWarning = false" @configure-model="openSettings('llm')" :reply="reply" @cancel-reply="reply = undefined"
            @locate-reply="selectedConversation && chatMessagesRef?.locateMessage($event, selectedConversation.conversationId)"
            @choose-history="openFiles(true)" :model-value="message" :endpoint-url="endpoint" endpoint-label="Chat 服务端" :selected-agent-id="selectedAgentId" :loading="selectedConversationStreaming" :pending-files="pendingFiles" @update:model-value="message = $event" @files-change="handleFilesChange" @retry-file="retryPendingFile" @send="handleSend" @stop="stopStreaming" />
        </section>
        <aside class="context-panel" :class="{ inspecting: panelOpen }">
          <div class="context-panel-head">
            <nav class="inspector-tabs" aria-label="会话详情">
              <button v-for="(name, key) in panels" :key="key" type="button" :class="{ 'turn-tab': key === 'execution' }"
                :aria-pressed="panel === key" @click="panel = key"><WorkspaceIcon v-if="key === 'execution'" name="pulse" />{{ name }}</button>
            </nav>
            <button class="panel-toggle" type="button" aria-label="收起会话详情" title="收起会话详情" @click="panelOpen ? panelOpen = false : toggleContext()"><WorkspaceIcon name="rightPanel" /></button>
          </div>
          <section v-if="panel === 'execution'">
            <select v-if="turns.length > 1" v-model="inspectedId" aria-label="执行轮次" class="turn-picker">
              <option value="">最新一轮 · 第 {{ turns.length }} 轮</option>
              <option v-for="(turn, i) in turns.slice(0, -1)" :key="turn.id" :value="turn.id">第 {{ i + 1 }} 轮 · {{ turn.input?.slice(0, 36) }}</option>
            </select>
            <TurnDetail v-if="inspected" :key="inspected.id" :turn="inspected" :turns="turns" :messages="currentMessages" />
            <p v-else>暂无可回读的执行记录</p>
          </section>
          <section v-else-if="panel === 'files'">
            <span class="context-label">文件 · {{ conversationFiles.length }}</span>
            <p v-if="!conversationFiles.length">当前会话暂无附件</p>
            <button v-for="file in conversationFiles" :key="file.id" class="context-file" type="button"
              :title="file.fileName + ' · ' + file.id" @click="selectedConversation && chatMessagesRef?.locateMessage(file.messageId, selectedConversation.conversationId)">
              {{ file.fileName }} · {{ file.id.slice(-6) }}
            </button>
          </section>
          <template v-else-if="panel === 'context'">
            <ContextOverview
              :messages="currentMessages"
              :summaries="selectedConversation?.contextSummaries"
              :selected-model="modelChoices.find(item => item.id === selectedLlmProfileId)?.modelId"
            />
            <section>
              <div class="conversation-usage">
                <div class="token-usage-head"><span>Token 实报</span><span class="token-usage-status">
                  覆盖 {{ currentUsageSummary.responseCount - currentUsageSummary.unavailableCount }}/{{ currentUsageSummary.responseCount }} 轮
                </span></div>
                <template v-if="usage">
                  <div class="token-usage-total"><strong>{{ formatTokenCount(usage.totalTokens) }}</strong><small>已知合计</small></div>
                  <dl class="token-usage-grid">
                    <div><dt>输入</dt><dd>{{ formatTokenCount(usage.promptTokens) }}</dd></div>
                    <div><dt>输出</dt><dd>{{ formatTokenCount(usage.completionTokens) }}</dd></div>
                    <div><dt>缓存命中</dt><dd>{{ usage.cachedInputTokens != null ? formatTokenCount(usage.cachedInputTokens) : '—' }}</dd></div>
                    <div><dt>命中率</dt><dd>{{ formatCacheHitRate(usage.cachedInputTokens, usage.promptTokens) ?? '—' }}</dd></div>
                    <div><dt>思考</dt><dd>{{ usage.reasoningTokens != null ? formatTokenCount(usage.reasoningTokens) : '—' }}</dd></div>
                  </dl>
                </template>
                <small v-else>当前会话尚无实报消耗</small>
                <div v-if="currentUsageSummary.estimatedOutput" class="context-usage-row" title="仅估算未上报轮次的回复正文，不计入已知合计">
                  <span>未上报轮次 · 文本估算</span><strong>≈ {{ formatTokenCount(currentUsageSummary.estimatedOutput) }}</strong>
                </div>
              </div>
            </section>
          </template>
          <template v-else>
            <section><span class="context-label">路由</span><strong>{{ routeMode }}</strong><p>{{ selectedAgentId === AUTO_AGENT_ID ? '由意图识别 Agent 分析请求并选择目标。' : (selectedAgent?.description || selectedAgentId) }}</p><dl><div><dt>Agent</dt><dd>{{ selectedAgentId === AUTO_AGENT_ID ? '自动选择' : (selectedAgent?.name || selectedAgentId) }}</dd></div><div><dt>模型</dt><dd>{{ modelChoices.find(item => item.id === selectedLlmProfileId)?.modelId || 'Agent 配置的模型' }}</dd></div></dl></section>
            <section><span class="context-label">当前账号</span><dl><div><dt>用户名</dt><dd>{{ currentUser?.username || '未设置' }}</dd></div><div><dt>邮箱</dt><dd :title="currentUser?.email">{{ currentUser?.email || '未设置' }}</dd></div><div><dt>ID</dt><dd :title="currentUser?.userId">{{ currentUser?.userId || 'Guest' }}</dd></div><div><dt>租户</dt><dd>{{ currentUser?.tenantId || '—' }}</dd></div><div><dt>Chat 服务端</dt><dd :title="endpoint">{{ endpoint }}</dd></div></dl></section>
            <section><span class="context-label">当前会话</span><dl><div><dt>消息</dt><dd>{{ visibleMessageCount }}</dd></div><div><dt>状态</dt><dd>{{ conversationStatusText }}</dd></div><div><dt>ID</dt><dd class="conversation-id" :title="selectedConversation?.conversationId">{{ selectedConversation?.conversationId || '尚未创建' }}</dd></div></dl>
            </section>
            <section class="inspector-actions"><span class="context-label">操作</span><div class="inspector-action-grid"><el-button class="inspector-action" size="small" @click="openSettings('health')"><span class="inspector-action-mark" aria-hidden="true"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M3 12h4l2-5 4 10 2-5h6" /></svg></span><span>健康检查</span></el-button><el-button class="inspector-action" size="small" :disabled="!selectedConversation" :title="selectedConversation ? '查看本会话已保存的历史模型交互记录' : '发送首条消息创建会话后可用'" @click="showInteractionDebug = true"><span class="inspector-action-mark" aria-hidden="true"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M4 6h16M4 12h10M4 18h7" /></svg></span><span>会话记录</span></el-button></div></section>
          </template>
          <div class="context-resize" @pointerdown="startContextResize" />
        </aside>
      </div>
    </el-main>
  </el-container>

  <el-dialog class="branch-dialog" v-if="pending" :model-value="true" :title="actionNames[pending.source.operation]" width="min(520px, 94vw)"
    :show-close="!branchBusy" :close-on-click-modal="false" :close-on-press-escape="!branchBusy" @close="pending = undefined">
    <div class="branch-preview">
      <strong>{{ selectedConversation?.title || '原对话' }}</strong>
      <span>{{ pending.anchorText || '附件消息' }}</span>
    </div>
    <p v-if="pending.source.operation === 'branch'">保留截至所选消息的对话记录。原对话保持不变，不会重新调用模型或工具。</p>
    <template v-else>
      <p>新分支保留这次提问之前的对话，排除原回答。确认后发送一次提问，可能再次执行外部操作。</p>
      <el-input v-model="pending.text" type="textarea" :rows="5" aria-label="待发送内容"
        :readonly="pending.source.operation === 'regenerate' || branchBusy" />
    </template>
    <p v-if="pending.attachments.length">保留附件 · {{ pending.attachments.join('、') }}</p>
    <template #footer>
      <el-button :disabled="branchBusy" @click="pending = undefined">取消</el-button>
      <el-button type="primary" :loading="branchBusy" @click="confirm">{{ pending.source.operation === 'branch' ? '创建并打开' : '确认并发送' }}</el-button>
    </template>
  </el-dialog>

  <SettingsDialog v-if="showSettings && authView === 'workspace'" :context="settingsDialogContext" />
  <InteractionDebugDialog v-if="showInteractionDebug && authView === 'workspace'" v-model:open="showInteractionDebug" :conversation-id="selectedConversation?.conversationId ?? null" :conversation-title="selectedConversation?.title" />
</template>

<style scoped>
.context-state { padding: 20vh 20px; text-align: center; color: var(--text-muted); }
.context-bar + .app-shell :deep(.sidebar), .context-bar + .app-shell :deep(.main-panel) { height: 100%; }
.context-bar + .app-shell { height: calc(100dvh - 48px); }
.inspector-tabs { flex: 1; display: flex; gap: clamp(4px, 4cqi, 12px); white-space: nowrap; }
.context-panel { container-type: inline-size; }
@container (max-width: 212px) {
  .context-panel-head { padding-inline: 0; }
  .inspector-tabs { justify-content: space-between; gap: 3px; margin-right: 4px; }
  .inspector-tabs button[aria-pressed] { font-size: 12px; gap: 1px; padding-inline: 0; }
  .inspector-action-grid { grid-template-columns: 1fr; }
  .turn-tab svg { width: 12px; }
}
.inspector-tabs button { display: inline-flex; align-items: center; gap: 3px; cursor: pointer; padding: 7px 1px; color: var(--text-muted); font-size: 13px; background: none; border: 0; border-bottom: 2px solid transparent; }
.inspector-tabs button[aria-pressed=true] { color: var(--accent-hover); border-color: currentColor; }
.turn-picker, .turn-restore {
  width: 100%; padding: 7px; border: 1px solid var(--border); border-radius: 6px;
  background: var(--bg-sink); color: var(--text); cursor: pointer;
}
.turn-picker { margin-bottom: 16px; font-size: 13px; padding: 8px; border-radius: 8px; background: var(--bg); }
.open-details:not(.collapsed) { display: none }
.open-sidebar { margin-right: 10px }
@media (max-width: 860px) {
  .workspace-grid .context-panel.inspecting, .workspace-grid.context-collapsed .context-panel.inspecting {
    display: block; position: fixed; inset: 0 0 0 auto; width: min(360px, 92vw);
    background: var(--el-bg-color); z-index: 50; box-shadow: -10px 0 40px #0002;
  }
  .open-details:not(.collapsed) { display: inline-grid }
}
</style>

<style scoped>
.context-file {
  cursor: pointer; color: var(--text); background: none; display: block; font-size: 12px;
  text-align: left; padding: 6px 0; border: 0; overflow-wrap: anywhere;
}
.context-file:hover { color: var(--accent); }
.task-panel { height: 100vh; overflow: auto; padding: 0; background: var(--bg); }
</style>
