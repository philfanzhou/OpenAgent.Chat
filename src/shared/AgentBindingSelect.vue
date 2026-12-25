<script setup lang="ts">
import type { AgentSummary } from './contracts/types'

defineProps<{ agents: AgentSummary[]; bindingsOnly?: boolean }>()
const ids = defineModel<string[] | null>()
</script>

<template>
  <el-form-item label="可用范围" :required="bindingsOnly">
    <el-select v-model="ids" aria-label="可用范围" multiple filterable clearable :placeholder="bindingsOnly ? '请保留至少一个可管理的 Agent' : '全部 Agent'">
      <el-option v-for="agent in agents" :key="agent.agentId" :label="agent.name || agent.agentId" :value="agent.agentId" />
    </el-select>
    <small v-if="bindingsOnly" class="form-help">请至少保留一个可管理的 Agent，其他 Agent 的可用范围会保留。</small>
    <small v-else class="form-help">留空时全部 Agent 均可选用。可多选，选择后仅名单内的 Agent 可选用。</small>
  </el-form-item>
</template>
