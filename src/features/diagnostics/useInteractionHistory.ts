import { ref, watch } from 'vue'
import type { LlmInteractionRecord } from '../../shared/contracts/types'
import { api } from './api'

const DEFAULT_INTERACTION_PAGE_SIZE = 200
const MAX_INTERACTION_PAGES = 50

/** 按服务端顺序读取历史记录，遇到短页或达到页数上限时停止。 */
export async function collectInteractionPages(
  fetchPage: (skip: number, take: number) => Promise<LlmInteractionRecord[]>,
  pageSize = DEFAULT_INTERACTION_PAGE_SIZE,
  maxPages = MAX_INTERACTION_PAGES,
): Promise<LlmInteractionRecord[]> {
  const records: LlmInteractionRecord[] = []
  for (let page = 0; page < maxPages; page += 1) {
    const batch = await fetchPage(page * pageSize, pageSize)
    records.push(...batch)
    if (batch.length < pageSize) break
  }
  return records
}

export function useInteractionHistory(props: { open: boolean; conversationId: string | null }) {
  const records = ref<LlmInteractionRecord[]>([])
  const loading = ref(false)
  const loadError = ref('')
  const refreshVersion = ref(0)

  watch(
    [() => props.open, () => props.conversationId, refreshVersion],
    async ([open, id], [, previousId], onCleanup) => {
      loadError.value = ''
      if (!open || !id || id !== previousId) records.value = []
      if (!open || !id) {
        loading.value = false
        return
      }

      let active = true
      onCleanup(() => { active = false })
      loading.value = true
      try {
        const rows = await collectInteractionPages((skip, take) =>
          active ? api.listLlmInteractions(id, skip, take) : Promise.resolve([]),
        )
        if (active) records.value = rows
      } catch (error) {
        if (!active) return
        records.value = []
        loadError.value = error instanceof Error ? error.message : '请求失败'
      } finally {
        if (active) loading.value = false
      }
    },
    { immediate: true },
  )

  function refresh(): void {
    refreshVersion.value++
  }

  return { records, loading, loadError, refresh }
}
