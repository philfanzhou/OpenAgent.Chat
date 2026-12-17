<script setup lang="ts">
import { computed } from 'vue'
import type { useRagSettings } from './useRagSettings'

const props = defineProps<{ context: ReturnType<typeof useRagSettings> }>()
const { agents, allRagInstances, selectedAgentId, ragEnabledText, isRagEnabled, newRagFor, editRagOf, testRagRowOf, deleteRagOf } = props.context
// RAG 仍内嵌在各 Agent 的配置里，按 Agent 分组展示；每个可见 Agent 都占一组，便于就地新增。
const groups = computed(() => agents.value.map(agent => ({
  agentId: agent.agentId,
  title: agent.name || agent.agentId,
  items: allRagInstances.value.filter(item => item.agentId === agent.agentId).map(item => item.instance),
})))
</script>

<template>
  <section class="settings-section"><div class="section-heading"><div><span class="eyebrow">CAPABILITIES</span><h3>RAG 配置</h3><p>RAG 实例内嵌在各 Agent 的配置里，按 Agent 分组维护；目前不支持跨 Agent 共享的通用 RAG。</p></div></div>
    <div class="resource-groups">
      <article v-for="group in groups" :key="group.agentId" class="resource-group">
        <div class="resource-group-heading"><div><strong>{{ group.title }}</strong><small>{{ group.agentId === selectedAgentId ? `当前 Agent · ${ragEnabledText} · ` : '' }}{{ group.items.length }} 项</small></div><el-button link type="primary" @click="newRagFor(group.agentId)">新增 RAG</el-button></div>
        <el-table :data="group.items" class="capability-table" empty-text="还没有 RAG"><el-table-column label="名称" min-width="180"><template #default="scope"><strong>{{ scope.row.name || scope.row.id }}</strong><small class="table-subtext">{{ scope.row.id }}</small></template></el-table-column><el-table-column label="类型" width="130"><template #default="scope"><el-tag size="small" round>{{ scope.row.type }}</el-tag></template></el-table-column><el-table-column label="Endpoint" min-width="260" show-overflow-tooltip><template #default="scope">{{ scope.row.apiEndpoint || '未配置' }}</template></el-table-column><el-table-column label="状态" width="110"><template #default="scope"><span class="table-status" :class="{ muted: group.agentId === selectedAgentId ? !isRagEnabled(scope.row.id) : !scope.row.enabled }"><i />{{ group.agentId === selectedAgentId ? (isRagEnabled(scope.row.id) ? '已绑定' : '未绑定') : (scope.row.enabled ? '已启用' : '已停用') }}</span></template></el-table-column><el-table-column label="操作" width="190" fixed="right"><template #default="scope"><el-button link type="primary" @click="editRagOf(group.agentId, scope.row.id)">编辑</el-button><el-button link @click="testRagRowOf(group.agentId, scope.row.id)">测试</el-button><el-button link type="danger" @click="deleteRagOf(group.agentId, scope.row.id)">删除</el-button></template></el-table-column></el-table>
      </article>
    </div>
  </section>
</template>
