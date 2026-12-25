<script setup lang="ts">
import { useTemplateRef } from 'vue'
import ResourceCatalog from '../../shared/ResourceCatalog.vue'
import { describeResourceOwners } from '../../shared/agentOwnership'
import WorkspaceIcon from '../../shared/WorkspaceIcon.vue'
import type { useSkillSettings } from './useSkillSettings'

const props = defineProps<{ context: ReturnType<typeof useSkillSettings> }>()
const { skillCatalog, agents, uploadingSkill, loadSkillCatalog, openSkillTextEditor, editSkill, uploadSkillPackage, deleteSkillCatalog } = props.context
const packageInput = useTemplateRef<HTMLInputElement>('packageInput')
</script>
<template>
  <input ref="packageInput" type="file" hidden accept=".zip,.md" @change="uploadSkillPackage" />
  <ResourceCatalog kind="Skill" :items="skillCatalog" :item-key="item => item.skillId" @refresh="loadSkillCatalog"
    summary="可按文件类型和状态筛选，在编辑页管理技能内容与绑定的 Agent。"
    placeholder="搜索名称、ID、用途或文件名" :search="item => [item.name, item.skillId, item.description, item.packageFileName, item.source, item.packageFormat]"
    :filters="[
      { label: '文件类型', options: { zip: 'ZIP', md: 'Markdown' }, value: item => item.packageFileName?.split('.').pop()?.toLowerCase() || '' },
      { label: '状态', options: { true: '已启用', false: '已停用' }, value: item => String(item.enabled) },
    ]">
    <template #create>
      <el-button :loading="uploadingSkill" @click="packageInput?.click()">上传 ZIP / MD</el-button>
      <el-button type="primary" @click="openSkillTextEditor()">＋ 编写 Skill</el-button>
    </template>
    <template #columns><span>名称 / 标识</span><span>用途说明</span><span>来源文件</span><span>状态</span><span>绑定 Agent</span><span>操作</span></template>
    <template #default="{ item }">
      <div class="catalog-name"><i class="violet"><WorkspaceIcon name="skill" /></i>
        <div><strong :title="item.name">{{ item.name || item.skillId }}</strong>
          <span v-if="item.name && item.name !== item.skillId" :title="item.skillId">{{ item.skillId }}</span>
        </div>
      </div>
      <span class="overview-description" :title="item.description">{{ item.description || '暂无说明' }}</span>
      <div class="catalog-source">
        <span class="catalog-model" :title="item.packageFileName || ''">{{ item.packageFileName || '未记录文件名' }}</span>
        <small :title="[item.source, item.packageFormat].filter(Boolean).join(' · ')">{{ item.resourceCount ?? 0 }} 个资源</small>
      </div>
      <span>{{ item.enabled ? '已启用' : '已停用' }}</span>
      <span class="catalog-model" :title="describeResourceOwners(item, agents)">{{ describeResourceOwners(item, agents) }}</span>
      <div class="catalog-actions">
        <el-button link @click="editSkill(item)">编辑</el-button>
        <button type="button" class="catalog-icon" aria-label="删除 Skill" title="删除 Skill" @click="deleteSkillCatalog(item)"><WorkspaceIcon name="trash" /></button>
      </div>
    </template>
  </ResourceCatalog>
</template>
