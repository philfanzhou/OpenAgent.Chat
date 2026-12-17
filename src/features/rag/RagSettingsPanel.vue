<script setup lang="ts">
import { computed, ref } from 'vue'
import WorkspaceIcon from '../../shared/WorkspaceIcon.vue'
import type { useRagSettings } from './useRagSettings'

const props = defineProps<{ context: ReturnType<typeof useRagSettings> }>()
const { agents, allRagInstances, selectedAgentId, isRagEnabled, newRagFor, editRagOf, testRagRowOf, deleteRagOf, loadRagInstances } = props.context
const filter = ref('')
const query = ref('')
const rows = computed(() => allRagInstances.value.filter(({ agentId, instance }) =>
  (!filter.value || agentId === filter.value)
  && [instance.name, instance.id, instance.apiEndpoint].some(text => text?.toLowerCase().includes(query.value.trim().toLowerCase()))))
</script>
<template>
  <section class="settings-section catalog">
    <header>
      <div><h3>RAG 配置 <small>{{ allRagInstances.length }}</small></h3><p>知识库按 Agent 单独配置，选择目标 Agent 后添加数据源。</p></div>
      <el-dropdown trigger="click" @command="newRagFor">
        <el-button type="primary" :disabled="!agents.length">＋ 添加 RAG</el-button>
        <template #dropdown><el-dropdown-menu>
          <el-dropdown-item v-for="agent in agents" :key="agent.agentId" :command="agent.agentId">{{ agent.name || agent.agentId }}</el-dropdown-item>
        </el-dropdown-menu></template>
      </el-dropdown>
    </header>
    <div class="catalog-filters">
      <el-input v-model="query" placeholder="搜索名称或地址" clearable />
      <el-select v-model="filter" placeholder="全部 Agent" clearable filterable>
        <el-option v-for="agent in agents" :key="agent.agentId" :value="agent.agentId" :label="agent.name || agent.agentId" />
      </el-select>
      <button class="catalog-icon" aria-label="刷新列表" @click="loadRagInstances"><WorkspaceIcon name="retry" /></button>
    </div>
    <div class="catalog-grid">
      <div class="catalog-row catalog-head"><span>名称与状态</span><span>所属 Agent</span><span>操作</span></div>
      <div v-for="{ agentId, instance } in rows" :key="JSON.stringify([agentId, instance.id])" class="catalog-row">
        <div class="catalog-name"><i><WorkspaceIcon name="data" /></i>
          <div><strong>{{ instance.name || instance.id }}</strong>
            <span>{{ (agentId === selectedAgentId ? isRagEnabled(instance.id) : instance.enabled) ? '已启用' : '已停用' }} · {{ instance.type }} · {{ instance.apiEndpoint }}</span>
          </div>
        </div>
        <span class="catalog-model">{{ agents.find(a => a.agentId === agentId)?.name || agentId }}</span>
        <div class="catalog-actions">
          <el-button link @click="testRagRowOf(agentId, instance.id)">测试</el-button>
          <el-button link @click="editRagOf(agentId, instance.id)">编辑</el-button>
          <el-button link @click="deleteRagOf(agentId, instance.id)">删除</el-button>
        </div>
      </div>
      <div v-if="!rows.length" class="catalog-empty">{{ allRagInstances.length ? '没有匹配的数据源' : '尚未添加数据源' }}</div>
    </div>
  </section>
</template>
