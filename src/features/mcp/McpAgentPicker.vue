<script setup lang="ts">
import type { useMcpSettings } from './useMcpSettings'

const props = defineProps<{ context: ReturnType<typeof useMcpSettings> }>()
const { mcpPickerOptions: pickerOptions, currentAgentId, showMcpPicker, loadingMcpPicker, addMcpToAgent } = props.context
</script>

<template>
  <el-dialog v-model="showMcpPicker" class="editor-dialog" modal-class="editor-overlay" title="添加 MCP" width="min(760px, calc(100vw - 32px))" append-to-body destroy-on-close>
    <p class="form-help">把 MCP 共享给「{{ currentAgentId }}」。通用的 MCP 会转为该 Agent 专属；归属其他 Agent 的 MCP 会同时归属两个 Agent。</p>
    <el-table v-loading="loadingMcpPicker" :data="pickerOptions" max-height="440" empty-text="没有可添加的 MCP"><el-table-column label="名称" min-width="170"><template #default="scope"><strong>{{ scope.row.name }}</strong></template></el-table-column><el-table-column label="类型" width="120"><template #default="scope"><el-tag size="small" round>{{ scope.row.type }}</el-tag></template></el-table-column><el-table-column label="地址" min-width="260" show-overflow-tooltip><template #default="scope">{{ scope.row.url }}</template></el-table-column><el-table-column label="操作" width="90"><template #default="scope"><el-button link type="primary" @click="addMcpToAgent(scope.row)">添加</el-button></template></el-table-column></el-table>
    <template #footer><el-button @click="showMcpPicker = false">完成</el-button></template>
  </el-dialog>
</template>
