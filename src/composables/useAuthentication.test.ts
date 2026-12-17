import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ref } from 'vue'
import { getTenantId, AUTH_FAILURE_EVENT, setSessionContext } from '../shared/api/http'
import { useAuthentication } from './useAuthentication'
import type { AuthSession, CurrentUserContext } from '../shared/contracts/types'

vi.mock('element-plus', () => ({ ElMessage: { success: vi.fn() } }))

const config: AuthSession = { mode: 'JwtBearer', authenticated: false }
const session = { ...config, authenticated: true, csrf: 'csrf-value' }
const user = { isAuthenticated: true, userId: 'admin', tenantId: 'tenant-1' }

function storage(): Storage {
  const values = new Map<string, string>()
  return {
    get length() { return values.size }, clear: () => values.clear(),
    getItem: key => values.get(key) ?? null, key: index => [...values.keys()][index] ?? null,
    setItem: (key, value) => { values.set(key, value) }, removeItem: key => { values.delete(key) },
  }
}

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
  vi.stubGlobal('localStorage', storage())
  vi.stubGlobal('sessionStorage', storage())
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
  it('removes pre-migration credentials and starts SSO via the server', async () => {
    sessionStorage.setItem('openagent.auth.access-token', 'legacy')
    sessionStorage.setItem('openagent.auth.refresh-token', 'legacy')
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
    await state.logout()
    expect(fetchMock).toHaveBeenLastCalledWith('/auth/logout', expect.objectContaining({ method: 'POST' }))
    expect(options.cancelStreams).toHaveBeenCalledWith('logout')
    expect(options.currentUser.value).toBeNull()
    expect(getTenantId()).toBe('')
    expect(state.authView.value).toBe('login')
    expect(window.location.assign).toHaveBeenCalledWith('https://idp/logout')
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
      .mockResolvedValueOnce(Response.json({ ...session, mode: 'Basic' })).mockResolvedValueOnce(Response.json(user))
    vi.stubGlobal('fetch', fetchMock)
    const { state } = authentication()
    await state.initializeAuthentication()
    await state.loginWithPassword({ username: 'user', password: 'dev' })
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
