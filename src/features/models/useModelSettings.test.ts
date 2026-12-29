import { beforeEach, describe, expect, it, vi } from 'vitest'
import { api } from './api'
import { createDefaultLlm, useModelSettings } from './useModelSettings'

vi.mock('element-plus', () => ({ ElMessage: { success: vi.fn() }, ElMessageBox: {} }))

const image = { ...createDefaultLlm(), id: 'art', name: '生图服务', modelId: 'image', format: 'OpenAIImages', endpoint: 'https://image.test/v1' }

describe('image generation profiles', () => {
  beforeEach(() => vi.restoreAllMocks())

  it.each(['saveLlm', 'testLlm'] as const)('prevents %s from treating an existing image ID as chat', async action => {
    const notifyError = vi.fn()
    const state = useModelSettings({ notifyError })
    vi.spyOn(api, 'listLlmProfiles').mockResolvedValue([image])
    const save = vi.spyOn(api, 'saveLlmProfile').mockResolvedValue(image)
    const test = vi.spyOn(api, 'testLlmProfile').mockResolvedValue({ success: true, connected: true, latencyMs: 1 })
    await state.loadLlmProfiles()
    state.newLlm()
    Object.assign(state.llmDraft.value, { ...image, id: ' art ', format: 'OpenAIResponses' })
    await state[action]()
    expect(notifyError).toHaveBeenCalledWith(expect.objectContaining({ message: expect.stringContaining('生图') }))
    expect(save).not.toHaveBeenCalled()
    expect(test).not.toHaveBeenCalled()
  })
})
