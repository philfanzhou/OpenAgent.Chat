import { ApiError } from '../../shared/api/http'

export const QUEUED_PLACEHOLDER = '正在排队，请稍候…'

const RUNTIME_QUEUE_FULL_CODE = 'RuntimeQueueFull'

const RUNTIME_QUEUE_TIMEOUT_CODE = 'RuntimeQueueTimeout'

export function queueNoticeFor(code?: string | null) {
  switch (code) {
    case RUNTIME_QUEUE_FULL_CODE:
      return { code, title: '排队已满', detail: '当前使用人数较多，排队已满，请稍后重试。' }
    case RUNTIME_QUEUE_TIMEOUT_CODE:
      return { code, title: '排队等待超时', detail: '当前排队的请求较多，这次没有轮到执行，请稍后重试。' }
  }
}

export function httpQueueNotice(error: unknown) {
  if (!(error instanceof ApiError)) return
  if ((error.status === 429 && error.code === RUNTIME_QUEUE_FULL_CODE)
    || (error.status === 503 && error.code === RUNTIME_QUEUE_TIMEOUT_CODE)) return queueNoticeFor(error.code)
}
