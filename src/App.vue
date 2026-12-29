<script setup lang="ts">
import { computed, h, getCurrentInstance, defineAsyncComponent, onBeforeUnmount, onMounted, provide, ref, watch } from 'vue'
import { storeToRefs } from 'pinia'
import { useRouter } from 'vue-router'
import { useWorkspace } from './app/workspace'
import { ElMessage, ElConfigProvider } from 'element-plus'
import zhCn from 'element-plus/es/locale/lang/zh-cn'
import { SELECTED_CONVERSATION_KEY, browserStorage, tabStorage } from './shared/sessionStorageKeys'
import { useContexts } from './features/contexts/useContexts'
import ContextBar from './features/contexts/ContextBar.vue'
import { useWorkspaceCatalog } from './app/useWorkspaceCatalog'
import { api as conversationsApi } from './features/conversations/api'
import { chatFilePreview } from './features/chat/filePreview'
import ChatHeader from './components/ChatHeader.vue'
import ConversationInspector from './features/chat/ConversationInspector.vue'
import WorkspaceIcon from './shared/WorkspaceIcon.vue'
import type { ConversationRecordDto } from './shared/contracts/wire'
import { useMessageBranches } from './composables/useMessageBranches'
import { actionNames } from './features/conversations/branch'
import ChatMessages from './features/chat/ChatMessages.vue'
import ChatSidebar from './features/conversations/ChatSidebar.vue'
import MessageComposer from './features/chat/MessageComposer.vue'
import { useExecutionActions } from './app/useExecutionActions'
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
import { useConversationTimeline } from './features/chat/useConversationTimeline'
import { errorMessage } from './shared/errorMessage'
import { AUTO_AGENT_ID } from './shared/contracts/types'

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
const SettingsWorkspace = defineAsyncComponent(async () => {
  const [dialog] = await Promise.all([import('./app/SettingsWorkspace.vue'), prepareControls()])
  return dialog
})
const InteractionDebugDialog = defineAsyncComponent(async () => {
  const [dialog] = await Promise.all([import('./features/diagnostics/InteractionDebugDialog.vue'), prepareControls()])
  return dialog
})

const FileCenter = defineAsyncComponent(() => import('./features/files/FileCenter.vue'))
const pickingFile = ref(false)
const TaskCenter = defineAsyncComponent(() => import('./features/chat/TaskCenter.vue'))
const router = useRouter()
const workspace = useWorkspace()
const { agents, currentUser, selectedAgentId, selectedAgent, selectedLlmProfileId, selectedRuntimeId,
  taskRevision } = storeToRefs(workspace)
const ready = ref(false)
let workspaceVersion = 0
const workspaceLoading = ref(false)
const themeMode = ref<'light' | 'dark'>(browserStorage.getItem('openagent.ui.theme') === 'dark' ? 'dark' : 'light')
const conversationStreams = useConversationStreams()
const {
  sidebarCollapsed, toggleSidebar, closeSidebarOverlay, startSidebarResize,
  contextCollapsed, toggleContext, startContextResize,
} = usePanelLayout()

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
      tabStorage.setItem(SELECTED_CONVERSATION_KEY, resume.thread)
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
  navigate: async hash => {
    const path = hash.slice(1)
    await router.replace(path.startsWith('/') && !path.startsWith('//') ? path : '/workspace')
  },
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

const settings = useSettings({
  currentUser,
  onAgentFallback: () => catalog.applyFallbackModel(),
  refreshWorkspace: async (): Promise<void> => {
    catalog.reset()
    await catalog.refreshCatalog()
  },
  agents,
  selectedAgentId,
  selectedRuntimeId,
  notifyError,
})
const {
  showSettings,
  llmProfiles,
  refreshAgents,
  openSettings: activatePanel,
  resetSettings,
} = settings

