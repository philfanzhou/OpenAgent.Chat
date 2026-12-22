<script setup lang="ts">
import type { ConversationTurnDto } from '../../shared/contracts/wire'
import { hasToolResult, isLive } from './turns'

defineProps<{ turns: ConversationTurnDto[] }>()
</script>

<template>
  <div class="receipts">
    <details v-for="turn in turns" :key="turn.id" :open="turn.state === 'interrupted' || undefined">
      <summary>工具结果 · {{ turn.operations?.length }}</summary>
      <ul v-if="turn.operations?.length">
        <li v-for="operation in turn.operations" :key="operation.id">
          <b>{{ operation.name }}</b> ·
          <template v-if="hasToolResult(operation.state)">
            {{ operation.state === 'error' ? '工具返回错误' : '已完成' }}
            <pre v-if="operation.result">{{ operation.result }}</pre>
          </template>
          <template v-else-if="operation.state === 'pending' && isLive(turn)">等待返回结果</template>
          <template v-else>结果待确认。请先到外部系统核对该操作。</template>
        </li>
      </ul>
    </details>
  </div>
</template>

<style scoped>
.receipts { min-width: 0; color: var(--text-muted); }
ul { padding: 0; list-style: none; }
li { margin-top: 8px; }

summary { cursor: pointer; overflow-wrap: anywhere; color: var(--text); font-weight: 550; background: var(--bg); padding: 8px 10px; border-radius: 8px; border: 1px solid var(--border); }

pre { max-height: 20rem; overflow: auto; white-space: pre-wrap; overflow-wrap: anywhere; }
</style>
