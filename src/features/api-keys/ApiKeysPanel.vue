<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import { ElMessage, ElMessageBox } from 'element-plus'
import { apiKeyApi, type ApiKeyRecord, type CreateApiKeyResult } from './api'

/**
 * API Key 管理面板。
 * 明文 Key 只在创建时显示一次（后端只存 SHA256 哈希），因此创建后弹出一个
 * 明文按租户加密存储，之后可在列表中随时「查看」。
 */
const keys = ref<ApiKeyRecord[]>([])
const loading = ref(false)
const error = ref<string | null>(null)
const creating = ref(false)

const showCreate = ref(false)
const createForm = ref({ name: '', username: '', expiresInDays: 30 })
/** 权限范围：本期固定这两个，UI 上做成可勾选的选项而不是自由文本。 */
const scopeOptions = [
  { value: 'agent.execute', label: '执行 Agent', desc: '调用 /chat、/chat/stream、取消等 Agent 接口' },
  { value: 'model.invoke', label: '直接调用模型', desc: '不经 Agent 直接推理（一般不需要）' },
]
const createScopes = ref<string[]>(['agent.execute', 'model.invoke'])
const created = ref<CreateApiKeyResult | null>(null)
const copied = ref(false)
/** 「查看」对话框：正在查看的 Key 及其明文（打开时向后端单独拉取）。 */
const viewing = ref<ApiKeyRecord | null>(null)
const viewPlain = ref<string | null>(null)
const viewLoading = ref(false)
const viewCopied = ref(false)
/** 调用方法默认折叠，点「显示调用方法」展开，保持弹窗简洁。 */
const showCall = ref(false)

const enabledCount = computed(() => keys.value.filter(k => k.isEnabled).length)

/** 当前页面的 API 入口，随访问入口自动适配（公网域名 / 本机 127.0.0.1 都正确）。 */
const apiBase = computed(() => `${location.protocol}//${location.host}`)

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

async function openView(k: ApiKeyRecord): Promise<void> {
  viewing.value = k
  viewPlain.value = null
  viewCopied.value = false
  showCall.value = false
  viewLoading.value = true
  try {
    viewPlain.value = (await apiKeyApi.get(k.apiKeyId)).plainKey
  } catch (e) {
    ElMessage.error(e instanceof Error ? e.message : String(e))
  } finally {
    viewLoading.value = false
  }
}

async function copyViewPlain(): Promise<void> {
  if (!viewPlain.value) return
  try {
    await navigator.clipboard.writeText(viewPlain.value)
    viewCopied.value = true
    ElMessage.success('已复制')
  } catch {
    ElMessage.warning('无法访问剪贴板，请手动选择复制')
  }
}

