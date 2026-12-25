<script setup lang="ts">
import { useEditorGuard } from '../../shared/useEditorGuard'
import { computed } from 'vue'
import { authMethods, transportTypes, type useMcpSettings } from './useMcpSettings'
import { MCP_NAME_MAX_LENGTH, mcpLegacyNameIssue, mcpNameIssue } from './mcpServerName'

const props = defineProps<{ context: ReturnType<typeof useMcpSettings> }>()
const { mcpServers, agents, showMcpEditor, mcpEditorAgentId, mcpDraft, selectedMcpIndex, saveMcp, testMcp, testingMcp, mcpTestResult, mcpTestTarget, clearMcpTest } = props.context

const originalOwners = computed(() => mcpServers.value[selectedMcpIndex.value]?.agentIds ?? [])
const conflict = computed(() => (mcpDraft.value.agentIds?.length ?? 0) > 1)
const owner = computed({
  get: () => conflict.value ? undefined : mcpDraft.value.agentIds?.[0] || '',
  set: value => { mcpDraft.value.agentIds = value ? [value] : [] },
})
function changeAuth(value: keyof typeof authMethods) {
  if ((mcpDraft.value.tokenHeader || 'None') === value) return
  mcpDraft.value.tokenHeader = value
  mcpDraft.value.token = undefined
}

const reuseToken = computed(() => {
  const saved = mcpServers.value[selectedMcpIndex.value]
  return saved?.tokenHeader && saved.tokenHeader === mcpDraft.value.tokenHeader && saved.url === mcpDraft.value.url.trim()
})
const mcpNameError = computed(() => {
  const name = mcpDraft.value.name.trim()
  if (!name) return ''
  return (selectedMcpIndex.value >= 0 ? mcpLegacyNameIssue(name) : mcpNameIssue(name)) ?? ''
})
const guard = useEditorGuard(showMcpEditor, () => mcpDraft.value)
</script>

