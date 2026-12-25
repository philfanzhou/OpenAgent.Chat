<script setup lang="ts">
import { describeResourceOwners } from '../../shared/agentOwnership'
import ResourceCatalog from '../../shared/ResourceCatalog.vue'
import WorkspaceIcon from '../../shared/WorkspaceIcon.vue'
import type { useRagSettings } from './useRagSettings'

const props = defineProps<{ active: boolean; context: ReturnType<typeof useRagSettings> }>()
const { agents, allRagInstances, loadingRag, ragLoaded, newRag, editRagOf, testRagRowOf, deleteRagOf, loadRagInstances } = props.context
const types: Record<string, string> = { ragflow: 'RAGFlow', qdrant: 'Qdrant' }
</script>
<template>
  <ResourceCatalog kind="RAG" :loading="active && loadingRag" :items="active ? allRagInstances : []" :item-key="row => row.selectionKey" @refresh="loadRagInstances"
    summary="在明细中管理知识库连接、数据集和可用范围。"
    placeholder="搜索名称、实例 ID、地址或数据集" :search="({ instance }) => [instance.name, instance.id, instance.apiEndpoint, instance.collectionName]"
    :filters="[
      { label: '类型', options: types, value: row => row.instance.type.toLowerCase() },
      { label: '状态', options: { true: '已启用', false: '已停用' }, value: row => String(row.instance.enabled) },
    ]">
    <template #create><el-button type="primary" :disabled="!agents.length || !ragLoaded || loadingRag" @click="newRag">＋ 添加 RAG</el-button></template>
    <template #columns><span>名称与地址</span><span>实例 ID</span><span>类型与状态</span><span>数据集</span><span>可用范围</span><span>操作</span></template>
    <template #default="{ item: { agentId, instance, sourceVersion } }">
      <div class="catalog-name"><i><WorkspaceIcon name="data" /></i>
        <div><strong>{{ instance.name || instance.id }}</strong>
          <span :title="instance.apiEndpoint">{{ instance.apiEndpoint }}</span>
        </div>
      </div>
      <span class="catalog-model" :title="instance.id">{{ instance.id }}</span>
      <span>{{ types[instance.type.toLowerCase()] || instance.type }} · {{ instance.enabled ? '已启用' : '已停用' }}</span>
      <span class="catalog-model" :title="instance.collectionName">{{ instance.collectionName || '默认' }}</span>
      <span class="catalog-model" :title="describeResourceOwners(instance, agents)">{{ describeResourceOwners(instance, agents) }}</span>
      <span v-if="!agentId || sourceVersion === null" class="catalog-model">只读</span>
      <div v-else class="catalog-actions">
        <el-button link @click="testRagRowOf(agentId, instance.id)">测试</el-button>
        <el-button link @click="editRagOf(agentId, instance.id)">编辑</el-button>
        <el-button link @click="deleteRagOf(agentId, instance.id)">删除</el-button>
      </div>
    </template>
  </ResourceCatalog>
</template>
