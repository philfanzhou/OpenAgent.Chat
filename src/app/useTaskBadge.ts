import { ref, watch, type Ref } from 'vue'
import { taskPage } from '../features/chat/tasks'
import { ApiError } from '../shared/api/http'

export function useTaskBadge(identity: () => string | undefined, inCenter: () => boolean, revision: Ref<number>) {
  const pending = ref(0)
  watch([identity, inCenter, revision], ([owner, open], previous, onCleanup) => {
    if (!owner || previous?.[0] !== owner) pending.value = 0
    if (!owner || open) return
    const controller = new AbortController()
    async function refresh() {
      if (document.hidden) return
      try {
        const page = await taskPage('waiting_approval', '', undefined, controller.signal, 1, true)
        if (!controller.signal.aborted) pending.value = page.pendingCount || 0
      } catch (error) {
        if (controller.signal.aborted) return
        pending.value = 0
        // Only a missing collection stops polling. Opening the center or changing
        // accounts creates a fresh request and never reuses this decision.
        if (error instanceof ApiError && error.status === 404) window.clearInterval(timer)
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
