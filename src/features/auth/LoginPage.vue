<script setup lang="ts">
import { computed, nextTick, ref, watch } from 'vue'
import type { AuthSession } from '../../shared/contracts/types'

const props = defineProps<{
  authSession: AuthSession | null
  loading: boolean
  error?: string
  reason?: string
}>()

const emit = defineEmits<{
  basicLogin: [credentials: { username: string; password: string }]
  inlineStep: [step: Record<string, string>]
  restart: []
  oidcLogin: []
  retry: []
}>()

const username = ref('')
const password = ref('')
const showPassword = ref(false)
const usernameInput = ref<HTMLInputElement>()
const inline = computed(() => props.authSession?.loginMode === 'Inline')
const allowed = (action: string) => inline.value && props.authSession?.actions?.includes(action)
const phone = ref('')
const otp = ref('')
function sendCode() {
  if (props.loading) return
  if (allowed('verify_sms')) {
    emit('inlineStep', { action: 'verify_sms', otp: otp.value })
    otp.value = ''
  } else emit('inlineStep', { action: 'send_sms', phone: phone.value.trim() })
}
const isBasic = computed(() => props.authSession?.mode === 'Basic')
watch(() => props.loading, async (loading, wasLoading) => {
  if (!loading && wasLoading && isBasic.value) {
    password.value = ''
    await nextTick()
    usernameInput.value?.focus()
  }
})

function submit(): void {
  if (props.loading || !username.value.trim() || !password.value) return
  const credentials = { username: username.value.trim(), password: password.value }
  emit('basicLogin', credentials)
  password.value = ''
}
</script>

<template>
  <main class="login-page">
    <section class="login-brand" aria-label="OpenAgent account access">
      <div class="login-brand-mark" aria-hidden="true">
        <svg width="32" height="32" viewBox="0 0 32 32" fill="none">
          <circle cx="10" cy="11" r="2.5" stroke="currentColor" stroke-width="2"/>
          <circle cx="22" cy="11" r="2.5" stroke="currentColor" stroke-width="2"/>
          <circle cx="16" cy="22" r="2.5" stroke="currentColor" stroke-width="2"/>
          <path d="M10 11L16 22M22 11L16 22M10 11L22 11" stroke="currentColor" stroke-width="1.3" stroke-linecap="round" opacity=".5"/>
        </svg>
      </div>
      <span class="eyebrow">OPENAGENT PLATFORM</span>
      <h1>登录工作台</h1>
      <p>登录后即可访问当前租户的 Agent 和历史会话。</p>
    </section>

    <section class="login-panel" aria-labelledby="login-title" :aria-busy="props.loading">
      <header>
        <div>
          <span class="eyebrow">SECURE ACCESS</span>
          <h2 id="login-title">欢迎回来</h2>
        </div>
      </header>

      <p v-if="props.reason" class="login-notice" role="status">{{ props.reason }}</p>
      <p v-if="props.error" class="login-error" role="alert" aria-live="assertive">{{ props.error }}</p>

      <form v-if="isBasic || allowed('password')" class="login-form-page" @submit.prevent="submit">
        <label for="login-username">账号</label>
        <input id="login-username" ref="usernameInput" v-model="username" name="username" autocomplete="username" required autofocus>
        <label for="login-password">密码</label>
        <div class="password-control">
          <input id="login-password" v-model="password" name="password" :type="showPassword ? 'text' : 'password'" autocomplete="current-password" required>
          <button type="button" :aria-label="showPassword ? '隐藏密码' : '显示密码'" :aria-pressed="showPassword" @click="showPassword = !showPassword">
            {{ showPassword ? '隐藏' : '显示' }}
          </button>
        </div>
        <button class="primary-action" type="submit" :disabled="props.loading || !username.trim() || !password">
          <span v-if="props.loading" class="button-spinner" aria-hidden="true" />
          {{ props.loading ? '正在登录…' : '登录' }}
        </button>
      </form>

      <template v-if="inline">
        <form v-if="allowed('send_sms') || allowed('verify_sms')" class="login-form-page" @submit.prevent="sendCode">
          <template v-if="allowed('verify_sms')">
            <label for="login-code">短信验证码</label>
            <input id="login-code" v-model="otp" inputmode="numeric" autocomplete="one-time-code" required>
          </template>
          <template v-else>
            <label for="login-phone">手机号</label>
            <input id="login-phone" v-model="phone" type="tel" autocomplete="tel" required>
          </template>
          <button class="primary-action" type="submit" :disabled="props.loading">
            {{ allowed('verify_sms') ? '验证并登录' : '获取短信验证码' }}
          </button>
        </form>
        <p v-if="!props.authSession?.actions" role="status">正在获取登录方式…</p>
        <button v-else-if="!props.authSession.actions.length || allowed('verify_sms')" type="button" :disabled="props.loading" @click="emit('restart')">重新开始</button>
      </template>
      <div v-else-if="props.authSession?.mode === 'JwtBearer'" class="oidc-login">
        <p>继续后将跳转到企业身份提供方，完成登录后自动返回工作台。</p>
        <button class="primary-action" type="button" :disabled="props.loading" @click="emit('oidcLogin')">
          <span v-if="props.loading" class="button-spinner" aria-hidden="true" />
          {{ props.loading ? '正在跳转…' : '使用企业账号继续' }}
        </button>
      </div>

      <div v-else class="login-unavailable">
        <button class="primary-action" type="button" :disabled="props.loading" @click="emit('retry')">重新检测</button>
      </div>

      <footer>
        <span>角色、Agent 访问权限和租户由服务端判定。</span>
        <span v-if="isBasic">请使用后端配置的账号和密码。</span>
      </footer>
    </section>
  </main>
