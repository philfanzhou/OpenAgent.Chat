<script setup lang="ts">
import type { AgentSummary } from './contracts/types'

defineProps<{ agents: AgentSummary[]; bindingsOnly?: boolean }>()
const ids = defineModel<string[] | null>()
</script>

<template>
  <el-form-item label="绑定 Agent" :required="bindingsOnly">
    <el-select v-model="ids" multiple filterable clearable :placeholder="bindingsOnly ? '请保留至少一个可管理的 Agent' : '通用 · 所有 Agent'">
      <el-option v-for="agent in agents" :key="agent.agentId" :label="agent.name || agent.agentId" :value="agent.agentId" />
    </el-select>
    <small v-if="bindingsOnly" class="form-help">只能调整你有权限管理的绑定。请至少保留一个可管理的 Agent，其他绑定会保留。</small>
    <small v-else class="form-help">留空时所有 Agent 可见、可调用。选择后仅对所选 Agent 开放，可多选。</small>
  </el-form-item>
</template>
