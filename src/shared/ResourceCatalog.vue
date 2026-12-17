<script setup lang="ts" generic="T extends AgentOwnershipFields & { name: string }">
import { computed, ref } from 'vue'
import type { AgentOwnershipFields, AgentSummary } from './contracts/types'
import { describeResourceOwners, matchesScope } from './agentOwnership'
import AgentBindingSelect from './AgentBindingSelect.vue'
import WorkspaceIcon from './WorkspaceIcon.vue'

const props = defineProps<{
  kind: 'MCP' | 'Skill'
  agents: AgentSummary[]
  items: T[]
  save: (item: T, ids: string[]) => Promise<unknown>
  itemKey: (item: T) => string
  detail: (item: T) => string
}>()
defineEmits<{ refresh: [] }>()
const query = ref('')
const scope = ref('all')
const target = computed(() => scope.value.startsWith('agent:') ? scope.value.slice(6) : undefined)
const rows = computed(() => {
  const q = query.value.trim().toLowerCase()
  return props.items.filter(item => matchesScope(item, scope.value)
    && [item.name, props.itemKey(item), props.detail(item), describeResourceOwners(item, props.agents)]
      .some(text => text.toLowerCase().includes(q)))
})
</script>
<template>
  <section class="settings-section catalog">
    <header>
      <div><h3>{{ kind }} 配置 <small>{{ items.length }}</small></h3>
        <p>未绑定时所有 Agent 均可用。绑定后，仅所选 Agent 可用。</p>
      </div>
      <div class="catalog-actions"><slot name="create" :agent-id="target" /></div>
    </header>
    <div class="catalog-filters">
      <el-input v-model="query" clearable :placeholder="'搜索 ' + kind + ' 或 Agent'" aria-label="搜索资源" />
      <el-select v-model="scope" filterable aria-label="筛选绑定范围">
        <el-option label="全部范围" value="all" />
        <el-option label="通用" value="generic" />
        <el-option label="已绑定" value="bound" />
        <el-option v-for="agent in agents" :key="agent.agentId" :value="'agent:' + agent.agentId" :label="'绑定 · ' + (agent.name || agent.agentId)" />
      </el-select>
      <button type="button" class="catalog-icon" title="刷新列表" aria-label="刷新列表" @click="$emit('refresh')"><WorkspaceIcon name="retry" /></button>
    </div>
    <div class="catalog-grid">
      <div class="catalog-row catalog-head"><span>名称与{{ kind === 'MCP' ? '地址' : '说明' }}</span><span>绑定 Agent</span><span>操作</span></div>
      <div v-for="item in rows" :key="itemKey(item)" class="catalog-row">
        <div class="catalog-name">
          <i :class="{ violet: kind === 'Skill' }"><WorkspaceIcon :name="kind === 'Skill' ? 'skill' : 'plug'" /></i>
          <div><strong>{{ item.name || itemKey(item) }}</strong><span :title="detail(item)">{{ detail(item) }}</span></div>
        </div>
        <AgentBindingSelect :resource="item" :agents="agents" :name="itemKey(item)" :save="ids => save(item, ids)" />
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
