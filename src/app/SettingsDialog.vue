<script setup lang="ts">
import { api as agentsApi } from '../features/agents/api'
import { api as authApi } from '../features/auth/api'
import { api as conversationsApi } from '../features/conversations/api'
import WorkspaceIcon from '../shared/WorkspaceIcon.vue'
import { computed, onScopeDispose, ref, watch } from 'vue'
import AgentEditor from '../features/agents/AgentEditor.vue'
import RuntimeSettingsPanel from '../features/runtimes/RuntimeSettingsPanel.vue'
import ModelSettingsPanel from '../features/models/ModelSettingsPanel.vue'
import ModelSettingsEditors from '../features/models/ModelSettingsEditors.vue'
import McpSettingsPanel from '../features/mcp/McpSettingsPanel.vue'
import McpSettingsEditors from '../features/mcp/McpSettingsEditors.vue'
import McpAgentPicker from '../features/mcp/McpAgentPicker.vue'
import SkillSettingsPanel from '../features/skills/SkillSettingsPanel.vue'
import SkillSettingsEditors from '../features/skills/SkillSettingsEditors.vue'
import SkillAgentPicker from '../features/skills/SkillAgentPicker.vue'
import RagSettingsPanel from '../features/rag/RagSettingsPanel.vue'
import RagSettingsEditors from '../features/rag/RagSettingsEditors.vue'
import HealthCheckPanel from '../features/diagnostics/HealthCheckPanel.vue'
import RoleAccessPanel from '../features/role-access/RoleAccessPanel.vue'
import type { SettingsDialogContext } from './settings.types'
const props = defineProps<{ context: SettingsDialogContext }>()
const { endpoint, statusText, authSession, currentUser, agents, logout, testHealth, showSettings, activeSettings, savingConfig, refreshingAgents, config, showAgentEditor, isNewAgent, llmProfiles, ownedMcpServers, genericServers, ownedSkills, genericSkills, legacyInlineMcpServers, legacyInlineSkills, availableRag, currentAgentId, openMcpPicker, openSkillPicker, addMcpToAgent, removeMcpFromAgent, addSkillToAgent, removeSkillFromAgent, newMcp, openSkillTextEditor, removeLegacySkill, refreshAgents, editAgent, createAgent, saveConfig, openSettings, handleSettingsTabChange } = props.context
let accessRequest = 0
onScopeDispose(() => { accessRequest++ })
async function refreshPermissions(forceReload = false) {
  const request = ++accessRequest
  const previous = currentUser.value
  if (!previous) return
  const user = await authApi.getCurrentUser()
  if (request !== accessRequest || currentUser.value !== previous ||
      user.tenantId !== previous.tenantId || user.userId !== previous.userId) return
  currentUser.value = user
  const allowed = ['gateway', 'health'].includes(activeSettings.value) ||
    (activeSettings.value === 'role-access' ? user.canManageAgentRoles : user.canManageSettings)
  if (!allowed) activeSettings.value = 'gateway'
  if (forceReload || user.canManageSettings !== previous.canManageSettings ||
      user.canManageAgentRoles !== previous.canManageAgentRoles) await props.context.refreshAccess()
}
watch(showSettings, open => {
  if (open) void refreshPermissions().catch(() => { activeSettings.value = 'gateway' })
}, { immediate: true })
async function refreshAccess() {
  await refreshPermissions(true)
}
const agentQuery = ref('')
const agentRows = computed(() => agents.value.filter(agent =>
  [agent.name, agent.agentId, agent.description].some(text => text?.toLowerCase().includes(agentQuery.value.trim().toLowerCase()))))
