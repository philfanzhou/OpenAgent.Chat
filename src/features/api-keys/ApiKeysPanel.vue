<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import { ElMessage, ElMessageBox } from 'element-plus'
import { apiKeyApi, type ApiKeyRecord, type CreateApiKeyResult } from './api'

/**
 * API Key 管理面板。
 * 明文 Key 只在创建时显示一次（后端只存 SHA256 哈希），因此创建后弹出一个
 * 必须手动关闭的对话框，提示复制保存；关掉之后无法再次查看。
 */
const keys = ref<ApiKeyRecord[]>([])
const loading = ref(false)
const error = ref<string | null>(null)
const creating = ref(false)

const showCreate = ref(false)
const createForm = ref({ name: '', username: '', expiresInDays: 30 })
const created = ref<CreateApiKeyResult | null>(null)
const copied = ref(false)

const enabledCount = computed(() => keys.value.filter(k => k.isEnabled).length)

function fmtDate(iso?: string | null): string {
  if (!iso) return '永不'
  return new Date(iso).toLocaleString('zh-CN', { year: 'numeric', month: '2-digit', day: '2-digit' })
}

function isExpired(k: ApiKeyRecord): boolean {
  return !!k.expiresAt && new Date(k.expiresAt).getTime() < Date.now()
}

function statusOf(k: ApiKeyRecord): { label: string; type: 'success' | 'danger' | 'info' | 'warning' } {
  if (!k.isEnabled) return { label: '已吊销', type: 'danger' }
  if (isExpired(k)) return { label: '已过期', type: 'warning' }
  return { label: '启用中', type: 'success' }
}

async function load(): Promise<void> {
  loading.value = true
  error.value = null
  try {
    keys.value = await apiKeyApi.list()
  } catch (e) {
    error.value = e instanceof Error ? e.message : String(e)
  } finally {
    loading.value = false
  }
}

function openCreate(): void {
  createForm.value = { name: '', username: '', expiresInDays: 30 }
  showCreate.value = true
}

async function submitCreate(): Promise<void> {
  const name = createForm.value.name.trim()
  if (!name) { ElMessage.warning('请填写用途名称'); return }
  creating.value = true
  try {
    created.value = await apiKeyApi.create({
      name,
      username: createForm.value.username.trim() || undefined,
      expiresInDays: createForm.value.expiresInDays > 0 ? createForm.value.expiresInDays : undefined,
    })
    showCreate.value = false
    copied.value = false
    await load()
  } catch (e) {
    ElMessage.error(e instanceof Error ? e.message : String(e))
  } finally {
    creating.value = false
  }
}

async function copyPlain(): Promise<void> {
  if (!created.value) return
  try {
    await navigator.clipboard.writeText(created.value.plainKey)
    copied.value = true
    ElMessage.success('已复制 API Key')
  } catch {
    ElMessage.warning('无法访问剪贴板，请手动选择复制')
  }
}

async function toggle(k: ApiKeyRecord): Promise<void> {
  if (k.isEnabled) {
    try {
      await ElMessageBox.confirm(`吊销后使用该 Key 的系统会立刻收到 401，且无法恢复。确定吊销「${k.name}」？`, '吊销 API Key', {
        type: 'warning', confirmButtonText: '吊销', cancelButtonText: '取消',
      })
    } catch { return }
  }
  try {
    await apiKeyApi.setEnabled(k.apiKeyId, !k.isEnabled)
    await load()
  } catch (e) {
    ElMessage.error(e instanceof Error ? e.message : String(e))
  }
}

async function remove(k: ApiKeyRecord): Promise<void> {
  try {
    await ElMessageBox.confirm(`将彻底删除「${k.name}」的记录（建议优先使用吊销）。继续？`, '删除 API Key', {
      type: 'warning', confirmButtonText: '删除', cancelButtonText: '取消',
    })
  } catch { return }
  try {
    await apiKeyApi.remove(k.apiKeyId)
    await load()
  } catch (e) {
    ElMessage.error(e instanceof Error ? e.message : String(e))
  }
}

onMounted(load)
</script>

