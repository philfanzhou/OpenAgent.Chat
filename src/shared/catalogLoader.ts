import { ref, type Ref } from 'vue'

/** A reset or a newer request invalidates both the result and any pending picker action. */
export function createCatalogLoader<T>(
  items: Ref<T[]>,
  fetchItems: () => Promise<T[]>,
  notifyError: (error: unknown) => void,
) {
  let sequence = 0
  const loading = ref(false)

  async function load(onLoaded?: () => void): Promise<boolean> {
    const request = ++sequence
    loading.value = true
    try {
      const result = await fetchItems()
      if (request !== sequence) return false
      items.value = result
      onLoaded?.()
      return true
    } catch (error) {
      if (request === sequence) notifyError(error)
      return false
    } finally {
      if (request === sequence) loading.value = false
    }
  }

  function reset(): void {
    sequence++
    loading.value = false
    items.value = []
  }

  return { load, reset, loading }
}
