import { ref, type Ref } from 'vue'
import { ElMessage, ElMessageBox } from 'element-plus'
import type { RuntimeProfile } from '../../shared/contracts/types'
import { isDialogDismiss } from '../../shared/dialogDismiss'
import { runtimeApi } from './api'

const DEFAULT_TURN_TIMEOUT_SECONDS = 1800

const builtIns: RuntimeProfile[] = [
  { id: 'openagent-opencode', name: 'OpenCode', provider: 'OpenCode', turnTimeoutSeconds: DEFAULT_TURN_TIMEOUT_SECONDS },
  { id: 'openagent-pi', name: 'Pi', provider: 'Pi', turnTimeoutSeconds: DEFAULT_TURN_TIMEOUT_SECONDS },
]
const isBuiltIn = (id: string) => builtIns.some(item => item.id === id.trim().toLowerCase())

const fresh = (): RuntimeProfile => ({ id: '', name: '', provider: 'OpenCode', turnTimeoutSeconds: DEFAULT_TURN_TIMEOUT_SECONDS })

/**
 * Runtime profile settings state: merges saved and available profiles into the
 * selectable list and manages the create/edit draft, save and delete actions.
 */
export function useRuntimeSettings(selected: Ref<string>, notifyError: (error: unknown) => void) {
  const profiles = ref<RuntimeProfile[]>([])
  const selectableProfiles = ref<RuntimeProfile[]>([])
  const loading = ref(false)
  const draft = ref<RuntimeProfile>(fresh())
  const editing = ref(false)
  const saving = ref(false)
  const creating = ref(true)
  let revision = 0
  async function load(includeManagement = true, background = false): Promise<void> {
    const current = ++revision
    loading.value = true
    try {
      const [saved, available] = await Promise.allSettled([includeManagement ? runtimeApi.list(background) : Promise.resolve([]), runtimeApi.available()])
      if (current !== revision) return
      if ((!includeManagement || saved.status === 'rejected') && available.status === 'rejected') throw available.reason
      const custom = saved.status === 'fulfilled' ? saved.value.filter(item => !isBuiltIn(item.id)) : []
      profiles.value = [...builtIns, ...custom]
      const preset = available.status === 'fulfilled' ? available.value : []
      selectableProfiles.value = [...custom, ...preset.filter(profile => profile.id !== 'openagent-opencode' && !custom.some(saved => saved.id === profile.id))]
      if (!selectableProfiles.value.some(profile => profile.id === selected.value)) selected.value = ''
    } catch (error) {
      if (current === revision) notifyError(error)
    } finally {
      if (current === revision) loading.value = false
    }
  }
  function create(): void { draft.value = fresh(); creating.value = true; editing.value = true }
  function edit(profile: RuntimeProfile): void { if (isBuiltIn(profile.id)) return; draft.value = { ...profile }; creating.value = false; editing.value = true }
  async function save(): Promise<void> {
    if (isBuiltIn(draft.value.id)) return notifyError(new Error('此 ID 已由内置运行时使用，请更换 ID。'))
    if (!draft.value.id.trim() || !draft.value.name.trim()) { ElMessage.error('请填写 运行时 ID 和名称'); return }
    if (creating.value) {
      draft.value.id = draft.value.id.trim()
      if (profiles.value.some(item => item.id === draft.value.id)) {
        return notifyError(new Error('运行时 ID 已存在，请更换 ID 或编辑已有运行时。'))
      }
    }
    const timeout = draft.value.turnTimeoutSeconds
    if (!Number.isInteger(timeout) || timeout < 1 || timeout > 86400) {
      ElMessage.error('单轮时限请填写 1 到 86400 之间的整数')
      return
    }
    saving.value = true
    try {
      await runtimeApi.save(draft.value, creating.value)
      await load()
      editing.value = false
      ElMessage.success('运行时已保存')
    } catch (error) { notifyError(error) } finally { saving.value = false }
  }
  async function remove(profile: RuntimeProfile): Promise<void> {
    if (isBuiltIn(profile.id)) return
    const current = revision
    try {
      await ElMessageBox.confirm(`删除运行时“${profile.name}”？`, '删除运行时', { type: 'warning' })
      if (current !== revision) return
      await runtimeApi.remove(profile.id)
      if (current !== revision) return
      await load()
    } catch (error) { if (current === revision && !isDialogDismiss(error)) notifyError(error) }
  }
  function reset(): void { revision++; loading.value = false; profiles.value = []; selectableProfiles.value = []; draft.value = fresh(); editing.value = false; creating.value = true }
  return { isBuiltIn, profiles, selectableProfiles, loading, draft, editing, saving, creating, load, create, edit, save, remove, reset }
}