<template>
  <section class="settings-section api-keys">
    <div class="section-heading">
      <div>
        <h3>API Key <small>{{ keys.length }}</small></h3>
        <p>为外部子系统签发 Bearer Key 调用 Agent。明文只在创建时显示一次，服务端只保存哈希。</p>
      </div>
      <div class="heading-actions">
        <el-tag v-if="enabledCount" type="success" effect="plain">{{ enabledCount }} 个启用中</el-tag>
        <el-button type="primary" size="small" @click="openCreate">新建 Key</el-button>
      </div>
    </div>

    <el-alert v-if="error" type="error" :closable="false" :title="`加载失败：${error}`" show-icon />
    <el-alert v-else-if="!loading && !keys.length" type="info" :closable="false"
      title="还没有 API Key。新建后把明文 Key 以 Authorization: Bearer <key> 的形式交给调用方。" />

    <el-table v-else v-loading="loading" :data="keys" size="small" empty-text="暂无 API Key">
      <el-table-column label="名称" min-width="160">
        <template #default="{ row }"><strong>{{ row.name }}</strong></template>
      </el-table-column>
      <el-table-column label="身份 (UserId)" min-width="200" prop="userId" show-overflow-tooltip />
      <el-table-column label="权限范围" min-width="180" prop="scopes" show-overflow-tooltip />
      <el-table-column label="状态" width="100">
        <template #default="{ row }">
          <el-tag :type="statusOf(row).type" size="small" effect="light">{{ statusOf(row).label }}</el-tag>
        </template>
      </el-table-column>
      <el-table-column label="创建时间" width="150">
        <template #default="{ row }">{{ fmtDate(row.createdAt) }}</template>
      </el-table-column>
      <el-table-column label="过期" width="150">
        <template #default="{ row }">{{ fmtDate(row.expiresAt) }}</template>
      </el-table-column>
      <el-table-column label="操作" width="150" fixed="right">
        <template #default="{ row }">
          <el-button link size="small" :type="row.isEnabled ? 'danger' : 'success'" @click="toggle(row)">
            {{ row.isEnabled ? '吊销' : '重新启用' }}
          </el-button>
          <el-button link size="small" type="info" @click="remove(row)">删除</el-button>
        </template>
      </el-table-column>
    </el-table>

    <!-- 新建 -->
    <el-dialog v-model="showCreate" title="新建 API Key" width="460px" append-to-body>
      <el-form label-width="90px" label-position="left">
        <el-form-item label="用途名称" required>
          <el-input v-model="createForm.name" placeholder="例如：ERP 系统集成" maxlength="256" />
        </el-form-item>
        <el-form-item label="显示用户名">
          <el-input v-model="createForm.username" placeholder="可选，便于在会话/审计中识别" maxlength="256" />
        </el-form-item>
        <el-form-item label="有效期(天)">
          <el-input-number v-model="createForm.expiresInDays" :min="0" :max="3650" />
          <div class="field-hint">0 表示永不过期；建议 90 天并定期轮换</div>
        </el-form-item>
      </el-form>
      <template #footer>
        <el-button @click="showCreate = false">取消</el-button>
        <el-button type="primary" :loading="creating" @click="submitCreate">创建</el-button>
      </template>
    </el-dialog>

    <!-- 创建结果：明文只此一次 -->
    <el-dialog :model-value="!!created" title="API Key 已创建" width="560px" append-to-body
      :close-on-click-modal="false" @close="created = null">
      <el-alert type="warning" :closable="false" show-icon
        title="请立即复制保存：关闭后无法再次查看明文，只能吊销后重建。" />
      <div class="plain-key">
        <code>{{ created?.plainKey }}</code>
        <el-button size="small" type="primary" plain @click="copyPlain">{{ copied ? '已复制' : '复制' }}</el-button>
      </div>
      <div class="usage">
        <div class="usage-title">调用方式</div>
        <pre>{{ created?.usage }}</pre>
        <pre>curl -H "{{ created?.usage }}" https://&lt;platform&gt;/api/v1/agent/agents</pre>
      </div>
      <template #footer>
        <el-button type="primary" @click="created = null">我已保存</el-button>
      </template>
    </el-dialog>
  </section>
</template>

<style scoped>
.api-keys .heading-actions { display: flex; align-items: center; gap: 10px; }
.api-keys .el-alert { margin: 12px 0; }
.api-keys .el-table { margin-top: 12px; }
.api-keys .field-hint { margin-left: 10px; color: var(--text-faint); font-size: 12px; }
.api-keys .plain-key { display: flex; align-items: center; gap: 10px; margin: 16px 0; padding: 12px;
  border: 1px solid var(--border); border-radius: var(--r-sm); background: var(--bg-subtle); }
.api-keys .plain-key code { flex: 1; min-width: 0; overflow-wrap: anywhere; font-family: var(--font-mono); font-size: 13px; }
.api-keys .usage-title { color: var(--text-muted); font-size: 12px; margin-bottom: 6px; }
.api-keys pre { margin: 0 0 8px; padding: 10px 12px; border-radius: var(--r-xs); background: var(--bg);
  font-family: var(--font-mono); font-size: 12px; white-space: pre-wrap; overflow-wrap: anywhere; }
</style>
