import { MemoryStorage } from '../test-utils/memoryStorage'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ref } from 'vue'
import { getTenantId, AUTH_FAILURE_EVENT, setSessionContext } from '../shared/api/http'
import { useAuthentication } from '../features/auth/useAuthentication'
import type { AuthSession, CurrentUserContext } from '../shared/contracts/types'

const config: AuthSession = { mode: 'JwtBearer', authenticated: false }
const session = { ...config, authenticated: true, csrf: 'csrf-value' }
const user = { isAuthenticated: true, userId: 'admin', tenantId: 'tenant-1' }

function authentication() {
  const options = {
    currentUser: ref<CurrentUserContext | null>(null), loadWorkspace: vi.fn().mockResolvedValue(undefined),
    resetWorkspace: vi.fn(), cancelStreams: vi.fn().mockResolvedValue(undefined),
    closeSettings: vi.fn(), notifyError: vi.fn(),
  }
  return { state: useAuthentication(options), options }
}

beforeEach(() => {
  setSessionContext()
  vi.stubGlobal('localStorage', new MemoryStorage())
  vi.stubGlobal('sessionStorage', new MemoryStorage())
  vi.stubGlobal('document', { title: 'OpenAgent' })
  const location = { pathname: '/', hash: '', search: '', assign: vi.fn() }
  const events = new EventTarget()
  vi.stubGlobal('window', {
    location, addEventListener: events.addEventListener.bind(events), removeEventListener: events.removeEventListener.bind(events), dispatchEvent: events.dispatchEvent.bind(events),
    history: { replaceState: vi.fn((_data: unknown, _title: string, value: string) => {
      const url = new URL(value, 'https://chat.example')
      location.hash = url.hash
      location.search = url.search
    }) },
  })
})

afterEach(() => vi.unstubAllGlobals())

