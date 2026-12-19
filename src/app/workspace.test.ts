import { createPinia, setActivePinia } from 'pinia'
import { expect, it, vi } from 'vitest'
import { useWorkspace } from './workspace'
import { api } from '../features/models/api'
import { AUTO_AGENT_ID } from '../shared/contracts/types'

it('ignores a previous catalog after a faster refresh or logout', async () => {
  setActivePinia(createPinia())
  const state = useWorkspace()
  let release!: () => void
  const gate = new Promise<void>(resolve => { release = resolve })
  const models = [{ id: 'current', modelId: 'model', name: 'model', contextTokens: 128000 }]
  const request = vi.spyOn(api, 'availableModels')
    .mockImplementationOnce(async () => { await gate; return { models: [] } })
    .mockResolvedValue({ models })
  try {
    const slow = state.loadModels(() => false)
    await state.loadModels(() => false)
    release()
    expect(await slow).toBe(false)
    expect(state.selectedLlmProfileId).toBe('current')
    const late = state.loadModels(() => false)
    state.selectedAgentId = 'private'
    state.reset()
    expect(await late).toBe(false)
    expect(state.selectedAgentId).toBe(AUTO_AGENT_ID)
    expect(state.modelChoices).toEqual([])
  } finally {
    request.mockRestore()
  }
})
