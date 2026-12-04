<script setup lang="ts">
import { ElMessage } from 'element-plus'
import { computed, onMounted, ref } from 'vue'
import { ApiError } from '../../shared/api/http'
import { roleAccessApi, type AgentRolePolicy, type RoleAccessConfiguration, type UserRoleAssignment } from './api'

const emit = defineEmits<{ accessChanged: [] }>()

const configuration = ref<RoleAccessConfiguration | null>(null)
const roles = computed(() => configuration.value?.roles ?? [])
const agents = computed(() => configuration.value?.agents ?? [])
const selectedAgentId = ref('')
const agentDraft = ref<AgentRolePolicy | null>(null)
const roleName = ref('')
const loadingConfig = ref(false)
const configError = ref('')

const pageSize = 25
const search = ref('')
const page = ref({ users: [] as UserRoleAssignment[], search: '', offset: 0, hasMore: false })
const loadingUsers = ref(false)
const usersError = ref('')
const editingUser = ref<UserRoleAssignment | null>(null)
const userRoleId = ref('')
const userEditorOpen = ref(false)
const saving = ref<'role' | 'policy' | 'user' | null>(null)
const editingDisabled = computed(() => !!saving.value || loadingConfig.value)

const selectedPolicy = computed(() => configuration.value?.policies.find(policy => policy.agentId === selectedAgentId.value))
const canSavePolicy = computed(() => {
  const draft = agentDraft.value
  if (!draft) return false
  const saved = selectedPolicy.value
  return draft.restricted !== (saved?.restricted ?? false)
    || (draft.restricted && (draft.roleIds.length !== saved?.roleIds.length
      || draft.roleIds.some(id => !saved?.roleIds.includes(id))))
})

function editAgent(agentId: string): void {
  selectedAgentId.value = agentId
  const saved = selectedPolicy.value
  agentDraft.value = agentId
    ? { restricted: saved?.restricted ?? false, roleIds: [...(saved?.roleIds ?? [])], revision: saved?.revision ?? 0 }
    : null
}

function message(error: unknown): string {
  return error instanceof Error ? error.message : '请求失败，请重试。'
}

async function loadConfiguration(): Promise<void> {
  loadingConfig.value = true
  configError.value = ''
  try {
    configuration.value = await roleAccessApi.getConfiguration()
    const previous = agents.value.find(agent => agent.agentId === selectedAgentId.value)
    editAgent(previous?.agentId ?? agents.value[0]?.agentId ?? '')
  } catch (error) {
    configError.value = message(error)
  } finally {
    loadingConfig.value = false
  }
}

async function loadUsers(offset: number, query = page.value.search): Promise<void> {
  loadingUsers.value = true
  usersError.value = ''
  try {
    page.value = { ...await roleAccessApi.listUsers(query, offset), offset, search: query }
  } catch (error) {
    usersError.value = message(error)
  } finally {
    loadingUsers.value = false
  }
}

function searchUsers(): void {
  if (!loadingUsers.value) void loadUsers(0, search.value.trim())
}

async function save(
  kind: NonNullable<typeof saving.value>,
  write: () => Promise<void>,
  onConflict?: () => Promise<void>,
): Promise<void> {
  if (saving.value) return
  saving.value = kind
  try {
    await write()
  } catch (error) {
    if (onConflict && error instanceof ApiError && error.status === 409) {
      await onConflict()
    } else {
      ElMessage.error(message(error))
    }
  } finally {
    saving.value = null
  }
}

async function addRole(): Promise<void> {
  const config = configuration.value
  const name = roleName.value.trim()
  if (!config || !name) return
  await save('role', async () => {
    config.roles.push(await roleAccessApi.createRole(name))
    config.roles.sort((a, b) => a.name.localeCompare(b.name))
    roleName.value = ''
    ElMessage.success('角色已新增')
  })
}