</template>

<style scoped>
.login-page { min-height: 100vh; display: grid; grid-template-columns: minmax(300px, .9fr) minmax(420px, 1.1fr); background: var(--bg); overflow: auto; }
.login-brand { display: flex; flex-direction: column; justify-content: center; padding: clamp(40px, 8vw, 120px); color: #eefaf7; background: radial-gradient(circle at 25% 18%, #1a735f 0, #103b32 36%, #10231f 100%); }
.login-brand-mark { display: grid; width: 58px; height: 58px; margin-bottom: 42px; place-items: center; border: 1px solid rgba(255,255,255,.22); border-radius: 18px; background: rgba(255,255,255,.08); }
.login-brand .eyebrow { color: #8fd7c5; }
.login-brand h1 { margin: 12px 0 12px; font-size: clamp(36px, 5vw, 66px); line-height: 1.02; letter-spacing: -.045em; }
.login-brand p { max-width: 440px; margin: 0; color: #b8d1cb; font-size: 16px; }
.login-panel { width: min(460px, calc(100% - 40px)); margin: auto; padding: 36px; border: 1px solid var(--border); border-radius: 18px; background: var(--bg); box-shadow: var(--shadow-lg); }
.login-panel header { display: flex; align-items: flex-start; justify-content: space-between; gap: 20px; margin-bottom: 24px; }
.login-panel h2 { margin: 5px 0 0; font-size: 28px; letter-spacing: -.025em; }
.login-form-page > label { display: grid; gap: 6px; color: var(--text-secondary); font-size: 13px; font-weight: 600; }
.login-form-page input { width: 100%; min-height: 42px; padding: 9px 11px; border: 1px solid var(--border); border-radius: var(--r-sm); outline: 0; background: var(--bg); }
.login-form-page input:focus { border-color: var(--border-focus); box-shadow: 0 0 0 3px var(--accent-soft); }
.login-form-page { display: grid; gap: 9px; }
.password-control { position: relative; }
.password-control input { padding-right: 66px; }
.password-control button { position: absolute; top: 5px; right: 5px; min-height: 32px; padding: 0 9px; border: 0; border-radius: 6px; color: var(--text-muted); background: var(--bg-subtle); cursor: pointer; }
.primary-action { min-height: 42px; border: 0; border-radius: var(--r-sm); font-weight: 600; cursor: pointer; }
.primary-action { display: inline-flex; align-items: center; justify-content: center; gap: 9px; margin-top: 10px; color: #fff; background: var(--accent); }
.primary-action:hover:not(:disabled) { background: var(--accent-hover); }
.primary-action:disabled { cursor: not-allowed; opacity: .58; }
.login-notice, .login-error { margin: 0 0 16px; padding: 11px 12px; border-radius: var(--r-sm); font-size: 13px; }
.login-notice { border: 1px solid var(--warn-border); color: var(--warn); background: var(--warn-soft); }
.login-error { border: 1px solid var(--danger-border); color: var(--danger); background: var(--danger-soft); }
.oidc-login, .login-unavailable { display: grid; gap: 14px; }
.oidc-login p { margin: 0; color: var(--text-muted); line-height: 1.6; }
.login-panel footer { display: grid; gap: 3px; margin-top: 24px; padding-top: 18px; border-top: 1px solid var(--border); color: var(--text-faint); font-size: 11px; }
.button-spinner { width: 14px; height: 14px; border: 2px solid rgba(255,255,255,.45); border-top-color: #fff; border-radius: 50%; animation: spin .7s linear infinite; }
@keyframes spin { to { transform: rotate(360deg); } }
@media (max-width: 760px) { .login-page { grid-template-columns: 1fr; } .login-brand { min-height: 230px; padding: 34px 24px; } .login-brand-mark { margin-bottom: 22px; } .login-brand h1 { font-size: 38px; } .login-panel { margin: 28px auto; padding: 26px; } }
@media (prefers-reduced-motion: reduce) { .button-spinner { animation: none; } }
</style>
