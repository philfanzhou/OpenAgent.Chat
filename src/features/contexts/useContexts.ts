import { computed, onBeforeUnmount, ref } from 'vue'
import { tabStorage } from '../../shared/sessionStorageKeys'
import { request } from '../../shared/api/http'

export interface Workspace {
  contextId: string
  displayName: string
  source: { id: string, displayName: string }
  agentId: string
  capabilities: string[]
  revision: string
  provider: number
}
interface Directory { version: number, preferred?: string, selectedAt: number, items: Workspace[] }

const valid = (id: string) => typeof id === 'string' && /^[\w-]{1,128}$/.test(id)
const pin = 'openagent.context.pin'
const launch = 'openagent.context.launch'
export const endpoint = (item: Workspace) => '/api/v1/contexts/' + item.provider + '/' + item.contextId
export const revision = (item: Workspace) => ({ 'X-Context-Revision': item.revision })
export const keyOf = (item: Workspace) => [item.provider, item.contextId, item.revision].join('.')

export function useContexts() {
  const hint = new URLSearchParams(location.hash.slice(1)).get('context')
  if (hint && valid(hint)) tabStorage.setItem(launch, hint)
  const items = ref<Workspace[]>([])
  const selection = ref('')
  const preferred = ref('')
  const unavailable = ref(false)
  const pending = ref(false)
  const active = computed(() => items.value.find(x => keyOf(x) === selection.value))
  let generation = 0
  let count = 0
  let channel: BroadcastChannel | undefined
  let transition = false

  function save(key: string) {
    selection.value = key
    tabStorage.setItem(pin, key)
  }
  function clear() {
    generation++
    count = 0
    transition = pending.value = unavailable.value = false
    items.value = []
    selection.value = preferred.value = ''
    channel?.close()
    channel = undefined
    window.removeEventListener('focus', refresh)
    window.removeEventListener('pageshow', refresh)
  }

  function refresh() {
    if (count && !transition && !pending.value) void read(false)
  }

  async function read(initial: boolean, resume?: string) {
    const version = ++generation
    const results = await Promise.allSettled(Array.from({ length: count }, async (_, provider) => {
      const data = await request<Directory | undefined>('/api/v1/contexts/' + provider, {}, 10000)
      if (!data) return
      if (data.version !== 1 || !Array.isArray(data.items)) throw new Error('Unsupported context provider')
      const all = data.items.filter(x => valid(x.contextId) && valid(x.revision) && x.source?.id
        && x.capabilities?.includes('chat')).map(x => ({ ...x, provider }))
      return { all, at: data.selectedAt, preferred: all.find(x => x.contextId === data.preferred) }
    }))
    if (version !== generation) return
    const directories = results.flatMap(x => x.status === 'fulfilled' && x.value ? [x.value] : [])
    unavailable.value = results.some(x => x.status === 'rejected')
    items.value = directories.flatMap(x => x.all)
    const latest = directories.filter(x => x.preferred).sort((a, b) => b.at - a.at)[0]?.preferred
    preferred.value = latest ? keyOf(latest) : ''
    if (initial) {
      const wanted = tabStorage.getItem(launch)
      tabStorage.removeItem(launch)
      const matches = items.value.filter(x => x.contextId === wanted)
      const saved = performance.getEntriesByType('navigation')[0] as PerformanceNavigationTiming | undefined
      const remembered = resume ?? (saved?.type === 'reload' ? tabStorage.getItem(pin) : null)
      const fallback = unavailable.value ? 'choose' : preferred.value ||
        (items.value.length === 1 ? keyOf(items.value[0]!) : items.value.length ? 'choose' : '')
      save(wanted ? (matches.length === 1 ? keyOf(matches[0]!) : 'choose') : remembered ?? fallback)
    }
    if (selection.value && !active.value) save('choose')
    pending.value = false
  }

  async function initialize(providers?: number, resume?: string) {
    clear()
    count = providers ?? 0
    if (!count) return
    pending.value = true
    if ('BroadcastChannel' in window) {
      channel = new BroadcastChannel('agent-context')
      channel.onmessage = refresh
    }
    window.addEventListener('focus', refresh)
    window.addEventListener('pageshow', refresh)
    await read(true, resume)
  }

  async function choose(key: string) {
    if (transition || key === selection.value) return
    const version = ++generation
    const next = items.value.find(item => keyOf(item) === key)
    if (!key) { save(''); return }
    if (!next) return
    transition = pending.value = true
    try {
      await request(endpoint(next) + '/activate', {
        method: 'POST', headers: revision(next),
      }, 10000)
      if (generation !== version) return
      save(key)
      preferred.value = key
      channel?.postMessage('changed')
    } catch {
      if (generation === version) { save('choose'); unavailable.value = true }
    } finally {
      if (generation === version) transition = pending.value = false
    }
  }

  function expired() {
    save('choose')
    refresh()
  }
  onBeforeUnmount(clear)
  return { active, items, selection, unavailable, pending, preferred, choose, refresh, initialize, clear, expired }
}
