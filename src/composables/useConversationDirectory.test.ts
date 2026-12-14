import { ref } from 'vue'
import { afterEach, expect, it, vi } from 'vitest'
import { ElMessageBox } from 'element-plus'
import { api } from '../features/conversations/api'
import type { ConversationRecord } from '../types'
import { useConversationDirectory } from './useConversationDirectory'

vi.mock('../features/conversations/api', () => ({ api: { directory: vi.fn(), changeConversations: vi.fn() } }))
vi.mock('element-plus', () => ({ ElMessageBox: { confirm: vi.fn() } }))
const page = (id: string) => ({ items: [{ conversationId: id } as ConversationRecord], next: null, legacy: false })

afterEach(() => { vi.useRealTimers(); vi.resetAllMocks() })

it('debounces, discards stale pages and keeps server body matches', async () => {
  vi.useFakeTimers()
  const rows = ref<ConversationRecord[]>([])
  const directory = useConversationDirectory(rows, items => { rows.value = items }, vi.fn(), vi.fn())
  let resolve!: (value: ReturnType<typeof page>) => void
  const first = new Promise<ReturnType<typeof page>>(done => { resolve = done })
  vi.mocked(api.directory).mockReturnValueOnce(first).mockResolvedValueOnce(page('unrelated-id'))
  const initial = directory.load()
  directory.search.value = 'one'
  directory.search.value = 'two'
  await vi.advanceTimersByTimeAsync(300)
  resolve(page('old'))
  await initial
  expect(api.directory).toHaveBeenCalledTimes(2)
  expect(directory.visible.value.map(c => c.conversationId)).toEqual(['unrelated-id'])
})

it('cancels deletes before writing, then removes successes only and keeps failed IDs', async () => {
  const remove = vi.fn()
  const directory = useConversationDirectory(ref([]), vi.fn(), remove, vi.fn())
  vi.mocked(ElMessageBox.confirm).mockRejectedValueOnce('cancel')
  vi.mocked(api.directory).mockResolvedValueOnce(page('b'))
  vi.mocked(api.changeConversations).mockResolvedValueOnce([{ conversationId: 'a' }, { conversationId: 'b', error: 'busy' }])
  await directory.change(['a', 'b'], { delete: true })
  expect(api.changeConversations).not.toHaveBeenCalled()
  await directory.change(['a', 'b'], { delete: true })
  expect(remove).toHaveBeenCalledExactlyOnceWith('a')
  expect(directory.failures.value).toEqual(['b'])
})