async function saveAgent(): Promise<void> {
  const config = configuration.value
  const draft = agentDraft.value
  if (!config || !draft || !canSavePolicy.value) return
  const agentId = selectedAgentId.value
  const policy = { ...draft, roleIds: draft.restricted ? [...draft.roleIds] : [] }
  await save('policy', async () => {
    await roleAccessApi.savePolicy(agentId, policy)
    config.policies = config.policies.filter(item => item.agentId !== agentId)
    config.policies.push({ agentId, ...policy, revision: policy.revision + 1 })
    editAgent(agentId)
    emit('accessChanged')
    ElMessage.success('Agent 权限已保存')
  }, async () => {
    await loadConfiguration()
    ElMessage.error('Agent 权限已被更新，请核对最新配置后重新保存。')
  })
}

function editUser(user: UserRoleAssignment): void {
  editingUser.value = user
  userRoleId.value = user.roleId ?? ''
  userEditorOpen.value = true
}

async function saveUser(): Promise<void> {
  const user = editingUser.value
  if (!user) return
  const roleId = userRoleId.value || null
  await save('user', async () => {
    await roleAccessApi.setUserRole(user, roleId)
    page.value.users = page.value.users.map(item => item.id === user.id ? { ...item, roleId, revision: item.revision + 1 } : item)
    userEditorOpen.value = false
    emit('accessChanged')
    ElMessage.success('用户角色已保存')
  }, async () => {
    userEditorOpen.value = false
    await loadUsers(page.value.offset)
    ElMessage.error('用户角色已被更新，请核对最新配置后重新编辑。')
  })
}

function roleLabel(roleId: string | null): string {
  return roles.value.find(role => role.id === roleId)?.name ?? '未分配'
}

onMounted(() => void Promise.all([loadConfiguration(), loadUsers(0)]))
</script>

