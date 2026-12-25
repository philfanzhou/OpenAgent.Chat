<script setup lang="ts">
import { computed, ref } from 'vue'
import { describeResourceOwners } from '../../shared/agentOwnership'
import WorkspaceIcon from '../../shared/WorkspaceIcon.vue'
import type { useRagSettings } from './useRagSettings'

const props = defineProps<{ context: ReturnType<typeof useRagSettings> }>()
const { ragLoaded, ragLoading, agents, allRagInstances, newRag, editRagOf, testRagRowOf, deleteRagOf, loadRagInstances } = props.context
const filter = ref('')
const query = ref('')
const rows = computed(() => allRagInstances.value.filter(({ instance }) =>
  (!filter.value || !instance.agentIds?.length || instance.agentIds.includes(filter.value))
  && [instance.name, instance.id, instance.apiEndpoint].some(text => text?.toLowerCase().includes(query.value.trim().toLowerCase()))))
</script>
<template>
  <section class="settings-section catalog">
    <header>
      <div><h3>RAG 配置 <small>{{ allRagInstances.length }}</small></h3><p>未绑定时通用。可在明细中设置哪些 Agent 能看到并调用此资源。</p></div>
      <el-button type="primary" :disabled="!agents.length || !ragLoaded || ragLoading" @click="newRag">＋ 添加 RAG</el-button>
    </header>
    <div class="catalog-filters">
      <el-input v-model="query" placeholder="搜索名称或地址" clearable />
      <el-select v-model="filter" placeholder="全部 Agent" clearable filterable>
        <el-option v-for="agent in agents" :key="agent.agentId" :value="agent.agentId" :label="agent.name || agent.agentId" />
      </el-select>
      <button class="catalog-icon" aria-label="刷新列表" :disabled="ragLoading" @click="loadRagInstances"><WorkspaceIcon name="retry" /></button>
    </div>
    <div v-if="ragLoading" class="catalog-empty">正在加载数据源…</div>
    <el-alert v-else-if="!ragLoaded" type="warning" :closable="false" title="数据源列表加载失败，请刷新重试。" />
    <div v-else class="catalog-grid rag-overview">
      <div class="catalog-row catalog-head"><span>名称与地址</span><span>实例 ID</span><span>类型与状态</span><span>数据集</span><span>绑定 Agent</span><span>操作</span></div>
      <div v-for="{ agentId, instance } in rows" :key="JSON.stringify([agentId, instance.id])" class="catalog-row">
        <div class="catalog-name"><i><WorkspaceIcon name="data" /></i>
          <div><strong>{{ instance.name || instance.id }}</strong>
            <span :title="instance.apiEndpoint">{{ instance.apiEndpoint }}</span>
          </div>
        </div>
        <span class="catalog-model" :title="instance.id">{{ instance.id }}</span>
        <span>{{ instance.type }} · {{ instance.enabled ? '已启用' : '已停用' }}</span>
        <span class="catalog-model" :title="instance.collectionName">{{ instance.collectionName || '默认' }}</span>
        <span class="catalog-model" :title="describeResourceOwners(instance, agents)">{{ describeResourceOwners(instance, agents) }}</span>
        <span v-if="!agentId" class="catalog-model">只读</span>
        <div v-else class="catalog-actions">
          <el-button link @click="testRagRowOf(agentId, instance.id)">测试</el-button>
          <el-button link @click="editRagOf(agentId, instance.id)">编辑</el-button>
          <el-button link @click="deleteRagOf(agentId, instance.id)">删除</el-button>
        </div>
      </div>
      <div v-if="!agents.length && !rows.length" class="catalog-empty">请先创建或加载可管理的 Agent，再添加数据源。</div>
      <div v-else-if="!rows.length" class="catalog-empty">{{ allRagInstances.length ? '没有匹配的数据源' : '尚未添加数据源' }}</div>
    </div>
  </section>
</template>
