<script setup lang="ts">
import { computed, ref } from 'vue'
import { keyOf, type Workspace } from './useContexts'
const props = defineProps<{ items: Workspace[], selected: string, preferred: string, offline: boolean, busy: boolean }>()
defineEmits<{ select: [string], refresh: [], logout: [] }>()
const query = ref('')
const groups = computed(() => {
  const map = new Map<string, Workspace[]>()
  for (const item of props.items) {
    const name = item.source.displayName
    if (props.selected !== keyOf(item) && !(name + item.displayName).toLowerCase().includes(query.value.trim().toLowerCase())) continue
    if (!map.has(name)) map.set(name, [])
    map.get(name)!.push(item)
  }
  return Array.from(map)
})
</script>

<template>
  <nav class="context-bar" aria-label="工作区切换">
    <input v-if="items.length > 10" v-model="query" type="search" placeholder="筛选工作区" aria-label="筛选工作区" />
    <select aria-label="当前工作区" :value="selected" :disabled="busy" @change="$emit('select', ($event.target as HTMLSelectElement).value)">
      <option v-if="selected === 'choose'" disabled value="choose">请选择工作区</option>
      <option value="">个人工作区</option>
      <optgroup v-for="[name, group] in groups" :key="name" :label="name">
        <option v-for="item in group" :key="keyOf(item)" :value="keyOf(item)">{{ name }} · {{ item.displayName }}</option>
      </optgroup>
    </select>
    <button v-if="preferred && preferred !== selected && !offline" :disabled="busy" @click="$emit('select', preferred)">跟随最新选择</button>
    <button v-if="offline || selected === 'choose'" @click="$emit('refresh')">{{ offline ? '连接异常，重试' : '刷新' }}</button>
    <button class="exit" @click="$emit('logout')">退出</button>
  </nav>
</template>

<style scoped>
.context-bar { height: 48px; display: flex; align-items: center; gap: 8px; padding: 0 12px; background: var(--bg-subtle); border-bottom: 1px solid var(--border); }
select, input, button { min-width: 0; padding: 6px 8px; font: inherit; font-size: 13px; color: var(--text); border-radius: 8px; background: var(--bg); border: 1px solid var(--border); }
input { max-width: 22vw; }
button { cursor: pointer; color: var(--accent-hover); flex-shrink: 0; }
.exit { margin-left: auto; color: var(--text-secondary); }
</style>
