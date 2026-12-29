<script setup lang="ts">
import { isImageProfile, type useModelSettings } from './useModelSettings'

const props = defineProps<{ context: ReturnType<typeof useModelSettings> }>()
const { llmProfiles, loadingLlmProfiles, showLlmEditor, loadLlmProfiles, selectLlm, newLlm, editLlm, deleteLlm, testLlm } = props.context
</script>

<template>
<section class="settings-section"><div class="section-heading"><div><span class="eyebrow">MODEL PROFILES</span><h3>模型配置</h3><p>管理当前租户的聊天模型连接。可为 Agent 设置默认聊天模型，用户仍可在聊天时切换。</p></div><div class="section-actions"><el-button :loading="loadingLlmProfiles" @click="loadLlmProfiles">刷新</el-button><el-button type="primary" plain @click="newLlm">新增配置</el-button></div></div>
  <el-table v-loading="loadingLlmProfiles" element-loading-text="正在加载模型配置…" :aria-busy="loadingLlmProfiles"
    :data="llmProfiles" class="capability-table" :empty-text="loadingLlmProfiles ? '' : '还没有模型配置'">
    <el-table-column label="名称" min-width="140"><template #default="scope"><strong>{{ scope.row.name }}</strong><small class="table-subtext">{{ scope.row.id }}</small></template></el-table-column>
    <el-table-column label="模型" min-width="150"><template #default="scope">{{ scope.row.modelId }}</template></el-table-column>
    <el-table-column label="能力" width="110"><template #default="scope"><el-tag size="small" round>{{ isImageProfile(scope.row) ? '图片生成' : scope.row.modality === 'Multimodal' ? '多模态' : '文本' }}</el-tag></template></el-table-column>
    <el-table-column label="上下文" width="120"><template #default="scope">{{ isImageProfile(scope.row) ? '—' : scope.row.contextTokens.toLocaleString() }}</template></el-table-column>
    <el-table-column label="温度" width="76"><template #default="scope">{{ isImageProfile(scope.row) ? '—' : scope.row.temperature }}</template></el-table-column>
    <el-table-column label="协议" width="160"><template #default="scope"><el-tag size="small" round>{{ scope.row.format }}</el-tag></template></el-table-column>
    <el-table-column label="Endpoint" min-width="200" show-overflow-tooltip><template #default="scope">{{ scope.row.endpoint }}</template></el-table-column>
    <el-table-column label="密钥" width="100"><template #default>已保护</template></el-table-column>
    <el-table-column label="操作" width="160" fixed="right"><template #default="scope">
      <span v-if="isImageProfile(scope.row)">通过 API 管理</span>
      <template v-else><el-button link type="primary" @click="editLlm(scope.$index)">编辑</el-button><el-button link @click="selectLlm(scope.$index); testLlm(); showLlmEditor = true">测试</el-button><el-button link type="danger" @click="selectLlm(scope.$index); deleteLlm()">删除</el-button></template>
    </template></el-table-column>
  </el-table>
</section>
</template>
