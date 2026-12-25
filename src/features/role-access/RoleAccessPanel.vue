<script setup lang="ts">
import { computed, nextTick, onMounted, ref, watch } from 'vue'
import type { TableInstance } from 'element-plus'
import type { UserRoleAssignment } from './api'
import { useRoleAccess } from './useRoleAccess'

const emit = defineEmits<{ accessChanged: [] }>()
const state = useRoleAccess({ onChanged: () => emit('accessChanged') })

const {
  pageSize, roles, agents, chips, activeChip, configuration, loadingConfiguration, configurationError,
  summary, filter, pageIndex, users, hasMore, loadingUsers, usersError, selectedIds, savingUserId,
  bulkRoleId, applyingBulk, invitationLogin, invitationRoleId, addingInvitation, newRoleName, creatingRole,
  savingPolicyFor,
  load, selectChip, search, setPage, setSelection, changeRole, applyBulkRole, removeUser, addInvitation,
  createRole, policyOf, editPolicy, isPolicyDirty, discardPolicyDraft, savePolicy,
} = state

const tableRef = ref<TableInstance>()
const searchInput = ref('')
const section = ref('用户分配')
const loadingAssignments = computed(() => loadingConfiguration.value || loadingUsers.value)

watch(() => filter.value.search, term => { searchInput.value = term })

// 重新加载后行对象都换了一批，勾选状态随之清空，避免界面上的勾选与批量操作的目标不一致。
watch(users, async () => {
  await nextTick()
  tableRef.value?.clearSelection()
})

const emptyText = computed(() => {
  if (filter.value.search) return '没有找到匹配的用户'
  if (filter.value.unassigned) return '没有未分配角色的用户'
  if (filter.value.roleId) return '这个角色还没有成员'
  return '还没有 SSO 用户。可在下方预分配角色。'
})

// 搜索时服务端不返回总数，先用“当前页 + 是否还有下一页”估算，翻页控件据此显示。
const total = computed(() => state.knownTotal.value
  ?? (pageIndex.value + 1) * pageSize + (hasMore.value ? 1 : 0))

const agentLabel = (agent: { agentId: string; name?: string | null }): string =>
  agent.name ? `${agent.name} · ${agent.agentId}` : agent.agentId

const allowedRoles = (agentId: string): string[] => policyOf(agentId).roleIds

// 用户名下方显示邮箱（没有邮箱时显示 SSO 用户 ID），与用户名相同时不重复显示。
const userDetail = (user: UserRoleAssignment): string => {
  const detail = user.email || user.subject || ''
  return detail === user.username ? '' : detail
}

onMounted(() => void load())
</script>

