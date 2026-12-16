export interface StreamingAssistantContentState {
  hasUnterminatedLine: boolean
  needsLineBreak: boolean
}

export function createStreamingAssistantContentState(): StreamingAssistantContentState {
  return { hasUnterminatedLine: false, needsLineBreak: false }
}

export function markAssistantPhaseBoundary(state: StreamingAssistantContentState): void {
  state.needsLineBreak = state.hasUnterminatedLine
}

export function enqueueAssistantContent(
  state: StreamingAssistantContentState,
  enqueue: (content: string) => void,
  content: string,
): void {
  if (!content) return
  if (state.needsLineBreak && !content.startsWith('\n')) {
    enqueue('\n')
  }
  enqueue(content)
  state.hasUnterminatedLine = !content.endsWith('\n')
  state.needsLineBreak = false
}
