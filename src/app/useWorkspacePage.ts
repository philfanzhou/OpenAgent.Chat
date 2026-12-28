import { computed, watch, type Ref } from 'vue'
import { createRouter, createWebHashHistory, useRoute, useRouter } from 'vue-router'
import type { SettingsPanel } from './useSettings'
import type { CurrentUserContext } from '../shared/contracts/types'

const panels: Record<SettingsPanel, string> = {
  gateway: 'account', agent: 'agents', llm: 'models', mcp: 'mcp', skill: 'skills',
  rag: 'rag', runtime: 'runtimes', 'role-access': 'roles', health: 'health', 'api-keys': 'api-keys',
}

// The shell stays mounted while navigating. Hash routes also survive the OIDC
// return flow without exposing conversation ids to the static server.
export function workspaceRouter() {
  return createRouter({
    history: createWebHashHistory(),
    routes: [
      '/chat/:conversationId?', '/tasks/:turnId?', '/files', '/settings/:panel?', '/diagnostics',
      '/workspace', '/login', '/forbidden', '/:pathMatch(.*)*',
    ].map(path => ({ path, name: path.split('/')[1], components: {} })),
  })
}

export function useWorkspacePage(options: {
  user: Ref<CurrentUserContext | null>
  ready: Ref<boolean>
  selection: () => string | undefined
  select: (id: string, current: () => boolean) => Promise<void>
  clear: () => void
  showSettings: Ref<boolean>
  activeSettings: Ref<SettingsPanel>
  openSettings: (key: SettingsPanel) => void
  notify: (e: unknown) => void
}) {
  const router = useRouter()
  const route = useRoute()
  const page = computed(() => String(route.name))
  const switchingConversation = computed(() => page.value === 'chat' &&
    (!options.ready.value || (route.params.conversationId || '') !== (options.selection() || '')))
  const taskConversation = computed(() => typeof route.query.conversation === 'string' ? route.query.conversation : '')
  const taskId = computed(() => String(route.params.turnId || ''))
  const chatPath = (id = options.selection()) => id ? '/chat/' + encodeURIComponent(id) : '/chat'
  const settingsPath = (panel: SettingsPanel) => '/settings/' + panels[panel]
  function openPage(next: 'tasks' | 'files') { void router.push('/' + next) }
  function returnToChat(id = options.selection()) { return router.push(chatPath(id)) }
  function openSettings(panel: SettingsPanel) { void router.push(settingsPath(panel)) }
  function showTask(id: string, conversation?: string) {
    void router.push(id ? { path: '/tasks/' + encodeURIComponent(id), query: { conversation } } : '/tasks')
  }

  watch([() => route.path, options.ready, () => options.user.value?.canManageSettings,
    () => options.user.value?.canManageAgentRoles], async (_, __, onCleanup) => {
    if (!options.ready.value || !options.user.value) return
    let current = true
    onCleanup(() => { current = false })
    if (page.value === 'settings' || page.value === 'diagnostics') {
      const panel = page.value === 'diagnostics' ? 'health'
        : (Object.keys(panels) as SettingsPanel[]).find(key => panels[key] === route.params.panel)
      const allowed = panel === 'gateway' || panel === 'health' ||
        (panel === 'role-access' ? options.user.value.canManageAgentRoles : options.user.value.canManageSettings)
      if (!panel || !allowed) {
        await router.replace(settingsPath('gateway'))
        return
      }
      if (!options.showSettings.value || options.activeSettings.value !== panel) options.openSettings(panel)
      return
    }
    options.showSettings.value = false
    if (page.value === 'chat') {
      const id = String(route.params.conversationId || '')
      if (!id) options.clear()
      else if (id !== options.selection()) {
        try { await options.select(id, () => current) }
        catch (error) {
          if (current) {
            options.notify(error)
            await router.replace(chatPath())
          }
        }
      }
    } else if (!['files', 'tasks', 'login', 'forbidden'].includes(page.value)) {
      await router.replace(chatPath())
    }
  }, { immediate: true })

  watch(options.selection, id => {
    if (!options.ready.value || page.value !== 'chat' || route.path === chatPath(id)) return
    // New sends acquire an id in place. Branches must preserve the source in history.
    if (route.params.conversationId && id) void router.push(chatPath(id))
    else void router.replace(chatPath(id))
  })
  watch(options.activeSettings, panel => {
    if (options.ready.value && options.showSettings.value && route.path !== settingsPath(panel)) openSettings(panel)
  })
  return { page, switchingConversation, taskId, taskConversation, openPage, returnToChat, openSettings, showTask }
}
