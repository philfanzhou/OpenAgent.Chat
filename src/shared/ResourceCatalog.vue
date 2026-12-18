<script setup lang="ts" generic="T extends AgentOwnershipFields & { name: string }">
import { computed, ref } from 'vue'
import type { AgentOwnershipFields, AgentSummary } from './contracts/types'
import { describeResourceOwners, matchesScope } from './agentOwnership'
import WorkspaceIcon from './WorkspaceIcon.vue'

const props = defineProps<{
  kind: 'MCP' | 'Skill'
  agents: AgentSummary[]
  items: T[]
  itemKey: (item: T) => string
  detail: (item: T) => string
  metadata: (item: T) => string[]
  sourceFile?: (item: T) => string
}>()
defineEmits<{ refresh: [] }>()
const query = ref('')
const scope = ref('all')
const target = computed(() => scope.value.startsWith('agent:') ? scope.value.slice(6) : undefined)
const rows = computed(() => {
  const q = query.value.trim().toLowerCase()
  return props.items.filter(item => matchesScope(item, scope.value)
    && [item.name, ...props.metadata(item), props.itemKey(item), props.detail(item), props.sourceFile?.(item) ?? '', describeResourceOwners(item, props.agents)]
      .some(text => text.toLowerCase().includes(q)))
})
</script>
<template>
  <section class="settings-section catalog" :class="{ 'skill-catalog': kind === 'Skill' }">
    <header>
      <div><h3>{{ kind }} 配置 <small>{{ items.length }}</small></h3>
        <p>未绑定时通用。可在明细中设置哪些 Agent 能看到并调用此资源。</p>
      </div>
      <div class="catalog-actions"><slot name="create" :agent-id="target" /></div>
    </header>
    <div class="catalog-filters">
      <el-input v-model="query" clearable :placeholder="kind === 'Skill' ? '搜索名称、ID、说明、来源文件或 Agent' : '搜索 MCP 名称、URL 或 Agent'" aria-label="搜索资源" />
      <el-select v-model="scope" filterable aria-label="筛选绑定范围">
        <el-option label="全部范围" value="all" />
        <el-option label="通用" value="generic" />
        <el-option label="已绑定" value="bound" />
        <el-option v-for="agent in agents" :key="agent.agentId" :value="'agent:' + agent.agentId" :label="'绑定 · ' + (agent.name || agent.agentId)" />
      </el-select>
      <button type="button" class="catalog-icon" title="刷新列表" aria-label="刷新列表" @click="$emit('refresh')"><WorkspaceIcon name="retry" /></button>
    </div>
    <div class="catalog-grid resource-overview">
      <div class="catalog-row catalog-head"><span>{{ kind === 'MCP' ? '名称' : '名称 / 标识' }}</span><span>{{ kind === 'MCP' ? 'URL' : '用途说明' }}</span><span>{{ kind === 'Skill' ? '格式' : '传输类型' }}</span><span>{{ kind === 'Skill' ? '来源' : '协议版本' }}</span><span v-if="sourceFile">文件与内容</span><span>绑定 Agent</span><span>操作</span></div>
      <div v-for="item in rows" :key="itemKey(item)" class="catalog-row">
        <div class="catalog-name">
          <i :class="{ violet: kind === 'Skill' }"><WorkspaceIcon :name="kind === 'Skill' ? 'skill' : 'plug'" /></i>
          <div>
            <strong :title="item.name">{{ item.name || itemKey(item) }}</strong>
            <span v-if="kind === 'Skill'" :title="itemKey(item)">ID · {{ itemKey(item) }}</span>
          </div>
        </div>
        <span class="overview-description" :title="detail(item)">{{ detail(item) || '暂无说明' }}</span>
        <span v-for="(value, index) in metadata(item)" :key="index" class="catalog-model" :title="value">{{ value }}</span>
        <div v-if="sourceFile" class="catalog-source">
          <span class="catalog-model" :title="sourceFile(item)">{{ sourceFile(item) || '未记录文件名' }}</span>
          <small><slot name="content" :item="item" /></small>
        </div>
        <span class="catalog-model" :title="describeResourceOwners(item, agents)">{{ describeResourceOwners(item, agents) }}</span>
        <div class="catalog-actions"><slot :item="item" /></div>
      </div>
      <div v-if="!rows.length" class="catalog-empty">
        <WorkspaceIcon :name="kind === 'Skill' ? 'skill' : 'plug'" />
        <strong>{{ items.length ? '没有匹配的资源' : '尚未添加 ' + kind }}</strong>
        <button v-if="items.length" type="button" @click="query = ''; scope = 'all'">清除筛选</button>
        <span v-else>{{ kind === 'MCP' ? '添加服务器，为 Agent 接入外部工具。' : '上传 ZIP、Markdown 文件或直接编写技能。' }}</span>
      </div>
    </div>
  </section>
</template>
