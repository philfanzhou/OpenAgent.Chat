<script setup lang="ts">
import ResourceCatalog from '../../shared/ResourceCatalog.vue'
import WorkspaceIcon from '../../shared/WorkspaceIcon.vue'
import type { useSkillSettings } from './useSkillSettings'

const props = defineProps<{ context: ReturnType<typeof useSkillSettings> }>()
const { skillCatalog, agents, uploadingSkill, skillPackageInput, loadSkillCatalog, chooseSkillPackage, openSkillTextEditor, editSkill, uploadSkillPackage, deleteSkillCatalog } = props.context
</script>
<template>
  <input ref="skillPackageInput" type="file" hidden accept=".zip,.md" @change="uploadSkillPackage" />
  <ResourceCatalog kind="Skill" :items="skillCatalog" :agents="agents" :item-key="item => item.skillId"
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
