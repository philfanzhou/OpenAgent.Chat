import { describe, expect, it } from 'vitest'
import { resolveAgentDefaultModel } from './agentDefaultModel'

const models = [{ id: 'profile-a' }, { id: 'profile-b' }]

describe('resolveAgentDefaultModel', () => {
  it('returns the default profile when it is selectable', () => {
    expect(resolveAgentDefaultModel({ defaultLlmProfileId: 'profile-b' }, models)).toBe('profile-b')
  })

  it('keeps the current selection when the default profile no longer exists', () => {
    expect(resolveAgentDefaultModel({ defaultLlmProfileId: 'deleted' }, models)).toBeUndefined()
  })

  it('treats an agent without a default as no switch', () => {
    expect(resolveAgentDefaultModel({ defaultLlmProfileId: null }, models)).toBeUndefined()
    expect(resolveAgentDefaultModel({}, models)).toBeUndefined()
    expect(resolveAgentDefaultModel(undefined, models)).toBeUndefined()
  })
})
