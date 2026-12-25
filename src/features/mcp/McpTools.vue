<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'
import { ElMessageBox } from 'element-plus'
import { useToolCatalog, type Tool } from './toolCatalog'

const props = defineProps<{ id: string; canEditDefinition: boolean }>()
defineEmits<{ close: [] }>()
const { catalog, busy, error, result, agentId, load, toggle, test, dispose } = useToolCatalog(props.id, () => props.canEditDefinition)
const selected = ref<Tool>()
const input = ref('{}')
const bindings = computed(() => catalog.value?.agents.map(a => a.name || a.agentId).join('、') || '暂无可用 Agent')
onMounted(load)
onBeforeUnmount(dispose)

function ask(text: string): Promise<boolean> {
  return ElMessageBox.confirm(text, '确认操作', { type: 'warning', confirmButtonText: '确认', cancelButtonText: '取消' })
    .then(() => true, () => false)
}
function edit(tool: Tool) {
  selected.value = tool
  result.value = undefined
  error.value = ''
  input.value = JSON.stringify(Object.fromEntries((tool.inputSchema?.required ?? []).map(key => [key, null])), null, 2)
}
async function refresh() {
  selected.value = undefined
  await load()
}
async function change(tool: Tool) {
  selected.value = undefined
  await toggle(tool, () => ask(`${tool.enabled ? '停用' : '启用'} ${props.id} / ${tool.name}？下一轮生效。影响范围为 ${bindings.value}。`))
}
function invoke() {
  const tool = selected.value
  if (tool) void test(tool, input.value, () => ask(`将以 ${agentId.value} 调用 ${props.id} / ${tool.name} 一次，可能修改外部数据或产生费用。确认执行？`))
}
</script>

<template>
  <el-dialog :model-value="true" append-to-body :title="id + ' · MCP 工具'" width="min(680px, 92vw)"
    :close-on-click-modal="false" @closed="$emit('close')">
    <div class="catalog">
      <el-button size="small" :disabled="busy" @click="refresh">刷新工具</el-button>
      <p v-if="error" role="alert">{{ error }}</p>
      <p v-if="busy && !catalog">正在发现工具…</p>
      <template v-if="catalog">
        <p>可用范围 · {{ bindings }}</p>
        <p v-if="!canEditDefinition">仅显示可管理的 Agent。启停工具需要可用范围内全部 Agent 的管理权限。</p>
        <p>下一轮生效 · OpenCode {{ catalog.piSupported ? '和 Pi（HTTP）' : '支持，Pi 不支持 SSE' }}</p>
        <p v-if="!catalog.tools.length">服务器未提供工具。</p>
        <article v-for="(tool, index) in catalog.tools" :key="tool.name + index">
          <header>
            <strong>{{ tool.name }}</strong>
            <span>{{ tool.supported ? (tool.enabled ? '已启用' : '已停用') : '不支持单独控制，名称冲突或超限' }}</span>
            <el-button v-if="canEditDefinition" size="small" :disabled="busy || !tool.supported" @click="change(tool)">{{ tool.enabled ? '停用' : '启用' }}</el-button>
            <el-button size="small" :disabled="busy" @click="edit(tool)">参数与测试</el-button>
          </header>
          <div v-if="selected === tool">
            <pre>{{ JSON.stringify(tool.inputSchema, null, 2) }}</pre>
            <p v-if="!agentId">请先在可用范围内选择测试 Agent。</p>
            <template v-else-if="tool.enabled && tool.supported">
              <label>调用身份
                <select v-model="agentId" :disabled="busy">
                  <option v-for="a in catalog.agents" :key="a.agentId" :value="a.agentId">{{ a.name || a.agentId }}</option>
                </select>
              </label>
              <label>测试参数（JSON，请勿填写凭据）
                <textarea v-model="input" rows="5" maxlength="16384" spellcheck="false" :disabled="busy" />
              </label>
              <el-button type="primary" :disabled="busy" @click="invoke">测试调用</el-button>
              <p v-if="result" role="status">{{ result.success ? '调用成功，返回 ' + result.blocks + ' 个内容块（正文已隐藏）' : '调用失败或超时，请核实外部结果' }} · {{ result.latencyMs }} ms</p>
            </template>
          </div>
        </article>
      </template>
    </div>
  </el-dialog>
</template>

<style scoped>
.catalog { max-height: 65vh; overflow: auto; overflow-wrap: anywhere; }
article { border-top: 1px solid var(--el-border-color); padding: 14px 0; }
header { display: flex; gap: 8px; flex-wrap: wrap; align-items: center; }
strong { flex: 1; }
pre, textarea, select { padding: 8px; border: 1px solid var(--el-border-color); background: var(--el-fill-color-light); color: inherit; border-radius: 6px; }
pre { max-height: 160px; overflow: auto; }
label, textarea { display: block; margin: 10px 0; }
textarea { width: 100%; box-sizing: border-box; }
[role=alert] { color: var(--el-color-danger); }
</style>
