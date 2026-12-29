import { beforeEach, describe, expect, it, vi } from 'vitest'
import { ElMessage, ElMessageBox } from 'element-plus'
import { ApiError, setSessionContext } from '../../shared/api/http'
import { roleAccessApi, type UserFilter, type UserRoleAssignment, type UserRolePage } from './api'
import { useRoleAccess } from './useRoleAccess'

vi.mock('./api', () => ({
  roleAccessApi: {
    getConfiguration: vi.fn(),
    getUserSummary: vi.fn(),
    listUsers: vi.fn(),
    matchUsers: vi.fn(),
    createRole: vi.fn(),
    setUserRole: vi.fn(),
    deleteUser: vi.fn(),
    createInvitation: vi.fn(),
    setInvitationRole: vi.fn(),
    deleteInvitation: vi.fn(),
    savePolicy: vi.fn(),
  },
}))
vi.mock('element-plus', () => ({
  ElMessage: { success: vi.fn(), warning: vi.fn(), error: vi.fn(), info: vi.fn() },
  ElMessageBox: { confirm: vi.fn() },
}))

const finance = { id: 'role-finance', name: '财务' }
const engineering = { id: 'role-engineering', name: '研发' }
const options = { onChanged: vi.fn() }

const signedIn = (name: string, roleId: string | null = null, revision = 0): UserRoleAssignment => ({
  id: name, username: name, email: `${name}@corp.com`, roleId, revision,
  pending: false, issuer: 'https://idp.example', subject: `sub-${name}`,
})
const pending = (name: string, roleId: string): UserRoleAssignment => ({
  id: `invite-${name}`, username: name, email: null, roleId, revision: 0, pending: true, issuer: null, subject: null,
})

function stubUsers(users: UserRoleAssignment[], hasMore = false): void {
  vi.mocked(roleAccessApi.listUsers).mockResolvedValue({ users, hasMore })
}

const lastFilter = (): UserFilter => {
  const call = vi.mocked(roleAccessApi.listUsers).mock.lastCall
  if (!call) throw new Error('listUsers was not called')
  return call[0]
}

