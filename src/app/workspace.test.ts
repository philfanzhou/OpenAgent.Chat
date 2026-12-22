import { createPinia, setActivePinia } from 'pinia'
import { expect, it } from 'vitest'
import { useWorkspace } from './workspace'
import { AUTO_AGENT_ID } from '../shared/contracts/types'

it('clears personal choices and task state when leaving the personal workspace', () => {
  setActivePinia(createPinia())
  const state = useWorkspace()
  state.selectedAgentId = 'private'
  state.selectedLlmProfileId = 'model'
  state.selectedRuntimeId = 'runtime'
  state.invalidateTasks()
  state.resetSelection()
  expect(state.selectedAgentId).toBe(AUTO_AGENT_ID)
  expect(state.selectedLlmProfileId).toBe('')
  expect(state.selectedRuntimeId).toBe('')
  expect(state.taskRevision).toBe(0)
})
