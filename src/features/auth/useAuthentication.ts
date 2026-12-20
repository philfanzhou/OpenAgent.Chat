import { ref, type Ref } from 'vue'
import { ApiError, AUTH_FAILURE_EVENT, setSessionContext } from '../../shared/api/http'
import { HEALTH_CHECK_CACHE_KEY } from '../../shared/sessionStorageKeys'
import { api } from './api'
import { LOGIN_HASH, sanitizeReturnHash, WORKSPACE_HASH } from './auth'
import type { AuthSession, CurrentUserContext } from '../../shared/contracts/types'

export interface AuthenticationOptions {
  currentUser: Ref<CurrentUserContext | null>
  loadWorkspace: () => Promise<void>
  resetWorkspace: () => void
  cancelStreams: (reason: 'logout') => Promise<void>
  closeSettings: () => void
  notifyError: (error: unknown) => void
}

const returnKey = 'openagent.login.return'

export function useAuthentication(options: AuthenticationOptions) {
  const statusText = ref('未连接')
  const authSession = ref<AuthSession | null>(null)
  const authLoading = ref(false)
  const authView = ref<'restoring' | 'login' | 'workspace' | 'forbidden'>('restoring')
  const authError = ref('')
  const authReason = ref('')
  let loggingOut = false
  let monitor = false
  let attempted = false
  let channel: BroadcastChannel | undefined

  function invalidate(): void {
    if (!monitor || loggingOut) return
    showLogin()
    window.location.reload()
  }

  async function verifyOnFocus(): Promise<void> {
    if (!monitor || loggingOut || !authSession.value?.authenticated) return
    try {
      const current = await api.getSession()
      if (!current.authenticated || current.csrf !== authSession.value?.csrf) invalidate()
    } catch {
      showLogin('无法确认当前登录状态，请重新登录。')
    }
  }
  let returnHash = sanitizeReturnHash(window.location.hash)

  function replaceHash(hash: string): void {
    window.history.replaceState(null, document.title, window.location.pathname + hash)
  }

  function showLogin(reason = ''): void {
    if (authView.value === 'workspace') returnHash = sanitizeReturnHash(window.location.hash)
    if (!loggingOut) void options.cancelStreams('logout')
    setSessionContext()
    sessionStorage.removeItem(HEALTH_CHECK_CACHE_KEY)
    if (authSession.value) authSession.value = { mode: authSession.value.mode, authenticated: false }
    options.currentUser.value = null
    options.resetWorkspace()
    options.closeSettings()
    statusText.value = '未连接'
    authView.value = 'login'
    authReason.value = reason
    replaceHash(LOGIN_HASH)
  }

  async function establishSession(config: AuthSession, verifiedUser?: CurrentUserContext): Promise<void> {
    if (!config.authenticated || !config.csrf) throw new Error('登录会话无效')
    authSession.value = config
    setSessionContext(config.csrf)
    const user = verifiedUser ?? await api.getCurrentUser()
    if (!user.isAuthenticated) throw new Error('服务端未建立已认证身份')
    const previous = options.currentUser.value
    if (previous && (previous.tenantId !== user.tenantId || previous.userId !== user.userId)) {
      await options.cancelStreams('logout')
      options.resetWorkspace()
      options.closeSettings()
    }
    options.currentUser.value = user
    setSessionContext(config.csrf, user.tenantId)
    authError.value = ''
    authReason.value = ''
    authView.value = 'workspace'
    statusText.value = '已连接'
    replaceHash(returnHash)
    await options.loadWorkspace()
  }

  async function detectAuthentication(): Promise<void> {
    authLoading.value = true
    authError.value = ''
    try {
      const config = await api.getSession()
      monitor = !!config.monitorSession
      if (monitor && !channel && 'BroadcastChannel' in window) {
        channel = new BroadcastChannel('browser-session')
        channel.onmessage = invalidate
        window.addEventListener('focus', verifyOnFocus)
        window.addEventListener('pageshow', verifyOnFocus)
      }
      if (config.authenticated) await establishSession(config)
      else if (config.mode === 'JwtBearer' && config.autoLogin && !attempted) {
        attempted = true
        authSession.value = config
        await beginOidc(true)
      }
      else {
        authSession.value = config
        showLogin()
      }
    } catch (error) {
      if (error instanceof ApiError && [401, 403].includes(error.status) && authSession.value) return
      authSession.value = null
      showLogin()
      authError.value = '无法恢复登录状态，请检查服务后重试。'
    } finally {
      authLoading.value = false
    }
  }

  async function loginWithPassword(credentials: { username: string; password: string }): Promise<void> {
    if (authSession.value?.mode !== 'Basic') return
    authLoading.value = true
    authError.value = ''
    try {
      const { user, ...session } = await api.passwordLogin(credentials.username, credentials.password)
      await establishSession(session, user)
    } catch {
      authError.value = '登录失败，请检查账号和密码后重试。'
    } finally {
      authLoading.value = false
    }
  }

  async function beginOidc(silent: boolean): Promise<void> {
    authLoading.value = true
    authError.value = ''
    try {
      const { url } = await api.beginLogin(silent)
      sessionStorage.setItem(returnKey, returnHash)
      window.location.assign(url)
    } catch {
      if (silent) showLogin()
      authError.value = '无法启动企业登录，请检查身份提供方配置。'
      authLoading.value = false
    }
  }

  function returnToWorkspace(): void {
    if (!options.currentUser.value) {
      void detectAuthentication()
      return
    }
    authView.value = 'workspace'
    replaceHash(WORKSPACE_HASH)
  }

  function handleAuthenticationFailure(event: Event): void {
    const status = (event as CustomEvent<{ status: number }>).detail?.status
    if (status === 401 && (authView.value !== 'login' || authSession.value?.authenticated)) {
      showLogin('登录已过期，请重新登录。')
    } else if (status === 403 && authView.value !== 'login') {
      authView.value = 'forbidden'
      replaceHash('#/forbidden')
    }
  }

  async function logout(): Promise<void> {
    if (loggingOut) return
    loggingOut = true
    try {
      await options.cancelStreams('logout')
      const { url } = await api.logout()
      showLogin('已退出工作台。')
      returnHash = WORKSPACE_HASH
      if (url) window.location.assign(url)
    } catch (error) {
      if (!(error instanceof ApiError && error.status === 401)) {
        options.notifyError(new Error('退出未完成，请重试。'))
      }
    } finally {
      loggingOut = false
    }
  }

  async function initializeAuthentication(): Promise<void> {
    window.addEventListener(AUTH_FAILURE_EVENT, handleAuthenticationFailure)
    localStorage.removeItem(HEALTH_CHECK_CACHE_KEY)
    const failed = new URLSearchParams(window.location.search).has('loginError')
    const saved = sessionStorage.getItem(returnKey)
    attempted = !!saved || failed || new URLSearchParams(window.location.search).has('silentDone')
    if (saved) returnHash = sanitizeReturnHash(saved)
    sessionStorage.removeItem(returnKey)
    await detectAuthentication()
    if (failed) authError.value = '企业登录未完成或回调已失效，请重新登录。'
  }

  function disposeAuthentication(): void {
    channel?.close()
    window.removeEventListener('focus', verifyOnFocus)
    window.removeEventListener('pageshow', verifyOnFocus)
    window.removeEventListener(AUTH_FAILURE_EVENT, handleAuthenticationFailure)
  }

  return {
    statusText, authSession, authLoading, authView, authError, authReason,
    loginWithPassword, loginWithOidc: () => beginOidc(false), returnToWorkspace, detectAuthentication,
    logout, initializeAuthentication, disposeAuthentication,
  }
}
