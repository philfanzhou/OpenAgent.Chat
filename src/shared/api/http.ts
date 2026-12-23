import { randomUuid } from '../browserCrypto'

const MAX_ERROR_MESSAGE_LENGTH = 500
const UPLOAD_TIMEOUT_MS = 600_000
const BINARY_FETCH_TIMEOUT_MS = 300_000
export const AUTH_FAILURE_EVENT = 'openagent:auth-failure'

let session = new AbortController()
let csrf = ''
let tenantId = ''

export function setSessionContext(value = '', tenant = ''): void {
  if (csrf !== value || tenantId !== tenant) {
    session.abort()
    session = new AbortController()
  }
  csrf = value
  tenantId = tenant
}

export function sessionSignal(): AbortSignal {
  return session.signal
}

export function getTenantId(): string {
  return tenantId
}

function headers(extra: HeadersInit = {}): Headers {
  const result = new Headers(extra)
  if (!result.has('Accept')) result.set('Accept', 'application/json')
  result.delete('Authorization')
  result.set('X-OpenAgent-Request', '1')
  if (csrf) result.set('X-CSRF-Token', csrf)
  result.set('X-Trace-Id', randomUuid())
  return result
}

/** 非流式请求的默认超时：网关/连接黑洞时避免 UI 无限期 pending。上传走独立的更长超时。 */
const defaultTimeoutMs = 120_000

export async function send(url: string, init: RequestInit = {}, timeoutMs = defaultTimeoutMs): Promise<Response> {
  if (!/^\/(?:api\/|auth\/|health(?:\/|[?#]|$)|ready(?:[?#]|$))/.test(url)) throw new Error('无效的 API 路径')
  // 调用方自带 signal（如流式/取消）时不叠加超时；fetch 失败时原始异常照常抛出。
  const signal = init.signal
  const controller = signal ? undefined : new AbortController()
  const owner = session.signal
  const timer = controller ? setTimeout(() => controller.abort(), timeoutMs) : undefined
  try {
    const response = await fetch(url, { ...init, credentials: 'same-origin', redirect: 'error', headers: headers(init.headers), signal: AbortSignal.any([owner, signal ?? controller!.signal]) })
    owner.throwIfAborted()
    if (!response.ok) throw await readError(response, owner, new Headers(init.headers).get('X-OpenAgent-Background') !== '1')
    return response
  } catch (error) {
    if (!owner.aborted && controller && error instanceof DOMException && error.name === 'AbortError') {
      throw new ApiError('请求超时，请检查网络连接后重试。', 0)
    }
    throw error
  } finally {
    if (timer !== undefined) clearTimeout(timer)
  }
}

export class ApiError extends Error {
  constructor(
    message: string,
    public readonly status: number,
    /** 后端错误码名（如 RuntimeQueueFull）；只接受已知的业务标题或带 errorCode 的 ProblemDetails。 */
    public readonly code?: string,
    /** 服务端建议的重试间隔（秒）。 */
    public readonly retryAfterSeconds?: number,
  ) {
    super(message)
    this.name = 'ApiError'
  }
}

/** 把正整数形式的秒数解析出来；其它取值（缺失、0、负数、非数字）视为没有。 */
function retrySeconds(...values: (unknown)[]): number | undefined {
  for (const value of values) {
    const seconds = Number(value)
    if (Number.isFinite(seconds) && seconds > 0) return Math.ceil(seconds)
  }
  return undefined
}

function safeErrorMessage(value: string, fallback: string): string {
  const trimmed = value.trim().slice(0, MAX_ERROR_MESSAGE_LENGTH)
  if (!trimmed) return fallback
  return trimmed
    .replace(/\beyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\b/g, '[redacted token]')
    .replace(/\b(Basic|Bearer)\s+[A-Za-z0-9._~+\/-]+=*/gi, '$1 [redacted]')
    .replace(/(access_token|refresh_token|authorization|password)\s*[=:]\s*[^\s,;]+/gi, '$1=[redacted]')
}

function notifyAuthenticationFailure(status: number): void {
  if ((status === 401 || status === 403) && typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent(AUTH_FAILURE_EVENT, { detail: { status } }))
  }
}

async function readError(response: Response, owner: AbortSignal, notify: boolean): Promise<ApiError> {
  const fallback = `${response.status} ${response.statusText || '请求失败'}`
  const raw = await response.text()
  owner.throwIfAborted()
  if (notify) notifyAuthenticationFailure(response.status)
  if (!raw.trim()) return new ApiError(fallback, response.status)

  try {
    // 后端统一返回 ProblemDetails：detail（兜底 title）+ camelCase traceId。
    const body = JSON.parse(raw) as {
      detail?: string; title?: string; traceId?: string; errorCode?: unknown; retryAfterSeconds?: unknown
    }
    const message = safeErrorMessage(body.detail || body.title || fallback, fallback)
    const traceId = body.traceId ? safeErrorMessage(body.traceId, '') : ''
    // 平台错误映射出的 ProblemDetails 里 title 就是错误码名（如 RuntimeQueueFull），
    // 最后一名管理员的冲突使用专门的标题，其他无 errorCode 的响应不猜测错误码。
    const code = body.title === 'LastAdministrator' || typeof body.errorCode === 'number' && typeof body.title === 'string' && !/\s/.test(body.title)
      ? body.title
      : undefined
    return new ApiError(
      `${message}${traceId ? ` (TraceId: ${traceId})` : ''}`,
      response.status,
      code,
      retrySeconds(body.retryAfterSeconds, response.headers.get('Retry-After')),
    )
  } catch {
    return new ApiError(fallback, response.status)
  }
}

/** JSON 请求体样板（POST/PUT/PATCH）。 */
export function jsonInit(method: string, body: unknown): RequestInit {
  return { method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }
}

export async function request<T>(path: string, init: RequestInit = {}, timeoutMs = defaultTimeoutMs): Promise<T> {
  const response = await send(path, init, timeoutMs)
  if (response.status === 204) return undefined as T
  return await response.json() as T
}

/** 单文件 multipart 上传（'file' 字段），可附带少量文本字段。 */
export function uploadForm<T>(path: string, file: File, fields: Record<string, string | string[]> = {}): Promise<T> {
  const form = new FormData()
  form.set('file', file, file.name)
  for (const [key, value] of Object.entries(fields)) {
    if (key === 'file') continue
    for (const item of Array.isArray(value) ? value : [value]) form.append(key, item)
  }
  // 上传大附件耗时波动大，给 10 分钟超时。
  return request<T>(path, { method: 'POST', body: form }, UPLOAD_TIMEOUT_MS)
}

/** 拉取二进制并转为对象 URL（预览用）。 */
export async function fetchObjectUrl(path: string, signal?: AbortSignal): Promise<string> {
  const response = await send(path, { signal }, BINARY_FETCH_TIMEOUT_MS)
  return URL.createObjectURL(await response.blob())
}
