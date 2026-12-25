<script setup lang="ts">
import { api as agentsApi } from '../features/agents/api'
import { api as authApi } from '../features/auth/api'
import { api as conversationsApi } from '../features/conversations/api'
import WorkspaceIcon from '../shared/WorkspaceIcon.vue'
import { computed, ref } from 'vue'
import AgentEditor from '../features/agents/AgentEditor.vue'
import { publishStatuses } from '../shared/publishStatus'
import RuntimeSettingsPanel from '../features/runtimes/RuntimeSettingsPanel.vue'
import ModelSettingsPanel from '../features/models/ModelSettingsPanel.vue'
import ModelSettingsEditors from '../features/models/ModelSettingsEditors.vue'
import McpSettingsPanel from '../features/mcp/McpSettingsPanel.vue'
import McpSettingsEditors from '../features/mcp/McpSettingsEditors.vue'
import SkillSettingsPanel from '../features/skills/SkillSettingsPanel.vue'
import SkillSettingsEditors from '../features/skills/SkillSettingsEditors.vue'
import RagSettingsPanel from '../features/rag/RagSettingsPanel.vue'
import RagSettingsEditors from '../features/rag/RagSettingsEditors.vue'
import HealthCheckPanel from '../features/diagnostics/HealthCheckPanel.vue'
import RoleAccessPanel from '../features/role-access/RoleAccessPanel.vue'
import type { SettingsWorkspaceContext } from './settings.types'
import AgentResources from './AgentResources.vue'
import { useAgentResources } from './useAgentResources'
import './settings.css'
defineEmits<{ back: [] }>()
const editor = ref<InstanceType<typeof AgentEditor>>()
const props = defineProps<{ context: SettingsWorkspaceContext }>()
const { endpoint, statusText, authSession, currentUser, agents, logout, testHealth, showSettings, activeSettings, savingConfig, refreshingAgents, config, showAgentEditor, isNewAgent, llmProfiles, refreshAgents, editAgent, createAgent, saveConfig, openSettings, handleSettingsTabChange } = props.context
const selection = useAgentResources(props.context)
const { pending, applying, failed, reset, apply, adding } = selection
const healthOwner = computed(() => JSON.stringify([endpoint, currentUser.value?.tenantId, currentUser.value?.userId]))
const agentQuery = ref('')
const agentStatus = ref('all')
const agentSort = ref('default')
const agentRows = computed(() => {
  const keyword = agentQuery.value.trim().toLowerCase()
  const rows = agents.value.filter(agent =>
    (agentStatus.value === 'all' || String(agent.status) === agentStatus.value)
    && [agent.name, agent.agentId, agent.description, agent.defaultLlmProfileId, modelName(agent.defaultLlmProfileId)]
      .some(text => text?.toLowerCase().includes(keyword)))
  if (agentSort.value === 'name') rows.sort((a, b) => a.name.localeCompare(b.name, 'zh-CN'))
  if (agentSort.value === 'id') rows.sort((a, b) => a.agentId.localeCompare(b.agentId))
  return rows
})
function modelName(id?: string | null) {
  if (!id) return '未指定'
  return llmProfiles.value.find(model => model.id === id)?.modelId || id
}
</script>
<template>
  <main class="settings-workspace">
    <header class="settings-header">
      <el-button text @click="$emit('back')">← 返回对话</el-button>
      <h2>工作台设置</h2>
      <span class="settings-endpoint">{{ currentUser?.username || currentUser?.userId }} · {{ currentUser?.tenantId }}</span>
    </header>
    <div class="settings-body">
      <el-tabs v-model="activeSettings" tab-position="left" class="settings-tabs" @tab-change="handleSettingsTabChange">
        <el-tab-pane label="服务连接" name="gateway">
          <template #label><WorkspaceIcon name="connection" />服务连接</template>
          <section class="settings-section"><div class="section-heading"><div><span class="eyebrow">CONNECTION</span><h3>服务连接与身份</h3><p>{{ endpoint }} · 服务地址由部署环境配置。</p></div><span class="connection-badge" :class="{ online: statusText === '已连接' }"><i />{{ statusText }}</span></div>
            <el-descriptions :column="2" border class="identity-status">
              <el-descriptions-item label="用户名">{{ currentUser?.username || '未设置' }}</el-descriptions-item>
              <el-descriptions-item label="邮箱">{{ currentUser?.email || '未设置' }}</el-descriptions-item>
              <el-descriptions-item :label="currentUser?.ssoIdentity ? 'SSO 用户 ID' : '当前用户'">
                {{ currentUser?.ssoIdentity?.subject || currentUser?.userId || '未连接' }}
              </el-descriptions-item>
              <el-descriptions-item label="系统初始管理员">{{ currentUser?.initialAdministrator || '等待初始管理员登录' }}</el-descriptions-item>
              <el-descriptions-item label="配置管理">{{ currentUser?.canManageSettings ? '可管理' : '无写入权限' }}</el-descriptions-item>
              <el-descriptions-item label="当前租户">{{ currentUser?.tenantId || '未识别' }}</el-descriptions-item>
              <el-descriptions-item label="认证状态">{{ currentUser?.isAuthenticated ? '已认证' : '未认证' }}</el-descriptions-item>
              <el-descriptions-item label="认证模式">{{ authSession?.mode || '未知' }}</el-descriptions-item>
              <el-descriptions-item v-if="currentUser?.ssoIdentity" label="SSO 签发方" :span="2">
                {{ currentUser.ssoIdentity.issuer }}
              </el-descriptions-item>
              <el-descriptions-item v-if="currentUser?.canManageAgentRoles" label="角色管理" :span="2">
                管理员
              </el-descriptions-item>
            </el-descriptions>
            <el-alert v-if="authSession?.mode === 'Basic'" title="当前使用后端账号密码登录。系统配置权限由角色配置中的内置 Admin 角色授予。" type="warning" :closable="false" />
            <el-alert v-else title="SSO 仅提供登录身份。系统配置和角色管理权限由本租户内置 Admin 角色授予。" type="info" :closable="false" />
            <div class="button-row"><el-button type="danger" plain @click="logout">退出登录并清理会话</el-button></div>
            <div class="button-row"><el-button @click="testHealth('/health')">测试 Live</el-button><el-button @click="testHealth('/ready')">测试 Ready</el-button></div>
          </section>
        </el-tab-pane>
        <el-tab-pane label="健康检查" name="health" lazy>
          <template #label><WorkspaceIcon name="pulse" />健康检查</template>
          <section class="settings-section">
            <HealthCheckPanel v-if="currentUser" :key="healthOwner" :owner="healthOwner" :get-current-user="authApi.getCurrentUser" :list-agents="agentsApi.listAgents" :list-conversations="conversationsApi.listConversations" />
          </section>
        </el-tab-pane>
        <template v-if="currentUser?.canManageSettings">
          <el-tab-pane label="运行时配置" name="runtime">
            <template #label><WorkspaceIcon name="runtime" />运行时配置</template><RuntimeSettingsPanel :context="props.context.runtimeSettings" /></el-tab-pane>
          <el-tab-pane label="模型配置" name="llm">
            <template #label><WorkspaceIcon name="model" />模型配置</template>
            <ModelSettingsPanel :context="props.context" />
          </el-tab-pane>
          <el-tab-pane label="MCP 配置" name="mcp">
            <template #label><WorkspaceIcon name="plug" />MCP 配置</template>
            <McpSettingsPanel :active="activeSettings === 'mcp'" :context="props.context" />
          </el-tab-pane>
          <el-tab-pane label="Skill 配置" name="skill">
            <template #label><WorkspaceIcon name="skill" />Skill 配置</template>
            <SkillSettingsPanel :active="activeSettings === 'skill'" :context="props.context" />
          </el-tab-pane>
          <el-tab-pane label="Agent 配置" name="agent">
            <template #label><WorkspaceIcon name="agent" />Agent 配置</template>
            <section class="settings-section catalog">
              <header>
                <div><h3>Agent 配置 <small>{{ agents.length }}</small></h3><p>管理助手的默认模型、指令和可用工具。</p></div>
                <el-button type="primary" @click="createAgent">＋ 新建 Agent</el-button>
              </header>
              <div class="catalog-filters">
                <el-input v-model="agentQuery" clearable placeholder="搜索名称、ID、模型或说明" />
                <el-select v-model="agentStatus" aria-label="发布状态">
                  <el-option label="全部状态" value="all" />
                  <el-option v-for="(label, index) in publishStatuses" :key="index" :label="label" :value="String(index)" />
                </el-select>
                <el-select v-model="agentSort" aria-label="排序方式">
                  <el-option label="默认排序" value="default" />
                  <el-option label="按名称排序" value="name" />
                  <el-option label="按 ID 排序" value="id" />
                </el-select>
                <button class="catalog-icon" title="刷新列表" aria-label="刷新列表" :disabled="refreshingAgents" @click="refreshAgents()"><WorkspaceIcon name="retry" /></button>
              </div>
              <div class="catalog-grid agent-overview">
                <div class="catalog-row catalog-head"><span>名称 / Agent ID</span><span>能力描述</span><span>发布状态</span><span>版本</span><span>默认模型</span><span>操作</span></div>
                <div v-for="agent in agentRows" :key="agent.agentId" class="catalog-row">
                  <div class="catalog-name">
                    <i><WorkspaceIcon name="agent" /></i>
                    <div><strong>{{ agent.name || agent.agentId }}</strong>
                      <span :title="agent.agentId">{{ agent.agentId }}</span>
                    </div>
                  </div>
                  <span class="overview-description" :title="agent.description">{{ agent.description || '暂无说明' }}</span>
                  <span>{{ publishStatuses[agent.status] || '未知' }}</span>
                  <span class="catalog-model">{{ agent.currentVersion || '—' }}</span>
                  <span v-if="!agent.defaultLlmProfileId && agent.hasEmbeddedModel">内嵌模型</span>
                  <span v-else class="catalog-model" :title="modelName(agent.defaultLlmProfileId)">{{ modelName(agent.defaultLlmProfileId) }}</span>
                  <div class="catalog-actions"><el-button link @click="editAgent(agent.agentId)">编辑配置</el-button></div>
                </div>
                <div v-if="!agentRows.length" class="catalog-empty">{{ agents.length ? '没有匹配的 Agent' : '暂无可用 Agent' }}</div>
              </div>
            </section>
          </el-tab-pane>
          <el-tab-pane label="RAG 配置" name="rag">
            <template #label><WorkspaceIcon name="data" />RAG 配置</template>
            <RagSettingsPanel :active="activeSettings === 'rag'" :context="props.context" />
          </el-tab-pane>
        </template>
        <el-tab-pane v-if="currentUser?.canManageAgentRoles" label="角色配置" name="role-access">
          <template #label><WorkspaceIcon name="roles" />角色配置</template>
          <RoleAccessPanel v-if="showSettings && activeSettings === 'role-access'"
            :key="JSON.stringify([endpoint, currentUser.tenantId, currentUser.userId])"
            @access-changed="props.context.refreshPermissions(true)" />
        </el-tab-pane>
      </el-tabs>
    </div>
  </main>
  <template v-if="currentUser?.canManageSettings">
    <ModelSettingsEditors :context="props.context" />
    <McpSettingsEditors :context="props.context" />
    <SkillSettingsEditors :context="props.context" />
    <RagSettingsEditors :context="props.context" />
    <AgentEditor ref="editor" v-model="showAgentEditor" :config="config" :is-new-agent="isNewAgent" :model-options="llmProfiles" :models-loaded="props.context.llmProfilesLoaded.value"
      :saving-config="savingConfig" :pending-bindings="pending.length" :applying="applying" @save="saveConfig">
      <AgentResources :selection="selection" :context="props.context" @manage-rag="editor?.close() && openSettings('rag')" />
      <template #binding-footer>
        <span class="selection-count" aria-live="polite">
          <strong v-if="failed.size">{{ failed.size }} 项失败，已保留待重试</strong>
          <template v-else-if="pending.length">新增 {{ adding }} 项 · 解除 {{ pending.length - adding }} 项</template>
          <template v-else>已绑定 {{ selection.rows.value.filter(row => row.bound && !row.legacy).length }} 项</template>
        </span>
        <el-button v-if="pending.length" :disabled="applying" @click="reset">撤销更改</el-button>
        <el-button v-else @click="editor?.close()">关闭</el-button>
        <el-button :loading="applying" :disabled="!pending.length" type="primary" @click="apply">{{ failed.size ? '重试失败项' : '保存绑定' }}{{ pending.length ? ' (' + pending.length + ')' : '' }}</el-button>
      </template>
    </AgentEditor>
  </template>
</template>
<style scoped>
.selection-count { margin-right: auto; font-size: 13px; color: var(--text-muted); }
.selection-count strong { color: var(--danger); }
@media (max-width: 540px) {
  .selection-count { width: 100%; text-align: left; }
}
</style>
