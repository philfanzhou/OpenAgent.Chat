<script setup lang="ts">
import { computed } from 'vue'

const props = defineProps<{ toolName: string; previewJson: string }>()
const mailFields = new Map([
  ['to', '收件人'], ['cc', '抄送'], ['subject', '主题'], ['body', '正文'], ['isBodyHtml', '正文格式'],
])

function displayValue(key: string, value: unknown) {
  if (props.toolName === 'send_email') {
    if (key === 'isBodyHtml' && typeof value === 'boolean') return value ? 'HTML' : '纯文本'
    if ((key === 'to' || key === 'cc') && Array.isArray(value) && value.every(v => typeof v === 'string')) {
      return value.join('，') || '无'
    }
  }
  return typeof value === 'string' && value.trim() ? value : JSON.stringify(value, null, 2)
}

// Only the server-provided preview belongs here. Never render HTML from a tool.
const fields = computed(() => {
  const raw = props.previewJson?.trim()
  if (!raw) return []
  let data: unknown
  try { data = JSON.parse(raw) } catch { return [{ label: '预览', value: raw }] }
  if (!data || typeof data !== 'object' || Array.isArray(data)) return [{ label: '预览', value: raw }]
  const entries = Object.entries(data)
  if (props.toolName === 'send_email') {
    const keys = [...mailFields.keys()]
    const rank = (key: string) => mailFields.has(key) ? keys.indexOf(key) : keys.length
    entries.sort(([a], [b]) => rank(a) - rank(b))
  }
  return entries.map(([key, value]) => ({
    label: props.toolName === 'send_email' ? mailFields.get(key) ?? key : key,
    value: displayValue(key, value),
  }))
})
</script>

<template>
  <dl v-if="fields.length" class="approval-fields" aria-label="调用参数">
    <template v-for="(field, index) in fields" :key="index">
      <dt>{{ field.label }}</dt>
      <dd dir="auto">{{ field.value }}</dd>
    </template>
  </dl>
  <p v-else class="empty-preview">没有可预览的参数</p>
</template>

<style scoped>
.approval-fields, .empty-preview {
  margin: 0; font-size: 13px; line-height: 1.6; color: var(--text-muted);
}
.approval-fields {
  display: grid; grid-template-columns: fit-content(30%) minmax(0, 1fr);
  gap: 6px 16px; overflow: auto; max-height: min(36vh, 320px); overflow-wrap: anywhere;
}
dt { align-self: start; }
dd { margin: 0; white-space: pre-wrap; color: var(--text); }
</style>
