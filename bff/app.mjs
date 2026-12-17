import http from 'node:http'
import https from 'node:https'
import express from 'express'
import { installAuth } from './auth.mjs'

const requestHeaders = [
  'accept', 'content-type', 'content-length', 'range', 'if-range', 'if-match', 'if-none-match',
  'x-trace-id', 'x-conversation-id', 'last-event-id',
]
const responseHeaders = [
  'content-type', 'content-length', 'content-disposition', 'content-encoding', 'content-range',
  'accept-ranges', 'etag', 'last-modified', 'retry-after', 'x-trace-id', 'x-openagent-selected-agent-id',
]

function pick(headers, names) {
  return Object.fromEntries(names.filter(name => headers[name] !== undefined).map(name => [name, headers[name]]))
}

const publicShare = /^\/api\/v1\/share\/[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i

function proxy(router, req, res, anonymous = false) {
  // Preserve encoded IDs and query strings. Never resolve an untrusted absolute URL
  // or redirect against a request carrying the user's Authorization header.
  const path = req.originalUrl.split('?')[0]
  if (!anonymous && (!/^\/(?:api\/v1\/(?:agent|admin)\/|(?:health(?:\/report)?|ready)$)/.test(path)
    || /\\|(?:^|\/)(?:\.|%2e){1,2}(?:\/|$)/i.test(path))) return res.sendStatus(404)
  if (!['GET', 'HEAD', 'POST', 'PUT', 'PATCH', 'DELETE'].includes(req.method)) return res.sendStatus(405)
  if (res.destroyed) return

  const headers = pick(req.headers, requestHeaders)
  if (!anonymous) headers.authorization = res.locals.authorization
  const transport = router.startsWith('https:') ? https : http
  const upstream = transport.request(router + req.originalUrl, {
    method: req.method,
    headers,
  })
  const fail = () => {
    if (res.destroyed) return
    if (res.headersSent) res.destroy()
    else res.sendStatus(502)
  }
  upstream.on('error', fail)
  upstream.setTimeout(600_000, () => upstream.destroy(new Error('Router timeout')))
  req.on('error', () => upstream.destroy())
  res.on('close', () => upstream.destroy())
  upstream.on('response', response => {
    response.on('error', fail)
    if (!anonymous && response.statusCode === 401) res.locals.invalidate()
    res.setHeader('X-Accel-Buffering', 'no')
    res.writeHead(response.statusCode, pick(response.headers, responseHeaders))
    res.flushHeaders()
    response.pipe(res)
  })
  req.pipe(upstream)
}

export function createApp(config) {
  const app = express()
  app.disable('x-powered-by')
  app.use((req, res, next) => {
    res.set({
      'X-Content-Type-Options': 'nosniff', 'X-Frame-Options': 'SAMEORIGIN',
      'Referrer-Policy': 'same-origin',
    })
    next()
  })
  app.get('/bff/live', (req, res) => res.sendStatus(200))

  const api = express.Router({ caseSensitive: true, strict: true })
  api.use((req, res, next) => {
    res.set({ 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer', 'Content-Security-Policy': "default-src 'none'; sandbox" })
    next()
  })
  // Public share redemption remains a normal browser navigation; only this
  // exact path is anonymous and the Router still decides whether the link is valid.
  api.use((req, res, next) => {
    if (!publicShare.test(req.path)) return next()
    if (req.method !== 'GET') return res.sendStatus(405)
    return proxy(config.router, req, res, true)
  })
  const close = installAuth(api, config)
  api.use((req, res) => proxy(config.router, req, res))
  api.use((error, req, res, next) => {
    // No upstream details, request bodies or provider credentials in errors.
    if (res.headersSent) return res.destroy()
    res.sendStatus([400, 413, 415].includes(error.status) ? error.status : 502)
  })
  app.use((req, res, next) => /^\/(?:api|bff|health|ready)(?:\/|$)/i.test(req.path) ? api(req, res, next) : next())
  return { app, close }
}
