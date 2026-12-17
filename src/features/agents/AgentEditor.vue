<script setup lang="ts">
import { computed } from 'vue'
import type { AgentConfigEntity, LlmProviderProfile } from '../../shared/contracts/types'

type ModelOption = Pick<LlmProviderProfile, 'id' | 'name' | 'modelId'>

const showAgentEditor = defineModel<boolean>({ required: true })
const props = defineProps<{ config: AgentConfigEntity | null; isNewAgent: boolean; savingConfig: boolean; modelOptions: ModelOption[] }>()
const emit = defineEmits<{ save: [] }>()

const defaultModelId = computed({
  get: () => props.config?.config.openCode?.defaultLlmProfileId ?? '',
  set: value => {
    if (!props.config) return
    props.config.config.openCode = { ...(props.config.config.openCode ?? {}), defaultLlmProfileId: value || null }
  },
})
// 默认模型指向已删除的模型连接时提示；保存会被服务端拒绝。
const missingDefaultModel = computed(() =>
  Boolean(defaultModelId.value) && !props.modelOptions.some(model => model.id === defaultModelId.value))
</script>

<template>
  <el-dialog v-model="showAgentEditor" class="editor-dialog agent-editor-dialog" modal-class="editor-overlay" width="min(920px, calc(100vw - 32px))" append-to-body destroy-on-close>
    <template #header><div class="editor-dialog-header"><div><span class="eyebrow">AGENT CONFIGURATION</span><h3>{{ isNewAgent ? '创建 Agent' : (config?.name || 'Agent 配置') }}</h3></div><el-tag effect="plain" round>{{ config?.agentId }}</el-tag></div></template>
    <div v-if="config" class="agent-editor">
      <section class="agent-editor-section">
        <div class="agent-editor-section-heading"><div><span class="eyebrow">PROFILE</span><h4>基础信息</h4><p>先给 Agent 一个清晰的身份，再设置它的运行边界。</p></div><span class="editor-section-index">01</span></div>
        <el-form label-position="top" class="agent-form-grid">
          <el-form-item label="Agent ID"><el-input v-model="config.agentId" :disabled="!isNewAgent" placeholder="例如 customer-support" /><small class="form-help">只能使用字母、数字、点、下划线或短横线。</small></el-form-item>
          <el-form-item label="显示名称"><el-input v-model="config.name" placeholder="例如 客服助手" /></el-form-item>
          <el-form-item label="能力描述" class="span-two"><el-input v-model="config.description" type="textarea" :rows="2" placeholder="说明这个 Agent 擅长处理的请求，供意图识别 Agent 选择。" /></el-form-item>
          <el-form-item label="系统指令" class="span-two"><el-input v-model="config.config.instructions" type="textarea" :rows="4" placeholder="定义 Agent 的角色、边界和输出要求。意图识别 Agent 应要求只返回结构化选择结果。" /></el-form-item>
          <el-form-item label="默认模型"><el-select v-model="defaultModelId" clearable placeholder="沿用 Agent 内嵌的模型" no-data-text="还没有模型配置，请先在 LLM 配置中新增"><el-option v-for="model in modelOptions" :key="model.id" :label="`${model.name || model.id} · ${model.modelId}`" :value="model.id" /></el-select><small class="form-help">切换到这个 Agent 时，聊天默认使用这条模型连接；模型不存在或当前用户不可用时保持原来的选择。</small><el-alert v-if="missingDefaultModel" title="默认模型指向的模型连接已不存在，请重新选择或清空。" type="warning" :closable="false" /></el-form-item>
          <el-form-item label="发布状态"><div class="agent-readonly-value"><el-tag round effect="plain">{{ config.status === 2 ? 'Published' : config.status === 1 ? 'Pending review' : 'Draft' }}</el-tag><span>版本 {{ config.currentVersion || '尚未发布' }}</span></div></el-form-item>
        </el-form>
      </section>
      <section class="agent-editor-section">
        <div class="agent-editor-section-heading"><div><span class="eyebrow">CAPABILITY BINDINGS</span><h4>能力绑定</h4><p>MCP 与 Skill 的归属调整后立即保存；RAG 勾选后随「保存 Agent 配置」一起生效。</p></div><span class="editor-section-index">02</span></div>
        <slot />
      </section>
    </div>
    <template #footer><el-button @click="showAgentEditor = false">取消</el-button><el-button type="primary" :loading="savingConfig" @click="emit('save')">保存 Agent 配置</el-button></template>
  </el-dialog>
</template>
