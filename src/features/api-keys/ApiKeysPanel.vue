<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import { ElMessage, ElMessageBox } from 'element-plus'
import { apiKeyApi, type ApiKeyRecord } from './api'

/**
 * API Key 页。整个平台只有一个 Key，所有业务系统共用：直接展示它的全部信息和调用方式，
 * 无需列表 / 筛选 / 分页。明文加密存储，随时可见。已有启用中的 Key 时不能新建，吊销后可重建。
 */
const key = ref<ApiKeyRecord | null>(null)
const plain = ref<string | null>(null)
const canCreate = ref(false)
const loading = ref(false)
const error = ref<string | null>(null)
const copied = ref(false)

/** 调用方法默认折叠，点「显示调用方法」展开，保持页面简洁。 */
const showCall = ref(false)

/** 当前页面的 API 入口，随访问入口自动适配（公网域名 / 本机 127.0.0.1 都正确）。 */
const apiBase = computed(() => `${location.protocol}//${location.host}`)

const isExpired = computed(() => !!key.value?.expiresAt && new Date(key.value.expiresAt).getTime() < Date.now())
const statusLabel = computed(() => {
  if (!key.value) return ''
  if (!key.value.isEnabled) return '已吊销'
  if (isExpired.value) return '已过期'
  return '启用中'
})
const statusType = computed<'success' | 'danger' | 'warning'>(() => {
  if (!key.value?.isEnabled) return 'danger'
  return isExpired.value ? 'warning' : 'success'
})

function fmtDate(iso?: string | null): string {
  if (!iso) return '永不'
  return new Date(iso).toLocaleString('zh-CN', { year: 'numeric', month: '2-digit', day: '2-digit' })
}

async function load(): Promise<void> {
  loading.value = true
  error.value = null
  try {
    const d = await apiKeyApi.get()
    // 旧版服务端返回的是分页结构 {items, total}；与其显示自相矛盾的空状态，不如明确报错。
    if (!d || typeof d.canCreate !== 'boolean' || !('key' in d) || Array.isArray((d as unknown as { items?: unknown }).items)) {
      throw new Error('服务端返回的不是单 Key 结构，OpenAgent 后端可能未更新到单 Key 版本。')
    }
    key.value = d.key
    plain.value = d.plainKey
    canCreate.value = d.canCreate
    copied.value = false
    showCall.value = false
  } catch (e) {
    error.value = e instanceof Error ? e.message : String(e)
  } finally {
    loading.value = false
  }
}

async function copyPlain(): Promise<void> {
  if (!plain.value) return
  try {
    await navigator.clipboard.writeText(plain.value)
    copied.value = true
    ElMessage.success('已复制 API Key')
  } catch {
    ElMessage.warning('无法访问剪贴板，请手动选择复制')
  }
}

const showCreate = ref(false)
const creating = ref(false)
const createForm = ref({ name: '', username: '', expiresInDays: 90 })
/** 权限范围：做成可勾选的选项而不是自由文本。 */
const scopeOptions = [
  { value: 'agent.execute', label: '执行 Agent', desc: '调用 /chat、/chat/stream、取消等 Agent 接口' },
  { value: 'model.invoke', label: '直接调用模型', desc: '不经 Agent 直接推理（一般不需要）' },
]
const createScopes = ref<string[]>(['agent.execute', 'model.invoke'])

function openCreate(): void {
  createForm.value = { name: '', username: '', expiresInDays: 90 }
  createScopes.value = ['agent.execute', 'model.invoke']
  showCreate.value = true
}

async function submitCreate(): Promise<void> {
  const name = createForm.value.name.trim()
  if (!name) { ElMessage.warning('请填写用途名称'); return }
  if (!createScopes.value.length) { ElMessage.warning('至少勾选一项权限范围'); return }
  creating.value = true
  try {
    await apiKeyApi.create({
      name,
      username: createForm.value.username.trim() || undefined,
      scopes: createScopes.value.join(' '),
      expiresInDays: createForm.value.expiresInDays > 0 ? createForm.value.expiresInDays : undefined,
    })
    showCreate.value = false
    await load()
  } catch (e) {
    ElMessage.error(e instanceof Error ? e.message : String(e))
  } finally {
    creating.value = false
  }
}

async function toggle(): Promise<void> {
  if (!key.value) return
  if (key.value.isEnabled) {
    try {
      await ElMessageBox.confirm('吊销后使用该 Key 的系统会立刻收到 401，且无法恢复。确定吊销？', '吊销 API Key', {
        type: 'warning', confirmButtonText: '吊销', cancelButtonText: '取消',
      })
    } catch { return }
  }
  try {
    await apiKeyApi.setEnabled(key.value.apiKeyId, !key.value.isEnabled)
    await load()
  } catch (e) {
    ElMessage.error(e instanceof Error ? e.message : String(e))
  }
}

