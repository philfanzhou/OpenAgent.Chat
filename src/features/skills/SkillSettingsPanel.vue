<script setup lang="ts">
import { useTemplateRef } from 'vue'
import ResourceCatalog from '../../shared/ResourceCatalog.vue'
import { describeResourceOwners } from '../../shared/agentOwnership'
import { publishStatuses } from '../../shared/publishStatus'
import WorkspaceIcon from '../../shared/WorkspaceIcon.vue'
import type { useSkillSettings } from './useSkillSettings'

const props = defineProps<{ active: boolean; context: ReturnType<typeof useSkillSettings> }>()
const { skillCatalog, agents, uploadingSkill, loadSkillCatalog, openSkillTextEditor, editSkill, uploadSkillPackage, deleteSkillCatalog, changingSkillStatus, setSkillStatus } = props.context
const statusOptions = Object.fromEntries(publishStatuses.entries())
const packageInput = useTemplateRef<HTMLInputElement>('packageInput')
</script>
<template>
  <input ref="packageInput" type="file" hidden accept=".zip,.md" @change="uploadSkillPackage" />
  <ResourceCatalog kind="Skill" :items="active ? skillCatalog : []" :item-key="item => item.skillId" @refresh="loadSkillCatalog"
    summary="可直接调整发布状态。状态仅标记进度，不影响 Agent 调用。"
    placeholder="搜索名称、ID、用途或文件名" :search="item => [item.name, item.skillId, item.description, item.packageFileName, item.source, item.packageFormat]"
    :filters="[
      { label: '文件类型', options: { zip: 'ZIP', md: 'Markdown' }, value: item => item.packageFileName?.split('.').pop()?.toLowerCase() || '' },
      { label: '发布状态', options: statusOptions, value: item => String(item.status ?? 2) },
    ]">
    <template #create>
      <el-button :loading="uploadingSkill" @click="packageInput?.click()">上传 ZIP / MD</el-button>
      <el-button type="primary" @click="openSkillTextEditor()">＋ 编写 Skill</el-button>
    </template>
    <template #columns><span>名称 / 标识</span><span>用途说明</span><span>来源文件</span><span>发布状态 / 版本</span><span>绑定 Agent</span><span>操作</span></template>
    <template #default="{ item }">
      <div class="catalog-name"><i class="violet"><WorkspaceIcon name="skill" /></i>
        <div><strong :title="item.name">{{ item.name || item.skillId }}</strong>
          <span v-if="item.name && item.name !== item.skillId" :title="item.skillId">{{ item.skillId }}</span>
        </div>
      </div>
      <span class="overview-description" :title="item.description">{{ item.description || '暂无说明' }}</span>
      <div class="catalog-source">
        <span class="catalog-model" :title="item.packageFileName || ''">{{ item.packageFileName || '未记录文件名' }}</span>
        <small :title="[item.source, item.packageFormat].filter(Boolean).join(' · ')">{{ item.resourceCount ?? 0 }} 个资源<span v-if="item.enabled === false" class="catalog-warning"> · 已停用</span></small>
      </div>
      <div class="catalog-source" :title="item.canEditDefinition === false ? '仅可调整有权限管理的 Agent 绑定' : undefined">
        <el-select size="small" :aria-label="item.skillId + ' 发布状态'" :model-value="item.status ?? 2"
          :disabled="item.canEditDefinition === false || changingSkillStatus.has(item.skillId)"
          @change="setSkillStatus(item, $event)">
          <el-option v-for="(label, value) in publishStatuses" :key="value" :label="label" :value="value" />
        </el-select>
        <small class="catalog-model">版本 {{ item.currentVersion || '1' }}</small>
      </div>
      <span class="catalog-model" :title="describeResourceOwners(item, agents)">{{ describeResourceOwners(item, agents) }}</span>
      <div class="catalog-actions">
        <el-button link :disabled="changingSkillStatus.has(item.skillId)" @click="editSkill(item)">{{ item.canEditDefinition === false ? '调整绑定' : '编辑' }}</el-button>
        <button v-if="item.canEditDefinition !== false" type="button" class="catalog-icon" aria-label="删除 Skill" title="删除 Skill" :disabled="changingSkillStatus.has(item.skillId)" @click="deleteSkillCatalog(item)"><WorkspaceIcon name="trash" /></button>
      </div>
    </template>
  </ResourceCatalog>
</template>
