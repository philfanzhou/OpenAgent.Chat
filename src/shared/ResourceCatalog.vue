<script setup lang="ts" generic="T">
import { computed, ref } from 'vue'
import WorkspaceIcon from './WorkspaceIcon.vue'
import CatalogGrid from './CatalogGrid.vue'

const props = defineProps<{
  kind: 'MCP' | 'Skill' | 'RAG'
  loading: boolean
  summary: string
  items: T[]
  itemKey: (item: T) => string
  placeholder: string
  search: (item: T) => (string | undefined | null)[]
  filters: { label: string; options: Record<string, string>; value: (item: T) => string }[]
}>()
defineEmits<{ refresh: [] }>()
const query = ref('')
const selected = ref<Record<string, string>>({})
const terms = computed(() => query.value.trim().toLowerCase().split(/\s+/).filter(Boolean))
const filtered = computed(() => terms.value.length > 0 || Object.values(selected.value).some(Boolean))
const rows = computed(() => props.items.filter(item => {
  if (!props.filters.every(f => !selected.value[f.label] || f.value(item) === selected.value[f.label])) return false
  if (!terms.value.length) return true
  const text = props.search(item).join(' ').toLowerCase()
  return terms.value.every(term => text.includes(term))
}))
function clear() {
  query.value = ''
  selected.value = {}
}
</script>
<template>
  <section class="settings-section catalog">
    <header>
      <div><h3>{{ kind }} 配置 <small v-if="!loading" aria-live="polite">{{ filtered ? rows.length + ' / ' : '' }}{{ items.length }}</small></h3>
        <p>{{ summary }}</p>
      </div>
      <div class="catalog-actions"><slot name="create" /></div>
    </header>
    <div class="catalog-filters">
      <el-input v-model="query" clearable :placeholder="placeholder" :aria-label="'搜索 ' + kind" />
      <el-select v-for="filter in filters" :key="filter.label" v-model="selected[filter.label]"
        :aria-label="kind + ' ' + filter.label" :placeholder="'全部' + filter.label" clearable>
        <el-option v-for="(label, value) in filter.options" :key="value" :value="value" :label="label" />
      </el-select>
      <el-button v-if="filtered" link @click="clear">清除筛选</el-button>
      <button type="button" class="catalog-icon" title="刷新列表" aria-label="刷新列表" :disabled="loading" @click="$emit('refresh')"><WorkspaceIcon name="retry" /></button>
    </div>
    <CatalogGrid :kind="kind" :loading="loading">
      <template #columns><slot name="columns" /></template>
      <div v-for="item in rows" :key="itemKey(item)" class="catalog-row">
        <slot :item="item" />
      </div>
      <div v-if="!rows.length" class="catalog-empty">
        <strong>{{ items.length ? '没有匹配的 ' + kind : '尚未添加 ' + kind }}</strong>
        <span v-if="items.length">可清除筛选，或尝试其他关键词。</span>
      </div>
    </CatalogGrid>
  </section>
</template>
