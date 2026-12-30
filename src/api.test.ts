import { MemoryStorage } from './test-utils/memoryStorage'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { api as modelsApi } from './features/models/api'
import { runtimeApi } from './features/runtimes/api'
import { api as agentsApi } from './features/agents/api'
import { api as authApi } from './features/auth/api'
import { api as conversationsApi } from './features/conversations/api'
import { api as chatApi } from './features/chat/api'
import { api as diagnosticsApi, fetchHealthReport } from './features/diagnostics/api'
import { api as ragApi } from './features/rag/api'
import { api as skillsApi } from './features/skills/api'
import { api as mcpApi } from './features/mcp/api'
import { api as filesApi, fileCatalog } from './features/files/api'
import { ApiError, AUTH_FAILURE_EVENT, send, setSessionContext } from './shared/api/http'

beforeEach(() => {
  vi.unstubAllGlobals()
  vi.unstubAllEnvs()
  vi.stubGlobal('localStorage', new MemoryStorage())
  vi.stubGlobal('sessionStorage', new MemoryStorage())
  vi.restoreAllMocks()
  setSessionContext()
  vi.useRealTimers()
})

describe('workspace API', () => {
  it('isolates optional runtime discovery denial while explicit management still reports it', async () => {
    const dispatch = vi.fn()
    vi.stubGlobal('window', { dispatchEvent: dispatch })
    vi.stubGlobal('CustomEvent', class { constructor(public type: string) {} })
    vi.stubGlobal('fetch', vi.fn(async () => new Response(null, { status: 403 })))
    await expect(runtimeApi.list(true)).rejects.toMatchObject({ status: 403 })
    expect(dispatch).not.toHaveBeenCalled()
    await expect(runtimeApi.list()).rejects.toMatchObject({ status: 403 })
    expect(dispatch).toHaveBeenCalledWith(expect.objectContaining({ type: AUTH_FAILURE_EVENT }))
  })

  it('does not infer a missing branches endpoint from a single missing conversation', async () => {
    const source = { conversationId: 'c', messageId: 'm', operation: 'branch' as const }
    const calls = vi.fn()
      .mockResolvedValueOnce(new Response(null, { status: 404 }))
      .mockResolvedValueOnce(new Response(null, { status: 404 }))
      .mockResolvedValueOnce(Response.json({ conversationId: 'child', source, created: true }))
    vi.stubGlobal('fetch', calls)
    await expect(conversationsApi.getConversation('c')).rejects.toMatchObject({ status: 404 })
    await expect(conversationsApi.createBranch(source, 'retry-key')).rejects.toThrow('原会话不可访问，或当前服务尚不支持创建分支')
    expect(calls).toHaveBeenCalledTimes(2)
    await expect(conversationsApi.createBranch(source, 'retry-key')).resolves.toMatchObject({ conversationId: 'child' })
  })

  it.each(['approve', 'deny'] as const)('posts the %s decision under the conversation approvals path', async decision => {
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(new Response('[]'))
      .mockResolvedValueOnce(new Response('{"approvalId":"a#%"}'))
    vi.stubGlobal('fetch', fetchMock)
    await conversationsApi.listApprovals('c&?')
    const result = await conversationsApi.decideApproval('c&?', 'a#%', decision)
    const path = '/api/v1/agent/conversations/c%26%3F/approvals'
    expect(fetchMock.mock.calls[0][0]).toBe(path)
    expect(fetchMock.mock.calls[1][0]).toBe(path + '/a%23%25/' + decision)
    expect(fetchMock.mock.calls[1][1].method).toBe('POST')
    expect(result.approvalId).toBe('a#%')
  })

  it('uses same-origin requests even with legacy endpoint and credentials present', async () => {
    localStorage.setItem('openagent.router.base-url', 'https://stale.example')
    sessionStorage.setItem('openagent.auth.access-token', 'old-token')
    setSessionContext('csrf-value', 'tenant-1')
    const fetchMock = vi.fn().mockResolvedValue(new Response('[]'))
    vi.stubGlobal('fetch', fetchMock)
    await agentsApi.listAgents()
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit]
    expect(url).toBe('/api/v1/agent/agents')
    expect(init.credentials).toBe('same-origin')
    const headers = new Headers(init.headers)
    expect(headers.get('X-OpenAgent-Request')).toBe('1')
    expect(headers.get('X-CSRF-Token')).toBe('csrf-value')
    expect(headers.has('Authorization')).toBe(false)
    expect(headers.has('X-Tenant-Id')).toBe(false)
    expect(headers.get('X-Trace-Id')).toBeTruthy()
  })

  it.each([401, 403])('emits auth failure status %s without exposing a token from error details', async (status) => {
    const dispatchEvent = vi.fn()
    class TestCustomEvent {
      constructor(public readonly type: string, public readonly init: { detail: unknown }) {}
    }
    vi.stubGlobal('window', { dispatchEvent })
    vi.stubGlobal('CustomEvent', TestCustomEvent)
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(JSON.stringify({
      detail: 'authorization=Bearer secret-value',
    }), { status, statusText: status === 401 ? 'Unauthorized' : 'Forbidden' })))

    const error = await authApi.getCurrentUser().catch(value => value) as ApiError

    expect(error.status).toBe(status)
    expect(error.message).not.toContain('secret-value')
    expect(dispatchEvent).toHaveBeenCalledOnce()
    expect(dispatchEvent.mock.calls[0]?.[0]).toMatchObject({ type: AUTH_FAILURE_EVENT, init: { detail: { status } } })
  })

  it('parses SSE events from streaming chat', async () => {
    const stream = [
      'event: reasoning',
      'data: {"content":"inspect first"}',
      '',
      'event: content',
      'data: {"content":"hello"}',
      '',
      'event: done',
      'data: {"done":true,"usage":{"promptTokens":21,"completionTokens":8,"totalTokens":29},"modelId":"provider-model"}',
      '',
    ].join('\n')
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(stream, {
      status: 200,
      headers: { 'Content-Type': 'text/event-stream' },
    })))

    const events = []
    for await (const event of chatApi.streamChat('hello', 'support', 'openai-gpt4o')) events.push(event)

    expect(events).toEqual([
      { type: 'reasoning', content: 'inspect first' },
      { type: 'content', content: 'hello' },
      {
        type: 'done',
        done: true,
        usage: { promptTokens: 21, completionTokens: 8, totalTokens: 29 },
        modelId: 'provider-model',
      },
    ])
    expect(vi.mocked(fetch).mock.calls[0]?.[0]).toBe('/api/v1/agent/chat/stream')
    const init = vi.mocked(fetch).mock.calls[0]?.[1] as RequestInit
    expect(JSON.parse(String(init.body))).toMatchObject({
      context: { agentId: 'support', llmProfileId: 'openai-gpt4o' },
    })
  })

  it('emits the router-selected agent before reading the SSE body', async () => {
    const stream = [
      'event: content',
      'data: {"content":"hello"}',
      '',
    ].join('\n')
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(stream, {
      status: 200,
      headers: {
        'Content-Type': 'text/event-stream',
        'X-OpenAgent-Selected-Agent-Id': 'support',
      },
    })))

    const events = []
    for await (const event of chatApi.streamChat('hello', undefined, 'openai-gpt4o')) events.push(event)

    expect(events[0]).toEqual({ type: 'agent_selected', agentId: 'support' })
    expect(events[1]).toEqual({ type: 'content', content: 'hello' })
  })

  it('preserves streamed tool calls, results, and problem details for the message UI', async () => {
    const stream = [
      'event: tool_call',
      'data: {"toolName":"write_file","toolCallId":"call-1","toolArguments":{"path":"report.md"}}',
      '',
      'event: tool_result',
      'data: {"content":"created","toolCallId":"call-1"}',
      '',
      'event: error',
      'data: {"title":"Execution failed","detail":"Tool unavailable","traceId":"trace-1"}',
      '',
    ].join('\n')
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(stream, {
      status: 200,
      headers: { 'Content-Type': 'text/event-stream' },
    })))

    const events = []
    for await (const event of chatApi.streamChat('create a report', 'support', 'openai-gpt4o')) events.push(event)

    expect(events).toEqual([
      { type: 'tool_call', toolName: 'write_file', toolCallId: 'call-1', toolArguments: { path: 'report.md' } },
      { type: 'tool_result', content: 'created', toolCallId: 'call-1' },
      { type: 'error', error: { title: 'Execution failed', detail: 'Tool unavailable', traceId: 'trace-1' } },
    ])
  })

  it('binds streaming fetch cancellation to the supplied request signal', async () => {
    const controller = new AbortController()
    const fetchMock = vi.fn((_url: string | URL | Request, init?: RequestInit) => new Promise<Response>((_resolve, reject) => {
      init?.signal?.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError')))
    }))
    vi.stubGlobal('fetch', fetchMock)

    const nextEvent = chatApi.streamChat('hello', 'support', 'openai-gpt4o', 'conversation-a', [], 'conversation-a', controller.signal).next()
    await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledOnce())
    controller.abort()

    await expect(nextEvent).rejects.toMatchObject({ name: 'AbortError' })
    expect(fetchMock.mock.calls[0]?.[1]?.signal?.aborted).toBe(true)
  })

  it('uploads chat files as multipart data', async () => {
    const responseBody = {
      fileId: 'file-1', tenantId: 'development', ownerUserId: 'user-1', fileName: 'notes.md',
      mediaType: 'text/markdown', length: 12, sha256: 'abc', source: 'UserUpload', state: 'Ready', createdAt: '',
    }
    const fetchMock = vi.fn().mockResolvedValue(new Response(JSON.stringify(responseBody), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    }))
    vi.stubGlobal('fetch', fetchMock)

    const result = await filesApi.uploadFile(new File(['# Notes'], 'notes.md', { type: 'text/markdown' }))

    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit]
    expect(url).toBe('/api/v1/agent/files')
    expect(init.body).toBeInstanceOf(FormData)
    expect(result.fileId).toBe('file-1')
  })

  it('includes gateway problem details and trace ID in errors', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(JSON.stringify({
      detail: 'No Engine is available',
      traceId: 'trace-1',
    }), {
      status: 503,
      statusText: 'Service Unavailable',
      headers: { 'Content-Type': 'application/problem+json' },
    })))

    await expect(authApi.getCurrentUser()).rejects.toThrow('No Engine is available (TraceId: trace-1)')
  })

  it('exposes the error code and the retry interval when the server is overloaded', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(JSON.stringify({
      title: 'RuntimeQueueFull',
      detail: 'Runtime capacity is busy. Retry after the indicated delay.',
      status: 429,
      errorCode: 8201,
      retryAfterSeconds: 3,
    }), {
      status: 429,
      statusText: 'Too Many Requests',
      headers: { 'Content-Type': 'application/problem+json', 'Retry-After': '5' },
    })))

    const error = await authApi.getCurrentUser().catch(value => value) as ApiError

    expect(error.status).toBe(429)
    expect(error.code).toBe('RuntimeQueueFull')
    // 问题详情里的扩展字段优先，其次才是 Retry-After 响应头。
    expect(error.retryAfterSeconds).toBe(3)
  })

  it('reads Retry-After from the header and does not guess a code for other problems', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(JSON.stringify({ detail: 'Too many requests' }), {
      status: 429,
      statusText: 'Too Many Requests',
      headers: { 'Content-Type': 'application/problem+json', 'Retry-After': '7' },
    })))

    const error = await authApi.getCurrentUser().catch(value => value) as ApiError

    expect(error.code).toBeUndefined()
    expect(error.retryAfterSeconds).toBe(7)
  })

  it('sends create-only conditions only for new settings', async () => {
    const calls = vi.fn().mockImplementation(async () => Response.json({}))
    vi.stubGlobal('fetch', calls)
    const model = { id: 'm', name: 'model', modelId: 'm', format: 'OpenAIChatCompletions' as const,
      endpoint: 'https://example.test', apiKey: '', temperature: 0, contextTokens: 8192, modality: 'Text' as const }
    const runtime = { id: 'r', name: 'runtime', provider: 'OpenCode' as const, turnTimeoutSeconds: 5 }
    for (const createOnly of [true, false]) {
      await modelsApi.saveLlmProfile(createOnly ? null : model.id, model)
      await runtimeApi.save(runtime, createOnly)
    }
    expect(calls.mock.calls.map(([path]) => path)).toEqual([
      '/api/v1/admin/llm/m?createOnly=true', '/api/v1/admin/runtimes/r?createOnly=true',
      '/api/v1/admin/llm/m', '/api/v1/admin/runtimes/r',
    ])
  })

  it('deletes the revision and package shown in the Skill list', async () => {
    const calls = vi.fn().mockResolvedValue(new Response(null, { status: 204 }))
    vi.stubGlobal('fetch', calls)
    await skillsApi.deleteSkillCatalog('report', '3', 'abc123')
    expect(calls.mock.calls[0][0]).toBe('/api/v1/admin/skills/report?currentVersion=3&sha256=abc123')
    expect(calls.mock.calls[0][1].method).toBe('DELETE')
  })

  it('uploads a Skill with an optional scope of multiple Agents', async () => {
    const responseBody = { skill: { skillId: 'weather', name: 'weather', enabled: true, agentIds: ['support'] }, storage: 'object-storage' }
    const fetchMock = vi.fn().mockImplementation(() => Promise.resolve(new Response(JSON.stringify(responseBody), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    })))
    vi.stubGlobal('fetch', fetchMock)
    const file = new File(['official skill package'], 'skill.zip', { type: 'application/zip' })

    const result = await skillsApi.uploadSkillCatalog(file, ['support', 'analysis'])
    await skillsApi.uploadSkillCatalog(file)
    await skillsApi.uploadSkillCatalog(file, [], 0, undefined, true)
    expect((fetchMock.mock.calls[2][1].body as FormData).get('createOnly')).toBe('true')
    expect((fetchMock.mock.calls[1][1].body as FormData).has('createOnly')).toBe(false)

    const first = fetchMock.mock.calls[0] as [string, RequestInit]
    expect(first[0]).toBe('/api/v1/admin/skills/packages')
    expect(first[1].body).toBeInstanceOf(FormData)
    expect(((first[1].body as FormData).get('file') as File).name).toBe(file.name)
    expect(result.storage).toBe('object-storage')
    expect((first[1].body as FormData).getAll('agentIds')).toEqual(['support', 'analysis'])
    const second = fetchMock.mock.calls[1] as [string, RequestInit]
    expect((second[1].body as FormData).get('agentIds')).toBeNull()
  })

  it('scopes resource catalogs to the Agent and keeps MCP writes on the resource page', async () => {
    const calls = vi.fn().mockImplementation(async () => Response.json([]))
    vi.stubGlobal('fetch', calls)
    await mcpApi.listMcpProfiles()
    await mcpApi.listMcpProfiles('a&b')
    const server = { name: 'tools', url: 'https://example.test', type: 'Http' as const }
    await skillsApi.listSkills('a&b')
    await ragApi.listRagInstances('a&b')
    await mcpApi.saveMcpProfile('tools', server, false)
    await mcpApi.saveMcpProfile('tools', server, true)
    await mcpApi.testConnection(server)
    expect(calls.mock.calls.map(call => call[0])).toEqual([
      '/api/v1/admin/mcp', '/api/v1/admin/mcp?agentId=a%26b',
      '/api/v1/admin/skills?agentId=a%26b', '/api/v1/admin/rag/instances?agentId=a%26b',
      '/api/v1/admin/mcp/tools?expectedExists=false',
      '/api/v1/admin/mcp/tools?expectedExists=true',
      '/api/v1/admin/mcp/test-connection',
    ])
  })

  it('distinguishes resource creation from edits on the wire', async () => {
    const fetchMock = vi.fn().mockImplementation(() => Promise.resolve(new Response('{}', {
      headers: { 'Content-Type': 'application/json' },
    })))
    vi.stubGlobal('fetch', fetchMock)
    const server = { name: 'my-tools', type: 'Http', url: 'https://tools.test' } as const
    const rag = { id: 'kb', name: 'Kb', type: 'ragflow', enabled: true, collectionName: 'docs', apiEndpoint: '' } as const
    for (const createOnly of [true, false]) {
      await mcpApi.saveMcpProfile('my-tools', server, !createOnly)
      await ragApi.saveRag('kb', 'agent-1', rag, undefined, createOnly)
    }
    expect(fetchMock.mock.calls.map(([url]) => url)).toEqual([
      '/api/v1/admin/mcp/my-tools?expectedExists=false',
      '/api/v1/admin/rag/kb?agentId=agent-1&createOnly=true',
      '/api/v1/admin/mcp/my-tools?expectedExists=true',
      '/api/v1/admin/rag/kb?agentId=agent-1&createOnly=false',
    ])
  })

  it('sends the opened revision on destructive catalog operations', async () => {
    const fetchMock = vi.fn().mockImplementation(() => Promise.resolve(new Response('{}', {
      headers: { 'Content-Type': 'application/json' },
    })))
    vi.stubGlobal('fetch', fetchMock)
    await mcpApi.deleteMcpProfile('tools', 'rev-1')
    await mcpApi.setMcpAgents('tools', [], 'rev-2')
    await ragApi.deleteRag('docs', 'a', undefined, 'rev-3')
    expect(fetchMock.mock.calls.map(([url]) => url)).toEqual([
      '/api/v1/admin/mcp/tools?revision=rev-1',
      '/api/v1/admin/mcp/tools/agents?revision=rev-2',
      '/api/v1/admin/rag/docs?agentId=a&revision=rev-3',
    ])
  })

  it('sets MCP and Skill ownership through dedicated endpoints', async () => {
    const fetchMock = vi.fn().mockImplementation(() => Promise.resolve(new Response(JSON.stringify({ agentIds: null }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    })))
    vi.stubGlobal('fetch', fetchMock)

    await mcpApi.setMcpAgents('tools', [])
    await skillsApi.setSkillAgents('weather', null)

    const [mcpUrl, mcpInit] = fetchMock.mock.calls[0] as [string, RequestInit]
    expect(mcpUrl).toBe('/api/v1/admin/mcp/tools/agents')
    expect(mcpInit.method).toBe('PUT')
    expect(JSON.parse(String(mcpInit.body))).toEqual({ agentIds: [] })
    const [skillUrl, skillInit] = fetchMock.mock.calls[1] as [string, RequestInit]
    expect(skillUrl).toBe('/api/v1/admin/skills/weather/agents')
    expect(skillInit.method).toBe('PUT')
    expect(JSON.parse(String(skillInit.body))).toEqual({ agentIds: null })
  })

  it('lists RAG instances across the visible Agents', async () => {
    const responseBody = [{ agentId: 'support', selectionKey: 'opaque-ref', instance: { id: 'knowledge', name: 'Knowledge', enabled: true, type: 'ragflow', collectionName: 'default', apiEndpoint: 'https://rag.example.test' } }]
    const fetchMock = vi.fn().mockResolvedValue(new Response(JSON.stringify(responseBody), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    }))
    vi.stubGlobal('fetch', fetchMock)

    const result = await ragApi.listRagInstances()

    expect(fetchMock.mock.calls[0]?.[0]).toBe('/api/v1/admin/rag/instances')
    expect(result[0]?.agentId).toBe('support')
  })

  it('updates skill markdown in place through the source endpoint', async () => {
    const markdown = '---\nname: weather\ndescription: Refreshed\n---\n\n# Instructions\n'
    const responseBody = {
      skillId: 'weather',
      name: 'weather',
      enabled: true,
      description: 'Refreshed',
    }
    const fetchMock = vi.fn().mockResolvedValue(new Response(JSON.stringify(responseBody), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    }))
    vi.stubGlobal('fetch', fetchMock)

    const result = await skillsApi.updateSkillSource('weather', markdown)

    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit]
    expect(url).toBe('/api/v1/admin/skills/weather/source')
    expect(init.method).toBe('PUT')
    expect(JSON.parse(String(init.body))).toEqual({ markdown })
    expect(result.description).toBe('Refreshed')
  })

  it.each([true, false])('sends resource bindings with createOnly=%s for an Agent', async createOnly => {
    const fetchMock = vi.fn().mockResolvedValue(new Response(JSON.stringify({
      agentId: 'support',
      name: 'Support',
      config: {
        mcp: { servers: [] },
        skills: { enabledSkills: [], instances: [] },
      },
    }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    }))
    vi.stubGlobal('fetch', fetchMock)

    await agentsApi.saveAgentConfig('support', {
      agentId: 'support',
      name: 'Support',
      description: '',
      status: 0,
      currentVersion: '1',
      config: {
        instructions: '',
        mcp: {
          servers: [{ name: 'tools', url: 'https://mcp.example.test/mcp', type: 'Http', protocolVersion: '2025-06-18' }],
        },
        rag: { enabled: false, enabledRagInstanceIds: [], instances: [] },
        skills: { enabledSkills: ['weather'], instances: [{ skillId: 'weather', name: 'weather', enabled: true, objectKey: 'skills/weather.zip', packageFormat: 'zip' }] },
      },
    }, createOnly)

    expect(vi.mocked(fetch).mock.calls[0]?.[0]).toBe('/api/v1/admin/agents/support/config' + (createOnly ? '?createOnly=true' : ''))
    const init = fetchMock.mock.calls[0]?.[1] as RequestInit
    const body = JSON.parse(String(init.body)) as { config: { mcp: { servers: Array<{ protocolVersion: string }>; }; skills: { enabledSkills: string[] } } }
    expect(body.config.mcp.servers[0].protocolVersion).toBe('2025-06-18')
    expect(body.config.skills.enabledSkills).toEqual(['weather'])
  })

  it('scopes file reads to the conversation id', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response('content', { status: 200 })))

    await expect(filesApi.readFileText('file/1', 'conversation/1')).resolves.toBe('content')

    expect(vi.mocked(fetch).mock.calls[0]?.[0]).toBe(
      '/api/v1/agent/files/file%2F1/content?conversationId=conversation%2F1',
    )
  })

  it.each(['application/pdf', 'application/octet-stream'])('creates a PDF preview for %s', async type => {
    const body = '%PDF-1.7\ncontent'
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(body, { headers: { 'Content-Type': type } })))
    const create = vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:pdf')
    await expect(filesApi.loadPdfPreview('file/1', 'c/1', new AbortController().signal)).resolves.toBe('blob:pdf')
    expect(vi.mocked(fetch).mock.calls[0]?.[0]).toBe('/api/v1/agent/files/file%2F1/content?conversationId=c%2F1')
    const pdf = create.mock.calls[0][0] as Blob
    expect(pdf.type).toBe('application/pdf')
    expect(await pdf.text()).toBe(body)
  })

  it.each([
    ['text/html', '%PDF-1.7'],
    ['application/octet-stream', 'ordinary attachment'],
    ['application/pdf', ''],
  ])('rejects an invalid %s PDF response before creating an iframe URL', async (type, body) => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(body, { headers: { 'Content-Type': type } })))
    const create = vi.spyOn(URL, 'createObjectURL')
    await expect(filesApi.loadPdfPreview('file', 'c', new AbortController().signal)).rejects.toThrow('PDF')
    expect(create).not.toHaveBeenCalled()
  })

  it('pages llm interactions with an encoded conversation id', async () => {
    const fetchMock = vi.fn().mockResolvedValue(new Response('[]', {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    }))
    vi.stubGlobal('fetch', fetchMock)

    await expect(diagnosticsApi.listLlmInteractions('conversation/1', 40, 100)).resolves.toEqual([])

    expect(fetchMock).toHaveBeenCalledOnce()
    expect(vi.mocked(fetch).mock.calls[0]?.[0]).toBe(
      '/api/v1/agent/conversations/conversation%2F1/llm-interactions?skip=40&take=100',
    )
  })

  it('parses the Router health report into typed items', async () => {
    const report = {
      status: 'Healthy',
      service: 'agent-engine',
      totalDurationMs: 8,
      items: [
        { key: 'redis', status: 'Healthy', detail: 'Redis connection is healthy', latencyMs: 2, data: {} },
        { key: 'database', status: 'Healthy', detail: 'Database is reachable', latencyMs: 4, data: {} },
      ],
    }
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(JSON.stringify(report), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    })))

    const result = await fetchHealthReport()

    expect(result.status).toBe('Healthy')
    expect(result.items).toHaveLength(2)
    expect(result.items[0].key).toBe('redis')
    expect(vi.mocked(fetch).mock.calls[0]?.[0]).toBe('/health/report')
  })

  it('projects typed message metadata into top-level UI fields on conversation load', async () => {
    const responseBody = {
      conversationId: 'c1',
      tenantId: 'tenant-1',
      userId: 'user-1',
      status: 'Completed',
      createdAt: '2026-09-21T00:00:00Z',
      updatedAt: '2026-09-21T00:00:00Z',
      lastMessageAt: '2026-09-21T00:00:00Z',
      messageCount: 2,
      messages: [
        {
          messageId: 'm1',
          sequence: 1,
          role: 'assistant',
          content: 'partial',
          timestamp: '2026-09-21T00:00:00Z',
          metadata: {
            files: [{ fileId: 'file-1', fileName: 'notes.md', mediaType: 'text/markdown', length: 12, objectKey: 'files/t/f-1' }],
            reasoning: 'thinking',
            executionStatus: 'Cancelled',
            toolArguments: '{"a":1}',
            extensions: { Custom: 'kept' },
          },
        },
        { messageId: 'm2', sequence: 2, role: 'user', content: 'plain', timestamp: '2026-09-21T00:01:00Z' },
      ],
    }
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(JSON.stringify(responseBody), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    })))

    const conversation = await conversationsApi.getConversation('c1')

    const assistant = conversation.messages?.[0]
    expect(assistant?.files).toEqual([
      { fileId: 'file-1', fileName: 'notes.md', mediaType: 'text/markdown', length: 12, objectKey: 'files/t/f-1' },
    ])
    expect(assistant?.reasoning).toBe('thinking')
    expect(assistant?.metadata?.executionStatus).toBe('Cancelled')
    expect(assistant?.metadata?.toolArguments).toBe('{"a":1}')
    expect(assistant?.metadata?.extensions).toEqual({ Custom: 'kept' })
    const plain = conversation.messages?.[1]
    expect(plain?.files).toBeUndefined()
    expect(plain?.reasoning).toBeUndefined()
  })

  it('omits file projection when metadata carries only reasoning', async () => {
    const responseBody = {
      conversationId: 'c1',
      tenantId: 'tenant-1',
      userId: 'user-1',
      status: 'Completed',
      createdAt: '2026-09-21T00:00:00Z',
      updatedAt: '2026-09-21T00:00:00Z',
      lastMessageAt: '2026-09-21T00:00:00Z',
      messageCount: 1,
      messages: [
        {
          messageId: 'm1',
          sequence: 1,
          role: 'assistant',
          content: 'answer',
          timestamp: '2026-09-21T00:00:00Z',
          metadata: { reasoning: 'only reasoning' },
        },
      ],
    }
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(JSON.stringify(responseBody), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    })))

    const conversation = await conversationsApi.getConversation('c1')

    const assistant = conversation.messages?.[0]
    expect(assistant?.reasoning).toBe('only reasoning')
    expect(assistant?.files).toBeUndefined()
  })
  it('replays SSE through an authenticated read without resubmitting chat input', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(
      'event: content\ndata: {"content":"已生成"}\n\nevent: done\ndata: {"conversationId":"conversation/1"}\n\n',
      { headers: { 'Content-Type': 'text/event-stream' } },
    )))
    const events = []
    for await (const event of chatApi.resumeChat('conversation/1')) events.push(event)

    expect(events.map(event => event.type)).toEqual(['content', 'done'])
    expect(events[0]?.content).toBe('已生成')
    const [url, init] = vi.mocked(fetch).mock.calls[0]!
    expect(url).toBe('/api/v1/agent/conversations/conversation%2F1/stream')
    expect((init!.headers as Headers).get('Authorization')).toBeNull()
    expect(init!.body).toBeUndefined()
  })

  it('does not invent a completion event when reconnect requires a persisted snapshot', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(null, { status: 204 })))
    const events = []
    for await (const event of chatApi.resumeChat('conversation-1')) events.push(event)
    expect(events).toEqual([])
  })

  it.each([[0, 'Running'], [1, 'Completed'], [2, 'Failed'], [3, 'Cancelled']] as const)('normalizes persisted status %s for detail and list recovery', async (status, expected) => {
    vi.stubGlobal('fetch', vi.fn()
      .mockResolvedValueOnce(new Response(JSON.stringify({ conversationId: 'c1', status })))
      .mockResolvedValueOnce(new Response(JSON.stringify([{ conversationId: 'c1', status }]))))

    expect((await conversationsApi.getConversation('c1')).status).toBe(expected)
    expect((await conversationsApi.listConversations())[0]?.status).toBe(expected)
  })

})

