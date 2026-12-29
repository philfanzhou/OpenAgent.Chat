<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue'
import { ElMessage, ElMessageBox } from 'element-plus'
import { apiKeyApi, API_KEY_MAX_PAGES, API_KEY_PAGE_SIZE, type ApiKeyFilter, type ApiKeyRecord, type CreateApiKeyResult } from './api'

/**
 * API Key 管理面板。
 * 明文按租户加密存储，之后可在列表中随时「查看」。
 * 列表服务端分页（10/页 × 最多 10 页 = 每租户 100 上限），可按名称 / 状态 / 创建时间 / 过期筛选。
 */
const keys = ref<ApiKeyRecord[]>([])
const loading = ref(false)
const error = ref<string | null>(null)
const creating = ref(false)
/** 过滤后的总数；用于分页器与「已用 X / 100」。 */
const total = ref(0)
/** 每租户上限，由列表响应带回；达到后禁用「新建」。 */
const limit = ref(100)
const page = ref(1)
/** 筛选表单（输入即存，点「查询」才生效，避免每敲一个字都打一次请求）。 */
const filter = ref<ApiKeyFilter>({ name: '', status: '', expired: '', createdFrom: '', createdTo: '' })
/** 当前生效的筛选条件（与输入框解耦，便于「重置」）。 */
const activeFilter = ref<ApiKeyFilter>({})
const datePicker = ref<[string, string] | null>(null)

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

/** 当前页内启用中的数量（列表是分页的，不是全量）。 */
const enabledCount = computed(() => keys.value.filter(k => k.isEnabled).length)
/** 实际页数：按过滤后总数算，每页 10 条，封顶 10 页。 */
const totalPages = computed(() => Math.min(API_KEY_MAX_PAGES, Math.max(1, Math.ceil(total.value / API_KEY_PAGE_SIZE))))
const atLimit = computed(() => total.value >= limit.value)
const hasActiveFilter = computed(() => Object.values(activeFilter.value).some(v => v !== undefined && v !== ''))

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
    const result = await apiKeyApi.list(activeFilter.value, page.value)
    keys.value = result.items
    total.value = result.total
    limit.value = result.limit
    // 筛选后当前页可能超出实际页数（如从第 3 页筛到只剩 5 条）→ 回到最后一个有效页
    const last = Math.min(API_KEY_MAX_PAGES, Math.max(1, Math.ceil(result.total / API_KEY_PAGE_SIZE)))
    if (page.value > last) {
      page.value = last
      await load()
    }
  } catch (e) {
    error.value = e instanceof Error ? e.message : String(e)
  } finally {
    loading.value = false
  }
}

/** 点「查询」：把输入框内容固化为生效条件，并回到第 1 页。 */
function applyFilter(): void {
  const [from, to] = datePicker.value ?? ['', '']
  activeFilter.value = { ...filter.value, createdFrom: from || undefined, createdTo: to || undefined }
  page.value = 1
  void load()
}

/** 点「重置」：清空条件与输入框，回到第 1 页。 */
function resetFilter(): void {
  filter.value = { name: '', status: '', expired: '', createdFrom: '', createdTo: '' }
  datePicker.value = null
  activeFilter.value = {}
  page.value = 1
  void load()
}

/** 翻页：状态 / 过期 / 时间变化时立即生效（下拉选择无需再点查询）。 */
function onPageChange(p: number): void {
  page.value = p
  void load()
}

