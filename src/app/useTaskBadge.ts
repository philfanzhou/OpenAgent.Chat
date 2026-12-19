import { ref, watch, type Ref } from 'vue'
import { taskPage } from '../features/chat/tasks'

export function useTaskBadge(identity: () => string | undefined, inCenter: () => boolean, revision: Ref<number>) {
  const pending = ref(0)
  watch([identity, inCenter, revision], ([owner, open], previous, onCleanup) => {
    if (!owner || previous?.[0] !== owner) pending.value = 0
    if (!owner || open) return
    const controller = new AbortController()
    async function refresh() {
      if (document.hidden) return
      try {
        const page = await taskPage('waiting_approval', '', undefined, controller.signal, 1)
        if (!controller.signal.aborted) pending.value = page.pendingCount || 0
      } catch {
        // Older Engines have no task endpoint. Show a retryable error only when the page is opened.
        if (!controller.signal.aborted) pending.value = 0
      }
    }
    const timer = window.setInterval(refresh, 30000)
    void refresh()
    onCleanup(() => {
      window.clearInterval(timer)
      controller.abort()
    })
  }, { immediate: true })
  return pending
}
