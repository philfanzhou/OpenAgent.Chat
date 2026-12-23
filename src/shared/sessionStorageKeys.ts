export const SELECTED_CONVERSATION_KEY = 'openagent.chat.selected-conversation-id'
export const HEALTH_CHECK_CACHE_KEY = 'openagent.health-check.cache'

// Privacy settings may block the storage getter as well as individual operations.
function optionalStorage(storage: () => Storage) {
  return {
    getItem(key: string) {
      try { return storage().getItem(key) } catch { return null }
    },
    setItem(key: string, value: string) {
      try { storage().setItem(key, value) } catch { /* optional cache */ }
    },
    removeItem(key: string) {
      try { storage().removeItem(key) } catch { /* optional cache */ }
    },
  }
}

export const tabStorage = optionalStorage(() => sessionStorage)
export const browserStorage = optionalStorage(() => localStorage)
