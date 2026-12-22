<script setup lang="ts">
import WorkspaceIcon from '../../shared/WorkspaceIcon.vue'
import type { ConversationTurnDto } from '../../shared/contracts/wire'
import { hasToolResult, isLive } from './turns'

defineProps<{ turn: ConversationTurnDto }>()
</script>

<template>
  <details class="receipts" :open="turn.state === 'interrupted' || turn.operations?.some(op => op.state !== 'completed')">
    <summary>工具结果 <span class="count">{{ turn.operations?.length }}</span><WorkspaceIcon name="down" /></summary>
    <ul>
      <li v-for="operation in turn.operations" :key="operation.id">
        <div class="receipt">
          <code>{{ operation.name }}</code>
          <span v-if="operation.state === 'completed'" class="success">已完成</span>
          <span v-else-if="operation.state === 'error'" class="error">工具返回错误</span>
          <span v-else-if="operation.state === 'pending' && isLive(turn)">等待返回结果</span>
          <span v-else class="unknown">结果待确认</span>
        </div>
        <pre v-if="hasToolResult(operation.state) && operation.result">{{ operation.result }}</pre>
      </li>
    </ul>
  </details>
</template>

<style scoped>
.receipts { background: var(--bg); border: 1px solid var(--border); border-radius: var(--r-md); }
summary, li { padding: 10px 12px; }
summary { font-weight: 600; }
ul { padding: 0; margin: 0; list-style: none; }
li { border-top: 1px solid var(--border); }
.receipt { display: flex; align-items: baseline; gap: 4px 10px; flex-wrap: wrap; }
code { font: 500 12px/1.6 var(--font-mono); }
.receipt span { margin-left: auto; font-size: 12px; color: var(--text-muted); }
.receipt .success { color: var(--ok-text); }
.receipt .error { color: var(--danger); }
.receipt .unknown { color: var(--warn-text); font-weight: 550; }
pre {
  margin: 5px 0 0; padding: 6px 8px; background: var(--bg-subtle); border-radius: var(--r-xs);
  max-height: 12rem; overflow: auto; white-space: pre-wrap; overflow-wrap: anywhere;
  color: var(--text-secondary); font: 12px/1.6 var(--font-mono);
}
</style>
