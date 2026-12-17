<script setup lang="ts">
import type { AgentSummary } from './contracts/types'

defineProps<{ agents: AgentSummary[] }>()
const ids = defineModel<string[] | null>()
</script>

<template>
  <el-form-item label="绑定 Agent">
    <el-select v-model="ids" multiple filterable clearable placeholder="通用 · 所有 Agent">
      <el-option v-for="agent in agents" :key="agent.agentId" :label="agent.name || agent.agentId" :value="agent.agentId" />
    </el-select>
    <small class="form-help">留空时所有 Agent 可见、可调用。选择后仅对所选 Agent 开放，可多选。</small>
  </el-form-item>
</template>