// 下拉类筛选项选择后直接查询，省一次点击；文本类仍需点「查询」。
watch(() => [filter.value.status, filter.value.expired], () => applyFilter())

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
    // 新建的在第 1 页第一条；带着旧筛选可能看不到它，先回首页。
    page.value = 1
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
        <el-tag v-if="enabledCount" type="success" effect="plain">本页 {{ enabledCount }} 个启用中</el-tag>
        <span class="oa-akpk-count">已用 <strong>{{ total }}</strong> / {{ limit }}</span>
        <el-tooltip :disabled="!atLimit" content="已达上限（100 个），请先删除不再使用的 Key" placement="bottom">
          <el-button type="primary" size="small" :disabled="atLimit" @click="openCreate">新建 Key</el-button>
        </el-tooltip>
      </div>
    </div>

    <!-- 筛选栏：名称 / 状态 / 过期 / 创建时间；文本项点「查询」生效，下拉项选择即生效 -->
    <el-form :inline="true" class="oa-akpk-filter" @submit.prevent="applyFilter">
      <el-form-item label="名称">
        <el-input v-model="filter.name" placeholder="包含…" clearable style="width: 200px" @keyup.enter="applyFilter" />
      </el-form-item>
      <el-form-item label="状态">
        <el-select v-model="filter.status" placeholder="全部" style="width: 120px">
          <el-option label="全部" value="" />
          <el-option label="启用中" value="enabled" />
          <el-option label="已吊销" value="disabled" />
        </el-select>
      </el-form-item>
      <el-form-item label="过期">
        <el-select v-model="filter.expired" placeholder="全部" style="width: 120px">
          <el-option label="全部" value="" />
          <el-option label="永不过期" value="never" />
          <el-option label="未过期" value="active" />
          <el-option label="已过期" value="expired" />
        </el-select>
      </el-form-item>
      <el-form-item label="创建时间">
        <el-date-picker v-model="datePicker" type="daterange" value-format="YYYY-MM-DDTHH:mm:ssZ"
          start-placeholder="从" end-placeholder="到" style="width: 260px" unlink-panels :clearable="false" />
      </el-form-item>
      <el-form-item class="oa-akpk-filter-actions">
        <el-button type="primary" plain @click="applyFilter">查询</el-button>
        <el-button :disabled="!hasActiveFilter" @click="resetFilter">重置</el-button>
      </el-form-item>
    </el-form>

    <el-alert v-if="error" type="error" :closable="false" :title="`加载失败：${error}`" show-icon />
    <el-alert v-else-if="!loading && !keys.length && !hasActiveFilter" type="info" :closable="false"
      title="还没有 API Key。新建后把明文 Key 以 Authorization: Bearer <key> 的形式交给调用方。" />
    <el-alert v-else-if="!loading && !keys.length && hasActiveFilter" type="info" :closable="false"
      title="没有符合筛选条件的 Key。">
      <el-button link type="primary" @click="resetFilter">清除筛选</el-button>
    </el-alert>

    <el-table v-else v-loading="loading" :data="keys" size="small" :empty-text="hasActiveFilter ? '没有符合条件的 Key' : '暂无 API Key'">
      <el-table-column label="名称" min-width="160">
        <template #default="{ row }"><strong>{{ row.name }}</strong></template>
      </el-table-column>
      <el-table-column label="身份" min-width="220">
        <template #default="{ row }">
          <el-tooltip v-if="row.username" :content="row.userId" placement="top">
            <span class="oa-akpk-identity"><strong>{{ row.username }}</strong><code>{{ row.userId }}</code></span>
          </el-tooltip>
          <el-tooltip v-else :content="row.userId" placement="top">
            <code class="oa-akpk-uid">{{ row.userId }}</code>
          </el-tooltip>
        </template>
      </el-table-column>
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

    <!-- 分页栏：常驻、居中。页数按实际条数动态算（1 条 → 只有 1 页；15 条 → 1 2；100 条 → 1…10） -->
    <div class="oa-akpk-pager">
      <el-pagination layout="prev, pager, next, jumper" :total="total" :page-size="API_KEY_PAGE_SIZE"
        :current-page="page" background small @current-change="onPageChange" />
      <span class="oa-akpk-pager-hint">第 {{ page }} / {{ totalPages }} 页 · 共 {{ total }} 条</span>
    </div>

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
          <dt>身份</dt><dd><span v-if="viewing.username">{{ viewing.username }} · </span><code>{{ viewing.userId }}</code></dd>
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