describe('useRoleAccess', () => {
  beforeEach(() => {
    vi.resetAllMocks()
    setSessionContext()
    vi.mocked(roleAccessApi.matchUsers).mockResolvedValue([])
    vi.mocked(roleAccessApi.getConfiguration).mockResolvedValue({ roles: [finance, engineering], agents: [], policies: [] })
  })

  it('loads roles, counts and the first page together', async () => {
    vi.mocked(roleAccessApi.getUserSummary).mockResolvedValue({
      total: 4, unassigned: 1, pending: 1, roles: [{ roleId: finance.id, count: 2 }],
    })
    stubUsers([signedIn('alice', finance.id), pending('dave', finance.id)])
    const state = useRoleAccess(options)

    const pendingLoad = state.load()
    expect(state.loadingConfiguration.value).toBe(true)
    expect(state.loadingUsers.value).toBe(true)
    await pendingLoad
    expect(state.loadingConfiguration.value).toBe(false)
    expect(state.loadingUsers.value).toBe(false)

    expect(roleAccessApi.listUsers).toHaveBeenCalledWith({ search: '' }, 0)
    expect(state.chips.value).toEqual([
      { key: 'all', label: '全部', count: 4 },
      { key: 'unassigned', label: '未分配', count: 1 },
      { key: finance.id, label: '财务', count: 2 },
      { key: engineering.id, label: '研发', count: null },
    ])
    expect(state.knownTotal.value).toBe(4)
    expect(state.roleName(finance.id)).toBe('财务')
    expect(state.roleName(null)).toBe('未分配')
  })

  it('filters by a role chip, keeps the search term and returns to the first page', async () => {
    stubUsers([signedIn('alice')], true)
    const state = useRoleAccess(options)
    await state.load()

    await state.search(' li ')
    await state.setPage(1)
    expect(roleAccessApi.listUsers).toHaveBeenLastCalledWith({ search: 'li' }, 25)
    expect(state.knownTotal.value).toBeNull()

    await state.selectChip(finance.id)
    expect(roleAccessApi.listUsers).toHaveBeenLastCalledWith({ search: 'li', roleId: finance.id }, 0)
    expect(state.activeChip.value).toBe(finance.id)
    expect(state.knownTotal.value).toBeNull()

    await state.selectChip('unassigned')
    expect(roleAccessApi.listUsers).toHaveBeenLastCalledWith({ search: 'li', unassigned: true }, 0)

    await state.search('')
    await state.selectChip('all')
    expect(lastFilter()).toEqual({ search: '' })
    expect(state.activeChip.value).toBe('all')
  })

  it('ignores a late response from a filter that is no longer active', async () => {
    let resolveStale!: (page: UserRolePage) => void
    vi.mocked(roleAccessApi.listUsers)
      .mockReturnValueOnce(new Promise<UserRolePage>(resolve => { resolveStale = resolve }))
      .mockResolvedValueOnce({ users: [signedIn('bob')], hasMore: false })
    const state = useRoleAccess(options)

    const stale = state.loadUsers()
    await state.search('bob')
    resolveStale({ users: [signedIn('alice')], hasMore: true })
    await stale

    expect(state.users.value.map(user => user.username)).toEqual(['bob'])
    expect(state.hasMore.value).toBe(false)
    expect(state.loadingUsers.value).toBe(false)
  })

  it('clears the page and shows the message when a page cannot be loaded', async () => {
    vi.mocked(roleAccessApi.listUsers).mockRejectedValue(new ApiError('boom (TraceId: abc)', 500))
    const state = useRoleAccess(options)

    await state.loadUsers()

    expect(state.users.value).toEqual([])
    expect(state.usersError.value).toBe('boom (TraceId: abc)')
  })

  it('shows the chips without counts when the Engine has no summary endpoint', async () => {
    vi.mocked(roleAccessApi.getUserSummary).mockRejectedValue(new ApiError('404', 404))
    stubUsers([])
    const state = useRoleAccess(options)

    await state.load()

    expect(state.summary.value).toBeNull()
    expect(state.chips.value.every(chip => chip.count === null)).toBe(true)
  })

  it('changes a signed-in user role inline and keeps the new revision', async () => {
    stubUsers([signedIn('alice', null, 3)])
    vi.mocked(roleAccessApi.getUserSummary).mockResolvedValue({ total: 1, unassigned: 0, pending: 0, roles: [] })
    vi.mocked(roleAccessApi.setUserRole).mockResolvedValue(undefined)
    const state = useRoleAccess(options)
    await state.load()

    await state.changeRole(state.users.value[0], finance.id)

    expect(roleAccessApi.setUserRole).toHaveBeenCalledWith(
      expect.objectContaining({ id: 'alice', revision: 3 }), finance.id)
    expect(state.users.value[0]).toMatchObject({ roleId: finance.id, revision: 4 })
    expect(options.onChanged).toHaveBeenCalledTimes(1)
    expect(ElMessage.success).toHaveBeenCalledWith('已把 alice 的角色设为「财务」')
  })

  it('distinguishes the last administrator from stale role data', async () => {
    stubUsers([signedIn('alice', null, 3)])
    vi.mocked(roleAccessApi.setUserRole).mockRejectedValue(new ApiError('last', 409, 'LastAdministrator'))
    const state = useRoleAccess(options)
    await state.loadUsers()
    await state.changeRole(state.users.value[0], finance.id)
    expect(ElMessage.warning).toHaveBeenCalledWith(expect.stringContaining('至少保留一名管理员'))
    expect(roleAccessApi.listUsers).toHaveBeenCalledOnce()
  })

  it('leaves the role unchanged and reloads the list when someone else changed it first', async () => {
    stubUsers([signedIn('alice', null, 3)])
    vi.mocked(roleAccessApi.setUserRole).mockRejectedValue(new ApiError('conflict', 409))
    const state = useRoleAccess(options)
    await state.loadUsers()

    await state.changeRole(state.users.value[0], finance.id)

    expect(state.users.value[0]).toMatchObject({ roleId: null, revision: 3 })
    expect(roleAccessApi.listUsers).toHaveBeenCalledTimes(2)
    expect(ElMessage.warning).toHaveBeenCalledTimes(1)
    expect(ElMessage.error).not.toHaveBeenCalled()
    expect(options.onChanged).not.toHaveBeenCalled()
  })

  it('saves a pending pre-assignment through the invitation endpoint and never clears its role', async () => {
    stubUsers([pending('dave', finance.id)])
    vi.mocked(roleAccessApi.setInvitationRole).mockResolvedValue(undefined)
    const state = useRoleAccess(options)
    await state.loadUsers()

    await state.changeRole(state.users.value[0], engineering.id)
    expect(roleAccessApi.setInvitationRole).toHaveBeenCalledWith(
      expect.objectContaining({ id: 'invite-dave' }), engineering.id)
    expect(state.users.value[0]).toMatchObject({ roleId: engineering.id, revision: 0 })

    await state.changeRole(state.users.value[0], '')
    expect(roleAccessApi.setInvitationRole).toHaveBeenCalledTimes(1)
    expect(roleAccessApi.setUserRole).not.toHaveBeenCalled()
  })

  it('shows the signed-in user when a pre-assignment was used in the meantime', async () => {
    vi.mocked(roleAccessApi.listUsers)
      .mockResolvedValueOnce({ users: [pending('dave', finance.id)], hasMore: false })
      .mockResolvedValueOnce({ users: [signedIn('dave', finance.id, 1)], hasMore: false })
    vi.mocked(roleAccessApi.deleteInvitation).mockRejectedValue(new ApiError('gone', 404))
    // 未设置的 confirm mock 返回 undefined，等同管理员确认删除。
    const state = useRoleAccess(options)
    await state.loadUsers()

    await state.removeUser(state.users.value[0])

    expect(state.users.value[0]).toMatchObject({ username: 'dave', pending: false, roleId: finance.id })
    expect(ElMessage.warning).toHaveBeenCalledWith(expect.stringContaining('已不存在'))
    expect(ElMessage.error).not.toHaveBeenCalled()
  })

  it('keeps the pre-assignment when the administrator cancels the removal', async () => {
    stubUsers([pending('dave', finance.id)])
    vi.mocked(ElMessageBox.confirm).mockRejectedValue('cancel')
    const state = useRoleAccess(options)
    await state.loadUsers()

    await state.removeUser(state.users.value[0])

    expect(roleAccessApi.deleteInvitation).not.toHaveBeenCalled()
    expect(state.savingUserId.value).toBeNull()
  })

  it('deletes a signed-in user only after confirmation and refreshes counts and permissions', async () => {
    const user = signedIn('alice', finance.id, 7)
    stubUsers([user])
    const state = useRoleAccess(options)
    await state.load()
    vi.mocked(ElMessageBox.confirm).mockRejectedValueOnce('cancel')
    await state.removeUser(user)
    expect(roleAccessApi.deleteUser).not.toHaveBeenCalled()

    stubUsers([])
    await state.removeUser(user)
    expect(roleAccessApi.deleteUser).toHaveBeenCalledWith(user)
    expect(roleAccessApi.deleteInvitation).not.toHaveBeenCalled()
    expect(options.onChanged).toHaveBeenCalledOnce()
    expect(roleAccessApi.getUserSummary).toHaveBeenCalledTimes(2)
    expect(state.users.value).toEqual([])
  })

  it('explains last-administrator protection and keeps the row on conflict', async () => {
    const user = signedIn('alice', 'admin', 1)
    stubUsers([user])
    vi.mocked(roleAccessApi.getConfiguration).mockResolvedValue({
      agents: [], policies: [], roles: [{ name: 'Admin', id: 'admin', isAdministrator: true }],
    })
    vi.mocked(roleAccessApi.deleteUser).mockRejectedValue(new ApiError('conflict', 409))
    const state = useRoleAccess(options)
    await state.load()
    await state.removeUser(user)
    expect(ElMessage.warning).toHaveBeenCalledWith(expect.stringContaining('至少一名已登录的管理员'))
    expect(state.users.value).toEqual([user])
    expect(options.onChanged).not.toHaveBeenCalled()
  })

  it('stops a bulk role change as soon as the session is replaced', async () => {
    stubUsers([signedIn('alice'), signedIn('bob')])
    const state = useRoleAccess(options)
    await state.load()
    state.setSelection(['alice', 'bob'])
    state.bulkRoleId.value = finance.id
    vi.mocked(roleAccessApi.setUserRole).mockImplementationOnce(async () => {
      setSessionContext('replacement')
      throw new DOMException('session changed', 'AbortError')
    })

    await state.applyBulkRole()

    expect(roleAccessApi.setUserRole).toHaveBeenCalledOnce()
    expect(roleAccessApi.listUsers).toHaveBeenCalledOnce()
    expect(state.applyingBulk.value).toBe(false)
    expect(options.onChanged).not.toHaveBeenCalled()
    expect(ElMessage.warning).not.toHaveBeenCalled()
  })

  it('does not submit a pending user removal under a later session', async () => {
    const user = signedIn('alice')
    stubUsers([user])
    const state = useRoleAccess(options)
    await state.load()
    const removal = state.removeUser(user)
    setSessionContext('replacement')
    await removal
    expect(roleAccessApi.deleteUser).not.toHaveBeenCalled()
  })

  it('stops assigning an existing user if the session changes during confirmation', async () => {
    const user = signedIn('alice')
    stubUsers([user])
    const state = useRoleAccess(options)
    await state.load()
    vi.mocked(roleAccessApi.matchUsers).mockResolvedValue([user])
    vi.mocked(ElMessageBox.confirm).mockImplementationOnce(async () => {
      setSessionContext('another')
      return 'confirm' as Awaited<ReturnType<typeof ElMessageBox.confirm>>
    })
    state.invitationLogin.value = user.username
    state.invitationRoleId.value = finance.id
    await state.addInvitation()
    expect(ElMessageBox.confirm).toHaveBeenCalledOnce()
    expect(roleAccessApi.setUserRole).not.toHaveBeenCalled()
    expect(roleAccessApi.createInvitation).not.toHaveBeenCalled()
  })

  it('applies a bulk role to signed-in users and pre-assignments alike', async () => {
    stubUsers([signedIn('alice'), signedIn('bob', engineering.id), pending('dave', engineering.id)])
    vi.mocked(roleAccessApi.setUserRole).mockResolvedValue(undefined)
    vi.mocked(roleAccessApi.setInvitationRole).mockResolvedValue(undefined)
    const state = useRoleAccess(options)
    await state.load()
    state.setSelection(['alice', 'bob', 'invite-dave'])
    state.bulkRoleId.value = finance.id

    await state.applyBulkRole()

    expect(roleAccessApi.setUserRole).toHaveBeenCalledTimes(2)
    expect(roleAccessApi.setInvitationRole).toHaveBeenCalledTimes(1)
    expect(ElMessage.success).toHaveBeenCalledWith('已把 3 个用户的角色设为「财务」')
    expect(state.selectedIds.value).toEqual([])
    expect(state.bulkRoleId.value).toBe('')
  })

  it('skips pre-assignments when a bulk action clears the role', async () => {
    stubUsers([signedIn('bob', engineering.id), pending('dave', engineering.id)])
    vi.mocked(roleAccessApi.setUserRole).mockResolvedValue(undefined)
    const state = useRoleAccess(options)
    await state.loadUsers()
    state.setSelection(['bob', 'invite-dave'])
    state.bulkRoleId.value = ''

    await state.applyBulkRole()

    expect(roleAccessApi.setUserRole).toHaveBeenCalledWith(expect.objectContaining({ id: 'bob' }), null)
    expect(roleAccessApi.setInvitationRole).not.toHaveBeenCalled()
    expect(ElMessage.success).toHaveBeenCalledWith('已把 1 个用户的角色清除')
    expect(ElMessage.info).toHaveBeenCalledWith('待登录的预分配需要保留角色，已跳过 1 条。')
  })

  it('names the users that could not be updated by a bulk action', async () => {
    stubUsers([signedIn('alice'), signedIn('bob')])
    vi.mocked(roleAccessApi.setUserRole)
      .mockRejectedValueOnce(new ApiError('conflict', 409))
      .mockResolvedValue(undefined)
    const state = useRoleAccess(options)
    await state.load()
    state.setSelection(['alice', 'bob'])
    state.bulkRoleId.value = finance.id

    await state.applyBulkRole()

    expect(ElMessage.success).toHaveBeenCalledWith('已把 1 个用户的角色设为「财务」')
    expect(ElMessage.warning).toHaveBeenCalledWith(expect.stringContaining('alice'))
  })

  it('adds a pre-assignment, jumps to the row it created and refreshes the counts', async () => {
    stubUsers([])
    vi.mocked(roleAccessApi.createInvitation).mockResolvedValue(undefined)
    vi.mocked(roleAccessApi.getUserSummary)
      .mockResolvedValueOnce({ total: 1, unassigned: 1, pending: 0, roles: [] })
      .mockResolvedValue({ total: 2, unassigned: 1, pending: 1, roles: [{ roleId: finance.id, count: 1 }] })
    const state = useRoleAccess(options)
    await state.load()
    state.invitationLogin.value = '  WangWu@corp.com '
    state.invitationRoleId.value = finance.id

    await state.addInvitation()

    expect(roleAccessApi.matchUsers).toHaveBeenCalledWith('WangWu@corp.com')
    expect(roleAccessApi.createInvitation).toHaveBeenCalledWith('WangWu@corp.com', finance.id)
    expect(state.invitationLogin.value).toBe('')
    // 连续给多人预分配同一个角色时不必重复选择。
    expect(state.invitationRoleId.value).toBe(finance.id)
    expect(lastFilter()).toEqual({ search: 'WangWu@corp.com' })
    expect(ElMessage.success).toHaveBeenCalledWith(expect.stringContaining('首次登录后生效'))
    expect(state.chips.value.map(chip => chip.count)).toEqual([2, 1, 1, null])
  })

  it('confirms the exact existing account and changes its role by id and revision instead of pre-assigning', async () => {
    const user = signedIn('alice', finance.id, 3)
    stubUsers([user])
    vi.mocked(roleAccessApi.matchUsers).mockResolvedValue([user])
    const state = useRoleAccess(options)
    await state.load()
    state.invitationLogin.value = '  Alice@corp.com  '
    state.invitationRoleId.value = engineering.id
    vi.mocked(ElMessageBox.confirm).mockRejectedValueOnce('cancel')
    await state.addInvitation()
    expect(roleAccessApi.setUserRole).not.toHaveBeenCalled()
    expect(ElMessageBox.confirm).toHaveBeenCalledWith(
      expect.stringContaining('sub-alice'), expect.any(String), expect.any(Object))

    await state.addInvitation()
    expect(roleAccessApi.matchUsers).toHaveBeenCalledWith('Alice@corp.com')
    expect(roleAccessApi.setUserRole).toHaveBeenCalledWith(user, engineering.id)
    expect(roleAccessApi.createInvitation).not.toHaveBeenCalled()
    expect(options.onChanged).toHaveBeenCalledOnce()
    expect(state.invitationLogin.value).toBe('')
  })

  it('displays ambiguous identities for manual selection and never assigns automatically', async () => {
    const users = [signedIn('alice'), { ...signedIn('alice'), id: 'alice2', issuer: 'https://other' }]
    stubUsers(users)
    vi.mocked(roleAccessApi.matchUsers).mockResolvedValue(users)
    const state = useRoleAccess(options)
    await state.load()
    state.invitationLogin.value = 'alice'
    state.invitationRoleId.value = 'admin'
    await state.addInvitation()
    expect(ElMessage.warning).toHaveBeenCalledWith(expect.stringContaining('多个已登录用户'))
    expect(lastFilter()).toEqual({ search: 'alice' })
    expect(roleAccessApi.setUserRole).not.toHaveBeenCalled()
    expect(roleAccessApi.createInvitation).not.toHaveBeenCalled()
  })

  it('never creates an invitation when login lookup fails', async () => {
    vi.mocked(roleAccessApi.matchUsers).mockRejectedValue(new ApiError('network error', 500))
    const state = useRoleAccess(options)
    state.invitationLogin.value = 'alice'
    state.invitationRoleId.value = finance.id
    await state.addInvitation()
    expect(roleAccessApi.createInvitation).not.toHaveBeenCalled()
    expect(ElMessage.error).toHaveBeenCalledWith('network error')
  })

  it('points at the existing row when the login is already in the list', async () => {
    stubUsers([])
    vi.mocked(roleAccessApi.createInvitation).mockRejectedValue(new ApiError('already listed', 409))
    const state = useRoleAccess(options)
    await state.load()
    state.invitationLogin.value = 'alice'
    state.invitationRoleId.value = finance.id

    await state.addInvitation()

    expect(lastFilter()).toEqual({ search: 'alice' })
    expect(state.invitationLogin.value).toBe('alice')
    expect(ElMessage.warning).toHaveBeenCalledWith(expect.stringContaining('已在用户列表中'))
    expect(ElMessage.error).not.toHaveBeenCalled()
  })

  it('creates a trimmed role name and reports duplicates', async () => {
    vi.mocked(roleAccessApi.createRole).mockResolvedValue(engineering)
    const state = useRoleAccess(options)
    await state.loadConfiguration()
    state.newRoleName.value = '   '
    await state.createRole()
    expect(roleAccessApi.createRole).not.toHaveBeenCalled()

    state.newRoleName.value = '  研发 '
    await state.createRole()
    expect(roleAccessApi.createRole).toHaveBeenCalledWith('研发')
    expect(state.roles.value.map(role => role.name)).toEqual(expect.arrayContaining(['财务', '研发']))
    expect(state.newRoleName.value).toBe('')

    state.newRoleName.value = '财务'
    vi.mocked(roleAccessApi.createRole).mockRejectedValue(new ApiError('duplicate', 409))
    await state.createRole()
    expect(ElMessage.error).toHaveBeenCalledWith('角色「财务」已存在。')
  })

  it('edits an Agent policy as a draft and saves it with the saved revision', async () => {
    vi.mocked(roleAccessApi.getConfiguration).mockResolvedValue({
      roles: [finance, engineering], agents: [],
      policies: [{ agentId: 'default', restricted: false, roleIds: [], revision: 2 }],
    })
    vi.mocked(roleAccessApi.savePolicy).mockResolvedValue(undefined)
    const state = useRoleAccess(options)
    await state.loadConfiguration()

    await state.savePolicy('default')
    expect(roleAccessApi.savePolicy).not.toHaveBeenCalled()

    state.editPolicy('default', { restricted: true })
    expect(state.isPolicyDirty('default')).toBe(true)
    state.editPolicy('default', { roleIds: [finance.id] })
    await state.savePolicy('default')

    expect(roleAccessApi.savePolicy).toHaveBeenCalledWith('default', {
      restricted: true, roleIds: [finance.id], revision: 2,
    })
    expect(state.policyOf('default')).toMatchObject({ restricted: true, roleIds: [finance.id], revision: 3 })
    expect(state.isPolicyDirty('default')).toBe(false)
    expect(options.onChanged).toHaveBeenCalledTimes(1)
  })

  it('drops the role list when an Agent is opened to everyone', async () => {
    vi.mocked(roleAccessApi.getConfiguration).mockResolvedValue({
      roles: [finance], agents: [], policies: [{ agentId: 'default', restricted: true, roleIds: [finance.id], revision: 0 }],
    })
    vi.mocked(roleAccessApi.savePolicy).mockResolvedValue(undefined)
    const state = useRoleAccess(options)
    await state.loadConfiguration()

    state.editPolicy('default', { restricted: false })
    await state.savePolicy('default')

    expect(roleAccessApi.savePolicy).toHaveBeenCalledWith('default', { restricted: false, roleIds: [], revision: 0 })
  })

  it('keeps other Agent drafts and their original revisions after a save conflict', async () => {
    const policy = { agentId: 'other', restricted: false, roleIds: [], revision: 2 }
    vi.mocked(roleAccessApi.getConfiguration)
      .mockResolvedValueOnce({ roles: [finance], agents: [], policies: [policy] })
      .mockResolvedValueOnce({ roles: [finance], agents: [], policies: [{ ...policy, revision: 3 }] })
    vi.mocked(roleAccessApi.savePolicy).mockRejectedValueOnce(new ApiError('conflict', 409))
    const state = useRoleAccess(options)
    await state.loadConfiguration()
    state.editPolicy('default', { restricted: true })
    state.editPolicy('other', { restricted: true, roleIds: [finance.id] })
    await state.savePolicy('default')

    expect(state.isPolicyDirty('default')).toBe(false)
    expect(state.isPolicyDirty('other')).toBe(true)
    expect(state.policyOf('other')).toMatchObject({ restricted: true, roleIds: [finance.id], revision: 2 })
  })

  it.each(['reverted', 'converged'])('uses the latest policy when another draft is %s on conflict', async mode => {
    const policy = { agentId: 'other', restricted: false, roleIds: [], revision: 2 }
    const updated = { ...policy, restricted: true, roleIds: [finance.id], revision: 3 }
    vi.mocked(roleAccessApi.getConfiguration)
      .mockResolvedValueOnce({ roles: [finance], agents: [], policies: [policy] })
      .mockResolvedValueOnce({ roles: [finance], agents: [], policies: [updated] })
    vi.mocked(roleAccessApi.savePolicy).mockRejectedValueOnce(new ApiError('conflict', 409))
    const state = useRoleAccess(options)
    await state.loadConfiguration()
    state.editPolicy('other', { restricted: true, roleIds: [finance.id] })
    if (mode === 'reverted') state.editPolicy('other', { restricted: false })
    state.editPolicy('default', { restricted: true })
    await state.savePolicy('default')

    expect(state.policyOf('other')).toMatchObject(updated)
    expect(state.isPolicyDirty('other')).toBe(false)
    state.editPolicy('other', { restricted: false })
    expect(state.policyOf('other').revision).toBe(3)
  })

  it('keeps a conflicting draft if the latest policy cannot be read', async () => {
    const state = useRoleAccess(options)
    await state.loadConfiguration()
    state.editPolicy('default', { restricted: true })
    vi.mocked(roleAccessApi.getConfiguration).mockRejectedValueOnce(new Error('offline'))
    vi.mocked(roleAccessApi.savePolicy).mockRejectedValueOnce(new ApiError('conflict', 409))

    await state.savePolicy('default')

    expect(state.isPolicyDirty('default')).toBe(true)
    expect(state.configurationError.value).toBe('offline')
    expect(ElMessage.warning).not.toHaveBeenCalledWith(expect.stringContaining('已载入最新设置'))
  })

  it('treats a valid Agent ID matching an object property as an ordinary policy key', async () => {
    const state = useRoleAccess(options)
    await state.loadConfiguration()
    expect(state.isPolicyDirty('constructor')).toBe(false)
    state.editPolicy('constructor', { restricted: true })
    await state.savePolicy('constructor')
    expect(roleAccessApi.savePolicy).toHaveBeenCalledWith('constructor', { restricted: true, roleIds: [], revision: 0 })
  })

  it('discards a conflicting Agent draft and shows the saved policy', async () => {
    vi.mocked(roleAccessApi.getConfiguration).mockResolvedValue({
      roles: [finance], agents: [], policies: [{ agentId: 'default', restricted: false, roleIds: [], revision: 0 }],
    })
    vi.mocked(roleAccessApi.savePolicy).mockRejectedValue(new ApiError('conflict', 409))
    const state = useRoleAccess(options)
    await state.loadConfiguration()
    state.editPolicy('default', { restricted: true })

    vi.mocked(roleAccessApi.getConfiguration).mockResolvedValue({
      roles: [finance], agents: [], policies: [{ agentId: 'default', restricted: false, roleIds: [], revision: 5 }],
    })
    await state.savePolicy('default')

    expect(state.policyOf('default')).toMatchObject({ restricted: false, revision: 5 })
    expect(state.isPolicyDirty('default')).toBe(false)
    expect(ElMessage.warning).toHaveBeenCalledTimes(1)
    expect(options.onChanged).not.toHaveBeenCalled()
  })
})
