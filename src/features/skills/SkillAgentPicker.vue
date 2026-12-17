<script setup lang="ts">
import type { useSkillSettings } from './useSkillSettings'

const props = defineProps<{ context: ReturnType<typeof useSkillSettings> }>()
const { skillPickerOptions: pickerOptions, currentAgentId, showSkillPicker, addSkillToAgent } = props.context
</script>

<template>
  <el-dialog v-model="showSkillPicker" class="editor-dialog" modal-class="editor-overlay" title="添加 Skill" width="min(820px, calc(100vw - 32px))" append-to-body destroy-on-close>
    <p class="form-help">把 Skill 共享给「{{ currentAgentId }}」。通用的 Skill 会转为该 Agent 专属；归属其他 Agent 的 Skill 会同时归属两个 Agent。</p>
    <el-table :data="pickerOptions" max-height="440" empty-text="没有可添加的 Skill"><el-table-column label="名称" min-width="190"><template #default="scope"><strong>{{ scope.row.name || '未命名 Skill' }}</strong><small class="table-subtext">{{ scope.row.skillId }}</small></template></el-table-column><el-table-column label="说明" min-width="240" show-overflow-tooltip><template #default="scope">{{ scope.row.description }}</template></el-table-column><el-table-column label="资源" width="100"><template #default="scope">{{ scope.row.resourceCount || 0 }}</template></el-table-column><el-table-column label="操作" width="90"><template #default="scope"><el-button link type="primary" @click="addSkillToAgent(scope.row)">添加</el-button></template></el-table-column></el-table>
    <template #footer><el-button @click="showSkillPicker = false">完成</el-button></template>
  </el-dialog>
</template>
