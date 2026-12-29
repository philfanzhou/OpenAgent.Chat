import { ElMessage, ElMessageBox } from 'element-plus'
import { computed, ref } from 'vue'
import { ApiError, sessionSignal } from '../../shared/api/http'
import {
  roleAccessApi,
  type AgentRolePolicy,
  type RoleAccessConfiguration,
  type UserFilter,
  type UserRoleAssignment,
  type UserRoleSummary,
} from './api'

const pageSize = 25
const allUsers = 'all'
const unassignedUsers = 'unassigned'

/** 角色筛选标签；count 为 null 表示服务端没有给出数量。 */
export interface RoleChip {
  key: string
  label: string
  count: number | null
}

function failure(error: unknown): string {
  if (error instanceof ApiError) {
    if (error.status === 400) return '所选角色无效，请刷新后重新选择。'
    // 其余情况沿用后端的说明和 TraceId，便于排障。
    return error.message
  }
  return error instanceof Error ? error.message : '请求失败，请重试。'
}

function isConflict(error: unknown): boolean {
  return error instanceof ApiError && error.status === 409
}

export function useRoleAccess(options: { onChanged: () => void }) {
  const configuration = ref<RoleAccessConfiguration | null>(null)
  const roles = computed(() => configuration.value?.roles ?? [])
  const agents = computed(() => configuration.value?.agents ?? [])
  const policies = computed(() => configuration.value?.policies ?? [])
  const loadingConfiguration = ref(false)
  const configurationError = ref('')

  const summary = ref<UserRoleSummary | null>(null)
  const filter = ref<UserFilter>({ search: '' })
  const pageIndex = ref(0)
  const users = ref<UserRoleAssignment[]>([])
  const hasMore = ref(false)
  const loadingUsers = ref(false)
  const usersError = ref('')
  const selectedIds = ref<string[]>([])
  /** 正在保存角色的那一行。 */
  const savingUserId = ref<string | null>(null)
  const bulkRoleId = ref('')
  const applyingBulk = ref(false)

  const invitationLogin = ref('')
  const invitationRoleId = ref('')
  const addingInvitation = ref(false)

  const newRoleName = ref('')
  const creatingRole = ref(false)

  const policyDrafts = ref(new Map<string, AgentRolePolicy>())
  const savingPolicyFor = ref<string | null>(null)

  let usersRequest = 0

  const roleName = (roleId: string | null | undefined): string =>
    roles.value.find(role => role.id === roleId)?.name ?? '未分配'

  const roleUserCount = (roleId: string): number | null =>
    summary.value?.roles.find(item => item.roleId === roleId)?.count ?? null

  const chips = computed<RoleChip[]>(() => [
    { key: allUsers, label: '全部', count: summary.value?.total ?? null },
    { key: unassignedUsers, label: '未分配', count: summary.value?.unassigned ?? null },
    ...roles.value.map(role => ({
      key: role.id,
      label: role.name,
      count: roleUserCount(role.id),
    })),
  ])

  const activeChip = computed(() => filter.value.unassigned
    ? unassignedUsers
    : filter.value.roleId ?? allUsers)

  const selectedUsers = computed(() => users.value.filter(user => selectedIds.value.includes(user.id)))

  /** 服务端给出的当前筛选结果总数；带搜索词时服务端不返回数量。 */
  const knownTotal = computed(() => {
    if (filter.value.search) return null
    if (filter.value.unassigned) return summary.value?.unassigned ?? null
    if (filter.value.roleId) {
      return roleUserCount(filter.value.roleId)
    }
    return summary.value?.total ?? null
  })

  async function load(): Promise<void> {
    await Promise.all([loadConfiguration(), refreshUsers()])
  }

  async function loadConfiguration(conflictingAgentId?: string): Promise<void> {
    loadingConfiguration.value = true
    configurationError.value = ''
    try {
      configuration.value = await roleAccessApi.getConfiguration()
      if (conflictingAgentId === undefined) {
        policyDrafts.value.clear()
      } else {
        // 仅保留仍有本地修改的其他草稿，已与服务端一致的行使用最新版本。
        for (const id of policyDrafts.value.keys()) {
          if (id === conflictingAgentId || !isPolicyDirty(id)) discardPolicyDraft(id)
        }
      }
    } catch (error) {
      configurationError.value = failure(error)
    } finally {
      loadingConfiguration.value = false
    }
  }

  async function loadSummary(): Promise<void> {
    try {
      summary.value = await roleAccessApi.getUserSummary()
    } catch {
      // 旧版 Engine 没有计数接口：筛选标签照常可用，只是不显示数量。
      summary.value = null
    }
  }

  async function loadUsers(): Promise<void> {
    const sequence = ++usersRequest
    loadingUsers.value = true
    usersError.value = ''
    try {
      const page = await roleAccessApi.listUsers(filter.value, pageIndex.value * pageSize)
      // 期间又切换了筛选或页码时，丢弃这次迟到的结果。
      if (sequence !== usersRequest) return
      users.value = page.users
      hasMore.value = page.hasMore
      selectedIds.value = []
    } catch (error) {
      if (sequence !== usersRequest) return
      users.value = []
      hasMore.value = false
      selectedIds.value = []
      usersError.value = failure(error)
    } finally {
      if (sequence === usersRequest) loadingUsers.value = false
    }
  }

  async function refreshUsers(): Promise<void> {
    await Promise.all([loadUsers(), loadSummary()])
  }

  async function setFilter(next: UserFilter): Promise<void> {
    filter.value = next
    pageIndex.value = 0
    await loadUsers()
  }

  /** 切换筛选标签时保留搜索词；搜索框单独清除。 */
  function selectChip(key: string): Promise<void> {
    return setFilter({
      search: filter.value.search,
      ...(key === unassignedUsers ? { unassigned: true } : key === allUsers ? {} : { roleId: key }),
    })
  }

  function search(term: string): Promise<void> {
    const { roleId, unassigned } = filter.value
    return setFilter({
      search: term.trim(),
      ...(roleId ? { roleId } : {}),
      ...(unassigned ? { unassigned: true } : {}),
    })
  }

  async function setPage(index: number): Promise<void> {
    if (index < 0 || (index > pageIndex.value && !hasMore.value)) return
    pageIndex.value = index
    await loadUsers()
  }

  function setSelection(ids: string[]): void {
    selectedIds.value = ids
  }

  // 409：这条记录刚被其他人改过；404：待登录的同事已经登录，预分配随之消失。两种情况都刷新后提示。
  async function recoverFromStaleWrite(error: unknown, user: UserRoleAssignment): Promise<boolean> {
    if (error instanceof ApiError && error.code === 'LastAdministrator') {
      ElMessage.warning('每个租户至少保留一名管理员，请先为其他用户分配 Admin。')
      return true
    }
    if (!(error instanceof ApiError) || (error.status !== 409 && error.status !== 404)) return false
    await refreshUsers()
    if (!isConflict(error)) ElMessage.warning('这条记录已不存在，列表已刷新。')
    else if (roles.value.some(role => role.id === user.roleId && role.isAdministrator)) {
      ElMessage.warning('请保留至少一名已登录的管理员，并核对列表中的最新角色。')
    } else ElMessage.warning('这条记录刚被其他人更新，列表已刷新，请重新选择。')
    return true
  }

  /** 行内保存一行用户：同一时刻只允许一行保存，写冲突时统一刷新并提示。 */
  async function runRowSave(user: UserRoleAssignment, action: () => Promise<void>): Promise<void> {
    if (savingUserId.value || applyingBulk.value) return
    savingUserId.value = user.id
    try {
      await action()
    } catch (error) {
      if (!(await recoverFromStaleWrite(error, user))) ElMessage.error(failure(error))
    } finally {
      savingUserId.value = null
    }
  }

  /** 行内改角色：待登录的预分配只能换成别的角色，已登录的用户还可以清除角色。 */
  async function changeRole(user: UserRoleAssignment, roleId: string): Promise<void> {
    const next = roleId || null
    if (savingUserId.value || applyingBulk.value || next === (user.roleId ?? null)) return
    await runRowSave(user, async () => {
      if (user.pending) {
        if (next) await roleAccessApi.setInvitationRole(user, next)
      } else {
        await roleAccessApi.setUserRole(user, next)
      }
      users.value = users.value.map(item => item.id === user.id
        ? { ...item, roleId: next, revision: item.revision + (user.pending ? 0 : 1) }
        : item)
      options.onChanged()
      await loadSummary()
      if (user.pending) ElMessage.success(`已把 ${user.username} 的预分配角色改为「${roleName(next)}」`)
      else if (next) ElMessage.success(`已把 ${user.username} 的角色设为「${roleName(next)}」`)
      else ElMessage.success(`已清除 ${user.username} 的角色`)
    })
  }

  /** 把勾选的用户设为某个角色；选「清除角色」时跳过待登录的预分配。 */
  async function applyBulkRole(): Promise<void> {
    const roleId = bulkRoleId.value
    const selectedCount = selectedUsers.value.length
    if (!roleId && selectedUsers.value.every(user => user.pending)) return
    const targets = selectedUsers.value.filter(user => !user.pending || !!roleId)
    if (savingUserId.value || applyingBulk.value) return
    // 每次请求会读取当前会话，登录状态改变后不能再提交旧会话余下的操作。
    const owner = sessionSignal()
    applyingBulk.value = true
    const failed: UserRoleAssignment[] = []
    for (const user of targets) {
      try {
        if (user.pending) await roleAccessApi.setInvitationRole(user, roleId)
        else await roleAccessApi.setUserRole(user, roleId || null)
      } catch {
        failed.push(user)
      }
      if (owner.aborted) break
    }
    applyingBulk.value = false
    if (owner.aborted) return
    await refreshUsers()
    if (owner.aborted) return
    if (targets.length > failed.length) {
      options.onChanged()
      const action = roleId ? `设为「${roleName(roleId)}」` : '清除'
      ElMessage.success(`已把 ${targets.length - failed.length} 个用户的角色${action}`)
    }
    if (failed.length) {
      ElMessage.warning(`${failed.length} 个用户没有更新成功（${failed.map(user => user.username).join('、')}），列表已刷新。`)
    }
    const skipped = selectedCount - targets.length
    if (skipped > 0) ElMessage.info(`待登录的预分配需要保留角色，已跳过 ${skipped} 条。`)
    bulkRoleId.value = ''
  }

  async function removeUser(user: UserRoleAssignment): Promise<void> {
    const owner = sessionSignal()
    try {
      await ElMessageBox.confirm(
        user.pending
          ? `删除对「${user.username}」的预分配？`
          : `删除「${user.username}」（${user.subject}，${user.issuer}）在当前租户的登记和角色？身份源账号和历史数据会保留，对方再次登录会重新登记。`,
        user.pending ? '删除预分配' : '删除用户',
        { type: 'warning', confirmButtonText: '删除', cancelButtonText: '取消' },
      )
    } catch {
      return
    }
    if (owner.aborted) return
    await runRowSave(user, async () => {
      if (user.pending) {
        await roleAccessApi.deleteInvitation(user)
        ElMessage.success(`已删除对 ${user.username} 的预分配`)
      } else {
        await roleAccessApi.deleteUser(user)
        ElMessage.success(`已删除用户 ${user.username}`)
        options.onChanged()
      }
      if (pageIndex.value > 0 && users.value.length === 1) pageIndex.value--
      await refreshUsers()
    })
  }

  async function addInvitation(): Promise<void> {
    const login = invitationLogin.value.trim()
    const roleId = invitationRoleId.value
    if (!login || !roleId || addingInvitation.value || savingUserId.value || applyingBulk.value) return
    if (/\s/u.test(login)) {
      ElMessage.warning('登录名或邮箱不能包含空格。')
      return
    }
    const owner = sessionSignal()
    addingInvitation.value = true
    try {
      const matches = await roleAccessApi.matchUsers(login)
      if (owner.aborted) return
      if (matches.length > 1) {
        await setFilter({ search: login })
        ElMessage.warning('多个已登录用户符合条件，请核对身份来源和用户 ID 后在列表中分配。')
        return
      }
      const user = matches[0]
      if (user) {
        await setFilter({ search: login })
        if (owner.aborted) return
        if (user.roleId === roleId) {
          ElMessage.info(`${user.username} 已拥有角色「${roleName(roleId)}」。`)
          return
        }
        try {
          await ElMessageBox.confirm(
            `已登记用户「${user.username}」，${user.email ? `已验证邮箱 ${user.email}` : '无已验证邮箱'}，身份来源 ${user.issuer}，用户 ID ${user.subject}。请核对身份，确定将角色从「${roleName(user.roleId)}」改为「${roleName(roleId)}」？`,
            '确认分配给已登录用户',
            { type: 'warning', confirmButtonText: '确认分配', cancelButtonText: '取消' },
          )
        } catch {
          return
        }
        if (owner.aborted) return
        await runRowSave(user, async () => {
          await roleAccessApi.setUserRole(user, roleId)
          invitationLogin.value = ''
          options.onChanged()
          ElMessage.success(`已把 ${user.username} 的角色设为「${roleName(roleId)}」`)
          await refreshUsers()
        })
        return
      }
      await roleAccessApi.createInvitation(login, roleId)
      if (owner.aborted) return
      invitationLogin.value = ''
      ElMessage.success(`已为 ${login} 预分配角色「${roleName(roleId)}」，对方首次登录后生效`)
      // 跳到这条预分配所在的位置，方便立刻核对或修改。
      await setFilter({ search: login })
      await loadSummary()
    } catch (error) {
      if (owner.aborted) return
      if (isConflict(error)) {
        // 这个登录名已经在列表里：把它找出来，让管理员直接改角色。
        await setFilter({ search: login })
        ElMessage.warning(`${login} 已在用户列表中，请直接在列表里修改角色。`)
      } else {
        ElMessage.error(failure(error))
      }
    } finally {
      addingInvitation.value = false
    }
  }

  async function createRole(): Promise<void> {
    const name = newRoleName.value.trim()
    if (!name || creatingRole.value) return
    creatingRole.value = true
    try {
      const role = await roleAccessApi.createRole(name)
      if (configuration.value) {
        configuration.value.roles.push(role)
        configuration.value.roles.sort((a, b) => a.name.localeCompare(b.name))
      }
      newRoleName.value = ''
      ElMessage.success(`角色「${role.name}」已创建`)
    } catch (error) {
      ElMessage.error(isConflict(error) ? `角色「${name}」已存在。` : failure(error))
    } finally {
      creatingRole.value = false
    }
  }

  function savedPolicy(agentId: string): (AgentRolePolicy & { agentId: string }) | undefined {
    return policies.value.find(policy => policy.agentId === agentId)
  }

  /** 当前显示的策略：未保存的草稿，否则是已保存的值；从未设置过的 Agent 对所有用户开放。 */
  function policyOf(agentId: string): AgentRolePolicy {
    return policyDrafts.value.get(agentId)
      ?? savedPolicy(agentId)
      ?? { restricted: false, roleIds: [], revision: 0 }
  }

  function editPolicy(agentId: string, change: Partial<AgentRolePolicy>): void {
    policyDrafts.value.set(agentId, { ...policyOf(agentId), ...change })
    if (!isPolicyDirty(agentId)) discardPolicyDraft(agentId)
  }

  function discardPolicyDraft(agentId: string): void {
    policyDrafts.value.delete(agentId)
  }

  function isPolicyDirty(agentId: string): boolean {
    const draft = policyDrafts.value.get(agentId)
    if (!draft) return false
    const saved = savedPolicy(agentId)
    const savedRoleIds = saved?.roleIds ?? []
    // 放开访问时后端会丢弃角色名单，所以只在受限时比较名单。
    return draft.restricted !== (saved?.restricted ?? false)
      || (draft.restricted && (draft.roleIds.length !== savedRoleIds.length
        || draft.roleIds.some(id => !savedRoleIds.includes(id))))
  }

  async function savePolicy(agentId: string): Promise<void> {
    const draft = policyDrafts.value.get(agentId)
    if (!draft || savingPolicyFor.value || !isPolicyDirty(agentId)) return
    savingPolicyFor.value = agentId
    const policy: AgentRolePolicy = {
      restricted: draft.restricted,
      roleIds: draft.restricted ? [...draft.roleIds] : [],
      revision: draft.revision,
    }
    try {
      await roleAccessApi.savePolicy(agentId, policy)
      if (configuration.value) {
        configuration.value.policies = [
          ...configuration.value.policies.filter(item => item.agentId !== agentId),
          { agentId, ...policy, revision: policy.revision + 1 },
        ]
      }
      discardPolicyDraft(agentId)
      options.onChanged()
      ElMessage.success('Agent 访问范围已保存')
    } catch (error) {
      if (isConflict(error)) {
        await loadConfiguration(agentId)
        if (!configurationError.value) ElMessage.warning('这个 Agent 的访问范围刚被其他人更新，已载入最新设置，请重新修改。')
      } else {
        ElMessage.error(failure(error))
      }
    } finally {
      savingPolicyFor.value = null
    }
  }

  return {
    pageSize, roles, agents, chips, activeChip, roleName, configuration, loadingConfiguration,
    configurationError, summary, filter, pageIndex, users, hasMore, loadingUsers, usersError, selectedIds,
    selectedUsers, knownTotal, savingUserId, bulkRoleId, applyingBulk, invitationLogin, invitationRoleId,
    addingInvitation, newRoleName, creatingRole, savingPolicyFor,
    load, loadConfiguration, loadUsers, selectChip, search, setPage, setSelection, changeRole, applyBulkRole,
    removeUser, addInvitation, createRole, policyOf, editPolicy, isPolicyDirty, discardPolicyDraft, savePolicy,
  }
}