describe('file catalog contracts', () => {
  it('offers the original conversation when the catalog is missing without disabling individual files or retry', async () => {
    const calls = vi.fn()
      .mockResolvedValueOnce(Response.json({ detail: "File 'catalog' was not found." }, { status: 404 }))
      .mockResolvedValueOnce(new Response('附件内容'))
      .mockResolvedValueOnce(Response.json({ items: [] }))
    vi.stubGlobal('fetch', calls)
    const load = () => fileCatalog.list('all', '', 0, new AbortController().signal)
    await expect(load()).rejects.toThrow('当前服务未提供文件中心')
    await expect(filesApi.readFileText('file', 'conversation')).resolves.toBe('附件内容')
    await expect(load()).resolves.toEqual({ items: [] })
  })

  it('keeps a temporary file service failure distinct from a missing catalog', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValueOnce(new Response(null, { status: 503 })))
    await expect(fileCatalog.list('uploads', '', 0, new AbortController().signal)).rejects.toMatchObject({ status: 503 })
  })

  it('pages metadata only and uses an explicit target for existing and new conversations', async () => {
    const calls = vi.fn().mockImplementation(async () => Response.json({ items: [], nextSkip: null }))
    vi.stubGlobal('fetch', calls)
    const controller = new AbortController()
    const signal = controller.signal
    await fileCatalog.list('outputs', 'a & b', 20, signal)
    expect(calls).toHaveBeenCalledExactlyOnceWith(
      '/api/v1/agent/files/catalog?source=outputs&keyword=a+%26+b&skip=20&take=20',
      expect.objectContaining({ signal: expect.any(AbortSignal) }),
    )
    controller.abort()
    expect(calls.mock.calls[0][1].signal.aborted).toBe(true)
    await fileCatalog.reference('file/1', 'b')
    await fileCatalog.reference('file/1')
    expect(calls.mock.calls[1][0]).toBe('/api/v1/agent/files/file%2F1/reference')
    expect(JSON.parse(calls.mock.calls[1][1].body)).toEqual({ conversationId: 'b' })
    expect(JSON.parse(calls.mock.calls[2][1].body)).toEqual({ conversationId: null })
  })

  it('requests a bounded preview separately from the full download', async () => {
    const calls = vi.fn().mockImplementation(async () => new Response('sample'))
    vi.stubGlobal('fetch', calls)
    const signal = new AbortController().signal
    await fileCatalog.content('file', signal, true)
    await fileCatalog.content('file', signal)
    const url = '/api/v1/agent/files/catalog/file/content'
    expect(calls.mock.calls.map(call => call[0])).toEqual([url + '?preview=true', url])
  })

  it('does not retry a rejected reference and revokes by share ID', async () => {
    const calls = vi.fn()
      .mockResolvedValueOnce(new Response('', { status: 404 }))
      .mockResolvedValueOnce(new Response(null, { status: 204 }))
    vi.stubGlobal('fetch', calls)
    await expect(fileCatalog.reference('file', 'b')).rejects.toMatchObject({ status: 404 })
    expect(calls).toHaveBeenCalledOnce()
    await fileCatalog.revoke('share/1')
    expect(calls.mock.calls[1][0]).toBe('/api/v1/agent/files/shares/share%2F1')
    expect(calls.mock.calls[1][1].method).toBe('DELETE')
  })
})

it('rejects stale responses even if the transport ignored session cancellation', async () => {
  setSessionContext('first', 'tenant-1')
  let release!: (value: Response) => void
  const old = new Promise<Response>(resolve => { release = resolve })
  const fetchMock = vi.fn((_url: string, _init: RequestInit) => old)
  vi.stubGlobal('fetch', fetchMock)
  const pending = agentsApi.listAgents()
  setSessionContext('second', 'tenant-2')
  expect(fetchMock.mock.calls[0]?.[1].signal?.aborted).toBe(true)
  release(Response.json([{ agentId: 'old' }]))
  await expect(pending).rejects.toMatchObject({ name: 'AbortError' })
})

describe('API 路径校验', () => {
  it.each(['https://other.example/api', '//other.example/api', '/elsewhere', '/ready/live'])('拒绝 %s', async path => {
    const request = vi.fn()
    vi.stubGlobal('fetch', request)
    await expect(send(path)).rejects.toThrow('无效的 API 路径')
    expect(request).not.toHaveBeenCalled()
  })

  it.each(['/ready?probe=1', '/health/report'])('允许 %s', async path => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response('ok')))
    expect((await send(path)).ok).toBe(true)
  })
})
