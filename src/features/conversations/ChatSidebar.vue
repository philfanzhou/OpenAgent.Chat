<script setup lang="ts">
import { ElDropdown, ElDropdownItem, ElDropdownMenu, ElRadioButton, ElRadioGroup } from 'element-plus'
import { computed, ref, watch } from 'vue'
import type { ConversationChange } from './api'
import { groupConversationsByDay } from './conversationGroups'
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
const conversationGroups = computed(() => groupConversationsByDay(props.conversations))
watch(() => [props.search, props.filter], () => { checked.value = [] })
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
        <svg width="16" height="16" viewBox="0 0 16 16" fill="none" aria-hidden="true">
          <path d="M10 4L6 8l4 4" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/>
        </svg>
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
      <el-radio-group size="small" :model-value="filter" @update:model-value="emit('update:filter', String($event))">
        <el-radio-button value="active">对话</el-radio-button>
        <el-radio-button value="favorite">收藏</el-radio-button>
        <el-radio-button value="archived">归档</el-radio-button>
      </el-radio-group>
      <el-button text size="small" @click="selecting = !selecting; checked = []">{{ selecting ? '完成' : '批量' }}</el-button>
    </div>
    <div v-if="selecting" class="directory-bar">
      <span>已选 {{ checked.length }}</span>
      <el-button size="small" :disabled="!checked.length || busy" @click="emit('change', checked, { archived: filter !== 'archived' })">{{ filter === 'archived' ? '恢复' : '归档' }}</el-button>
      <el-button size="small" type="danger" plain :disabled="!checked.length || busy" @click="emit('change', checked, { delete: true })">删除</el-button>
    </div>
    <div v-if="failures.length" class="directory-warning" role="alert">未修改的会话：{{ failures.join('、') }}
      <el-button v-if="!legacy" text size="small" :disabled="busy" @click="emit('retry-failed')">重试失败项</el-button></div>
    <div class="conversation-heading"><div><span class="section-label">对话</span><strong>{{ props.conversations.length }}</strong></div><el-button text class="sidebar-refresh" :loading="props.loading" @click="emit('refresh')">同步</el-button></div>
    <el-scrollbar class="conversation-list" wrap-class="conversation-list-wrap">
      <div v-for="group in conversationGroups" :key="group.label" class="conversation-group">
        <div class="conversation-group-label">{{ group.label }}</div>
        <div v-for="item in group.items" :key="item.conversationId" class="conversation-item" :class="{ active: props.selectedConversationId === item.conversationId, streaming: props.streamingConversationIds.includes(item.conversationId) }" @click="emit('select', item)">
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
</style>
