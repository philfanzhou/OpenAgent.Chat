export interface TurnStep {
  kind: 'tool' | 'approval' | 'plan'
  id: string
  sequence: number
  state: string
  name?: string | null
  toolCallId?: string | null
  plan?: { step: string; status: string }[] | null
}

export interface ExecutionTurn {
  id: string
  traceId?: string
  input?: string
  startedAt?: string
  state: string
  errorCode?: string | null
  queueMilliseconds?: number | null
  steps?: TurnStep[]
  operations?: { id: string; name: string; state: 'pending' | 'completed' | 'error'; result?: string | null }[]
}
