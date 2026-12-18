<script setup lang="ts">
import WorkspaceIcon from '../../shared/WorkspaceIcon.vue'
import { ElDropdown, ElDropdownItem, ElDropdownMenu } from 'element-plus'
import { computed, ref, watch } from 'vue'
import type { ConversationChange } from './api'
import { groupConversationsByDay } from './conversationGroups'
import type { ConversationGroupLabel } from './conversationGroups'
import type { ConversationRecord, CurrentUserContext } from '../../shared/contracts/types'

const props = defineProps<{
  conversations: ConversationRecord[]
  selectedConversationId?: string
  streamingConversationIds: string[]
  search: string
  pendingTasks?: number
  filter: string
  hasMore: boolean
  failed: boolean
  busy: boolean
  legacy: boolean
  failures: string[]
  loading?: boolean
  statusText: string
  currentUser: CurrentUserContext | null
}>()

const emit = defineEmits<{
  'update:search': [value: string]
  new: []
  tasks: []
  files: []
  more: []
  retry: []
  'retry-failed': []
  'update:filter': [filter: string]
  change: [ids: string[], patch: ConversationChange]
  settings: []
  logout: []
  refresh: []
  select: [conversation: ConversationRecord]
  delete: [conversation: ConversationRecord]
  'toggle-collapse': []
  'resize-start': [event: PointerEvent]
}>()

const selecting = ref(false)
const checked = ref<string[]>([])
const selectable = computed(() => props.conversations.map(c => c.conversationId)
  .filter(id => !props.streamingConversationIds.includes(id)).slice(0, 100))
function selectRow(item: ConversationRecord) {
  if (!selecting.value) return emit('select', item)
  const id = item.conversationId
  if (props.busy || props.streamingConversationIds.includes(id)) return
  if (checked.value.includes(id)) checked.value = checked.value.filter(value => value !== id)
  else if (checked.value.length < 100) checked.value.push(id)
}
const conversationGroups = computed(() => groupConversationsByDay(props.conversations))

// —— 分组折叠：收起后只保留标题行；状态按分组标签记在 localStorage，刷新后保持。——
const GROUP_COLLAPSE_KEY = 'openagent.sidebar.collapsedGroups'
function readCollapsedGroups(): Set<string> {
  try {
    const raw = globalThis.localStorage?.getItem(GROUP_COLLAPSE_KEY)
    const parsed: unknown = raw ? JSON.parse(raw) : []
    return new Set(Array.isArray(parsed) ? parsed.filter((value): value is string => typeof value === 'string') : [])
  } catch {
    return new Set()
  }
}
const collapsedGroups = ref<Set<string>>(readCollapsedGroups())
function isGroupCollapsed(label: ConversationGroupLabel): boolean {
  return collapsedGroups.value.has(label)
}
function toggleGroup(label: ConversationGroupLabel): void {
  const next = new Set(collapsedGroups.value)
  if (next.has(label)) next.delete(label)
  else next.add(label)
  collapsedGroups.value = next
  try {
    globalThis.localStorage?.setItem(GROUP_COLLAPSE_KEY, JSON.stringify([...next]))
  } catch {
    // 隐私模式等场景下写入失败不影响使用，仅本次会话内生效。
  }
}
watch(() => [props.search, props.filter], () => { checked.value = [] })
watch(() => props.streamingConversationIds, ids => { checked.value = checked.value.filter(id => !ids.includes(id)) })
watch(() => props.failures, () => { checked.value = [] })
watch(() => props.conversations, items => {
  const visible = new Set(items.map(item => item.conversationId))
  checked.value = checked.value.filter(id => visible.has(id))
})
watch(() => props.legacy, () => { selecting.value = false; checked.value = [] })

function update(item: ConversationRecord, patch: ConversationChange) {
  emit('change', [item.conversationId], patch)
}

const displayUserName = computed(() => {
  const username = props.currentUser?.username?.trim()
  return username || props.currentUser?.userId || 'Guest'
})