describe('server authentication', () => {
  it.each([true, false])('attempts a same-origin handoff once and keeps inline fallback (accepted=%s)', async accepted => {
    const available = { ...config, loginMode: 'Inline', handoff: true }
    const fetcher = vi.fn()
      .mockResolvedValueOnce(Response.json(available))
      .mockResolvedValueOnce(Response.json(available))
      .mockResolvedValueOnce(Response.json(accepted ? { ...session, loginMode: 'Inline', linked: true } : { ...available, handoff: false }))
      .mockResolvedValueOnce(Response.json(accepted ? user : { proof: 'attempt', actions: ['password'] }))
    vi.stubGlobal('fetch', fetcher)
    const { state } = authentication()
    try {
      await state.initializeAuthentication()
      expect(fetcher.mock.calls[2][0]).toBe('/auth/inline/start')
      expect(fetcher.mock.calls[2][1].headers.get('X-OpenAgent-Handoff')).toBe('1')
      expect(state.authView.value).toBe(accepted ? 'workspace' : 'login')
      expect(fetcher.mock.calls[3][0]).toBe(accepted ? '/api/v1/agent/me' : '/auth/inline/start')
    } finally {
      state.disposeAuthentication()
    }
  })

  it('uses only same-origin inline steps even with automatic login set', async () => {
    const request = vi.fn()
      .mockResolvedValueOnce(Response.json({ ...config, loginMode: 'Inline', autoLogin: true }))
      .mockResolvedValueOnce(Response.json({ proof: 'attempt', actions: ['password'] }))
      .mockResolvedValueOnce(Response.json({ ...session, loginMode: 'Inline' }))
      .mockResolvedValueOnce(Response.json(user))
    vi.stubGlobal('fetch', request)
    const { state } = authentication()
    await state.detectAuthentication()
    await vi.waitFor(() => expect(state.authSession.value?.actions).toEqual(['password']))
    await state.loginWithPassword({ username: 'member', password: 'example' })
    expect(request.mock.calls.map(([path]) => path)).toEqual([
      '/auth/session', '/auth/inline/start', '/auth/inline/continue', '/api/v1/agent/me',
    ])
    expect(request.mock.calls[2][1].headers.get('X-OpenAgent-Attempt')).toBe('attempt')
    expect(state.authView.value).toBe('workspace')
    expect(window.location.assign).not.toHaveBeenCalled()
  })

  it('shows denied access without restarting silent sign-in', async () => {
    window.location.search = '?loginError=denied'
    const request = vi.fn().mockResolvedValueOnce(Response.json({ ...config, autoLogin: true }))
    vi.stubGlobal('fetch', request)
    const { state } = authentication()
    await state.initializeAuthentication()
    expect(state.authError.value).toContain('没有访问此工作台的权限')
    expect(request).toHaveBeenCalledTimes(1)
  })

  it('tries silent login once and stops on the provider return', async () => {
    const fetchMock = vi.fn().mockResolvedValueOnce(Response.json({ ...config, autoLogin: true }))
      .mockResolvedValueOnce(Response.json({ url: 'https://sso.example/authorize' }))
      .mockResolvedValueOnce(Response.json({ ...config, autoLogin: true }))
    vi.stubGlobal('fetch', fetchMock)
    await authentication().state.initializeAuthentication()
    expect(fetchMock.mock.calls[1][0]).toBe('/auth/login?silent=1')
    window.location.search = '?silentDone=1'
    const { state } = authentication()
    await state.initializeAuthentication()
    expect(fetchMock).toHaveBeenCalledTimes(3)
    expect(state.authView.value).toBe('login')
  })

  it.each([true, false])('coalesces workspace 401s with autoLogin=%s', async allowed => {
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(Response.json({ ...session, autoLogin: true, monitorSession: true }))
      .mockResolvedValueOnce(Response.json(user))
      .mockResolvedValueOnce(Response.json({ ...config, autoLogin: allowed }))
      .mockResolvedValueOnce(Response.json({ url: 'https://sso.example/authorize' }))
    vi.stubGlobal('fetch', fetchMock)
    const { state } = authentication()
    await state.initializeAuthentication()
    for (let i = 0; i < 3; i++)
      window.dispatchEvent(new CustomEvent(AUTH_FAILURE_EVENT, { detail: { status: 401 } }))
    await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(allowed ? 4 : 3))
    if (allowed) expect(fetchMock.mock.calls[3][0]).toBe('/auth/login?silent=1')
    else await vi.waitFor(() => expect(state.authView.value).toBe('login'))
    state.disposeAuthentication()
  })

  it.each(['admin', 'other'])('restores only verified matching workspace owners (%s)', async userId => {
    const conversationId = 'conversation-1'
    sessionStorage.setItem('openagent.login.return', '#/workspace')
    sessionStorage.setItem('openagent.login.recovery', JSON.stringify({
      owner: JSON.stringify(['tenant-1', 'admin']), conversationId, at: Date.now(),
    }))
    vi.stubGlobal('fetch', vi.fn().mockResolvedValueOnce(Response.json(session))
      .mockResolvedValueOnce(Response.json({ ...user, userId })))
    const { state, options } = authentication()
    await state.initializeAuthentication()
    if (userId === 'admin') expect(options.loadWorkspace).toHaveBeenCalledWith(conversationId)
    else expect(options.loadWorkspace).toHaveBeenCalledWith()
    expect(sessionStorage.getItem('openagent.login.recovery')).toBeNull()
    state.disposeAuthentication()
  })

  it('starts SSO via the server', async () => {
    const fetchMock = vi.fn().mockResolvedValueOnce(Response.json(config))
      .mockResolvedValueOnce(Response.json({ url: 'https://sso.example/authorize' }))
    vi.stubGlobal('fetch', fetchMock)
    const { state, options } = authentication()
    await state.initializeAuthentication()
    expect(state.authView.value).toBe('login')
    expect(sessionStorage.length).toBe(0)
    expect(options.loadWorkspace).not.toHaveBeenCalled()
    await state.loginWithOidc()
    expect(fetchMock).toHaveBeenLastCalledWith('/auth/login', expect.objectContaining({ method: 'POST' }))
    expect(window.location.assign).toHaveBeenCalledWith('https://sso.example/authorize')
    expect(state.authLoading.value).toBe(false)
  })

  it('ignores a stale callback error after verifying identity and logs out even if stream cancellation fails', async () => {
    window.location.search = '?loginError=1'
    const fetchMock = vi.fn().mockResolvedValueOnce(Response.json(session))
      .mockResolvedValueOnce(Response.json(user)).mockResolvedValueOnce(Response.json({}))
    vi.stubGlobal('fetch', fetchMock)
    const { state, options } = authentication()
    await state.initializeAuthentication()
    expect(state.authError.value).toBe('')
    options.cancelStreams.mockRejectedValueOnce(new Error('stream closed'))
    await state.logout()
    expect(fetchMock).toHaveBeenLastCalledWith('/auth/logout', expect.anything())
    expect(options.currentUser.value).toBeNull()
    state.disposeAuthentication()
  })

  it('verifies Router identity before restoring the workspace and clears it on logout', async () => {
    const fetchMock = vi.fn().mockResolvedValueOnce(Response.json(session))
      .mockResolvedValueOnce(Response.json(user)).mockResolvedValueOnce(Response.json({ url: 'https://idp/logout' }))
    vi.stubGlobal('fetch', fetchMock)
    const { state, options } = authentication()
    await state.initializeAuthentication()
    expect(options.currentUser.value).toEqual(user)
    expect(getTenantId()).toBe(user.tenantId)
    expect(options.loadWorkspace).toHaveBeenCalledOnce()
    expect(state.authView.value).toBe('workspace')
    expect(fetchMock.mock.calls[1][0]).toBe('/api/v1/agent/me')
    expect(fetchMock.mock.calls[1][1].headers.get('X-CSRF-Token')).toBe(session.csrf)
    window.dispatchEvent(new CustomEvent(AUTH_FAILURE_EVENT, { detail: { status: 403 } }))
    expect(state.authView.value).toBe('forbidden')
    expect(options.currentUser.value).toEqual(user)
    state.returnToWorkspace()
    await Promise.all([state.logout(), state.logout()])
    expect(fetchMock.mock.calls.filter(([url]) => url === '/auth/logout')).toHaveLength(1)
    expect(fetchMock).toHaveBeenLastCalledWith('/auth/logout', expect.objectContaining({ method: 'POST' }))
    expect(options.cancelStreams).toHaveBeenCalledWith('logout')
    expect(options.cancelStreams).toHaveBeenCalledTimes(1)
    expect(options.currentUser.value).toBeNull()
    expect(getTenantId()).toBe('')
    expect(state.authView.value).toBe('login')
    expect(window.location.assign).toHaveBeenCalledWith('https://idp/logout')
  })

  it('does not get stuck restoring when identity verification fails before initialization', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValueOnce(Response.json(session))
      .mockResolvedValueOnce(new Response(null, { status: 401 })))
    const { state } = authentication()
    await state.detectAuthentication()
    expect(state.authView.value).toBe('login')
    expect(state.authReason.value).toContain('无法确认登录身份')
  })

  it('returns to login on expired cookies without attempting a client-side token refresh', async () => {
    const fetchMock = vi.fn().mockResolvedValueOnce(Response.json(session))
      .mockResolvedValueOnce(new Response(null, { status: 401 }))
    vi.stubGlobal('fetch', fetchMock)
    const { state, options } = authentication()
    await state.initializeAuthentication()
    expect(state.authView.value).toBe('login')
    expect(options.loadWorkspace).not.toHaveBeenCalled()
    expect(fetchMock).toHaveBeenCalledTimes(2)
  })

  it('only uses the Basic login endpoint when enabled and receives a session description', async () => {
    const fetchMock = vi.fn().mockResolvedValueOnce(Response.json({ ...config, mode: 'Basic' }))
      .mockResolvedValueOnce(Response.json({ ...session, mode: 'Basic', user }))
    vi.stubGlobal('fetch', fetchMock)
    const { state } = authentication()
    await state.initializeAuthentication()
    await state.loginWithPassword({ username: user.userId, password: 'dev' })
    expect(fetchMock).toHaveBeenCalledTimes(2)
    expect(getTenantId()).toBe(user.tenantId)
    expect(state.authView.value).toBe('workspace')
    expect(sessionStorage.length).toBe(0)
    expect(localStorage.length).toBe(0)
  })

  it('allows retry after the server is unavailable', async () => {
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new TypeError('Network unavailable')))
    const { state, options } = authentication()
    await state.initializeAuthentication()
    expect(state.authView.value).toBe('login')
    expect(state.authSession.value).toBeNull()
    expect(state.authError.value).toContain('重试')
    expect(options.loadWorkspace).not.toHaveBeenCalled()
  })
})
