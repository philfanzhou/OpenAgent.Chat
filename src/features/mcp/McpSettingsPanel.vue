<script setup lang="ts">
import { ref } from 'vue'
import ResourceCatalog from '../../shared/ResourceCatalog.vue'
import WorkspaceIcon from '../../shared/WorkspaceIcon.vue'
import McpTools from './McpTools.vue'
import type { useMcpSettings } from './useMcpSettings'
const props = defineProps<{ context: ReturnType<typeof useMcpSettings> }>()
const { mcpServers, agents, loadMcpProfiles, newMcp, editMcp, removeMcp, testMcpRow, setMcpAgents, testingMcp } = props.context
const toolsServer = ref('')
</script>
<template>
  <ResourceCatalog kind="MCP" :items="mcpServers" :agents="agents" :item-key="item => item.name"
    :detail="item => [item.type, item.url].filter(Boolean).join(' · ')" @refresh="loadMcpProfiles" :save="setMcpAgents">
    <template #create="{ agentId }">
      <el-button type="primary" @click="newMcp(agentId ? [agentId] : [])">＋ 添加 MCP</el-button>
    </template>
    <template #default="{ item }">
      <el-button link @click="toolsServer = item.name">工具</el-button>
      <el-button link @click="editMcp(item)">编辑</el-button>
      <el-dropdown trigger="click">
        <button class="catalog-icon" aria-label="更多 MCP 操作"><WorkspaceIcon name="more" /></button>
        <template #dropdown><el-dropdown-menu>
          <el-dropdown-item :disabled="!item.url.trim() || testingMcp" @click="testMcpRow(item)">测试连接</el-dropdown-item>
          <el-dropdown-item divided @click="removeMcp(item)">删除</el-dropdown-item>
        </el-dropdown-menu></template>
      </el-dropdown>
    </template>
  </ResourceCatalog>
  <McpTools v-if="toolsServer" :key="toolsServer" :id="toolsServer" @close="toolsServer = ''" />
</template>
