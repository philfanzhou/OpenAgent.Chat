<script setup lang="ts">
import { computed } from 'vue'
import type { ReplySource } from '../../shared/presentation/reply'
const props = defineProps<{ source: ReplySource; removable?: boolean }>()
defineEmits<{ remove: []; locate: [] }>()
const time = computed(() => {
  const date = new Date(props.source.timestamp)
  return Number.isNaN(date.getTime()) ? '' : date.toLocaleString('zh-CN', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' })
})
const excerpt = computed(() => props.source.content.replace(/^(?:#+|[-*])\s+/gm, '').replace(/\*\*|__/g, '').replace(/\s+/g, ' ').trim())
</script>

<template>
  <div class="reply-card">
    <button class="source" type="button" aria-label="定位被引用的原消息" title="查看原消息" @click="$emit('locate')">
      <span class="by"><strong>{{ source.role === 'assistant' ? 'OpenAgent' : '我' }}</strong><time>{{ time }}</time></span>
      <span class="excerpt">{{ excerpt }}</span>
    </button>
    <button v-if="removable" type="button" class="remove" aria-label="取消引用" title="取消引用" @click="$emit('remove')">×</button>
  </div>
</template>

<style scoped>
.reply-card { display: flex; gap: 8px; align-items: flex-start; margin: 2px 0 9px; padding: 9px 12px;
  background: var(--bg); border: 1px solid var(--border); border-left: 3px solid var(--accent); border-radius: 8px; }
.composer-box .reply-card { background: var(--bg-subtle); }
button { cursor: pointer; color: inherit; border: 0; padding: 0; background: transparent; }
.source { text-align: left; min-width: 0; flex: 1; }
.by { display: flex; align-items: baseline; gap: 9px; font-size: 13px; }
time { color: var(--text-muted); font-size: 11px; }
.excerpt { display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden;
  margin-top: 4px; font-size: 13px; line-height: 1.5; color: var(--text-secondary); overflow-wrap: anywhere; }
.remove { border-radius: 6px; color: var(--text-muted); font-size: 20px; width: 24px; height: 24px; }
.remove:hover { background: var(--bg-hover); }
.source:hover strong { color: var(--accent-hover); }
</style>