function formatTime(value: string): string {
  const date = new Date(value)
  return Number.isNaN(date.getTime())
    ? '未知时间'
    : new Intl.DateTimeFormat('zh-CN', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' }).format(date)
}
</script>

<template>
  <el-aside width="300px" class="sidebar">
    <div class="brand">
      <span class="brand-mark">
        <svg width="18" height="18" viewBox="0 0 32 32" fill="none" aria-hidden="true">
          <circle cx="10" cy="11" r="2.5" stroke="currentColor" stroke-width="2"/>
          <circle cx="22" cy="11" r="2.5" stroke="currentColor" stroke-width="2"/>
          <circle cx="16" cy="22" r="2.5" stroke="currentColor" stroke-width="2"/>
          <path d="M10 11L16 22M22 11L16 22M10 11L22 11" stroke="currentColor" stroke-width="1.2" stroke-linecap="round" opacity="0.45"/>
        </svg>
      </span>
      <div><strong>OpenAgent</strong><small>Agent workspace</small></div>
    </div>
    <div class="sidebar-toolbar">
      <button class="new-chat-btn" type="button" @click="emit('new')">
        <svg width="16" height="16" viewBox="0 0 16 16" fill="none" aria-hidden="true">
          <path d="M8 3v10M3 8h10" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/>
        </svg>
        <span>新对话</span>
      </button>
      <button class="sidebar-collapse-btn" type="button" aria-label="收起侧栏" title="收起侧栏" @click="emit('toggle-collapse')">
        <WorkspaceIcon name="leftPanel" />
      </button>
    </div>
    <button class="task-entry" type="button" @click="emit('tasks')">
      <svg width="16" height="16" viewBox="0 0 16 16" fill="none" aria-hidden="true">
        <path d="M6 4h8M6 8h8M6 12h8M1 4l1 1 2-2M1 8l1 1 2-2M1 12l1 1 2-2" stroke="currentColor" stroke-linecap="round" />
      </svg>
      任务中心 <small v-if="pendingTasks">{{ pendingTasks }} 待审批</small>
    </button>
    <button class="task-entry" type="button" @click="emit('files')">
      <svg width="17" height="17" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.5" aria-hidden="true">
        <path d="M2 5a1 1 0 0 1 1-1h5l2 2h7a1 1 0 0 1 1 1v8a1 1 0 0 1-1 1H3a1 1 0 0 1-1-1Z"/>
      </svg>
      文件中心
    </button>
    <el-input :model-value="props.search" clearable placeholder="搜索对话" class="search-input" @update:model-value="emit('update:search', $event)" />
    <div v-if="!legacy" class="directory-bar">
      <nav aria-label="对话筛选">
        <button v-for="(label, key) in { active: '对话', favorite: '收藏', archived: '归档' }"
          :key="key" type="button" :aria-pressed="filter === key" @click="emit('update:filter', key)">
          <WorkspaceIcon :name="key === 'active' ? 'chat' : key === 'favorite' ? 'star' : 'archive'" />{{ label }}
        </button>
      </nav>
      <button type="button" class="toggle-select" :aria-pressed="selecting" :disabled="busy"
        @click="selecting = !selecting; checked = []"><WorkspaceIcon name="select" />{{ selecting ? '完成' : '批量' }}</button>
    </div>
    <section v-if="selecting" class="selection">
      <div><strong>已选 {{ checked.length }} 项</strong>
        <button :disabled="busy" @click="checked = checked.length ? [] : [...selectable]">
          {{ checked.length ? '清空选择' : conversations.length > 100 ? '选择前 100 项' : '全选当前列表' }}
        </button>
      </div>
      <div>
        <button :disabled="!checked.length || busy" @click="emit('change', checked, { favorite: filter !== 'favorite' })">
          <WorkspaceIcon name="star" />{{ filter === 'favorite' ? '取消收藏' : '收藏' }}
        </button>
        <button :disabled="!checked.length || busy" @click="emit('change', checked, { archived: filter !== 'archived' })">
          <WorkspaceIcon name="archive" />{{ filter === 'archived' ? '恢复' : '归档' }}
        </button>
        <button class="danger" :disabled="!checked.length || busy" @click="emit('change', checked, { delete: true })">
          <WorkspaceIcon name="trash" />删除
        </button>
      </div>
    </section>
    <div v-if="failures.length" class="directory-warning" role="alert">未修改的会话：{{ failures.join('、') }}
      <el-button v-if="!legacy" text size="small" :disabled="busy" @click="emit('retry-failed')">重试失败项</el-button></div>
    <div v-if="!selecting" class="conversation-heading"><div><span class="section-label">对话</span><strong>{{ props.conversations.length }}</strong></div><el-button text class="sidebar-refresh" :loading="props.loading" @click="emit('refresh')">同步</el-button></div>
    <el-scrollbar class="conversation-list" wrap-class="conversation-list-wrap">
      <div v-for="group in conversationGroups" :key="group.label" class="conversation-group">
        <button type="button" class="conversation-group-label" :class="{ collapsed: isGroupCollapsed(group.label) }" :aria-expanded="!isGroupCollapsed(group.label)" :title="isGroupCollapsed(group.label) ? '展开' : '收起'" :data-group-label="group.label" @click="toggleGroup(group.label)">
          <span class="conversation-group-caret" aria-hidden="true">▾</span>
          <span class="conversation-group-title">{{ group.label }}</span>
          <small>{{ group.items.length }}</small>
        </button>
        <div v-for="item in group.items" v-show="!isGroupCollapsed(group.label)" :key="item.conversationId" class="conversation-item" :class="{ active: !selecting && props.selectedConversationId === item.conversationId, chosen: selecting && checked.includes(item.conversationId), streaming: props.streamingConversationIds.includes(item.conversationId) }" @click="selectRow(item)">
          <input v-if="selecting" v-model="checked" type="checkbox" :aria-label="'选择 ' + item.title" :value="item.conversationId"
            :disabled="busy || streamingConversationIds.includes(item.conversationId) || (checked.length >= 100 && !checked.includes(item.conversationId))" @click.stop>
          <div v-else class="conversation-icon">{{ (item.title || '新').slice(0, 1) }}</div>
          <div class="conversation-content"><div class="conversation-title"><span v-if="item.favorite" aria-label="已收藏">★ </span>{{ item.title || '未命名会话' }}</div><div class="conversation-meta"><span v-if="props.streamingConversationIds.includes(item.conversationId)" class="conversation-streaming"><i />生成中</span><span v-else>{{ item.agentId || '自动路由' }}</span><time>{{ formatTime(item.updatedAt || item.lastMessageAt) }}</time></div></div>
          <el-dropdown v-if="!selecting" trigger="click" placement="bottom-end" @click.stop>
            <el-button text class="conversation-more" aria-label="会话操作" :disabled="busy || streamingConversationIds.includes(item.conversationId)" @click.stop>…</el-button>
            <template #dropdown>
              <el-dropdown-menu>
                <template v-if="!legacy">
                  <el-dropdown-item @click="update(item, { title: item.title ?? '' })">重命名</el-dropdown-item>
                  <el-dropdown-item @click="update(item, { pinned: !item.pinned })">{{ item.pinned ? '取消置顶' : '置顶' }}</el-dropdown-item>
                  <el-dropdown-item @click="update(item, { favorite: !item.favorite })">{{ item.favorite ? '取消收藏' : '收藏' }}</el-dropdown-item>
                  <el-dropdown-item @click="update(item, { archived: !item.archived })">{{ item.archived ? '恢复' : '归档' }}</el-dropdown-item>
                </template>
                <el-dropdown-item :divided="!legacy" @click="legacy ? emit('delete', item) : update(item, { delete: true })">删除会话</el-dropdown-item>
              </el-dropdown-menu>
            </template>
          </el-dropdown>
        </div>
      </div>
      <div v-if="failed" class="empty-conversations">加载失败<el-button text @click="emit('retry')">重试</el-button></div>
      <div v-else-if="loading" class="empty-conversations">正在加载…</div>
      <div v-else-if="!props.conversations.length" class="empty-conversations">
        <strong>{{ search.trim() || filter !== 'active' ? '没有匹配的会话' : '还没有对话' }}</strong>
      </div>
      <el-button v-else-if="hasMore" text @click="emit('more')">加载更多</el-button>
    </el-scrollbar>
    <footer class="sidebar-footer">
      <button class="identity-button" type="button" @click="emit('settings')">
        <span class="identity-avatar">{{ displayUserName.slice(0, 1).toUpperCase() }}</span>
        <span class="identity-info"><strong>{{ displayUserName }}</strong><small>{{ props.currentUser?.tenantId || '未设置租户' }}</small></span>
        <i class="status-dot" :class="{ connected: props.statusText === '已连接' }" />
      </button>
      <button class="sidebar-logout" type="button" aria-label="退出登录" title="退出登录" @click="emit('logout')">
        <svg width="15" height="15" viewBox="0 0 16 16" fill="none" aria-hidden="true">
          <path d="M9.5 3.5H4v9h5.5" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"/>
          <path d="M7.5 8h6M11 5.5L13.5 8 11 10.5" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"/>
        </svg>
      </button>
    </footer>
    <div class="sidebar-resize" @pointerdown="emit('resize-start', $event)" />
  </el-aside>
</template>

<style scoped>
.task-entry { display: flex; align-items: center; gap: 8px; padding: 8px 12px; margin-bottom: 8px; color: var(--text);
  background: transparent; border: 0; border-radius: 8px; cursor: pointer; font-size: 14px }
.task-entry:hover { background: var(--bg-hover) }
.task-entry small { margin-left: auto; color: var(--accent) }
.directory-bar { display: flex; align-items: center; justify-content: space-between; flex-wrap: wrap; gap: 4px; padding: 4px 12px; font-size: 12px; }
.directory-warning { color: var(--el-color-danger); font-size: 12px; overflow-wrap: anywhere; max-height: 80px; overflow: auto; padding: 6px 12px; }
.conversation-more { position: static; }
nav, .selection > div { display: flex; align-items: center; gap: 3px; }
.directory-bar { margin: 6px 0; }
.directory-bar button, .selection button { display: inline-flex; align-items: center; gap: 4px; padding: 7px 6px;
  border-radius: 7px; border: 0; font: inherit; background: transparent; color: var(--text-muted); cursor: pointer; }
.directory-bar button:hover, .selection button:hover { background: var(--bg-hover); color: var(--text); }
.directory-bar button[aria-pressed=true], .conversation-item.chosen { color: var(--accent-hover); background: var(--accent-soft); }
.directory-bar .toggle-select { margin-left: auto; }
.selection { margin: 0 12px 6px; padding: 6px 10px; border: 1px solid var(--accent-border); background: var(--bg); border-radius: 12px; font-size: 12px; }
.selection > div { justify-content: space-between; }
.selection > div + div { border-top: 1px solid var(--border); padding-top: 4px; }
.selection strong { color: var(--accent-hover); }
.selection .danger { color: var(--el-color-danger); }
.selection button:disabled { opacity: .45; cursor: default; }
.conversation-item input { width: 16px; height: 16px; accent-color: var(--accent); cursor: pointer; }
</style>
