<script setup lang="ts">
import { computed } from 'vue'
import { ElRadioButton, ElRadioGroup } from 'element-plus'
import { useEditorGuard } from '../../shared/useEditorGuard'
import AgentBindingSelect from '../../shared/AgentBindingSelect.vue'
import { publishStatuses } from '../../shared/publishStatus'
import type { useSkillSettings } from './useSkillSettings'

const props = defineProps<{ context: ReturnType<typeof useSkillSettings> }>()
const { agents, skillAgentIds, uploadingSkill, showSkillTextEditor, skillMarkdownDraft, skillEditorMode, skillEditorName, skillEditorDescription, skillEditorInstructions, editingSkill, skillBindingsOnly, skillEditorStatus, switchSkillEditorMode, saveTextSkill } = props.context
const title = computed(() => skillBindingsOnly.value ? `调整 Skill 可用范围 · ${editingSkill.value?.skillId}` : editingSkill.value ? `编辑 Skill · ${editingSkill.value.skillId}` : '新增 Markdown Skill')
const guard = useEditorGuard(showSkillTextEditor, () => [skillAgentIds.value, skillEditorStatus.value, skillMarkdownDraft.value, skillEditorName.value, skillEditorDescription.value, skillEditorInstructions.value])
</script>

<template>
  <el-dialog :before-close="guard.beforeClose" v-model="showSkillTextEditor" class="editor-dialog" modal-class="editor-overlay" :title="title" width="min(820px, calc(100vw - 32px))" append-to-body destroy-on-close>
    <el-form label-position="top" :class="{ 'agent-form-grid': !skillBindingsOnly }" :disabled="uploadingSkill">
      <AgentBindingSelect v-model="skillAgentIds" :agents="agents" :bindings-only="skillBindingsOnly" />
      <el-form-item v-if="!skillBindingsOnly" label="发布状态">
        <el-radio-group v-model="skillEditorStatus" class="skill-status" aria-label="发布状态">
          <el-radio-button v-for="(label, value) in publishStatuses" :key="value" :value="value">{{ label }}</el-radio-button>
        </el-radio-group>
        <small class="form-help skill-status-help">状态仅标记进度，不影响 Agent 调用。</small>
      </el-form-item>
    </el-form>
    <template v-if="!skillBindingsOnly">
      <div class="skill-editor-toolbar"><el-tag v-if="skillEditorMode === 'markdown'" type="warning" effect="plain">Markdown 源码模式</el-tag><el-button link type="primary" :disabled="uploadingSkill" @click="switchSkillEditorMode">{{ skillEditorMode === 'form' ? '切换到 Markdown 源码' : '切换到表单模式' }}</el-button></div>
      <el-form v-if="skillEditorMode === 'form'" label-position="top" class="agent-form-grid" :disabled="uploadingSkill">
        <el-form-item required label="Skill 名称"><el-input v-model="skillEditorName" placeholder="例如 customer-lookup" /></el-form-item>
        <el-form-item required label="Skill 说明"><el-input v-model="skillEditorDescription" placeholder="说明这个 Skill 适用的场景" /></el-form-item>
        <el-form-item label="Markdown 指令" class="span-two"><el-input v-model="skillEditorInstructions" class="skill-markdown-input" type="textarea" :rows="10" spellcheck="false" placeholder="# Instructions" /></el-form-item>
      </el-form>
      <el-input v-else v-model="skillMarkdownDraft" :disabled="uploadingSkill" class="skill-markdown-input" type="textarea" :rows="14" spellcheck="false" />
    </template>
    <template #footer>
      <div class="skill-footer">
        <span class="skill-version">{{ editingSkill ? '版本 ' + (editingSkill.currentVersion || '1') + ' · 保存后自动递增' : '首次保存后生成版本 1' }}</span>
        <div>
          <el-button @click="guard.close()">取消</el-button>
          <el-button type="primary" :loading="uploadingSkill" :disabled="skillBindingsOnly && !skillAgentIds.length" @click="saveTextSkill">{{ skillBindingsOnly ? '保存范围' : '校验并保存 Skill' }}</el-button>
        </div>
      </div>
    </template>
  </el-dialog>
</template>
<style scoped>
.skill-status { --el-color-primary: var(--accent-hover); }
.skill-status-help { width: 100%; }
.skill-footer { display: flex; align-items: center; justify-content: flex-end; gap: 8px; flex-wrap: wrap; }
.skill-version { margin-right: auto; color: var(--text-muted); font-size: 12px; }
</style>