<template>
  <section class="settings-section role-access" aria-label="角色配置">
    <div class="section-heading">
      <div>
        <h3>角色配置</h3>
        <p>内置 Admin 可管理系统配置和角色。每个租户至少保留一名已登录的管理员，待登录的预分配不计入。</p>
      </div>
      <div class="section-actions">
        <el-button :loading="loadingAssignments" @click="load()">刷新</el-button>
      </div>
    </div>

    <el-alert v-if="configurationError" :title="configurationError" type="error" :closable="false" show-icon />

    <template v-if="configuration || loadingConfiguration">
      <div class="role-switch" role="group" aria-label="角色配置分区">
        <button v-for="label in ['用户分配', 'Agent 访问范围']" :key="label"
          type="button" :aria-pressed="section === label" @click="section = label">{{ label }}</button>
      </div>
      <div v-show="section === '用户分配'">
        <div v-if="configuration" class="role-filterbar">
          <div class="role-chips" aria-label="按角色筛选用户">
            <el-check-tag v-for="chip in chips" :key="chip.key" :checked="activeChip === chip.key"
              @change="selectChip(chip.key)">
              {{ chip.label }}<span v-if="chip.count !== null" class="role-chip-count">{{ chip.count }}</span>
            </el-check-tag>
          </div>
          <form class="role-create" aria-label="新建角色" @submit.prevent="createRole">
            <el-input v-model="newRoleName" :maxlength="80" :disabled="creatingRole" aria-label="新角色名称"
              aria-required="true" placeholder="新角色名称（必填），例如 财务" />
            <el-button type="primary" native-type="submit" :loading="creatingRole" :disabled="!newRoleName.trim()">新建角色</el-button>
          </form>
        </div>
        <p v-if="!loadingConfiguration && !roles.length" class="role-hint">
          还没有角色。先新建一个角色，再分配给用户或用来限制 Agent 的访问范围。
        </p>

        <div v-if="configuration" class="role-toolbar">
          <el-input v-model="searchInput" :maxlength="256" clearable aria-label="搜索用户"
            placeholder="搜索用户名、邮箱或 SSO 用户 ID" @keyup.enter="search(searchInput)" @clear="search('')" />
          <div v-if="selectedIds.length" class="role-bulk" role="group" aria-label="批量设置角色">
            <span>已选 {{ selectedIds.length }} 人</span>
            <el-select v-model="bulkRoleId" :disabled="applyingBulk" aria-label="批量设置的角色" placeholder="设为角色">
              <el-option label="清除角色" value="" />
              <el-option v-for="role in roles" :key="role.id" :label="role.isAdministrator ? role.name + '（系统管理）' : role.name" :value="role.id" />
            </el-select>
            <el-button type="primary" :loading="applyingBulk" @click="applyBulkRole">应用</el-button>
          </div>
        </div>

        <el-alert v-if="usersError" :title="usersError" type="error" :closable="false" show-icon />
        <el-table ref="tableRef" v-loading="loadingAssignments" element-loading-text="正在加载用户和角色…"
          :aria-busy="loadingAssignments" :data="configuration ? users : []" row-key="id" :empty-text="loadingAssignments ? '' : emptyText"
          @selection-change="setSelection($event.map((row: UserRoleAssignment) => row.id))">
          <el-table-column type="selection" width="44" />
          <el-table-column label="用户" min-width="220">
            <template #default="{ row }">
              <div class="role-user">
                <span class="role-user-name">{{ row.username }}</span>
                <el-tag v-if="row.pending" size="small" type="warning" effect="plain">待登录</el-tag>
              </div>
              <div v-if="row.pending" class="role-user-detail">尚未登录，首次登录后获得右侧的角色</div>
              <div v-else-if="userDetail(row)" class="role-user-detail">{{ userDetail(row) }}</div>
            </template>
          </el-table-column>
          <el-table-column label="角色" min-width="190">
            <template #default="{ row }">
              <el-select :model-value="row.roleId ?? ''" :loading="savingUserId === row.id" placeholder="未分配"
                :disabled="!!savingUserId || applyingBulk" :aria-label="`${row.username} 的角色`"
                @change="changeRole(row, $event)">
                <el-option v-if="!row.pending" label="未分配" value="" />
                <el-option v-for="role in roles" :key="role.id" :label="role.isAdministrator ? role.name + '（系统管理）' : role.name" :value="role.id" />
              </el-select>
            </template>
          </el-table-column>
          <el-table-column label="用户 ID / 身份来源" min-width="150" show-overflow-tooltip>
            <template #default="{ row }">
              {{ row.subject || '—' }}
              <div v-if="row.issuer" class="role-user-detail">{{ row.issuer }}</div>
            </template>
          </el-table-column>
          <el-table-column label="操作" width="80">
            <template #default="{ row }">
              <el-button link type="danger" :disabled="!!savingUserId || applyingBulk"
                :aria-label="row.pending ? `删除对 ${row.username} 的预分配` : `删除用户 ${row.username}`" @click="removeUser(row)">删除</el-button>
            </template>
          </el-table-column>
        </el-table>
        <el-pagination class="role-pagination" layout="prev, pager, next" hide-on-single-page :total="total"
          :page-size="pageSize" :current-page="pageIndex + 1" :disabled="loadingAssignments || applyingBulk"
          @current-change="setPage($event - 1)" />

        <div v-if="configuration" class="role-block">
          <h4>按登录名或邮箱分配角色</h4>
          <p>先按用户名或已验证邮箱查找，核对身份后立即分配。未找到时创建预分配。含 @ 的预分配需验证邮箱后才能领取。</p>
          <form class="role-create" aria-label="按登录名或邮箱分配角色" @submit.prevent="addInvitation">
            <el-input v-model="invitationLogin" :maxlength="256" :disabled="addingInvitation" aria-label="登录名或邮箱"
              aria-required="true" placeholder="登录名或邮箱（必填），例如 wangwu 或 wangwu@corp.com" />
            <el-select v-model="invitationRoleId" class="role-create-role" :disabled="addingInvitation || !roles.length"
              aria-required="true" aria-label="要分配的角色" :placeholder="roles.length ? '选择角色（必填）' : '请先新建角色'">
              <el-option v-for="role in roles" :key="role.id" :label="role.isAdministrator ? role.name + '（系统管理）' : role.name" :value="role.id" />
            </el-select>
            <el-button type="primary" native-type="submit" :loading="addingInvitation"
              :disabled="!invitationLogin.trim() || !invitationRoleId || !!savingUserId || applyingBulk">分配角色</el-button>
          </form>
          <p v-if="summary?.pending" class="role-hint">当前有 {{ summary.pending }} 条预分配在等待对方首次登录。</p>
        </div>

      </div>
      <div v-show="section === 'Agent 访问范围'" class="role-block policies">
        <p>每个 Agent 可在资源允许的范围内选用 MCP、Skill 和 RAG。用户只能通过有权限的 Agent 使用已选资源。</p>
        <el-empty v-if="!loadingConfiguration && !agents.length" description="当前租户暂无 Agent" :image-size="48" />
        <el-table v-else v-loading="loadingConfiguration" element-loading-text="正在加载 Agent 访问范围…"
          :aria-busy="loadingConfiguration" :data="agents" row-key="agentId" empty-text="">
          <el-table-column label="Agent" min-width="200" show-overflow-tooltip>
            <template #default="{ row }">{{ agentLabel(row) }}</template>
          </el-table-column>
          <el-table-column label="访问范围" min-width="170">
            <template #default="{ row }">
              <el-select :model-value="policyOf(row.agentId).restricted ? 'roles' : 'all'"
                :disabled="savingPolicyFor === row.agentId" :aria-label="`${row.agentId} 的访问范围`"
                @change="editPolicy(row.agentId, { restricted: $event === 'roles' })">
                <el-option label="所有用户" value="all" />
                <el-option label="仅指定角色" value="roles" />
              </el-select>
            </template>
          </el-table-column>
          <el-table-column label="允许的角色" min-width="250">
            <template #default="{ row }">
              <template v-if="policyOf(row.agentId).restricted">
                <el-select :model-value="allowedRoles(row.agentId)" multiple filterable collapse-tags
                  collapse-tags-tooltip :disabled="savingPolicyFor === row.agentId || !roles.length"
                  :aria-label="`${row.agentId} 允许的角色`" :placeholder="roles.length ? '选择角色' : '请先新建角色'"
                  @update:model-value="editPolicy(row.agentId, { roleIds: $event })">
                  <el-option v-for="role in roles" :key="role.id" :label="role.name" :value="role.id" />
                </el-select>
                <div v-if="!allowedRoles(row.agentId).length" class="role-warning">留空表示所有用户都不能使用这个 Agent。</div>
              </template>
              <span v-else class="role-hint">所有已登录用户</span>
            </template>
          </el-table-column>
          <el-table-column label="操作" width="130">
            <template #default="{ row }">
              <el-button link type="primary" :loading="savingPolicyFor === row.agentId"
                :disabled="!isPolicyDirty(row.agentId) || !!savingPolicyFor" @click="savePolicy(row.agentId)">保存</el-button>
              <el-button v-if="isPolicyDirty(row.agentId)" link :disabled="!!savingPolicyFor"
                @click="discardPolicyDraft(row.agentId)">撤销</el-button>
            </template>
          </el-table-column>
        </el-table>
        <p class="role-hint">启用了自动路由的环境，请保持意图 Agent 对所有用户可用，否则没有对应角色的用户连普通对话也会被拒绝。</p>
      </div>
    </template>
  </section>
