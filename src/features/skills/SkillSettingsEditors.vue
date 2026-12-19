<script setup lang="ts">
import { useEditorGuard } from '../../shared/useEditorGuard'
import AgentBindingSelect from '../../shared/AgentBindingSelect.vue'
import type { useSkillSettings } from './useSkillSettings'

const props = defineProps<{ context: ReturnType<typeof useSkillSettings> }>()
const { agents, skillAgentIds, uploadingSkill, showSkillTextEditor, skillMarkdownDraft, skillEditorMode, skillEditorName, skillEditorDescription, skillEditorInstructions, editingSkillId, switchSkillEditorMode, saveTextSkill } = props.context
const guard = useEditorGuard(showSkillTextEditor, () => [skillAgentIds.value, skillMarkdownDraft.value, skillEditorName.value, skillEditorDescription.value, skillEditorInstructions.value])
</script>

<template>
  <el-dialog :before-close="guard.beforeClose" v-model="showSkillTextEditor" class="editor-dialog" modal-class="editor-overlay" :title="editingSkillId ? '编辑 Markdown Skill' : '新增 Markdown Skill'" width="min(820px, calc(100vw - 32px))" append-to-body destroy-on-close>
    <el-form label-position="top"><AgentBindingSelect v-model="skillAgentIds" :agents="agents" /></el-form>
    <div class="skill-editor-toolbar"><el-tag v-if="skillEditorMode === 'markdown'" type="warning" effect="plain">Markdown 源码模式</el-tag><el-button link type="primary" @click="switchSkillEditorMode">{{ skillEditorMode === 'form' ? '切换到 Markdown 源码' : '切换到表单模式' }}</el-button></div>
    <el-form v-if="skillEditorMode === 'form'" label-position="top" class="agent-form-grid">
      <el-form-item required label="Skill 名称"><el-input v-model="skillEditorName" placeholder="例如 customer-lookup" /></el-form-item>
      <el-form-item required label="Skill 说明"><el-input v-model="skillEditorDescription" placeholder="说明这个 Skill 适用的场景" /></el-form-item>
      <el-form-item label="Markdown 指令" class="span-two"><el-input v-model="skillEditorInstructions" class="skill-markdown-input" type="textarea" :rows="10" spellcheck="false" placeholder="# Instructions" /></el-form-item>
    </el-form>
    <el-input v-else v-model="skillMarkdownDraft" class="skill-markdown-input" type="textarea" :rows="14" spellcheck="false" />
    <template #footer><el-button @click="guard.close()">取消</el-button><el-button type="primary" :loading="uploadingSkill" @click="saveTextSkill">校验并保存 Skill</el-button></template>
  </el-dialog>

</template>
