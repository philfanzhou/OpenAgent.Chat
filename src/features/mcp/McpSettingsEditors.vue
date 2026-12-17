<script setup lang="ts">
import { computed } from 'vue'
import ResourceOwnershipDialog from '../../shared/ResourceOwnershipDialog.vue'
import type { useMcpSettings } from './useMcpSettings'
import { MCP_NAME_MAX_LENGTH, mcpLegacyNameIssue, mcpNameIssue } from './mcpServerName'

const props = defineProps<{ context: ReturnType<typeof useMcpSettings> }>()
const { agents, showMcpEditor, mcpDraft, selectedMcpIndex, saveMcp, testMcp, testingMcp, mcpTestResult, mcpTestTarget, clearMcpTest, showMcpOwnership, mcpOwnershipTarget, saveMcpOwnership } = props.context

const mcpNameError = computed(() => {
  const name = mcpDraft.value.name.trim()
  if (!name) return ''
  return (selectedMcpIndex.value >= 0 ? mcpLegacyNameIssue(name) : mcpNameIssue(name)) ?? ''
})
</script>

<template>
  <el-dialog v-model="showMcpEditor" class="editor-dialog" modal-class="editor-overlay" title="编辑 MCP" width="min(650px, calc(100vw - 32px))" append-to-body destroy-on-close>
    <el-form label-position="top">
      <el-form-item label="名称" :error="mcpNameError || undefined"><el-input v-model="mcpDraft.name" :disabled="selectedMcpIndex >= 0" placeholder="例如 local-tools" /><small class="form-help">名称同时作为 MCP 配置 ID 和运行时工具名的前缀，只能使用字母、数字、_、-，不超过 {{ MCP_NAME_MAX_LENGTH }} 个字符，且不能是 openagent 或以 openagent-、openagent_ 开头。编辑时不可修改，避免已有 Agent 归属失效。</small></el-form-item>
      <el-form-item label="传输类型"><el-select v-model="mcpDraft.type"><el-option label="Streamable HTTP" value="Http" /><el-option label="Legacy SSE" value="SSE" /></el-select></el-form-item>
      <el-form-item label="MCP 协议版本"><el-select v-model="mcpDraft.protocolVersion" clearable filterable allow-create placeholder="自动协商（推荐）"><el-option label="2026-07-28" value="2026-07-28" /><el-option label="2025-11-25" value="2025-11-25" /><el-option label="2025-06-18" value="2025-06-18" /><el-option label="2025-03-26" value="2025-03-26" /><el-option label="2024-11-05" value="2024-11-05" /></el-select><small class="form-help">测试时要求服务端协商为指定版本；留空自动协商。聊天运行链路不使用此 SDK。</small></el-form-item>
      <el-form-item label="URL"><el-input v-model="mcpDraft.url" placeholder="https://mcp.example.com/mcp" /></el-form-item>
      <el-form-item label="归属"><small class="form-help">归属决定哪些 Agent 可以使用这个 MCP，保存后在列表的「归属」里调整，或到 Agent 配置里添加。</small></el-form-item>
    </el-form>
    <template #footer>
      <div class="mcp-editor-actions">
        <el-button @click="showMcpEditor = false; clearMcpTest()">取消</el-button>
        <el-button type="success" :loading="testingMcp" :disabled="!mcpDraft.url.trim() || testingMcp" @click="testMcp(mcpDraft)">测试连接</el-button>
        <el-button type="primary" :disabled="!mcpDraft.name.trim() || !mcpDraft.url.trim() || Boolean(mcpNameError)" @click="saveMcp">保存 MCP 配置</el-button>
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

  <ResourceOwnershipDialog v-model="showMcpOwnership" :agents="agents" :resource-name="mcpOwnershipTarget?.name ?? ''" :current="mcpOwnershipTarget?.agentIds ?? null" @save="saveMcpOwnership" />
</template>

<style scoped>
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
