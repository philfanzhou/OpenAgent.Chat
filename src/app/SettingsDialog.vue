<script setup lang="ts">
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
import HealthCheckPanel from '../components/HealthCheckPanel.vue'
import RoleAccessPanel from '../features/role-access/RoleAccessPanel.vue'
import type { SettingsDialogContext } from './settings.types'
const props = defineProps<{ context: SettingsDialogContext; managementEnabled: boolean }>()
const { connectionMode, routerUrl, engineUrl, tenantId, statusText, authConfig, currentUser, agents, activeEndpointLabel, activeEndpointHost, connect, logout, testHealth, showSettings, activeSettings, savingConfig, refreshingAgents, config, showAgentEditor, isNewAgent, llmProfiles, ownedMcpServers, genericServers, ownedSkills, genericSkills, legacyInlineMcpServers, legacyInlineSkills, ragInstances, currentAgentId, openMcpPicker, openSkillPicker, addMcpToAgent, removeMcpFromAgent, addSkillToAgent, removeSkillFromAgent, newMcp, openSkillTextEditor, removeLegacySkill, isRagEnabled, toggleRagBinding, refreshAgents, editAgent, createAgent, saveConfig, openSettings, handleSettingsTabChange } = props.context
</script>
<template>
  <el-dialog v-model="showSettings" class="settings-dialog" modal-class="settings-overlay" width="min(1180px, calc(100vw - 40px))" top="3vh" :close-on-click-modal="false" destroy-on-close>
    <template #header>
      <div class="settings-header"><div><span class="eyebrow">OPENAGENT CONTROL PLANE</span><h2>工作台设置</h2></div><span class="settings-endpoint">{{ activeEndpointLabel }} · {{ activeEndpointHost }}</span></div>
    </template>
    <div class="settings-body">
      <el-tabs v-model="activeSettings" tab-position="left" class="settings-tabs" @tab-change="handleSettingsTabChange">
        <el-tab-pane label="连接" name="gateway">
          <section class="settings-section"><div class="section-heading"><div><span class="eyebrow">CONNECTION</span><h3>服务连接与身份</h3><p>Router 模式提供意图路由、外部 Agent 和 Engine 服务发现；Engine 模式用于直接联调单个 Engine。</p></div><span class="connection-badge" :class="{ online: statusText === '已连接' }"><i />{{ statusText }}</span></div>
            <el-form label-position="top" class="connection-form"><el-form-item label="连接模式"><el-radio-group v-model="connectionMode"><el-radio-button value="router">Router</el-radio-button><el-radio-button value="engine">直连 Engine</el-radio-button></el-radio-group></el-form-item><el-form-item v-if="connectionMode === 'router'" label="Router 地址"><el-input v-model="routerUrl" placeholder="https://api.example.com" /></el-form-item><el-form-item v-else label="Engine 地址"><el-input v-model="engineUrl" placeholder="https://engine.example.com" /></el-form-item><el-form-item label="租户 ID"><el-input v-model="tenantId" placeholder="可选：用于当前工作台隔离" /></el-form-item></el-form>
            <el-descriptions :column="2" border class="identity-status">
              <el-descriptions-item :label="currentUser?.ssoIdentity ? 'SSO 用户 ID' : '当前用户'">
                {{ currentUser?.ssoIdentity?.subject || currentUser?.userId || '未连接' }}
              </el-descriptions-item>
              <el-descriptions-item label="当前租户">{{ currentUser?.tenantId || tenantId || '未识别' }}</el-descriptions-item>
              <el-descriptions-item label="认证状态">{{ currentUser?.isAuthenticated ? '已认证' : '未认证' }}</el-descriptions-item>
              <el-descriptions-item label="认证模式">{{ authConfig?.mode || '未知' }}</el-descriptions-item>
              <el-descriptions-item v-if="currentUser?.ssoIdentity" label="SSO 签发方" :span="2">
                {{ currentUser.ssoIdentity.issuer }}
              </el-descriptions-item>
              <el-descriptions-item v-if="currentUser?.canManageAgentRoles" label="角色管理" :span="2">
                管理员
              </el-descriptions-item>
            </el-descriptions>
            <el-alert v-if="authConfig?.mode === 'Basic'" title="当前 Basic 模式使用内置开发账号，仅供 Development 联调。" type="warning" :closable="false" />
            <el-alert v-else title="企业 SSO 提供登录身份。每个租户首位登录工作台的 SSO 用户自动获得角色管理权限。" type="info" :closable="false" />
            <div class="button-row"><el-button type="danger" plain @click="logout">退出登录并清理会话</el-button></div>
            <div class="button-row"><el-button type="primary" @click="connect">保存并连接</el-button><el-button @click="testHealth('/health')">测试 Live</el-button><el-button @click="testHealth('/ready')">测试 Ready</el-button></div>
          </section>
        </el-tab-pane>
        <el-tab-pane label="健康检查" name="health" lazy>
          <section class="settings-section">
            <HealthCheckPanel />
          </section>
        </el-tab-pane>
        <el-tab-pane label="Runtime 设置" v-if="managementEnabled" name="runtime"><RuntimeSettingsPanel :context="props.context.runtimeSettings" /></el-tab-pane>
        <el-tab-pane label="LLM 配置" v-if="managementEnabled" name="llm">
          <ModelSettingsPanel :context="props.context" />
        </el-tab-pane>
        <el-tab-pane label="MCP 配置" v-if="managementEnabled" name="mcp">
          <McpSettingsPanel :context="props.context" />
        </el-tab-pane>
        <el-tab-pane label="Skill 配置" v-if="managementEnabled" name="skill">
          <SkillSettingsPanel :context="props.context" />
        </el-tab-pane>
        <el-tab-pane label="Agent 配置" v-if="managementEnabled" name="agent">
          <section class="settings-section"><div class="section-heading"><div><span class="eyebrow">AGENT CONFIGURATION</span><h3>Agent 配置</h3><p>Agent 维护指令、运行边界、默认模型，以及它可以使用的 MCP、Skill 与 RAG。没有指定 Agent 的 MCP 和 Skill 是通用资源。</p></div><div class="section-actions"><el-button @click="refreshAgents" :loading="refreshingAgents">刷新 Agent</el-button><el-button type="primary" plain @click="createAgent">新增 Agent</el-button></div></div>
            <div class="agent-card-grid"><article v-for="agent in agents" :key="agent.agentId" class="agent-card"><h4>{{ agent.name || agent.agentId }}</h4><p>{{ agent.description || agent.agentId }}</p><div class="agent-card-meta"><span>{{ agent.currentVersion || '未发布' }}</span></div><el-button type="primary" plain @click="editAgent(agent.agentId)">编辑配置</el-button></article><button class="agent-card agent-card-add" @click="createAgent"><span>＋</span><strong>新增 Agent</strong><small>创建 Agent 配置</small></button><div v-if="!agents.length" class="resource-empty">还没有 Agent</div></div>
          </section>
        </el-tab-pane>
        <el-tab-pane v-if="currentUser?.canManageAgentRoles" label="用户与角色" name="role-access">
          <RoleAccessPanel v-if="showSettings && activeSettings === 'role-access'"
            :key="JSON.stringify([activeEndpointHost, currentUser.tenantId, currentUser.userId])"
            @access-changed="props.context.refreshAgents(false)" />
        </el-tab-pane>
        <el-tab-pane label="RAG 配置" v-if="managementEnabled" name="rag">
          <RagSettingsPanel :context="props.context" />
        </el-tab-pane>
      </el-tabs>
    </div>
  </el-dialog>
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
            <div class="binding-group-heading"><div><strong>MCP</strong><small>专属的只对这个 Agent 可用，通用的对所有 Agent 可用；调整后立即保存。</small></div>
              <div v-if="!isNewAgent" class="section-actions"><el-button link type="primary" @click="openMcpPicker">添加 MCP</el-button><el-button link type="primary" @click="newMcp([currentAgentId])">新建 MCP</el-button></div></div>
            <div v-if="isNewAgent" class="binding-empty">保存 Agent 后可以配置 MCP。</div>
            <template v-else>
              <div v-if="ownedMcpServers.length" class="binding-subheading">专属</div>
              <div v-if="ownedMcpServers.length" class="binding-list"><div v-for="server in ownedMcpServers" :key="server.name" class="binding-item"><span class="binding-icon mcp-avatar">M</span><div><strong>{{ server.name }}</strong><small>{{ server.url || '配置不存在' }}</small></div><el-button link type="danger" @click="removeMcpFromAgent(server)">移除</el-button></div></div>
              <div v-if="genericServers.length" class="binding-subheading">通用</div>
              <div v-if="genericServers.length" class="binding-list"><div v-for="server in genericServers" :key="server.name" class="binding-item"><span class="binding-icon mcp-avatar">M</span><div><strong>{{ server.name }}</strong><small>{{ server.url || '配置不存在' }}</small></div><el-button link type="primary" @click="addMcpToAgent(server)">转为专属</el-button></div></div>
              <div v-if="legacyInlineMcpServers.length" class="binding-subheading">内嵌（存量）</div>
              <div v-if="legacyInlineMcpServers.length" class="binding-list"><div v-for="server in legacyInlineMcpServers" :key="server.name" class="binding-item"><span class="binding-icon mcp-avatar">M</span><div><strong>{{ server.name }}</strong><small>{{ server.url }}</small></div><el-tag size="small" type="info" effect="plain">存量</el-tag></div></div>
              <div v-if="!ownedMcpServers.length && !genericServers.length && !legacyInlineMcpServers.length" class="binding-empty">还没有可用的 MCP。</div>
            </template>
          </article>
          <article class="binding-group">
            <div class="binding-group-heading"><div><strong>Skill</strong><small>专属的只对这个 Agent 可用，通用的对所有 Agent 可用；调整后立即保存。</small></div>
              <div v-if="!isNewAgent" class="section-actions"><el-button link type="primary" @click="openSkillPicker">添加 Skill</el-button><el-button link type="primary" @click="openSkillTextEditor(currentAgentId)">新建 Skill</el-button></div></div>
            <div v-if="isNewAgent" class="binding-empty">保存 Agent 后可以配置 Skill。</div>
            <template v-else>
              <div v-if="ownedSkills.length" class="binding-subheading">专属</div>
              <div v-if="ownedSkills.length" class="binding-list"><div v-for="skill in ownedSkills" :key="skill.skillId" class="binding-item"><span class="binding-icon skill-avatar">S</span><div><strong>{{ skill.name || '未命名 Skill' }}</strong><small>{{ skill.skillId }}</small></div><el-button link type="danger" @click="removeSkillFromAgent(skill)">移除</el-button></div></div>
              <div v-if="genericSkills.length" class="binding-subheading">通用</div>
              <div v-if="genericSkills.length" class="binding-list"><div v-for="skill in genericSkills" :key="skill.skillId" class="binding-item"><span class="binding-icon skill-avatar">S</span><div><strong>{{ skill.name || '未命名 Skill' }}</strong><small>{{ skill.skillId }}</small></div><el-button link type="primary" @click="addSkillToAgent(skill)">转为专属</el-button></div></div>
              <div v-if="legacyInlineSkills.length" class="binding-subheading">内嵌（存量）</div>
              <div v-if="legacyInlineSkills.length" class="binding-list"><div v-for="skill in legacyInlineSkills" :key="skill.skillId" class="binding-item"><span class="binding-icon skill-avatar">S</span><div><strong>{{ skill.name || '未命名 Skill' }}</strong><small>{{ skill.skillId }}</small></div><el-tag size="small" type="info" effect="plain">存量</el-tag><el-button link type="danger" @click="removeLegacySkill(skill.skillId)">移除</el-button></div></div>
              <div v-if="!ownedSkills.length && !genericSkills.length && !legacyInlineSkills.length" class="binding-empty">还没有可用的 Skill。</div>
            </template>
          </article>
          <article class="binding-group"><div class="binding-group-heading"><div><strong>RAG</strong><small>知识检索数据源，随 Agent 配置一起保存</small></div><el-button link type="primary" @click="showAgentEditor = false; openSettings('rag')">管理 RAG</el-button></div><div v-if="ragInstances.length" class="binding-list"><label v-for="rag in ragInstances" :key="rag.id" class="binding-item binding-check-item"><span class="binding-icon rag-avatar">R</span><div><strong>{{ rag.name || rag.id }}</strong><small>{{ rag.type }} · {{ rag.collectionName || '默认数据集' }}</small></div><el-checkbox :model-value="isRagEnabled(rag.id)" @change="toggleRagBinding(rag, Boolean($event))" /></label></div><div v-else class="binding-empty">还没有 RAG，去 RAG 配置中新增。</div></article>
        </div>
  </AgentEditor>
</template>
