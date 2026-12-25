<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { ElMessageBox } from 'element-plus'
import { argumentFields, argumentsFromFields, fieldsFromArguments } from './toolArguments'
import type { Tool, useToolCatalog } from './toolCatalog'

const props = defineProps<{ tool: Tool; context: ReturnType<typeof useToolCatalog> }>()
const { catalog, agentId, result, error, busy, action, test } = props.context
const fields = computed(() => argumentFields(props.tool.inputSchema))
const raw = ref(!fields.value.length)
const values = ref<Record<string, string>>(Object.create(null))
const json = ref('{}')
const feedback = ref<HTMLElement>()
const canTest = computed(() => props.tool.supported && props.tool.enabled && !!agentId.value)
const agent = computed(() => catalog.value?.agents.find(item => item.agentId === agentId.value))
const inputHints: Record<string, string> = {
  integer: '输入整数', number: '输入数字', string: '输入文本',
  array: '输入 JSON 数组', object: '输入 JSON 对象', null: 'null',
}

function clearFeedback() {
  error.value = ''
  result.value = undefined
}
watch([agentId, values, json], clearFeedback, { deep: true })
watch([result, error], () => feedback.value?.scrollIntoView({ block: 'nearest' }), { flush: 'post' })

function switchMode(toJson: boolean) {
  if (raw.value === toJson) return
  try {
    if (toJson) json.value = argumentsFromFields(fields.value, values.value)
    else values.value = fieldsFromArguments(fields.value, json.value)
    raw.value = toJson
    clearFeedback()
  } catch (e) {
    error.value = e instanceof Error ? e.message : '请检查调用参数。'
  }
}

async function invoke() {
  if (busy.value || !canTest.value) return
  clearFeedback()
  let args: string
  try { args = raw.value ? json.value : argumentsFromFields(fields.value, values.value) }
  catch (e) {
    error.value = e instanceof Error ? e.message : '请检查调用参数。'
    return
  }
  const identity = agent.value?.name ? agent.value.name + ' (' + agentId.value + ')' : agentId.value
  const prompt = '将以「' + identity + '」调用 ' + catalog.value?.serverId + ' / ' + props.tool.name + ' 一次。可能修改外部数据或产生费用，确认执行吗？'
  await test(props.tool, args, () => ElMessageBox.confirm(prompt, '确认测试调用', {
    type: 'warning', confirmButtonText: '确认调用', cancelButtonText: '取消',
  }).then(() => true, () => false))
}
</script>

