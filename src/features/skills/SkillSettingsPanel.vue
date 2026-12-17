<script setup lang="ts">
import { computed } from 'vue'
import { UNASSIGNED_GROUP_ID, describeResourceOwners, groupResourcesByAgent } from '../../shared/agentOwnership'
import type { useSkillSettings } from './useSkillSettings'

const props = defineProps<{ context: ReturnType<typeof useSkillSettings> }>()
const { skillCatalog, agents, uploadingSkill, skillPackageInput, loadSkillCatalog, chooseSkillPackage, openSkillTextEditor, editSkill, uploadSkillPackage, deleteSkillCatalog, openSkillOwnership } = props.context
const groups = computed(() => groupResourcesByAgent(skillCatalog.value, agents.value, { includeEmpty: true }))
</script>

<template>
  <section class="settings-section"><div class="section-heading"><div><span class="eyebrow">SKILL CATALOG</span><h3>Skill 配置</h3><p>Skill 按归属的 Agent 分组：通用的对所有 Agent 可用，指定 Agent 的只对它们可用，未归类的不生效。</p></div><div class="section-actions"><input ref="skillPackageInput" type="file" hidden accept=".zip,.md" @change="uploadSkillPackage" /><el-button @click="loadSkillCatalog">刷新</el-button></div></div>
    <div class="resource-groups">
      <article v-for="group in groups" :key="group.key" class="resource-group">
        <div class="resource-group-heading"><div><strong>{{ group.title }}</strong><small>{{ group.description }} · {{ group.items.length }} 项</small></div><div v-if="group.key !== UNASSIGNED_GROUP_ID" class="section-actions"><el-button link type="primary" :loading="uploadingSkill" @click="chooseSkillPackage(group.key)">上传 ZIP / MD</el-button><el-button link type="primary" @click="openSkillTextEditor(group.key)">手动填写</el-button></div></div>
        <el-table :data="group.items" class="capability-table" empty-text="暂无 Skill"><el-table-column label="名称" min-width="180"><template #default="scope"><strong>{{ scope.row.name }}</strong><small class="table-subtext">{{ scope.row.skillId }}</small></template></el-table-column><el-table-column label="说明" min-width="220" show-overflow-tooltip><template #default="scope">{{ scope.row.description }}</template></el-table-column><el-table-column label="内容" width="110"><template #default="scope">{{ scope.row.resourceCount || 0 }} 资源</template></el-table-column><el-table-column label="归属" min-width="140" show-overflow-tooltip><template #default="scope">{{ describeResourceOwners(scope.row, agents) }}</template></el-table-column><el-table-column label="操作" width="220" fixed="right"><template #default="scope"><el-button link type="primary" @click="editSkill(scope.row)">编辑</el-button><el-button link type="primary" @click="openSkillOwnership(scope.row)">归属</el-button><el-button link type="danger" @click="deleteSkillCatalog(scope.row)">删除</el-button></template></el-table-column></el-table>
      </article>
    </div>
  </section>
</template>