const settingsContext = {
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
  onConversationRefreshed: conversation => { void chatStreaming.reconnect(conversation) },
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
  directory,
  replaceConversation,
  refreshConversations,
  restoreSelectedConversation,
  selectConversation,
  clearSelectedConversation,
  deleteConversation,
  resetConversations,
} = conversationState

const { page, switchingConversation, taskId, taskConversation, openPage, returnToChat, openSettings, showTask } = useWorkspacePage({
  user: currentUser, ready, showSettings, activeSettings: settings.activeSettings,
  openSettings: activatePanel, notify: notifyError,
  selection: () => selectedConversation.value?.conversationId,
  clear: () => {
    clearSelectedConversation()
    selectAutoAgent()
  },
  select: async (id, current) => {
    const cached = conversations.value.find(item => item.conversationId === id)
    const record = cached ?? await conversationsApi.getConversation(id)
    if (current()) await selectConversation(record, !cached)
  },
})
const pendingTasks = useTaskBadge(
  () => authView.value === 'workspace' && !selection.value && currentUser.value
    ? JSON.stringify([endpoint, currentUser.value.tenantId, currentUser.value.userId]) : undefined,
  () => page.value === 'tasks', taskRevision,
)

watch(page, value => { if (value !== 'files') pickingFile.value = false })
const showModelWarning = ref(false)
const catalog = useWorkspaceCatalog({
  agents, agentId: selectedAgentId, modelId: selectedLlmProfileId,
  hasConversation: () => !!selectedConversation.value,
  refreshAgents: () => refreshAgents(false),
  loadRuntimes: () => settings.runtimeSettings.load(currentUser.value?.canManageSettings === true),
  notifyError,
})
const { modelChoices, noAvailableModel, modelError, refreshCatalog, refreshingCatalog } = catalog
watch([selectedAgentId, selectedConversation, noAvailableModel], () => { showModelWarning.value = false })
const chatStreaming = useChatStreaming({
  invalidateTasks: workspace.invalidateTasks,
  onMissingModel: () => {
    if (modelError.value) notifyError(new Error(modelError.value))
    else showModelWarning.value = true
  },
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
  draftModel: catalog.independentModel,
  model: selectedLlmProfileId, runtime: selectedRuntimeId,
  models: modelChoices, runtimes: settings.runtimeSettings.selectableProfiles,
})
// Refresh selectable models through the authorized chat catalog after changes.
watch(llmProfiles, (next, previous) => {
  // 增删改更新原数组。加载和重置整张管理列表时无需重复读取聊天目录。
  if (next === previous && authView.value === 'workspace' && currentUser.value) void catalog.loadModels()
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
function openFiles(picking = false) {
  closeSidebarOverlay()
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

// Select while still on the source page. The route watcher then sees a fully
// loaded selection instead of starting a second request for a directory row.
async function openOrigin(request: number, record: ConversationRecordDto, messageId: string, fresh: boolean) {
  const source = router.currentRoute.value
  const { conversationId } = record
  await selectConversation(record, fresh)
  if (request !== locating || router.currentRoute.value !== source || selectedConversation.value?.conversationId !== conversationId) return
  if (await returnToChat(conversationId)) return
  if (request !== locating || selectedConversation.value?.conversationId !== conversationId) return
  const located = await chatMessagesRef.value?.locateMessage(messageId, conversationId)
  if (!located && request === locating && page.value === 'chat') ElMessage.info('原消息已不可见')
}

async function locateFile(item: CatalogItem) {
  if (!item.conversationId || !item.messageId) {
    ElMessage.info('该文件没有可定位的原消息')
    return
  }
  const request = ++locating
  try {
    const cached = conversations.value.find(c => c.conversationId === item.conversationId)
    const record = cached ?? await conversationsApi.getConversation(item.conversationId)
    if (request !== locating || page.value !== 'files') return
    await openOrigin(request, record, item.messageId, !cached)
  } catch (error) { notifyError(error) }
}


function showChat() {
  closeSidebarOverlay()
  locating++
  returnToChat()
}
function showTasks() {
  closeSidebarOverlay()
  locating++
  openPage('tasks')
}
async function selectChat(record: ConversationRecordDto) {
  closeSidebarOverlay()
  locating++
  const reselect = selectedConversation.value?.conversationId === record.conversationId
  await returnToChat(record.conversationId)
  if (reselect) await selectConversation(record)
}

async function locateTask(task: ChatTask) {
  const request = ++locating
  try {
    const active = conversations.value.find(record => record.conversationId === task.conversationId)
    const record = active && (active.connectionUnverified || conversationStreams.isStreaming(task.conversationId))
      ? active : await conversationsApi.getConversation(task.conversationId)
    if (page.value !== 'tasks' || locating !== request) return
    const input = taskOrigin(task, record)
    if (!input) return ElMessage.info('该轮次还没有可定位的原消息')
    await openOrigin(request, record, input.messageId, record !== active)
  } catch (error) {
    if (locating === request) notifyError(error)
  }
}

const { syncTask, decideApproval, deciding } = useExecutionActions(
  conversationState, conversationStreams, workspace.invalidateTasks, notifyError,
)

const panelOpen = ref(false)
function openDetails() {
  if (window.matchMedia('(max-width: 860px)').matches) panelOpen.value = true
  else if (contextCollapsed.value) toggleContext()
}
watch(() => selectedConversation.value?.conversationId, () => { panelOpen.value = false })

function handleSend(): void {
  if (switchingConversation.value || loadingConversation.value) return
  // 发送后强制回到底部并恢复自动跟随；流式期间用户上滑阅读不会被拉回。
  chatMessagesRef.value?.scrollToBottom(true)
  void send()
}

const disconnected = computed(() => selectedConversation.value?.status === 'Running'
  && !selectedConversationStreaming.value && !loadingConversation.value)

function resumeSelected() {
  if (disconnected.value && selectedConversation.value) void chatStreaming.reconnect(selectedConversation.value)
}

const { timeline, visibleMessageCount } = useConversationTimeline(
  currentMessages, () => selectedConversation.value?.contextSummaries, selectedConversationStreaming,
)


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
  browserStorage.setItem('openagent.ui.theme', themeMode.value)
}

function toggleTheme(): void {
  themeMode.value = themeMode.value === 'dark' ? 'light' : 'dark'
  applyTheme()
}

function selectAutoAgent() {
  selectedAgentId.value = AUTO_AGENT_ID
  catalog.applyFallbackModel()
}

function newConversation(): void {
  closeSidebarOverlay()
  locating++
  if (page.value === 'chat' && !switchingConversation.value && !selectedConversation.value) selectAutoAgent()
  else void returnToChat('')
}

function resetWorkspace(): void {
  contexts.clear()
  currentUser.value = null
  resetPersonal()
}

function resetPersonal(): void {
  ready.value = false
  pickingFile.value = false
  locating++
  workspace.resetSelection()
  workspaceVersion++
  workspaceLoading.value = false
  showSettings.value = false
  pending.value = undefined
  resetConversations()
  drafts.reset()
  catalog.reset()
  clearPendingFiles()
  showInteractionDebug.value = false
  clearImagePreviewCache()
  resetSettings()
}

async function loadWorkspace(): Promise<void> {
  const version = ++workspaceVersion
  workspaceLoading.value = true
  try {
    await Promise.all([refreshCatalog(), refreshConversations()])
    if (version !== workspaceVersion || ready.value) return
    if (!router.currentRoute.value.path.startsWith('/chat')) await restoreSelectedConversation()
    if (version === workspaceVersion) ready.value = true
  } catch (error) {
    if (version === workspaceVersion) notifyError(error)
  } finally {
    if (version === workspaceVersion) workspaceLoading.value = false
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
  window.addEventListener('online', resumeSelected)
  window.addEventListener('beforeunload', handlePageUnload)
  window.addEventListener('dragover', preventWindowFileNavigation)
  window.addEventListener('drop', preventWindowFileNavigation)
  await initializeAuthentication()
})

onBeforeUnmount(() => {
  disposeAuthentication()
  window.removeEventListener('online', resumeSelected)
  window.removeEventListener('beforeunload', handlePageUnload)
  window.removeEventListener('dragover', preventWindowFileNavigation)
  window.removeEventListener('drop', preventWindowFileNavigation)
  handlePageUnload()
})
</script>

<template>
  <el-config-provider :locale="zhCn">
  <ContextBar v-if="showContexts" :items="contexts.items.value" :selected="selection" :preferred="contexts.preferred.value"
    :busy="contextLoading" :offline="contexts.unavailable.value" @select="selectWorkspace" @refresh="contexts.refresh" @logout="logout" />
  <LoginPage v-if="authView === 'login'" :auth-session="authSession" :loading="authLoading" :error="authError" :reason="authReason" @basic-login="loginWithPassword" @oidc-login="loginWithOidc" @retry="detectAuthentication" />
  <main v-else-if="authView === 'restoring'" class="auth-state-page" aria-live="polite" aria-busy="true"><span class="auth-state-spinner" aria-hidden="true" /><h1>正在恢复登录状态</h1><p>正在安全验证当前会话，请稍候。</p></main>
  <main v-else-if="authView === 'forbidden'" class="auth-state-page"><span class="auth-state-code">403</span><h1>无权访问此内容</h1><p>身份验证有效，但当前账号不具备所请求资源的权限。权限由服务端策略决定。</p><div><el-button @click="returnToWorkspace">返回工作台</el-button><el-button type="primary" @click="logout">退出登录</el-button></div></main>
  <main v-else-if="contextLoading || (selection && !context)" class="context-state" role="status">
    {{ contextLoading ? '正在加载工作区…' : '请在上方选择可用工作区，或返回来源应用重新登录。' }}
  </main>
  <ContextChat v-else-if="context" :key="selection" :workspace="context" v-model:thread="currentThread" @expired="contexts.expired" />
  <el-container v-else v-show="!showSettings" class="app-shell" :class="{ 'sidebar-collapsed': sidebarCollapsed }">
    <ChatSidebar :conversations="visible" v-model:filter="filter" :has-more="Boolean(next)" :failed="failed"
      :busy="busy" :failures="failures" :legacy="legacy" @change="directory.change" @retry-failed="directory.retryFailed"
      @more="directory.load(true)" @retry="directory.load(Boolean(next))" :selected-conversation-id="selectedConversation?.conversationId" :streaming-conversation-ids="streamingConversationIds" :search="search" :loading="workspaceLoading || loading" :status-text="statusText" :current-user="currentUser" @update:search="search = $event" @new="newConversation" @settings="openSettings('gateway')" @logout="logout" @refresh="loadWorkspace" :pending-tasks="pendingTasks" @tasks="showTasks" @files="openFiles()" @select="selectChat" @delete="deleteConversation" @toggle-collapse="toggleSidebar" @resize-start="startSidebarResize" />
    <el-main v-if="page === 'files'" class="task-panel">
      <FileCenter :picking="pickingFile" :target-id="selectedConversation?.conversationId" :target-name="selectedConversation?.title || '新对话'"
        @back="showChat" @locate="locateFile" @attach="attachReference" />
    </el-main>
    <el-main v-if="page === 'tasks'" class="task-panel">
      <TaskCenter :target-conversation="taskConversation" :turn-id="taskId" :revision="taskRevision" @inspect="showTask" @changed="syncTask" :conversations="conversations" @back="showChat" @locate="locateTask" @pending="pendingTasks = $event" />
    </el-main>
    <el-main v-if="switchingConversation" role="status" class="context-state">正在载入会话…</el-main>
    <el-main v-show="page === 'chat' && !switchingConversation" class="main-panel">
      <ChatHeader :no-available-model="noAvailableModel" :runtime-profiles="settings.runtimeSettings.selectableProfiles.value" :selected-runtime-id="selectedRuntimeId" @update:selected-runtime-id="selectedRuntimeId = $event" :status-text="statusText" :agents="agents" :selected-agent-id="selectedAgentId" :llm-profiles="modelChoices" :selected-llm-profile-id="selectedLlmProfileId" allow-auto :refreshing-agents="refreshingCatalog" :title="selectedConversation?.title || '新对话'" :theme-mode="themeMode" @update:selected-agent-id="selectedAgentId = $event" @update:selected-llm-profile-id="catalog.selectModel" @agent-change="catalog.applyFallbackModel" @refresh-agents="refreshCatalog" @settings="openSettings('gateway')" @toggle-theme="toggleTheme">
        <template v-if="sidebarCollapsed" #leading>
          <button class="panel-toggle open-sidebar" type="button" aria-label="展开侧栏" title="展开侧栏" @click="toggleSidebar"><WorkspaceIcon name="leftPanel" /></button>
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
          <ChatMessages :can-branch="available" @branch="begin" @quote="reply = $event" ref="chatMessagesRef" :messages="currentMessages" :turns="selectedConversation?.turns" :timeline="timeline" :deciding="deciding" :loading="loadingConversation" :current-user="currentUser" :streaming="selectedConversationStreaming" :can-retry="canRetry" :conversation-id="selectedConversation?.conversationId" :approvals="selectedConversation?.approvals" @suggest="message = $event" @download="downloadFile" @retry="retry" @approve="decideApproval($event, 'approve')" @deny="decideApproval($event, 'deny')"  />
          <MessageComposer :disconnected="disconnected" :unverified="selectedConversation?.connectionUnverified" @resume="resumeSelected" :missing-model="showModelWarning && noAvailableModel" :can-configure="currentUser?.canManageSettings"
            @dismiss-warning="showModelWarning = false" @configure-model="openSettings('llm')" :reply="reply" @cancel-reply="reply = undefined"
            @locate-reply="selectedConversation && chatMessagesRef?.locateMessage($event, selectedConversation.conversationId)"
            @choose-history="openFiles(true)" :model-value="message" :endpoint-url="endpoint" endpoint-label="Chat 服务端" :selected-agent-id="selectedAgentId" :loading="selectedConversationStreaming || loadingConversation" :pending-files="pendingFiles" @update:model-value="message = $event" @files-change="handleFilesChange" @retry-file="retryPendingFile" @send="handleSend" @stop="stopStreaming" />
        </section>
        <ConversationInspector :selected-conversation="selectedConversation" :selected-agent="selectedAgent"
          :selected-agent-id="selectedAgentId" :model-id="modelChoices.find(item => item.id === selectedLlmProfileId)?.modelId"
          :visible-message-count="visibleMessageCount" :conversation-status-text="conversationStatusText" :panel-open="panelOpen"
          @close="panelOpen ? panelOpen = false : toggleContext()" @resize="startContextResize"
          @health="openSettings('health')" @debug="showInteractionDebug = true"
          @locate="selectedConversation && chatMessagesRef?.locateMessage($event, selectedConversation.conversationId)" />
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

  <SettingsWorkspace @back="showChat" v-if="showSettings && authView === 'workspace'" :context="settingsContext" />
  <InteractionDebugDialog v-if="showInteractionDebug && authView === 'workspace'" v-model:open="showInteractionDebug" :conversation-id="selectedConversation?.conversationId ?? null" :conversation-title="selectedConversation?.title" />
  </el-config-provider>
</template>

<style scoped>
.context-state { padding: 20vh 20px; text-align: center; color: var(--text-muted); }
.context-bar + .app-shell :deep(.sidebar), .context-bar + .app-shell :deep(.main-panel) { height: 100%; }
.context-bar + .app-shell { height: calc(100dvh - 48px); }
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
.task-panel { height: 100vh; overflow: auto; padding: 0; background: var(--bg); }
</style>