function modelName(id?: string | null) {
  if (!id) return '未指定'
  return llmProfiles.value.find(model => model.id === id)?.modelId || id
}
</script>
<template>
  <el-dialog v-model="showSettings" class="settings-dialog" modal-class="settings-overlay" width="min(1200px, calc(100vw - 40px))" top="3vh" :close-on-click-modal="false" destroy-on-close>
    <template #header>
      <div class="settings-header"><div><h2>工作台设置</h2></div><span class="settings-endpoint">Chat 服务端 · {{ endpoint }}</span></div>
    </template>
    <div class="settings-body">
      <el-tabs v-model="activeSettings" tab-position="left" class="settings-tabs" @tab-change="handleSettingsTabChange">
        <el-tab-pane label="服务连接" name="gateway">
          <template #label><WorkspaceIcon name="connection" />服务连接</template>
          <section class="settings-section"><div class="section-heading"><div><span class="eyebrow">CONNECTION</span><h3>服务连接与身份</h3><p>工作台通过同源 Chat 服务端 访问 Router，服务地址由部署环境配置。</p></div><span class="connection-badge" :class="{ online: statusText === '已连接' }"><i />{{ statusText }}</span></div>
            <el-descriptions :column="2" border class="identity-status">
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
            <HealthCheckPanel :get-current-user="authApi.getCurrentUser" :list-agents="agentsApi.listAgents" :list-conversations="conversationsApi.listConversations" />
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
            <McpSettingsPanel :context="props.context" />
          </el-tab-pane>
          <el-tab-pane label="Skill 配置" name="skill">
            <template #label><WorkspaceIcon name="skill" />Skill 配置</template>
            <SkillSettingsPanel :context="props.context" />
          </el-tab-pane>
          <el-tab-pane label="Agent 配置" name="agent">
            <template #label><WorkspaceIcon name="agent" />Agent 配置</template>
            <section class="settings-section catalog">
              <header>
                <div><h3>Agent 配置 <small>{{ agents.length }}</small></h3><p>管理助手的默认模型、指令和可用工具。</p></div>
                <el-button type="primary" @click="createAgent">＋ 新建 Agent</el-button>
              </header>
              <div class="catalog-filters">
                <el-input v-model="agentQuery" clearable placeholder="搜索名称、ID 或说明" />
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
                  <span>{{ ['草稿', '待审核', '已发布'][agent.status] || '未知' }}</span>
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
            <RagSettingsPanel :context="props.context" />
          </el-tab-pane>
        </template>
        <el-tab-pane v-if="currentUser?.canManageAgentRoles" label="角色配置" name="role-access">
          <template #label><WorkspaceIcon name="roles" />角色配置</template>
          <RoleAccessPanel v-if="showSettings && activeSettings === 'role-access'"
            :key="JSON.stringify([endpoint, currentUser.tenantId, currentUser.userId])"
            @access-changed="refreshAccess" />
        </el-tab-pane>
      </el-tabs>
    </div>
  </el-dialog>
  <template v-if="currentUser?.canManageSettings">
    <ModelSettingsEditors :context="props.context" />
    <McpSettingsEditors :context="props.context" />
    <McpAgentPicker :context="props.context" />
    <SkillSettingsEditors :context="props.context" />
    <SkillAgentPicker :context="props.context" />
    <RagSettingsEditors :context="props.context" />
    <AgentEditor v-model="showAgentEditor" :config="config" :is-new-agent="isNewAgent" :model-options="llmProfiles"
      :saving-config="savingConfig" @save="saveConfig">
          <div class="binding-groups">
            <article class="binding-group">
              <div class="binding-group-heading"><div><strong>MCP</strong><small>通用资源自动可用，绑定调整立即生效。</small></div>
                <div v-if="!isNewAgent" class="section-actions"><el-button link type="primary" @click="openMcpPicker">添加 MCP</el-button><el-button link type="primary" @click="newMcp([currentAgentId])">新建 MCP</el-button></div></div>
              <div v-if="isNewAgent" class="binding-empty">保存 Agent 后可以配置 MCP。</div>
              <template v-else>
                <div v-if="ownedMcpServers.length" class="binding-subheading">已绑定</div>
                <div v-if="ownedMcpServers.length" class="binding-list"><div v-for="server in ownedMcpServers" :key="server.name" class="binding-item"><span class="binding-icon mcp-avatar">M</span><div><strong>{{ server.name }}</strong><small>{{ server.url || '配置不存在' }}</small></div><el-button link type="danger" @click="removeMcpFromAgent(server)">解除绑定</el-button></div></div>
                <div v-if="genericServers.length" class="binding-subheading">通用</div>
                <div v-if="genericServers.length" class="binding-list"><div v-for="server in genericServers" :key="server.name" class="binding-item"><span class="binding-icon mcp-avatar">M</span><div><strong>{{ server.name }}</strong><small>{{ server.url || '配置不存在' }}</small></div><el-button link type="primary" @click="addMcpToAgent(server)">绑定到此 Agent</el-button></div></div>
                <div v-if="legacyInlineMcpServers.length" class="binding-subheading">内嵌（存量）</div>
                <div v-if="legacyInlineMcpServers.length" class="binding-list"><div v-for="server in legacyInlineMcpServers" :key="server.name" class="binding-item"><span class="binding-icon mcp-avatar">M</span><div><strong>{{ server.name }}</strong><small>{{ server.url }}</small></div><el-tag size="small" type="info" effect="plain">存量</el-tag></div></div>
                <div v-if="!ownedMcpServers.length && !genericServers.length && !legacyInlineMcpServers.length" class="binding-empty">还没有可用的 MCP。</div>
              </template>
            </article>
            <article class="binding-group">
              <div class="binding-group-heading"><div><strong>Skill</strong><small>通用资源自动可用，绑定调整立即生效。</small></div>
                <div v-if="!isNewAgent" class="section-actions"><el-button link type="primary" @click="openSkillPicker">添加 Skill</el-button><el-button link type="primary" @click="openSkillTextEditor(currentAgentId)">新建 Skill</el-button></div></div>
              <div v-if="isNewAgent" class="binding-empty">保存 Agent 后可以配置 Skill。</div>
              <template v-else>
                <div v-if="ownedSkills.length" class="binding-subheading">已绑定</div>
                <div v-if="ownedSkills.length" class="binding-list"><div v-for="skill in ownedSkills" :key="skill.skillId" class="binding-item"><span class="binding-icon skill-avatar">S</span><div><strong>{{ skill.name || '未命名 Skill' }}</strong><small>{{ skill.skillId }}</small></div><el-button link type="danger" @click="removeSkillFromAgent(skill)">解除绑定</el-button></div></div>
                <div v-if="genericSkills.length" class="binding-subheading">通用</div>
                <div v-if="genericSkills.length" class="binding-list"><div v-for="skill in genericSkills" :key="skill.skillId" class="binding-item"><span class="binding-icon skill-avatar">S</span><div><strong>{{ skill.name || '未命名 Skill' }}</strong><small>{{ skill.skillId }}</small></div><el-button link type="primary" @click="addSkillToAgent(skill)">绑定到此 Agent</el-button></div></div>
                <div v-if="legacyInlineSkills.length" class="binding-subheading">内嵌（存量）</div>
                <div v-if="legacyInlineSkills.length" class="binding-list"><div v-for="skill in legacyInlineSkills" :key="skill.skillId" class="binding-item"><span class="binding-icon skill-avatar">S</span><div><strong>{{ skill.name || '未命名 Skill' }}</strong><small>{{ skill.skillId }}</small></div><el-tag size="small" type="info" effect="plain">存量</el-tag><el-button link type="danger" @click="removeLegacySkill(skill.skillId)">解除绑定</el-button></div></div>
                <div v-if="!ownedSkills.length && !genericSkills.length && !legacyInlineSkills.length" class="binding-empty">还没有可用的 Skill。</div>
              </template>
            </article>
            <article class="binding-group"><div class="binding-group-heading"><div><strong>RAG</strong><small>可见与调用范围在 RAG 明细中设置</small></div><el-button link type="primary" @click="showAgentEditor = false; openSettings('rag')">管理 RAG</el-button></div><div v-if="availableRag.length" class="binding-list"><label v-for="rag in availableRag" :key="rag.id" class="binding-item binding-check-item"><span class="binding-icon rag-avatar">R</span><div><strong>{{ rag.name || rag.id }}</strong><small>{{ rag.type }} · {{ rag.collectionName || '默认数据集' }}</small></div><small>{{ rag.enabled ? '已启用' : '已停用' }}</small></label></div><div v-else class="binding-empty">还没有 RAG，去 RAG 配置中新增。</div></article>
          </div>
    </AgentEditor>
  </template>
</template>