<template>
  <el-dialog :before-close="guard.beforeClose" v-model="showMcpEditor" class="editor-dialog mcp-edit" @closed="mcpDraft.token = undefined" modal-class="editor-overlay" :title="selectedMcpIndex < 0 ? '添加 MCP' : '编辑 MCP'" width="min(650px, calc(100vw - 32px))" append-to-body destroy-on-close>
    <el-form label-position="top">
      <el-form-item required label="名称" :error="mcpNameError || undefined"><el-input v-model="mcpDraft.name" :disabled="selectedMcpIndex >= 0" placeholder="例如 local-tools" /><small class="form-help">用作工具名前缀，最多 {{ MCP_NAME_MAX_LENGTH }} 个字符，保存后不可修改。</small></el-form-item>
      <div class="mcp-pair">
      <el-form-item required label="传输类型"><el-select v-model="mcpDraft.type"><el-option v-for="(label, value) in transportTypes" :key="value" :label="label" :value="value" /></el-select></el-form-item>
      <el-form-item label="MCP 协议版本"><el-select v-model="mcpDraft.protocolVersion" clearable filterable allow-create placeholder="自动协商（推荐）"><el-option label="2026-07-28" value="2026-07-28" /><el-option label="2025-11-25" value="2025-11-25" /><el-option label="2025-06-18" value="2025-06-18" /><el-option label="2025-03-26" value="2025-03-26" /><el-option label="2024-11-05" value="2024-11-05" /></el-select><small class="form-help">仅用于连接测试，留空自动协商。</small></el-form-item>
      </div>
      <el-form-item required label="URL"><el-input v-model="mcpDraft.url" placeholder="https://mcp.example.com/mcp" /></el-form-item>
      <el-form-item label="认证方式">
        <div class="mcp-auth" role="group" aria-label="认证方式">
          <button v-for="(label, value) in authMethods" :key="value" type="button"
            :aria-pressed="(mcpDraft.tokenHeader || 'None') === value" @click="changeAuth(value)">{{ label }}</button>
        </div>
        <small v-if="mcpServers[selectedMcpIndex]?.tokenHeader && mcpDraft.tokenHeader === 'None'" class="form-help">保存后将移除已配置的 Token。</small>
      </el-form-item>
      <el-form-item v-if="mcpDraft.tokenHeader && mcpDraft.tokenHeader !== 'None'" label="Token" :required="!reuseToken">
        <el-input v-model="mcpDraft.token" type="password" show-password autocomplete="new-password" :placeholder="reuseToken ? '已保存，留空保留原 Token' : '请输入服务提供的 Token'" />
        <small class="form-help">{{ mcpDraft.tokenHeader === 'Authorization' ? '自动添加 Bearer 前缀。' : '通过 X-API-Key 请求头发送。' }}保存后不回显。</small>
      </el-form-item>
      <el-form-item label="绑定 Agent">
        <el-select v-model="owner" :disabled="!!mcpEditorAgentId" :empty-values="[null, undefined]" filterable placeholder="请选择一个 Agent 或恢复通用">
          <el-option value="" label="通用 · 所有 Agent" />
          <el-option v-for="agent in agents" :key="agent.agentId" :label="agent.name || agent.agentId" :value="agent.agentId"
            :disabled="!!originalOwners.length && !originalOwners.includes(agent.agentId)" />
        </el-select>
        <small v-if="mcpEditorAgentId" class="form-help">保存后仅当前 Agent 可用。</small>
        <small v-else-if="conflict" class="form-help catalog-warning">历史记录绑定了多个 Agent，修正前暂停使用。请选一个原有 Agent 或恢复通用。</small>
        <small v-else class="form-help">绑定后仅该 Agent 可用。改绑前需先恢复通用并保存。</small>
      </el-form-item>
    </el-form>
    <template #footer>
      <div class="mcp-editor-actions">
        <el-button @click="guard.close() && clearMcpTest()">取消</el-button>
        <el-button type="success" :loading="testingMcp" :disabled="!mcpDraft.url.trim() || testingMcp || originalOwners.length > 1" @click="testMcp(mcpDraft)">测试连接</el-button>
        <el-button type="primary" :loading="props.context.savingMcp.value" :disabled="!mcpDraft.name.trim() || !mcpDraft.url.trim() || Boolean(mcpNameError) || conflict" @click="saveMcp">保存 MCP 配置</el-button>
      </div>
    </template>
  </el-dialog>

  <el-dialog :model-value="Boolean(mcpTestTarget)" class="editor-dialog mcp-diagnostic" modal-class="editor-overlay" title="MCP 连接诊断" width="min(650px, calc(100vw - 32px))" append-to-body destroy-on-close @close="clearMcpTest">
    <p v-if="mcpTestTarget" class="mcp-test-target">
      <strong>{{ mcpTestTarget.name || '未命名' }}</strong>
      <span>{{ mcpTestTarget.url }}</span>
    </p>
    <el-skeleton v-if="testingMcp" :rows="4" animated aria-label="正在连接 MCP 并读取工具目录" />
    <template v-else-if="mcpTestResult">
      <el-result :icon="mcpTestResult.success ? 'success' : 'error'" :title="mcpTestResult.success ? '连接成功' : (mcpTestResult.connected ? '已连接，工具目录读取失败' : '连接失败')">
        <template #sub-title>{{ mcpTestResult.error || `${mcpTestResult.tools.length} 个工具` }}</template>
      </el-result>
      <div class="mcp-meta">
        <span>耗时：{{ mcpTestResult.latencyMs }} ms</span>
        <span v-if="mcpTestResult.serverName">服务：{{ mcpTestResult.serverName }}</span>
        <span v-if="mcpTestResult.serverVersion">版本：{{ mcpTestResult.serverVersion }}</span>
        <span v-if="mcpTestResult.protocolVersion">协议：{{ mcpTestResult.protocolVersion }}</span>
      </div>
      <el-empty v-if="mcpTestResult.success && !mcpTestResult.tools.length" description="服务器未发布工具" />
      <el-collapse v-else-if="mcpTestResult.tools.length">
        <el-collapse-item v-for="tool in mcpTestResult.tools" :key="tool.name" :title="tool.title ? `${tool.name} · ${tool.title}` : tool.name">
          <p v-if="tool.description" class="mcp-description">{{ tool.description }}</p>
          <h4>输入 Schema</h4>
          <pre class="mcp-schema">{{ JSON.stringify(tool.inputSchema, null, 2) }}</pre>
          <template v-if="tool.outputSchema">
            <h4>输出 Schema</h4>
            <pre class="mcp-schema">{{ JSON.stringify(tool.outputSchema, null, 2) }}</pre>
          </template>
        </el-collapse-item>
      </el-collapse>
    </template>
  </el-dialog>

</template>

<style scoped>
.mcp-auth { display: flex; gap: 3px; border-radius: 10px; padding: 3px; background: var(--bg-subtle); }
.mcp-auth button { border: 0; background: transparent; color: var(--text-muted); padding: 6px 14px; font: inherit; line-height: 20px; cursor: pointer; border-radius: 8px; }
.mcp-auth button[aria-pressed="true"] { color: var(--accent-hover); background: var(--bg); box-shadow: var(--shadow-sm); font-weight: 600; }
.mcp-pair { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 16px; }
.mcp-test-target { display: flex; flex-direction: column; gap: 4px; overflow-wrap: anywhere; }
.mcp-test-target span, .mcp-meta { color: var(--el-text-color-secondary); font-size: 12px; line-height: 1.6; }
.mcp-meta { display: flex; flex-wrap: wrap; gap: 4px 12px; padding-bottom: 12px; overflow-wrap: anywhere; }
.mcp-description { white-space: pre-wrap; overflow-wrap: anywhere; }
.mcp-schema { max-width: 100%; max-height: 260px; overflow: auto; white-space: pre-wrap; overflow-wrap: anywhere; }
:global(.mcp-diagnostic .el-result) { padding: 20px 0; }
:global(.mcp-diagnostic .el-collapse-item__header) { height: auto; min-height: 48px; line-height: 1.5; }
:global(.mcp-diagnostic .el-collapse-item__title) { min-width: 0; overflow-wrap: anywhere; }
.mcp-editor-actions { display: flex; justify-content: flex-end; flex-wrap: wrap; gap: 8px; }
.mcp-editor-actions :deep(.el-button) { margin-left: 0; }
</style>
