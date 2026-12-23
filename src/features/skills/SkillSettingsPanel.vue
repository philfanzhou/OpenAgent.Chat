<script setup lang="ts">
import { useTemplateRef } from 'vue'
import ResourceCatalog from '../../shared/ResourceCatalog.vue'
import WorkspaceIcon from '../../shared/WorkspaceIcon.vue'
import type { useSkillSettings } from './useSkillSettings'

const props = defineProps<{ context: ReturnType<typeof useSkillSettings> }>()
const { skillCatalog, agents, uploadingSkill, loadSkillCatalog, openSkillTextEditor, editSkill, uploadSkillPackage, deleteSkillCatalog } = props.context
const packageInput = useTemplateRef<HTMLInputElement>('packageInput')

function chooseSkillPackage(agentId?: string) {
  const input = packageInput.value
  if (!input) return
  input.onchange = event => { void uploadSkillPackage(event, agentId) }
  input.click()
}
</script>
<template>
  <input ref="packageInput" type="file" hidden accept=".zip,.md" />
  <ResourceCatalog kind="Skill" :items="skillCatalog" :agents="agents" :item-key="item => item.skillId"
    :metadata="item => [item.packageFormat || '—', item.source || '—']"
    :detail="item => item.description || ''" :source-file="item => item.packageFileName || ''" @refresh="loadSkillCatalog">
    <template #content="{ item }">{{ item.resourceCount ?? 0 }} 个资源 · {{ item.enabled ? '已启用' : '已停用' }}</template>
    <template #create="{ agentId }">
      <el-button :loading="uploadingSkill" @click="chooseSkillPackage(agentId)">上传 ZIP / MD</el-button>
      <el-button type="primary" @click="openSkillTextEditor(agentId)">＋ 编写 Skill</el-button>
    </template>
    <template #default="{ item }">
      <el-button link @click="editSkill(item)">编辑</el-button>
      <button type="button" class="catalog-icon" aria-label="删除 Skill" title="删除 Skill" @click="deleteSkillCatalog(item)"><WorkspaceIcon name="trash" /></button>
    </template>
  </ResourceCatalog>
</template>
