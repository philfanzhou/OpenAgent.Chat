<script setup lang="ts">
import { useEditorGuard } from '../../shared/useEditorGuard'
import type { useRuntimeSettings } from './useRuntimeSettings'
const props = defineProps<{ context: ReturnType<typeof useRuntimeSettings> }>()
const { isBuiltIn, selectableProfiles, profiles, loading, draft, editing, saving, creating, load, create, edit, save, remove } = props.context
const guard = useEditorGuard(editing, () => draft.value)
</script>

<template>
  <section class="settings-section">
    <div class="section-heading"><div><span class="eyebrow">RUNTIMES</span><h3>运行时配置</h3><p>内置运行时由平台维护。可新建自定义配置，为不同任务设置单轮时限。</p></div><div class="section-actions"><el-button :loading="loading" @click="load()">刷新</el-button><el-button type="primary" @click="create">新增运行时</el-button></div></div>
    <el-table v-loading="loading" element-loading-text="正在加载运行时配置…" :aria-busy="loading"
      :data="profiles" class="capability-table" :empty-text="loading ? '' : '暂无运行时配置'">
      <el-table-column label="名称 / ID" min-width="175"><template #default="{ row }">
        <strong>{{ row.name }}</strong><small class="table-subtext">{{ row.id }}</small>
      </template></el-table-column>
      <el-table-column prop="provider" label="执行引擎" width="108" />
      <el-table-column label="单轮时限" width="110"><template #default="{ row }">{{ row.turnTimeoutSeconds }} 秒</template></el-table-column>
      <el-table-column label="状态" width="110"><template #default="{ row }">
        <el-tag v-if="row.id === 'openagent-pi' && !selectableProfiles.some(item => item.id === row.id)" type="info" round>未启用</el-tag>
        <el-tag v-else round>{{ row.id === 'openagent-opencode' ? '默认' : '可用' }}</el-tag>
      </template></el-table-column>
      <el-table-column label="操作" width="110"><template #default="{ row }">
        <span v-if="isBuiltIn(row.id)" class="runtime-readonly">内置 · 只读</span>
        <template v-else><el-button link @click="edit(row)">编辑</el-button><el-button link type="danger" @click="remove(row)">删除</el-button></template>
      </template></el-table-column>
    </el-table>
  </section>
  <el-dialog class="editor-dialog" modal-class="editor-overlay" :before-close="guard.beforeClose" v-model="editing" :title="creating ? '新增运行时' : '编辑运行时'" width="560px" append-to-body :close-on-click-modal="false">
    <el-form label-position="top">
      <el-form-item required label="运行时 ID"><el-input v-model="draft.id" :disabled="!creating" placeholder="例如 local-opencode" /></el-form-item>
      <el-form-item required label="名称"><el-input v-model="draft.name" placeholder="例如 本机 OpenCode" /></el-form-item>
      <el-form-item required label="运行时类型"><el-select v-model="draft.provider" style="width:100%"><el-option label="OpenCode" value="OpenCode" /><el-option label="Claude Code（暂未开放）" value="ClaudeCode" disabled /><el-option label="Codex CLI（暂未开放）" value="Codex" disabled /><el-option label="Gemini CLI（暂未开放）" value="Gemini" disabled /></el-select></el-form-item>
      <el-form-item required label="单轮时限（秒）"><el-input-number v-model="draft.turnTimeoutSeconds" :min="1" :max="86400" /><small class="form-help">实际时限同时受服务器上限约束。</small></el-form-item>
    </el-form>
    <template #footer><el-button @click="guard.close()">取消</el-button><el-button type="primary" :loading="saving" @click="save">保存运行时</el-button></template>
  </el-dialog>
</template>