async function submitCreate(): Promise<void> {
  const name = createForm.value.name.trim()
  if (!name) { ElMessage.warning('请填写用途名称'); return }
  if (!createScopes.value.length) { ElMessage.warning('至少勾选一项权限范围'); return }
  creating.value = true
  try {
    created.value = await apiKeyApi.create({
      name,
      username: createForm.value.username.trim() || undefined,
      scopes: createScopes.value.join(' '),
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
        <p>为外部子系统签发 Bearer Key 调用 Agent。随时可「查看」明文并复制给调用方。</p>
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
      <el-table-column label="操作" width="200" fixed="right">
        <template #default="{ row }">
          <el-button link size="small" type="primary" @click="openView(row)">查看</el-button>
          <el-button link size="small" :type="row.isEnabled ? 'danger' : 'success'" @click="toggle(row)">
            {{ row.isEnabled ? '吊销' : '重新启用' }}
          </el-button>
          <el-button link size="small" type="info" @click="remove(row)">删除</el-button>
        </template>
      </el-table-column>
    </el-table>

    <!-- 查看 Key：明文 + 调用信息 -->
    <el-dialog :model-value="!!viewing" :title="viewing?.name ?? ''" width="640px" append-to-body class="oa-apikey-dialog" @close="viewing = null">
      <div v-if="viewing" v-loading="viewLoading" class="oa-akdl">
        <div v-if="viewPlain" class="oa-akdl-plain">
          <code>{{ viewPlain }}</code>
          <el-button size="small" :type="viewCopied ? 'success' : 'primary'" plain @click="copyViewPlain">{{ viewCopied ? '已复制' : '复制' }}</el-button>
        </div>
        <el-alert v-else-if="!viewLoading" type="warning" :closable="false" show-icon
          title="此 Key 创建于「明文可查看」功能上线前，无法找回明文。如需查看，请删除后重建。" />
        <dl class="oa-akdl-grid">
          <dt>API 入口</dt><dd><code>{{ apiBase }}</code></dd>
          <dt>身份</dt><dd>{{ viewing.userId }}</dd>
          <dt>权限范围</dt><dd><code>{{ viewing.scopes || 'agent.execute model.invoke' }}</code></dd>
          <dt>状态</dt><dd><el-tag :type="viewing.isEnabled ? 'success' : 'danger'" size="small">{{ viewing.isEnabled ? '启用中' : '已吊销' }}</el-tag></dd>
        </dl>
        <div v-if="viewPlain">
          <el-button size="small" plain @click="showCall = !showCall">{{ showCall ? '收起调用方法' : '显示调用方法' }}</el-button>
          <div v-if="showCall" class="oa-akdl-sec">
            <div class="oa-akdl-sec-title">调用方法（整段复制即可运行）</div>
            <pre class="oa-akdl-pre">KEY={{ viewPlain }}
BASE={{ apiBase }}
curl -X POST "$BASE/api/v1/agent/chat" \
  -H "Authorization: Bearer $KEY" \
  -H "Content-Type: application/json" \
  -d '{"message":"…","context":{"agentId":"ry-solve"}}'</pre>
            <div class="oa-akdl-hint">agentId 可换成任意 Agent，清单见 API 请求文档 §3.1；多轮对话带上响应里的 conversationId。</div>
          </div>
        </div>
      </div>
      <template #footer><el-button @click="viewing = null">关闭</el-button></template>
    </el-dialog>

    <!-- 新建 -->
    <el-dialog v-model="showCreate" title="新建 API Key" width="540px" append-to-body class="oa-apikey-dialog">
      <el-form label-width="90px" label-position="left" class="oa-akdl">
        <el-form-item label="用途名称" required>
          <el-input v-model="createForm.name" placeholder="例如：ERP 系统集成" maxlength="256" />
        </el-form-item>
        <el-form-item label="显示用户名">
          <el-input v-model="createForm.username" placeholder="可选，便于在会话 / 审计中识别" maxlength="256" />
        </el-form-item>
        <el-form-item label="权限范围" required>
          <el-checkbox-group v-model="createScopes" class="oa-akdl-scopes">
            <el-checkbox v-for="s in scopeOptions" :key="s.value" :value="s.value" border>
              <span class="oa-akdl-scope-label">{{ s.label }}</span>
              <span class="oa-akdl-scope-desc">{{ s.desc }}</span>
            </el-checkbox>
          </el-checkbox-group>
        </el-form-item>
        <el-form-item label="有效期">
          <el-input-number v-model="createForm.expiresInDays" :min="0" :max="3650" />
          <div class="oa-akdl-hint">单位：天。0 表示永不过期；建议 90 天并定期轮换。</div>
        </el-form-item>
      </el-form>
      <template #footer>
        <el-button @click="showCreate = false">取消</el-button>
        <el-button type="primary" :loading="creating" @click="submitCreate">创建</el-button>
      </template>
    </el-dialog>

    <!-- 创建结果：明文只此一次 -->
    <el-dialog :model-value="!!created" title="API Key 已创建" width="640px" append-to-body class="oa-apikey-dialog"
      :close-on-click-modal="false" :close-on-press-escape="false" :show-close="false" @close="created = null">
      <div v-if="created" class="oa-akdl">
        <el-result icon="success" title="创建成功" sub-title="复制明文 Key 交给调用方。之后可随时在列表中「查看」。" class="oa-akdl-result" />

        <div class="oa-akdl-sec">
          <div class="oa-akdl-sec-title">API Key 明文</div>
          <div class="oa-akdl-plain">
            <code>{{ created.plainKey }}</code>
            <el-button type="primary" size="small" @click="copyPlain">{{ copied ? '已复制 ✓' : '复制' }}</el-button>
          </div>
        </div>

        <div class="oa-akdl-sec">
          <div class="oa-akdl-sec-title">调用方式</div>
          <pre class="oa-akdl-pre">Authorization: Bearer {{ created.plainKey }}</pre>
          <pre class="oa-akdl-pre">curl -H "Authorization: Bearer {{ created.plainKey }}" \
  {{ apiBase }}/api/v1/agent/agents</pre>
        <div class="oa-akdl-hint">API 入口 <code>{{ apiBase }}</code></div>
        </div>
      </div>
      <template #footer>
        <el-button type="primary" @click="created = null">关闭</el-button>
      </template>
    </el-dialog>
  </section>
</template>