<template>
  <section class="settings-section" aria-label="用户与角色">
    <div class="section-heading">
      <div>
        <h3>用户与角色</h3>
        <p>用户首次用企业 SSO 打开工作台后会出现在这里。每个用户可分配一个角色。</p>
      </div>
      <el-button :loading="loadingConfig || loadingUsers" :disabled="!!saving"
        @click="loadConfiguration(); loadUsers(page.offset)">刷新</el-button>
    </div>

    <el-alert v-if="configError" :title="configError" type="error" :closable="false" show-icon />
    <el-tabs v-if="configuration">
      <el-tab-pane label="角色权限">
        <el-form class="role-toolbar" label-position="top" @submit.prevent="addRole">
          <el-form-item label="角色名称">
            <el-input v-model="roleName" :maxlength="80" :disabled="!!saving" placeholder="例如 财务" />
          </el-form-item>
          <el-button type="primary" native-type="submit" :loading="saving === 'role'"
            :disabled="!roleName.trim() || editingDisabled">新增角色</el-button>
        </el-form>
        <div v-if="roles.length" class="role-tags" aria-label="已有角色">
          <el-tag v-for="role in roles" :key="role.id">{{ role.name }}</el-tag>
        </div>
        <el-empty v-if="!agents.length" description="当前租户暂无 Agent" :image-size="48" />
        <el-form v-else-if="agentDraft" label-position="top" @submit.prevent="saveAgent">
          <el-form-item label="Agent">
            <el-select :model-value="selectedAgentId" filterable :disabled="editingDisabled" @change="editAgent">
              <el-option v-for="agent in agents" :key="agent.agentId" :value="agent.agentId"
                :label="agent.name ? `${agent.name} · ${agent.agentId}` : agent.agentId" />
            </el-select>
          </el-form-item>
          <el-form-item label="可见与可用范围">
            <el-radio-group v-model="agentDraft.restricted" :disabled="editingDisabled">
              <el-radio :value="false">当前租户所有用户</el-radio>
              <el-radio :value="true">仅指定角色</el-radio>
            </el-radio-group>
          </el-form-item>
          <el-form-item v-if="agentDraft.restricted" label="允许使用的角色">
            <el-select v-model="agentDraft.roleIds" multiple filterable placement="top-start" :disabled="editingDisabled" placeholder="选择角色">
              <el-option v-for="role in roles" :key="role.id" :label="role.name" :value="role.id" />
            </el-select>
            <small class="form-help">留空时，当前租户的用户均无法在聊天中看到或使用此 Agent。</small>
          </el-form-item>
          <el-button type="primary" native-type="submit" :loading="saving === 'policy'"
            :disabled="!canSavePolicy || editingDisabled">保存 Agent 权限</el-button>
        </el-form>
      </el-tab-pane>

      <el-tab-pane label="用户角色">
        <el-form class="role-toolbar" label-position="top" @submit.prevent="searchUsers">
          <el-form-item label="搜索用户">
            <el-input v-model="search" :maxlength="256" clearable placeholder="用户名或 SSO 用户 ID" />
          </el-form-item>
          <el-button native-type="submit" :loading="loadingUsers" :disabled="!!saving">搜索</el-button>
        </el-form>
        <el-alert v-if="usersError" :title="usersError" type="error" :closable="false" show-icon />
        <el-table v-loading="loadingUsers" :data="page.users" row-key="id"
          :empty-text="page.search ? '没有找到匹配的用户' : '暂无登录过工作台的 SSO 用户'">
          <el-table-column prop="username" label="用户名" min-width="120" show-overflow-tooltip />
          <el-table-column prop="subject" label="SSO 用户 ID" min-width="140" show-overflow-tooltip />
          <el-table-column prop="issuer" label="签发方" min-width="120" show-overflow-tooltip />
          <el-table-column label="角色" min-width="90" show-overflow-tooltip>
            <template #default="{ row }">{{ roleLabel(row.roleId) }}</template>
          </el-table-column>
          <el-table-column label="操作" width="76">
            <template #default="{ row }"><el-button link type="primary" :disabled="editingDisabled"
              @click="editUser(row)">分配</el-button></template>
          </el-table-column>
        </el-table>
        <div v-if="page.offset || page.hasMore" class="role-pagination">
          <el-button :disabled="!page.offset || loadingUsers || !!saving" @click="loadUsers(page.offset - pageSize)">上一页</el-button>
          <span>第 {{ page.offset / pageSize + 1 }} 页</span>
          <el-button :disabled="!page.hasMore || loadingUsers || !!saving" @click="loadUsers(page.offset + pageSize)">下一页</el-button>
        </div>
      </el-tab-pane>
    </el-tabs>
  </section>

  <el-dialog v-model="userEditorOpen" append-to-body width="min(480px, calc(100vw - 32px))"
    title="分配用户角色" :close-on-click-modal="false" :close-on-press-escape="!saving" :show-close="!saving">
    <el-form v-if="editingUser" label-position="top" @submit.prevent="saveUser">
      <el-form-item label="用户">{{ editingUser.username }} · {{ editingUser.subject }}</el-form-item>
      <el-form-item label="角色">
        <el-select v-model="userRoleId" :empty-values="[null, undefined]" :disabled="!!saving">
          <el-option label="未分配" value="" />
          <el-option v-for="role in roles" :key="role.id" :label="role.name" :value="role.id" />
        </el-select>
      </el-form-item>
    </el-form>
    <template #footer>
      <el-button :disabled="!!saving" @click="userEditorOpen = false">取消</el-button>
      <el-button type="primary" :loading="saving === 'user'"
        :disabled="!editingUser || userRoleId === (editingUser.roleId ?? '')" @click="saveUser">保存角色</el-button>
    </template>
  </el-dialog>
</template>

<style scoped>
.role-toolbar { display: flex; flex-wrap: wrap; align-items: end; gap: 10px; margin: 12px 0; }
.role-toolbar :deep(.el-form-item) { flex: 0 1 290px; margin: 0; }
.role-tags { display: flex; flex-wrap: wrap; gap: 6px; margin-bottom: 18px; }
.role-pagination { display: flex; align-items: center; gap: 10px; margin-top: 14px; }
.form-help { flex-basis: 100%; }
</style>
