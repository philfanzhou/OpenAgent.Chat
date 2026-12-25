<script setup lang="ts">
import { ref } from 'vue'
import ResourceCatalog from '../../shared/ResourceCatalog.vue'
import { describeResourceOwners } from '../../shared/agentOwnership'
import WorkspaceIcon from '../../shared/WorkspaceIcon.vue'
import McpTools from './McpTools.vue'
import { authMethods, transportTypes, type useMcpSettings } from './useMcpSettings'
const props = defineProps<{ context: ReturnType<typeof useMcpSettings> }>()
const { mcpServers, agents, loadMcpProfiles, newMcp, editMcp, removeMcp, testMcpRow, testingMcp } = props.context
const toolsServer = ref('')
</script>
<template>
  <ResourceCatalog kind="MCP" :items="mcpServers" :item-key="item => item.name" @refresh="loadMcpProfiles"
    summary="未绑定的服务所有 Agent 均可使用。绑定后仅该 Agent 可见、可调用。"
    placeholder="搜索名称、服务地址或协议版本" :search="item => [item.name, item.url, item.protocolVersion]"
    :filters="[
      { label: '传输方式', options: transportTypes, value: item => item.type },
      { label: '认证方式', options: authMethods, value: item => item.tokenHeader || 'None' },
    ]">
    <template #create><el-button type="primary" @click="newMcp()">＋ 添加 MCP</el-button></template>
    <template #columns><span>名称</span><span>服务地址</span><span>传输方式 / 协议</span><span>认证方式</span><span>绑定 Agent</span><span>操作</span></template>
    <template #default="{ item }">
      <div class="catalog-name"><i><WorkspaceIcon name="plug" /></i><strong :title="item.name">{{ item.name }}</strong></div>
      <span class="overview-description" :title="item.url">{{ item.url }}</span>
      <div class="catalog-source">{{ transportTypes[item.type] }}<small>{{ item.protocolVersion || '自动协商' }}</small></div>
      <span>{{ authMethods[item.tokenHeader || 'None'] }}</span>
      <span v-if="(item.agentIds?.length ?? 0) > 1" class="catalog-warning" :title="describeResourceOwners(item, agents)">多重绑定，待修正</span>
      <span v-else class="catalog-model" :title="describeResourceOwners(item, agents)">{{ describeResourceOwners(item, agents) }}</span>
      <div class="catalog-actions">
        <el-button link :disabled="!item.url.trim() || testingMcp || (item.agentIds?.length ?? 0) > 1" @click="testMcpRow(item)">测试</el-button>
        <el-button link :disabled="(item.agentIds?.length ?? 0) > 1" @click="toolsServer = item.name">工具</el-button>
        <el-button link @click="editMcp(item)">编辑</el-button>
        <button type="button" class="catalog-icon" aria-label="删除 MCP" title="删除 MCP" @click="removeMcp(item)"><WorkspaceIcon name="trash" /></button>
      </div>
    </template>
  </ResourceCatalog>
  <McpTools v-if="toolsServer" :key="toolsServer" :id="toolsServer" @close="toolsServer = ''" />
</template>
