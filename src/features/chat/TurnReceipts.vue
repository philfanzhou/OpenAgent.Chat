<script setup lang="ts">
import type { ConversationTurnDto } from '../../shared/contracts/wire'

defineProps<{ turns: ConversationTurnDto[] }>()
const states = { running: '进行中', completed: '已完成', interrupted: '已中断', failed: '失败', cancelled: '已取消' }
</script>

<template>
  <section class="receipts" aria-label="轮次执行记录">
    <h4>执行回执</h4>
    <details v-for="turn in turns" :key="turn.id" :open="turn.state === 'interrupted' || undefined">
      <summary>
        <strong>{{ states[turn.state] }}</strong>
        <time :datetime="turn.startedAt">{{ new Date(turn.startedAt).toLocaleString() }}</time>
        <span>{{ turn.input }}</span>
      </summary>
      <ul v-if="turn.operations.length">
        <li v-for="operation in turn.operations" :key="operation.id">
          <b>{{ operation.name }}</b> ·
          <template v-if="operation.state === 'pending'">
            {{ turn.state === 'running' ? '等待回执' : '结果待确认。请先到外部系统核对该操作。' }}
          </template>
          <template v-else>
            {{ operation.state === 'error' ? '工具返回错误' : '已完成' }}
            <pre v-if="operation.result">{{ operation.result }}</pre>
          </template>
        </li>
      </ul>
    </details>
  </section>
</template>

<style scoped>
.receipts { margin: 1rem auto; max-width: 52rem; }
details { padding: .5rem 0; border-top: 1px solid var(--border); }
summary { cursor: pointer; overflow-wrap: anywhere; }
time { margin: 0 .5rem; font-size: .85em; }
pre { max-height: 20rem; overflow: auto; white-space: pre-wrap; overflow-wrap: anywhere; }
</style>
