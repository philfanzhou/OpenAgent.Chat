<script setup lang="ts">
import { computed, ref } from 'vue'
import { GENERIC_GROUP_ID, UNASSIGNED_GROUP_ID, describeResourceOwners, groupResourcesByAgent } from '../../shared/agentOwnership'
import McpTools from './McpTools.vue'
import type { useMcpSettings } from './useMcpSettings'

const props = defineProps<{ context: ReturnType<typeof useMcpSettings> }>()
const { mcpServers, agents, loadMcpProfiles, newMcp, editMcp, removeMcp, testMcpRow, openMcpOwnership, testingMcp } = props.context
// 工具面板按 server 打开：展示工具、受影响的 Agent，并支持审批后试用。
const toolsServer = ref('')
const groups = computed(() => groupResourcesByAgent(mcpServers.value, agents.value, { includeEmpty: true }))

// 在某个 Agent 的分组里新建就归属它；在通用分组里新建就是通用 MCP。
function newInGroup(key: string): void {
  newMcp(key === GENERIC_GROUP_ID || key === UNASSIGNED_GROUP_ID ? [] : [key])
}
</script>

<template>
  <section class="settings-section"><div class="section-heading"><div><span class="eyebrow">MCP CATALOG</span><h3>MCP 配置</h3><p>MCP 按归属的 Agent 分组：通用的对所有 Agent 可用，指定 Agent 的只对它们可用，未归类的不生效。</p></div><div class="section-actions"><el-button @click="loadMcpProfiles">刷新</el-button></div></div>
    <div class="resource-groups">
      <article v-for="group in groups" :key="group.key" class="resource-group">
        <div class="resource-group-heading"><div><strong>{{ group.title }}</strong><small>{{ group.description }} · {{ group.items.length }} 项</small></div><el-button v-if="group.key !== UNASSIGNED_GROUP_ID" link type="primary" @click="newInGroup(group.key)">新增 MCP</el-button></div>
        <el-table :data="group.items" class="capability-table" empty-text="暂无 MCP"><el-table-column label="名称" min-width="160"><template #default="scope"><strong>{{ scope.row.name }}</strong></template></el-table-column><el-table-column label="类型" width="120"><template #default="scope"><el-tag size="small" round>{{ scope.row.type }}</el-tag></template></el-table-column><el-table-column label="地址" min-width="240" show-overflow-tooltip><template #default="scope">{{ scope.row.url || '未配置' }}</template></el-table-column><el-table-column label="归属" min-width="140" show-overflow-tooltip><template #default="scope">{{ describeResourceOwners(scope.row, agents) }}</template></el-table-column><el-table-column label="操作" width="340" fixed="right"><template #default="scope"><el-button link type="primary" @click="toolsServer = scope.row.name">工具</el-button><el-button link type="success" :disabled="!scope.row.url.trim() || testingMcp" @click="testMcpRow(scope.row)">测试连接</el-button><el-button link type="primary" @click="editMcp(scope.row)">编辑</el-button><el-button link type="primary" @click="openMcpOwnership(scope.row)">归属</el-button><el-button link type="danger" @click="removeMcp(scope.row)">删除</el-button></template></el-table-column></el-table>
      </article>
    </div>
    <McpTools v-if="toolsServer" :key="toolsServer" :id="toolsServer" @close="toolsServer = ''" />
  </section>
</template>
