import { describe, expect, it } from 'vitest'
import { createStreamingAssistantContentState, enqueueAssistantContent, markAssistantPhaseBoundary } from './shared/streaming/streamingAssistantContent'

describe('streaming assistant content', () => {
  it('inserts the phase line break while the next phase is still streaming', () => {
    const output: string[] = []
    const state = createStreamingAssistantContentState()

    enqueueAssistantContent(state, content => output.push(content), 'first')
    markAssistantPhaseBoundary(state)
    enqueueAssistantContent(state, content => output.push(content), 'second')

    expect(output.join('')).toBe('first\nsecond')
  })

  it.each([
    ['first\n', 'second'],
    ['first', '\nsecond'],
    ['first\n', '\nsecond'],
    ['', 'second'],
  ])('preserves existing boundaries between %j and %j', (first, second) => {
    const output: string[] = []
    const state = createStreamingAssistantContentState()

    enqueueAssistantContent(state, content => output.push(content), first)
    markAssistantPhaseBoundary(state)
    enqueueAssistantContent(state, content => output.push(content), '')
    enqueueAssistantContent(state, content => output.push(content), second)

    expect(output.join('')).toBe(first + second)
  })
})
