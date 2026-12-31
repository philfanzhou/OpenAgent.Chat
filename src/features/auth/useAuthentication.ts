import { ref, type Ref } from 'vue'
import { ApiError, AUTH_FAILURE_EVENT, setSessionContext } from '../../shared/api/http'
import { HEALTH_CHECK_CACHE_KEY, browserStorage, tabStorage } from '../../shared/sessionStorageKeys'
import { api } from './api'
import { FORBIDDEN_HASH, LOGIN_HASH, sanitizeReturnHash, WORKSPACE_HASH } from './auth'
import type { AuthSession, CurrentUserContext } from '../../shared/contracts/types'

export interface AuthenticationOptions {
  navigate?: (hash: string) => Promise<void>
  currentUser: Ref<CurrentUserContext | null>
  currentConversation?: () => string | undefined
  loadWorkspace: (conversationId?: string) => Promise<void>
  resetWorkspace: () => void
  cancelStreams: (reason: 'logout') => Promise<void>
  closeSettings: () => void
  notifyError: (error: unknown) => void
}

const recoveryKey = 'openagent.login.recovery'
const identity = (user: CurrentUserContext) => JSON.stringify([user.tenantId, user.userId])

const returnKey = 'openagent.login.return'

export function useAuthentication(options: AuthenticationOptions) {
  const statusText = ref('未连接')
  const authSession = ref<AuthSession | null>(null)
  const authLoading = ref(false)
  const authView = ref<'restoring' | 'login' | 'workspace' | 'forbidden'>('restoring')
  const authError = ref('')
  const authReason = ref('')
  let proof = ''
  let lastRecovery = 0
  let recovering = false
  let generation = 0
  let loggingOut = false
  let monitor = false
  let linkedTimer: ReturnType<typeof setInterval> | undefined
  let attempted = false
  let channel: BroadcastChannel | undefined
  let logoutChannel: BroadcastChannel | undefined

  async function verifyLogout() {
    const previous = authSession.value
    if (loggingOut || !previous?.authenticated) return
    const current = await api.getSession().catch(() => null)
    if (previous !== authSession.value || current?.csrf === previous.csrf) return
    generation++
    tabStorage.removeItem(recoveryKey)
    showLogin()
  }

  function invalidate(): void {
    if (!monitor || loggingOut) return
    generation++
    tabStorage.removeItem(recoveryKey)
    showLogin()
    window.location.reload()
  }

  async function recover(current?: AuthSession) {
    if (recovering || loggingOut) return
    const user = options.currentUser.value
    const reason = user ? '登录已过期，请重新登录。' : '无法确认登录身份，请重新登录。'
    if ((!user && attempted) || Date.now() - lastRecovery < 60_000 || !authSession.value?.autoLogin) {
      showLogin(reason)
      return
    }
    recovering = true
    const ticket = ++generation
    const conversationId = options.currentConversation?.()
    showLogin(reason)
    authView.value = 'restoring'
    try {
      const fresh = current ?? await api.getSession()
      if (ticket !== generation) return
      if (fresh.authenticated || !fresh.autoLogin || fresh.mode !== 'JwtBearer') {
        showLogin('登录状态已改变，请重新登录。')
        return
      }
      if (user) tabStorage.setItem(recoveryKey, JSON.stringify({ owner: identity(user), conversationId, at: Date.now() }))
      attempted = true
      await beginOidc(true, ticket)
    } catch {
      if (ticket === generation) showLogin('无法确认当前登录状态，请重新登录。')
    } finally {
      recovering = false
    }
  }

  async function verifyOnFocus(): Promise<void> {
    if (!monitor || loggingOut || !authSession.value?.authenticated) return
    try {
      const previous = authSession.value
      const current = await api.getSession()
      if (previous !== authSession.value || loggingOut) return
      if (!current.authenticated && previous.autoLogin) await recover(current)
      else if (!current.authenticated || current.csrf !== previous.csrf) invalidate()
    } catch {
      showLogin('无法确认当前登录状态，请重新登录。')
    }
  }
  let returnHash = sanitizeReturnHash(window.location.hash)

  function replaceHash(hash: string): void | Promise<void> {
    if (options.navigate) return options.navigate(hash)
    window.history.replaceState(null, document.title, window.location.pathname + hash)
  }

  async function stopStreams(): Promise<void> {
    try { await options.cancelStreams('logout') } catch { /* remote logout and local cleanup must still run */ }
  }

  function showLogin(reason = ''): void {
    clearInterval(linkedTimer)
    if (authView.value === 'workspace') returnHash = sanitizeReturnHash(window.location.hash)
    if (!loggingOut) void stopStreams()
    setSessionContext()
    tabStorage.removeItem(HEALTH_CHECK_CACHE_KEY)
    if (authSession.value) {
      const { mode, loginMode } = authSession.value
      authSession.value = { mode, loginMode, authenticated: false }
      if (loginMode === 'Inline') void prepareInline()
    }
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
    clearInterval(linkedTimer)
    if (config.linked) linkedTimer = setInterval(() => { void verifyOnFocus() }, 5000)
    setSessionContext(config.csrf)
    const user = verifiedUser ?? await api.getCurrentUser()
    if (!user.isAuthenticated) throw new Error('服务端未建立已认证身份')
    const previous = options.currentUser.value
    if (previous && (previous.tenantId !== user.tenantId || previous.userId !== user.userId)) {
      await stopStreams()
      options.resetWorkspace()
      options.closeSettings()
    }
    options.currentUser.value = user
    setSessionContext(config.csrf, user.tenantId)
    authError.value = ''
    authReason.value = ''
    authView.value = 'workspace'
    statusText.value = '已连接'
    await replaceHash(returnHash)
    const saved = tabStorage.getItem(recoveryKey)
    tabStorage.removeItem(recoveryKey)
    if (saved && attempted) {
      const recovery = JSON.parse(saved)
      lastRecovery = Number(recovery.at) || 0
      if (recovery.owner === identity(user) && Date.now() - lastRecovery < 60_000)
        return options.loadWorkspace(recovery.conversationId)
      await replaceHash(WORKSPACE_HASH)
    }
    await options.loadWorkspace()
  }

  async function detectAuthentication(): Promise<void> {
    authLoading.value = true
    authError.value = ''
    try {
      let config = await api.getSession()
      if (!config.authenticated && config.loginMode === 'Inline' && config.handoff) {
        // Serialize automatic sign-in across tabs. A concurrent tab may already have established a session.
        const accept = async () => {
          const latest = await api.getSession()
          if (latest.authenticated || !latest.handoff) return latest
          return api.handoff().catch(() => api.getSession())
        }
        config = await (globalThis.navigator?.locks
          ? navigator.locks.request('openagent:handoff', accept)
          : accept())
      }
      monitor = !!config.monitorSession
      if (monitor && !channel && 'BroadcastChannel' in window) {
        channel = new BroadcastChannel('browser-session')
        channel.onmessage = invalidate
        window.addEventListener('focus', verifyOnFocus)
        window.addEventListener('pageshow', verifyOnFocus)
      }
      if (!config.authenticated) tabStorage.removeItem(recoveryKey)
      if (config.authenticated) await establishSession(config)
      else if (config.mode === 'JwtBearer' && config.loginMode !== 'Inline' && config.autoLogin && !attempted) {
        attempted = true
        authSession.value = config
        await beginOidc(true)
      }
      else {
        authSession.value = config
        showLogin()
      }
    } catch (error) {
      if (error instanceof ApiError && [401, 403].includes(error.status) && authSession.value) {
        // A host may probe directly before the global authentication listener is mounted.
        if (!recovering && authView.value !== 'login' && authView.value !== 'forbidden')
          showLogin('无法确认登录身份，请重新登录。')
        return
      }
      authSession.value = null
      showLogin()
      authError.value = '无法恢复登录状态，请检查服务后重试。'
    } finally {
      authLoading.value = false
    }
  }

  async function prepareInline(): Promise<void> {
    const current = authSession.value
    if (current?.loginMode !== 'Inline' || current.authenticated) return
    current.actions = undefined
    const previous = proof
    proof = ''
    try {
      if (previous) await api.cancelInline(previous).catch(() => {})
      if (current !== authSession.value) return
      const challenge = await api.startInline()
      if (current !== authSession.value) return
      current.actions = challenge.actions
      proof = challenge.proof
    } catch {
      if (current === authSession.value) {
        current.actions = []
        authError.value = '登录服务暂时不可用，请重试。'
      }
    }
  }

  async function inlineStep(step: Record<string, string>): Promise<void> {
    const current = authSession.value
    if (current?.loginMode !== 'Inline' || !proof || authLoading.value) return
    authLoading.value = true
    authError.value = ''
    const attempt = proof
    proof = ''
    try {
      const result = await api.continueInline(attempt, step)
      if (current !== authSession.value) return
      if ('proof' in result) {
        proof = result.proof
        current.actions = result.actions
        if (step.action !== 'send_sms') authError.value = '登录失败，请检查登录信息。'
      } else {
        await establishSession(result)
      }
    } catch (error) {
      if (current !== authSession.value) {
        if (authView.value !== 'workspace') showLogin('无法确认当前登录身份。')
        return
      }
      authError.value = error instanceof ApiError && error.status === 403
        ? '登录请求已失效或当前账号没有访问权限。'
        : '登录失败，请检查登录信息后重试。'
      await prepareInline()
    } finally {
      authLoading.value = false
    }
  }

  async function loginWithPassword(credentials: { username: string; password: string }): Promise<void> {
    if (authSession.value?.loginMode === 'Inline') return inlineStep({ action: 'password', ...credentials })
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

  async function beginOidc(silent: boolean, ticket = generation): Promise<void> {
    authLoading.value = true
    authError.value = ''
    try {
      if (authSession.value?.loginMode === 'Inline') { showLogin(); return }
      const { url } = await api.beginLogin(silent)
      if (generation !== ticket || loggingOut) return
      tabStorage.setItem(returnKey, returnHash)
      window.location.assign(url)
    } catch {
      tabStorage.removeItem(recoveryKey)
      if (silent) showLogin()
      authError.value = '无法启动企业登录，请检查身份提供方配置。'
    } finally {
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
    if (recovering) return
    const status = (event as CustomEvent<{ status: number }>).detail?.status
    if (status === 401 && (authView.value !== 'login' || authSession.value?.authenticated)) {
      if (loggingOut) showLogin()
      else void recover()
    } else if (status === 403 && authView.value !== 'login') {
      authView.value = 'forbidden'
      replaceHash(FORBIDDEN_HASH)
    }
  }

  async function logout(): Promise<void> {
    if (loggingOut) return
    generation++
    tabStorage.removeItem(recoveryKey)
    loggingOut = true
    try {
      await stopStreams()
      const { url } = await api.logout()
      logoutChannel?.postMessage('logout')
      showLogin('已退出工作台。')
      returnHash = WORKSPACE_HASH
      if (url && authSession.value?.loginMode !== 'Inline') window.location.assign(url)
    } catch (error) {
      if (!(error instanceof ApiError && error.status === 401)) {
        options.notifyError(new Error('退出未完成，请重试。'))
      }
    } finally {
      loggingOut = false
    }
  }

  async function initializeAuthentication(): Promise<void> {
    if ('BroadcastChannel' in window) {
      logoutChannel = new BroadcastChannel('openagent:logout')
      logoutChannel.onmessage = verifyLogout
    }
    window.addEventListener(AUTH_FAILURE_EVENT, handleAuthenticationFailure)
    browserStorage.removeItem(HEALTH_CHECK_CACHE_KEY)
    const loginError = new URLSearchParams(window.location.search).get('loginError')
    const failed = loginError !== null
    const saved = tabStorage.getItem(returnKey)
    attempted = !!saved || failed || new URLSearchParams(window.location.search).has('silentDone')
    if (saved) returnHash = sanitizeReturnHash(saved)
    tabStorage.removeItem(returnKey)
    await detectAuthentication()
    if (failed && authView.value === 'login') authError.value = loginError === 'denied'
      ? '当前账号没有访问此工作台的权限，请切换账号或联系管理员。'
      : '企业登录未完成或回调已失效，请重新登录。'
  }

  function disposeAuthentication(): void {
    clearInterval(linkedTimer)
    logoutChannel?.close()
    channel?.close()
    window.removeEventListener('focus', verifyOnFocus)
    window.removeEventListener('pageshow', verifyOnFocus)
    window.removeEventListener(AUTH_FAILURE_EVENT, handleAuthenticationFailure)
  }

  return {
    statusText, authSession, authLoading, authView, authError, authReason,
    inlineStep, prepareInline, loginWithPassword, loginWithOidc: () => beginOidc(false), returnToWorkspace, detectAuthentication,
    logout, initializeAuthentication, disposeAuthentication,
  }
}
