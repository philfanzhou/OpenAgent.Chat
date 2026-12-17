<script setup lang="ts">
import AgentResourcePicker from '../../shared/AgentResourcePicker.vue'
import type { useMcpSettings } from './useMcpSettings'

const props = defineProps<{ context: ReturnType<typeof useMcpSettings> }>()
const { agents, currentAgentId, showMcpPicker, mcpPickerOptions, setMcpAgents } = props.context
</script>
<template>
  <AgentResourcePicker v-model="showMcpPicker" kind="MCP" :agents="agents" :agent-id="currentAgentId"
    :items="mcpPickerOptions" :item-key="item => item.name" :detail="item => item.url" :save="setMcpAgents" />
</template>