<template>
  <div class="trial">
    <div v-if="!canTest" class="notice">
      <template v-if="!tool.supported">工具名称冲突或不符合命名要求，无法单独控制或试调用。</template>
      <template v-else-if="!tool.enabled">此工具已停用，启用后可以测试调用。</template>
      <template v-else>当前可用范围内没有可供你试调用的 Agent。</template>
    </div>
    <template v-else>
      <label class="identity">
        <strong>调用身份</strong>
        <el-select v-model="agentId" filterable :disabled="busy" aria-label="调用身份">
          <el-option v-for="item in catalog?.agents" :key="item.agentId" :value="item.agentId"
            :label="item.name && item.name !== item.agentId ? item.name + ' · ' + item.agentId : item.agentId" />
        </el-select>
      </label>
    </template>

    <div class="params-heading">
      <strong>调用参数</strong>
      <div v-if="canTest && fields.length" class="input-mode" role="group" aria-label="参数输入方式">
        <button type="button" :disabled="busy" :aria-pressed="!raw" @click="switchMode(false)">表单</button>
        <button type="button" :disabled="busy" :aria-pressed="raw" @click="switchMode(true)">JSON</button>
      </div>
    </div>
    <el-input v-if="raw && canTest" v-model="json" class="raw-json" aria-label="测试参数 JSON" type="textarea"
      :disabled="busy" :autosize="{ minRows: 5, maxRows: 12 }" spellcheck="false" />
    <div v-else-if="fields.length" class="field-table">
      <div v-for="field in fields" :key="field.name" class="field">
        <div><code>{{ field.name }}</code><small>{{ field.type }}<span v-if="field.required">必填</span></small></div>
        <template v-if="canTest">
          <el-select v-if="field.type === 'boolean'" v-model="values[field.name]" :aria-label="field.name" :disabled="busy" clearable placeholder="未设置">
            <el-option value="true" label="true" /><el-option value="false" label="false" />
          </el-select>
          <el-input v-else v-model="values[field.name]" :aria-label="field.name" :disabled="busy" autocomplete="off" spellcheck="false"
            :placeholder="inputHints[field.type] ?? '输入 JSON 值'" :type="['object', 'array', 'json'].includes(field.type) ? 'textarea' : 'text'"
            :autosize="{ minRows: 2, maxRows: 6 }" />
        </template>
      </div>
    </div>
    <p v-else>未声明参数</p>
    <details v-if="tool.inputSchema">
      <summary>查看参数定义</summary>
      <pre>{{ JSON.stringify(tool.inputSchema, null, 2) }}</pre>
    </details>
    <div v-if="canTest" class="run">
      <span>请勿填写凭据。调用前需确认。</span>
      <el-button type="primary" :loading="action === 'test'" :disabled="busy" @click="invoke">测试调用</el-button>
    </div>
    <div v-if="error" ref="feedback" role="alert">{{ error }}</div>
    <div v-else-if="result" ref="feedback" role="status" :class="{ failed: !result.success }">
      <strong>{{ result.success ? '调用成功' : '调用失败或超时' }}</strong> · {{ result.latencyMs }} ms
      <p>{{ result.success ? '返回 ' + result.blocks + ' 个内容块，正文已隐藏。' : '请先核实外部系统的执行结果。' }}</p>
    </div>
  </div>
</template>

<style scoped>
.trial { display: grid; gap: 14px; font-size: 13px; grid-template-columns: minmax(0, 1fr); overflow-wrap: anywhere; }
.identity, .params-heading, .run { display: flex; align-items: center; justify-content: space-between; gap: 12px; }
.identity > strong { flex: none; }
.identity .el-select { width: min(330px, 75%); }
.params-heading { margin-top: 6px; }
.input-mode { display: flex; padding: 3px; border-radius: 8px; background: var(--bg-sink); }
.input-mode button { padding: 4px 12px; line-height: 18px; font-size: 12px; border: none; border-radius: 6px; background: transparent; color: var(--text-muted); cursor: pointer; }
.input-mode button[aria-pressed=true] { background: var(--bg); color: var(--text); box-shadow: var(--shadow-sm); font-weight: 600; }
.field-table { border-radius: 10px; border: 1px solid var(--border); }
.field { display: grid; grid-template-columns: minmax(0, 2fr) minmax(0, 3fr); gap: 12px; align-items: center; padding: 12px 14px; }
.field + .field { border-top: 1px solid var(--border); }
.field code { font: 500 13px var(--font-mono); }
.field small { display: block; color: var(--text-muted); font-size: 12px; margin-top: 3px; }
.field small span { color: var(--warn); margin-left: 8px; }
details, .run span { color: var(--text-muted); font-size: 12px; line-height: 1.6; }
summary { cursor: pointer; width: fit-content; }
pre, .raw-json :deep(textarea) { font: 12px/1.65 var(--font-mono); background: var(--bg-subtle); }
pre { padding: 12px; border-radius: 8px; margin: 8px 0 0; color: var(--text); max-height: 220px; overflow: auto; white-space: pre-wrap; }
.run { border-top: 1px solid var(--border); padding-top: 16px; }
.notice, [role=status], [role=alert] { border-radius: 8px; font-size: 13px; line-height: 1.65; padding: 11px 14px; }
.notice { background: var(--bg-subtle); color: var(--text-muted); }
[role=status] { color: var(--accent-hover); background: var(--accent-soft); }
[role=alert], [role=status].failed { color: var(--danger); background: var(--danger-soft); }
p { margin: 0; }
@media (max-width: 520px) {
  .field { grid-template-columns: minmax(0, 1fr); gap: 7px; }
  .field small { display: inline; margin-left: 10px; }
}
</style>