</template>

<style scoped>
.role-switch { display: inline-flex; gap: 3px; padding: 3px; margin-bottom: 20px; border-radius: 9px; background: var(--bg-hover); }
.role-switch button { padding: 7px 14px; border: 0; border-radius: 6px; font-size: 13px; color: var(--text-muted); background: transparent; cursor: pointer; }
.role-switch button[aria-pressed="true"] { color: var(--accent-hover); background: var(--el-bg-color); font-weight: 600; box-shadow: 0 1px 3px #0001; }
.role-block.policies { margin-top: 0; padding-top: 0; border: 0; }
.role-access :deep(.el-table) { border: 1px solid var(--border); border-radius: 12px; --el-table-header-bg-color: var(--bg-subtle); }
.role-access :deep(.el-table__inner-wrapper::before) { display: none; }
.role-access :deep(.el-table th.el-table__cell) { color: var(--text-muted); font-size: 12px; font-weight: 500; }
.role-access :deep(.el-table td.el-table__cell) { padding-block: 13px; }
.role-filterbar + .role-hint { margin-bottom: 12px; }
.role-filterbar { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 10px 16px; margin-bottom: 10px; }
.role-chips { display: flex; flex-wrap: wrap; gap: 8px; }
.role-chip-count { margin-left: 6px; color: var(--text-faint); font-size: 12px; }
.role-create { display: flex; flex-wrap: wrap; align-items: center; gap: 10px; }
.role-create .el-input { flex: 0 1 280px; }
.role-create-role { flex: 0 1 200px; }
/* 筛选栏里的表单按一行排布：换行容器的固有宽度只算最宽的子元素，按钮会被挤到下一行。 */
.role-filterbar .role-create { flex-wrap: nowrap; }
.role-filterbar .role-create .el-input { flex: 0 1 240px; }
@media (max-width: 900px) {
  .role-filterbar .role-create { flex-wrap: wrap; }
}
.role-hint { margin: 4px 0 0; color: var(--text-muted); font-size: 12px; line-height: 1.5; }
.role-toolbar { display: flex; flex-wrap: wrap; align-items: center; gap: 10px 14px; margin-bottom: 10px; }
.role-toolbar > .el-input { flex: 0 1 340px; }
.role-bulk { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; color: var(--text-secondary); font-size: 13px; }
.role-bulk .el-select { width: 170px; }
.role-user { display: flex; flex-wrap: wrap; align-items: center; gap: 6px; }
.role-user-name { font-weight: 600; }
.role-user-detail { color: var(--text-muted); font-size: 12px; }
.role-pagination { justify-content: flex-end; margin-top: 12px; }
.role-block { margin-top: 26px; padding-top: 20px; border-top: 1px solid var(--border); }
.role-block h4 { margin: 0 0 4px; color: var(--text); font-size: 15px; font-weight: 600; }
.role-block > p { margin: 0 0 12px; color: var(--text-muted); font-size: 13px; line-height: 1.5; }
.role-warning { color: var(--danger); font-size: 12px; line-height: 1.5; }
.role-access :deep(.el-table .el-select) { width: 100%; }
</style>
