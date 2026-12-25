import { onScopeDispose, watch, type Ref } from 'vue'
import { useRouter } from 'vue-router'

// Snapshot only the editable fields. Never persist credentials in history or storage.
export function useEditorGuard(open: Ref<boolean>, fields: () => unknown, busy: () => boolean = () => false) {
  let baseline = ''
  watch(open, visible => { baseline = visible ? JSON.stringify(fields()) : '' }, { immediate: true, flush: 'post' })
  const dirty = () => open.value && baseline !== JSON.stringify(fields())
  const discard = () => !busy() && (!dirty() || window.confirm('有未保存的修改，确定放弃吗？'))
  function close() {
    if (!discard()) return false
    open.value = false
    return true
  }
  const remove = useRouter().beforeEach(to => {
    if (!open.value || ['/login', '/forbidden'].includes(to.path)) return true
    return close()
  })
  function beforeUnload(event: BeforeUnloadEvent) {
    if (!dirty()) return
    event.preventDefault()
    event.returnValue = true
  }
  window.addEventListener('beforeunload', beforeUnload)
  onScopeDispose(() => {
    remove()
    window.removeEventListener('beforeunload', beforeUnload)
  })
  return { close, beforeClose: (done: () => void) => { if (discard()) done() } }
}
