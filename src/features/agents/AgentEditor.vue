<script setup lang="ts">
import { useEditorGuard } from '../../shared/useEditorGuard'
import { computed, ref, watch } from 'vue'
import type { AgentConfigEntity, LlmProviderProfile } from '../../shared/contracts/types'

type ModelOption = Pick<LlmProviderProfile, 'id' | 'name' | 'modelId'>

const showAgentEditor = defineModel<boolean>({ required: true })
const props = defineProps<{ config: AgentConfigEntity | null; isNewAgent: boolean; savingConfig: boolean; modelsLoaded: boolean; modelOptions: ModelOption[] }>()
const emit = defineEmits<{ save: [] }>()

const tab = ref<'basic' | 'resources'>('basic')
watch(showAgentEditor, open => { if (open) tab.value = 'basic' })
const defaultModelId = computed({
  get: () => props.config?.config.openCode?.defaultLlmProfileId ?? '',
  set: value => {
    if (!props.config) return
    props.config.config.openCode = { ...(props.config.config.openCode ?? {}), defaultLlmProfileId: value || null }
  },
})
// 默认模型指向已删除的模型连接时提示；保存会被服务端拒绝。
const missingDefaultModel = computed(() =>
  props.modelsLoaded && Boolean(defaultModelId.value) && !props.modelOptions.some(model => model.id === defaultModelId.value))
const guard = useEditorGuard(showAgentEditor, () => props.config)
defineExpose({ close: guard.close })
</script>

<template>
  <el-dialog :before-close="guard.beforeClose" v-model="showAgentEditor" class="editor-dialog agent-editor-dialog" modal-class="editor-overlay" width="min(920px, calc(100vw - 32px))" append-to-body destroy-on-close>
    <template #header><div class="editor-dialog-header"><div><h3>{{ isNewAgent ? '创建 Agent' : (config?.name || 'Agent 配置') }}</h3></div><el-tag effect="plain" round>{{ config?.agentId }}</el-tag></div></template>
    <div v-if="config" class="agent-editor">
      <nav class="agent-sections" aria-label="Agent 设置">
        <button type="button" :aria-pressed="tab === 'basic'" @click="tab = 'basic'">基础信息</button>
        <button type="button" :aria-pressed="tab === 'resources'" @click="tab = 'resources'">工具与知识库</button>
      </nav>
      <section v-show="tab === 'basic'">
        <el-form label-position="top" class="agent-form-grid">
          <el-form-item required label="Agent ID"><el-input v-model="config.agentId" :disabled="!isNewAgent" placeholder="例如 customer-support" /><small class="form-help">只能使用字母、数字、点、下划线或短横线。</small></el-form-item>
          <el-form-item required label="显示名称"><el-input v-model="config.name" placeholder="例如 客服助手" /></el-form-item>
          <el-form-item label="能力描述" class="span-two"><el-input v-model="config.description" type="textarea" :rows="2" placeholder="说明这个 Agent 擅长处理的请求，供意图识别 Agent 选择。" /></el-form-item>
          <el-form-item label="系统指令" class="span-two"><el-input v-model="config.config.instructions" type="textarea" :rows="4" placeholder="定义 Agent 的角色、边界和输出要求。意图识别 Agent 应要求只返回结构化选择结果。" /></el-form-item>
          <el-form-item label="默认模型"><el-select v-model="defaultModelId" :disabled="!modelsLoaded" clearable placeholder="未指定，使用内嵌模型或在聊天时选择" no-data-text="还没有模型配置，请先在 模型配置中新增"><el-option v-for="model in modelOptions" :key="model.id" :label="`${model.name || model.id} · ${model.modelId}`" :value="model.id" /></el-select><small class="form-help">聊天时仍可手动切换模型。</small><el-alert v-if="missingDefaultModel" title="默认模型不可用，请重新选择或清空。" type="warning" :closable="false" /></el-form-item>
          <el-form-item label="发布状态"><div class="agent-readonly-value"><el-tag round effect="plain">{{ config.status === 2 ? '已发布' : config.status === 1 ? '待审核' : '草稿' }}</el-tag><span>配置版本 {{ config.currentVersion || '首次保存后生成' }}</span></div></el-form-item>
        </el-form>
      </section>
      <section v-show="tab === 'resources'">
        <p class="form-help">MCP 和 Skill 的绑定立即生效。RAG 归属请在资源明细中编辑。</p>
        <slot />
      </section>
    </div>
    <template #footer><el-button @click="guard.close()">取消</el-button><el-button type="primary" :loading="savingConfig" @click="emit('save')">保存 Agent 配置</el-button></template>
  </el-dialog>
</template>
<style scoped>
.agent-sections { display: flex; gap: 24px; border-bottom: 1px solid var(--border); }
.agent-sections button { background: transparent; border: 0; border-bottom: 2px solid transparent; cursor: pointer; padding: 10px 2px; font-size: 14px; color: var(--text-muted); }
.agent-sections button[aria-pressed=true] { border-color: var(--accent); color: var(--accent-hover); font-weight: 600; }
</style>
