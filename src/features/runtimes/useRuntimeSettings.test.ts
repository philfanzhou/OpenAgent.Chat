import { afterEach, expect, it, vi } from 'vitest'
import { ref } from 'vue'
import { runtimeApi } from './api'
import { useRuntimeSettings } from './useRuntimeSettings'

vi.mock('element-plus', () => ({ ElMessage: {}, ElMessageBox: {} }))

afterEach(() => { vi.restoreAllMocks() })

it('keeps the runtime table busy until the latest list and availability requests finish', async () => {
  const state = useRuntimeSettings(ref(''), vi.fn())
  let finish!: () => void
  vi.spyOn(runtimeApi, 'available').mockResolvedValue([])
  vi.spyOn(runtimeApi, 'list').mockImplementation(() => new Promise(resolve => { finish = () => resolve([]) }))
  const initial = state.load(false)
  const refresh = state.load()
  await initial
  expect(state.loading.value).toBe(true)
  expect(state.profiles.value).toEqual([])
  finish()
  await refresh
  expect(state.loading.value).toBe(false)
  expect(state.profiles.value.length).toBeGreaterThan(0)
})

it('clears the runtime loading state on errors and reset, ignoring a late result', async () => {
  const notifyError = vi.fn()
  const state = useRuntimeSettings(ref(''), notifyError)
  vi.spyOn(runtimeApi, 'available').mockRejectedValueOnce(new Error('offline')).mockResolvedValue([])
  await state.load(false)
  expect(notifyError).toHaveBeenCalledOnce()
  expect(state.loading.value).toBe(false)
  const pending = state.load(false)
  expect(state.loading.value).toBe(true)
  state.reset()
  expect(state.loading.value).toBe(false)
  await pending
  expect(state.profiles.value).toEqual([])
})

it('rejects duplicate runtime IDs on create and keeps the draft after a server conflict', async () => {
  const notifyError = vi.fn()
  const state = useRuntimeSettings(ref(''), notifyError)
  const original = { ...state.draft.value, id: 'local', name: 'Original' }
  state.profiles.value = [original]
  const save = vi.spyOn(runtimeApi, 'save').mockRejectedValue(new Error('conflict'))
  state.create()
  state.draft.value = { ...original, id: ' local ', name: 'New' }
  await state.save()
  expect(save).not.toHaveBeenCalled()
  expect(notifyError).toHaveBeenCalledWith(expect.objectContaining({ message: expect.stringContaining('已存在') }))
  state.draft.value.id = 'new'
  await state.save()
  expect(save).toHaveBeenCalledWith(state.draft.value, true)
  expect(state.editing.value).toBe(true)
  expect(state.profiles.value).toEqual([original])
  state.edit(original)
  await state.save()
  expect(save).toHaveBeenLastCalledWith(original, false)
})