async function remove(): Promise<void> {
  if (!key.value) return
  try {
    await ElMessageBox.confirm('将彻底删除这个 Key 的记录（建议优先使用吊销）。继续？', '删除 API Key', {
      type: 'warning', confirmButtonText: '删除', cancelButtonText: '取消',
    })
  } catch { return }
  try {
    await apiKeyApi.remove(key.value.apiKeyId)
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
        <h3>API Key</h3>
        <p>平台对外的 Bearer Key。把下方调用方式交给接入方即可；随时可查看、复制。</p>
      </div>
      <div class="heading-actions">
        <el-tag v-if="key" :type="statusType" effect="plain">{{ statusLabel }}</el-tag>
        <el-tooltip v-if="!canCreate" content="已有启用中的 Key，先吊销才能重建" placement="bottom">
          <el-button type="primary" size="small" disabled>新建 Key</el-button>
        </el-tooltip>
        <el-button v-else type="primary" size="small" @click="openCreate">新建 Key</el-button>
      </div>
    </div>

    <el-alert v-if="error" type="error" :closable="false" :title="`加载失败：${error}`" show-icon />
    <el-alert v-else-if="!loading && !key" type="info" :closable="false" show-icon
      title="还没有 API Key。点右上角「新建 Key」创建一个，然后把调用方式交给接入方。" />

    <div v-else-if="key" v-loading="loading" class="oa-akdl">
      <!-- 明文 -->
      <div class="oa-akdl-sec">
        <div class="oa-akdl-sec-title">API Key</div>
        <div v-if="plain" class="oa-akdl-plain">
          <code>{{ plain }}</code>
          <el-button type="primary" size="small" @click="copyPlain">{{ copied ? '已复制 ✓' : '复制' }}</el-button>
        </div>
        <el-alert v-else type="warning" :closable="false" show-icon
          title="此 Key 创建于「明文可查看」功能上线前，无法找回明文。如需查看，请吊销后重建。" />
      </div>

      <!-- 全部信息 -->
      <div class="oa-akdl-sec">
        <div class="oa-akdl-sec-title">Key 信息</div>
        <dl class="oa-akdl-grid">
          <dt>名称</dt><dd><strong>{{ key.name }}</strong></dd>
          <dt>状态</dt><dd><el-tag :type="statusType" size="small">{{ statusLabel }}</el-tag></dd>
          <dt>身份</dt><dd><span v-if="key.username">{{ key.username }} · </span><code>{{ key.userId }}</code></dd>
          <dt>权限范围</dt><dd><code>{{ key.scopes }}</code></dd>
          <dt>创建时间</dt><dd>{{ fmtDate(key.createdAt) }}</dd>
          <dt>过期</dt><dd>{{ fmtDate(key.expiresAt) }}</dd>
        </dl>
      </div>

      <!-- 调用方式 -->
      <div v-if="plain" class="oa-akdl-sec">
        <el-button size="small" plain @click="showCall = !showCall">{{ showCall ? '收起调用方法' : '显示调用方法' }}</el-button>
        <div v-if="showCall">
          <div class="oa-akdl-sec-title oa-akdl-sec-title-gap">调用方法（整段复制即可运行）</div>
          <pre class="oa-akdl-pre">KEY={{ plain }}
BASE={{ apiBase }}
curl -X POST "$BASE/api/v1/agent/chat" \
  -H "Authorization: Bearer $KEY" \
  -H "X-OpenAgent-On-Behalf-Of: <发起人的 SSO 用户名>" \
  -H "Content-Type: application/json" \
  -d '{"message":"…","context":{"agentId":"ry-solve"}}'</pre>
          <div class="oa-akdl-hint">
            整个平台只有这一个 Key，所有业务系统共用。请求带上 <code>X-OpenAgent-On-Behalf-Of</code>（发起人的 SSO 用户名），
            OpenAgent 就以这个人的身份执行：落在其所在租户、按其角色决定能调用哪些 Agent，会话出现在该用户自己的历史里。
            不带此头则以 Key 自身身份执行。
          </div>
          <div class="oa-akdl-hint">API 入口 <code>{{ apiBase }}</code> · agentId 可换成任意 Agent，清单见 API 请求文档 §3.1 · 多轮对话带上响应里的 conversationId。</div>
        </div>
      </div>

      <!-- 操作 -->
      <div class="oa-akdl-sec oa-akdl-actions">
        <el-button size="small" :type="key.isEnabled ? 'danger' : 'success'" plain @click="toggle">
          {{ key.isEnabled ? '吊销' : '重新启用' }}
        </el-button>
        <el-button size="small" type="info" plain @click="remove">删除</el-button>
      </div>
    </div>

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
  </section>
</template>
