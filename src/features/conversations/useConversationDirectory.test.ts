import { ref } from 'vue'
import { afterEach, expect, it, vi } from 'vitest'
import { ElMessageBox } from 'element-plus'
import { api } from './api'
import type { ConversationRecord } from '../../shared/contracts/types'
import { useConversationDirectory } from './useConversationDirectory'

vi.mock('./api', () => ({ api: { directory: vi.fn(), changeConversations: vi.fn() } }))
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
  const rows = ref<ConversationRecord[]>([])
  const directory = useConversationDirectory(rows, items => { rows.value = items }, remove, vi.fn())
  vi.mocked(api.directory).mockResolvedValueOnce({ ...page('a'), next: 'cursor' })
    .mockResolvedValueOnce(page('b')).mockResolvedValue(page('a'))
  await directory.load()
  await directory.load(true)
  vi.mocked(ElMessageBox.confirm).mockRejectedValueOnce('cancel')
  vi.mocked(api.changeConversations).mockResolvedValueOnce([{ conversationId: 'a' }, { conversationId: 'b', error: 'busy' }])
  await directory.change(['a', 'b'], { delete: true })
  expect(api.changeConversations).not.toHaveBeenCalled()
  await directory.change(['a', 'b'], { delete: true })
  expect(remove).toHaveBeenCalledExactlyOnceWith('a')
  expect(directory.failures.value).toEqual(['b'])
  await directory.change(['b'], { delete: true })
  expect(api.changeConversations).toHaveBeenCalledTimes(1)
  vi.mocked(ElMessageBox.confirm).mockRejectedValueOnce('cancel')
  await directory.retryFailed()
  expect(api.changeConversations).toHaveBeenCalledTimes(1)
  vi.mocked(api.changeConversations).mockResolvedValueOnce([{ conversationId: 'b' }])
  await directory.retryFailed()
  expect(api.changeConversations).toHaveBeenLastCalledWith(['b'], { delete: true })
  expect(directory.failures.value).toEqual([])
})

it('invalidates a pending delete confirmation when the directory filter changes', async () => {
  const rows = ref<ConversationRecord[]>([])
  const directory = useConversationDirectory(rows, items => { rows.value = items }, vi.fn(), vi.fn())
  vi.mocked(api.directory).mockResolvedValueOnce(page('a'))
  await directory.load()
  const pending = directory.change(['a'], { delete: true })
  directory.filter.value = 'archived'
  await pending
  expect(api.changeConversations).not.toHaveBeenCalled()
  directory.reset()
})

it('discards failed operations when the search changes', async () => {
  const rows = ref<ConversationRecord[]>([])
  const directory = useConversationDirectory(rows, items => { rows.value = items }, vi.fn(), vi.fn())
  vi.mocked(api.directory).mockResolvedValue(page('a'))
  vi.mocked(api.changeConversations).mockResolvedValueOnce([{ conversationId: 'a', error: 'busy' }])
  await directory.load()
  await directory.change(['a'], { archived: true })
  directory.search.value = 'other'
  await directory.retryFailed()
  expect(directory.failures.value).toEqual([])
  expect(api.changeConversations).toHaveBeenCalledTimes(1)
  directory.reset()
})
