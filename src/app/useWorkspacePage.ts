import { ref } from 'vue'

type WorkspacePage = 'chat' | 'tasks' | 'files'

export function useWorkspacePage() {
  const page = ref<WorkspacePage>('chat')
  function openPage(next: WorkspacePage) {
    page.value = next
  }
  function returnToChat() {
    openPage('chat')
  }
  return { page, openPage, returnToChat }
}
