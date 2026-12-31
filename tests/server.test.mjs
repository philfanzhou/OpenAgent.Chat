import { generateKeyPairSync, sign, createHash, createHmac } from 'node:crypto'
import { createServer } from 'node:http'
import { createServer as createHttpsServer } from 'node:https'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { once } from 'node:events'
import { afterEach, describe, expect, it } from 'vitest'
import express from 'express'
import { execFileSync, spawn } from 'node:child_process'
import { createInterface } from 'node:readline'

const origin = 'https://chat.example'
const headers = { origin, 'x-openagent-request': '1' }
const post = { method: 'POST', headers }
const cleanup = []
afterEach(async () => {
  while (cleanup.length) await cleanup.pop()()
})

function selfSignedCertificate() {
  const directory = mkdtempSync(join(tmpdir(), 'chat-tls-'))
  try {
    const key = join(directory, 'key.pem')
    const cert = execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes',
      '-keyout', key, '-subj', '/CN=localhost', '-addext', 'subjectAltName=IP:127.0.0.1', '-days', '1'], { stdio: ['ignore', 'pipe', 'pipe'] })
    return { key: readFileSync(key), cert }
  } finally {
    rmSync(directory, { recursive: true })
  }
}

async function listen(app, tls) {
  const server = (tls ? createHttpsServer(tls, app) : createServer(app)).listen(0, '127.0.0.1')
  await once(server, 'listening')
  cleanup.push(() => { server.close(); server.closeAllConnections() })
  return (tls ? 'https' : 'http') + '://127.0.0.1:' + server.address().port
}

const { publicKey, privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 })
function jwt(claims, typ) {
  const encode = value => Buffer.from(JSON.stringify(value)).toString('base64url')
  const data = encode({ alg: 'RS256', kid: 'test', typ }) + '.' + encode(claims)
  return data + '.' + sign('sha256', Buffer.from(data), privateKey).toString('base64url')
}

async function startHost(env, dev = false, localDirectory) {
  const host = join(process.cwd(), 'tests/Host/bin/Debug/net10.0/Host.dll')
  const child = spawn('dotnet', localDirectory ? [host, '--local'] : [host], {
    cwd: localDirectory,
    env: { PATH: process.env.PATH, HOME: process.env.HOME, DOTNET_ROOT: process.env.DOTNET_ROOT,
      ASPNETCORE_ENVIRONMENT: dev ? 'Development' : 'Production', ...env },
  })
  // Wait for stderr to drain before checking startup errors or starting the next host.
  const closed = new Promise(resolve => child.once('close', resolve))
  cleanup.push(async () => {
    if (child.exitCode === null && child.signalCode === null) child.stdin.end()
    const timer = setTimeout(() => child.kill('SIGKILL'), 3000)
    await closed
    clearTimeout(timer)
  })
  const lines = createInterface({ input: child.stdout })[Symbol.asyncIterator]()
  let error = ''
  child.stderr.on('data', chunk => { error += chunk })
  async function read(prefix) {
    for (;;) {
      const { value, done } = await lines.next()
      if (done) {
        await closed
        throw new Error(error || 'Host exited')
      }
      if (value.startsWith(prefix)) return value.slice(prefix.length)
    }
  }
  const base = await read('LISTEN ')
  async function advance(seconds) {
    child.stdin.write(seconds + '\n')
    await read('ADVANCED')
  }
  return { base, advance }
}

async function setup(prefix = '', mode = 'JwtBearer', options = {}, behavior = {}) {
  const provider = express()
  const router = express()
  const issuer = await listen(provider, behavior.tls)
  const upstream = await listen(router, behavior.tls)
  const { base, advance } = await startHost({
    ...options,
    OPENAGENT_CHAT_AUTH_MODE: mode, OPENAGENT_CHAT_PUBLIC_ORIGIN: origin, OPENAGENT_CHAT_ROUTER_URL: upstream + prefix,
    ...(mode === 'JwtBearer' && { OPENAGENT_CHAT_OIDC_ISSUER: issuer, OPENAGENT_CHAT_OIDC_CLIENT_ID: 'chat', OPENAGENT_CHAT_OIDC_CLIENT_SECRET: 'server-secret' }),
  })
  const call = (path, init = {}) => fetch(base + path, { headers, redirect: 'manual', ...init })
  const grants = []
  const revoked = []
  let params
  provider.get('/.well-known/openid-configuration', (req, res) => res.json({
    issuer, authorization_endpoint: issuer + '/authorize', jwks_uri: issuer + '/keys',
    token_endpoint: issuer + '/token', end_session_endpoint: issuer + '/logout', revocation_endpoint: issuer + '/revoke',
  }))
  provider.get('/keys', (req, res) => res.json({ keys: [{ ...publicKey.export({ format: 'jwk' }), kid: 'test' }] }))
  provider.use(express.urlencoded({ extended: false }))
  provider.post('/revoke', (req, res) => {
    revoked.push(req.body.token)
    res.sendStatus(200)
  })
  provider.post('/token', (req, res) => {
    const body = req.body
    grants.push(body)
    if (req.headers.authorization !== 'Basic ' + Buffer.from('chat:server-secret').toString('base64')) return res.sendStatus(401)
    if (body.grant_type === 'refresh_token') {
      if (behavior.refresh) return behavior.refresh(req, res, issuer)
      if (body.refresh_token !== 'refresh-alice') return res.status(400).json({ error: 'invalid_grant' })
      return res.json({ token_type: 'Bearer', access_token: 'renewed', expires_in: 3600, refresh_token: 'rotated' })
    }
    if (createHash('sha256').update(body.code_verifier).digest('base64url') !== params.get('code_challenge')) {
      return res.sendStatus(400)
    }
    const now = Math.floor(Date.now() / 1000)
    const id = jwt({
      iss: issuer, sub: body.code, aud: 'chat', iat: now, exp: now + 300,
      nonce: body.code === 'wrong-nonce' ? 'bad' : params.get('nonce'),
    })
    res.json({
      token_type: 'Bearer', access_token: behavior.access?.(issuer, body.code) ?? 'access-' + body.code, refresh_token: 'refresh-' + body.code,
      expires_in: 120, ...behavior.initial, id_token: body.code === 'bad-signature' ? id.slice(0, -5) + 'xxxxx' : id,
    })
  })

  async function begin(marker = '', silent = false) {
    const response = await call(silent ? '/auth/login?silent=1' : '/auth/login', marker ? { ...post, headers: { ...headers, cookie: marker } } : post)
    expect(response.status).toBe(200)
    const url = new URL((await response.json()).url)
    params = url.searchParams
    expect(url.href).not.toContain('server-secret')
    expect(params.get('code_challenge_method')).toBe('S256')
    expect(params.get('redirect_uri')).toBe(origin + '/auth/callback')
    const cookie = response.headers.get('set-cookie').split(';')[0] + (marker ? '; ' + marker : '')
    const originalState = params.get('state')
    return (code, state = originalState) => call('/auth/callback?code=' + code + '&state=' + state, { headers: { cookie } })
  }
  async function login(code = 'alice') {
    const callback = await begin()
    const response = await callback(code)
    expect(response.headers.get('location')).toBe('/#/workspace')
    const value = response.headers.getSetCookie().find(item => item.startsWith('__Host-openagent='))
    for (const flag of ['path=/', 'expires=', 'httponly', 'secure', 'samesite=lax']) expect(value.toLowerCase()).toContain(flag)
    expect(value).not.toContain('access-')
    const cookie = value.split(';')[0]
    const status = await call('/auth/session', { headers: { ...headers, cookie } })
    expect(status.headers.get('cache-control')).toBe('no-store')
    const result = await status.json()
    expect(result).toEqual({ authenticated: true, mode: 'JwtBearer', csrf: expect.any(String) })
    return { ...headers, cookie, 'x-csrf-token': result.csrf }
  }
  return { router, call, begin, login, grants, revoked, advance }
}

// Each integration test starts a real .NET process, including on cold CI runners.
describe('inline', { timeout: 15_000 }, () => {
  async function environment() {
    const directory = mkdtempSync(join(tmpdir(), 'chat-grants-'))
    cleanup.push(() => rmSync(directory, { recursive: true, force: true }))
    const tls = selfSignedCertificate()
    const ca = join(directory, 'ca.pem')
    writeFileSync(ca, tls.cert)
    const idp = express()
    const router = express()
    const issuer = await listen(idp, tls)
    return { idp, router, issuer, ca, env: {
      OPENAGENT_CHAT_PUBLIC_ORIGIN: origin, OPENAGENT_CHAT_ROUTER_URL: await listen(router),
      OPENAGENT_CHAT_AUTH_MODE: 'JwtBearer', OPENAGENT_CHAT_LOGIN_MODE: 'Inline',
      OPENAGENT_CHAT_OIDC_ISSUER: issuer, OPENAGENT_CHAT_OIDC_REQUIRED_ROLE: 'staff',
      OPENAGENT_CHAT_OIDC_CLIENT_ID: 'chat', OPENAGENT_CHAT_OIDC_CLIENT_SECRET: 'test',
      OPENAGENT_CHAT_GRANT_DIRECTORY: directory, OPENAGENT_CHAT_GRANT_KEY: Buffer.alloc(32, 5).toString('base64'),
      OPENAGENT_CHAT_OIDC_AUTO_LOGIN: 'true',
    } }
  }

  it('isolates inline from redirect, Basic and untrusted TLS', async () => {
    const { env } = await environment()
    for (const invalid of [{ OPENAGENT_CHAT_AUTH_MODE: 'Basic' }, { OPENAGENT_CHAT_GRANT_KEY: '' },
      { OPENAGENT_CHAT_OIDC_CLIENT_SECRET: '' }, { OPENAGENT_CHAT_SSO_ENABLED: 'true' }, { OPENAGENT_ALLOW_INSECURE_TLS: 'true' }])
      await expect(startHost({ ...env, ...invalid })).rejects.toThrow()
    const { base } = await startHost(env)
    const session = await fetch(base + '/auth/session', { headers })
    expect(await session.json()).toMatchObject({ loginMode: 'Inline', authenticated: false, autoLogin: false })
    for (const path of ['/auth/login', '/auth/login/password', '/auth/inline/continue', '/auth/callback']) {
      const res = await fetch(base + path, path.endsWith('callback') ? { headers } : post)
      expect([401, 403]).toContain(res.status)
      expect(res.headers.has('location')).toBe(false)
    }
    expect((await fetch(base + '/auth/inline/start', { method: 'POST' })).status).toBe(403)
    expect((await fetch(base + '/auth/inline/start', post)).status).toBe(502)
  })

  // SSL_CERT_FILE configures the Linux process trust store without changing the host.
  it.runIf(process.platform === 'linux')('requires a signed role and closes both denied and logged out grants', async () => {
    const { env, idp, router, issuer, ca } = await environment()
    const sub = '28d94193-0c3a-42d9-b53d-80809f00f591'
    const sid = '0d898f82-28b8-4ec3-aacf-3539d7def0f2'
    const root = '/internal/embedded/v1/'
    const closed = []
    let nonce, role = 'other', issued = 0
    idp.use(express.json())
    idp.get('/.well-known/jwks.json', (_, res) => res.json({ keys: [{ ...publicKey.export({ format: 'jwk' }), kid: 'test' }] }))
    idp.post(root + 'start', ({ body }, res) => {
      nonce = body.nonce
      res.json({ transaction: 'tx' + ++issued, step: 'step', actions: [body.action === 'handoff' ? 'accept_handoff' : 'password'] })
    })
    idp.post(root + 'continue', ({ body }, res) => res.json({ status: 'authorized', transaction: body.transaction, interaction_code: 'code' }))
    idp.post(root + 'exchange', (_, res) => {
      const iat = Math.floor(Date.now() / 1000)
      const common = { iat, exp: iat + 300, iss: issuer, aud: 'chat', sub, sid }
      res.json({ id_token: jwt({ ...common, nonce }, 'JWT'), token_type: 'Bearer', refresh_token: 'private',
        access_token: jwt({ ...common, client_id: 'chat', role }, 'at+jwt') })
    })
    idp.post(root + 'close', ({ body }, res) => { closed.push(body.transaction); res.sendStatus(204) })
    router.get('/api/v1/agent/me', (_, res) => res.json({ isAuthenticated: true, userId: sub, tenantId: 'tenant' }))
    const key = Buffer.alloc(32, 17)
    let active = true, subject = sub
    idp.post('/bridge', (req, res) => {
      const body = req.body
      const proof = createHmac('sha256', key).update(JSON.stringify(body)).digest('base64')
      if (!active || req.get('x-sso-proof') !== proof || body.target !== 'chat' || req.get('cookie') ||
        body.browser !== createHash('sha256').update('a'.repeat(43)).digest('base64url') ||
        body.site !== createHash('sha256').update('b'.repeat(43)).digest('base64url')) return res.sendStatus(401)
      res.json({ subject, ticket: body.reference ? 'c'.repeat(43) : null })
    })
    const { base } = await startHost({ ...env, SSL_CERT_FILE: ca, OPENAGENT_CHAT_SSO_ENABLED: 'true',
      OPENAGENT_CHAT_SSO_SITE_COOKIE: '__Host-generation', OPENAGENT_CHAT_SSO_SOURCES__0__COOKIE: '__Host-source',
      OPENAGENT_CHAT_SSO_SOURCES__0__ENDPOINT: issuer + '/bridge', OPENAGENT_CHAT_SSO_SOURCES__0__KEY: key.toString('base64'),
    })
    async function login() {
      const start = await fetch(base + '/auth/inline/start', post)
      const { proof } = await start.json()
      return fetch(base + '/auth/inline/continue', { method: 'POST', headers: { ...headers,
        cookie: start.headers.get('set-cookie').split(';')[0], 'x-openagent-attempt': proof,
        'content-type': 'application/json' }, body: JSON.stringify({ action: 'password', username: 'a', password: 'p' }) })
    }
    expect((await login()).status).toBe(403)
    expect(closed).toEqual(['tx1'])
    role = 'staff'
    const res = await login()
    const session = await res.json()
    expect(session.authenticated).toBe(true)
    expect(JSON.stringify(session)).not.toContain('private')
    const logout = await fetch(base + '/auth/logout', { method: 'POST', headers: { ...headers,
      cookie: res.headers.get('set-cookie').split(';')[0], 'x-csrf-token': session.csrf } })
    expect(await logout.json()).toEqual({ url: null })
    expect(closed).toEqual(['tx1', 'tx2'])

    const cookies = '__Host-source=' + 'a'.repeat(43) + '; __Host-generation=' + 'b'.repeat(43)
    const begin = (cookie = cookies, site = 'same-origin') => fetch(base + '/auth/inline/start', {
      method: 'POST', headers: { ...headers, cookie, 'sec-fetch-site': site, 'x-openagent-handoff': '1' },
    })
    expect((await (await begin('', 'same-origin')).json()).authenticated).toBe(false)
    expect((await (await begin(cookies, 'cross-site')).json()).authenticated).toBe(false)
    subject = sid
    expect((await (await begin()).json()).authenticated).toBe(false)
    subject = sub
    role = 'other'
    expect((await (await begin()).json()).authenticated).toBe(false)
    role = 'staff'
    const linked = await begin()
    const linkedSession = await linked.json()
    expect(linkedSession).toMatchObject({ authenticated: true, linked: true })
    const cookie = cookies + '; ' + linked.headers.get('set-cookie').split(';')[0]
    const read = async () => (await fetch(base + '/auth/session', { headers: { ...headers, cookie } })).json()
    expect((await read()).authenticated).toBe(true)
    active = false
    expect((await read()).authenticated).toBe(false)
    active = true
    expect((await read()).authenticated).toBe(false)
    const again = await begin()
    const out = await fetch(base + '/auth/logout', { method: 'POST', headers: { ...headers,
      cookie: cookies + '; ' + again.headers.get('set-cookie').split(';')[0],
      'x-csrf-token': (await again.json()).csrf } })
    const marker = out.headers.getSetCookie().find(c => c.startsWith('__Host-openagent-reauth=')).split(';')[0]
    expect((await (await begin(cookies + '; ' + marker)).json()).authenticated).toBe(false)
  })
})

describe('server', { timeout: 15_000 }, () => {
  const restricted = { OPENAGENT_CHAT_OIDC_REQUIRED_ROLE: 'staff' }
  function token(iss, sub, role, extra = {}, type = 'at+jwt') {
    return jwt({ iss, sub, role, aud: 'chat', exp: Math.floor(Date.now() / 1000) + 300, ...extra }, type)
  }

  it('admits a single role and keeps retired workspace endpoints inaccessible', async () => {
    const { begin, call } = await setup('', 'JwtBearer', { ...restricted, OPENAGENT_CHAT_OIDC_AUTO_LOGIN: 'true' }, {
      access: (iss, sub) => token(iss, sub, 'staff'),
    })
    const marker = '__Host-browser-context=active-example'
    const callback = await begin(marker, true)
    const response = await callback('alice')
    expect(response.headers.get('location')).toBe('/#/workspace')
    const cookie = response.headers.getSetCookie().find(c => c.startsWith('__Host-openagent=')).split(';')[0] + '; ' + marker
    const auth = { ...headers, cookie }
    const session = await (await call('/auth/session', { headers: auth })).json()
    expect(session.authenticated).toBe(true)
    expect(session).not.toHaveProperty('contextProviders')
    const withCsrf = { ...auth, 'x-csrf-token': session.csrf }
    expect((await call('/api/v1/contexts/0', { headers: withCsrf })).status).toBe(404)
    expect((await call('/api/v1/contexts/0/example/chat', { method: 'POST', headers: withCsrf })).status).toBe(404)
    const logout = await call('/auth/logout', { method: 'POST', headers: withCsrf })
    expect(new URL((await logout.json()).url).pathname).toBe('/logout')
  })

  it('requires a validated access-token role on interactive and silent login', async () => {
    const { begin, call } = await setup('', 'JwtBearer', { ...restricted, OPENAGENT_CHAT_OIDC_AUTO_LOGIN: 'true' }, {
      access: (issuer, sub) => token(issuer, sub, sub === 'guest' ? ['other'] : undefined),
    })
    for (const silent of [false, true]) {
      const callback = await begin('__Host-browser-context=active-example', silent)
      const denied = await callback(silent ? 'guest' : 'missing')
      expect(denied.headers.get('location')).toBe('/?loginError=denied#/login')
      const cookies = denied.headers.getSetCookie()
      expect(cookies.some(c => /^__Host-openagent=[^;]/.test(c))).toBe(false)
      const marker = cookies.find(c => c.startsWith('__Host-openagent-reauth=')).split(';')[0]
      const retry = await call('/auth/login', { ...post, headers: { ...headers, cookie: marker } })
      expect(new URL((await retry.json()).url).searchParams.get('prompt')).toBe('login')
    }
  })

  it('rejects untrusted, mismatched or opaque access tokens in restricted mode', async () => {
    const { begin } = await setup('', 'JwtBearer', restricted, {
      access: (iss, sub) => ({
        audience: token(iss, sub, 'staff', { aud: 'different' }),
        issuer: token('https://other.example', sub, 'staff'),
        subject: token(iss, 'other', 'staff'),
        unsigned: token(iss, sub, 'staff').slice(0, -10) + 'aaaaaaaaaa',
        wrongType: token(iss, sub, 'staff', {}, 'JWT'),
        opaque: 'opaque',
      })[sub],
    })
    for (const code of ['audience', 'issuer', 'subject', 'unsigned', 'wrongType', 'opaque']) {
      const response = await (await begin())(code)
      expect(response.headers.get('location')).toBe('/?loginError=1#/login')
    }
  })

  it('checks role membership again on refresh without an ID token and clears revoked sessions', async () => {
    const { login, call, advance, router } = await setup('', 'JwtBearer', restricted, {
      access: (iss, sub) => token(iss, sub, ['staff', 'member']),
      refresh: (_req, res, iss) => res.json({ token_type: 'Bearer', access_token: token(iss, 'alice', 'member'), expires_in: 120 }),
    })
    router.get('/api/v1/agent/me', (_req, res) => res.sendStatus(200))
    const auth = await login()
    expect((await call('/api/v1/agent/me', { headers: auth })).status).toBe(200)
    await advance(105)
    expect((await call('/api/v1/agent/me', { headers: auth })).status).toBe(401)
    expect((await (await call('/auth/session', { headers: auth })).json()).authenticated).toBe(false)
  })

  it('loads the project .env in local mode after process values and .env.local', async () => {
    const root = mkdtempSync(join(tmpdir(), 'chat-env-'))
    cleanup.push(() => rmSync(root, { recursive: true, force: true }))
    mkdirSync(join(root, 'server'))
    writeFileSync(join(root, '.env'), [
      'OPENAGENT_CHAT_PUBLIC_ORIGIN=' + origin, 'OPENAGENT_CHAT_ROUTER_URL=http://127.0.0.1:5001',
      'OPENAGENT_CHAT_AUTH_MODE=invalid', 'OPENAGENT_CHAT_LOGIN_FLOW_CAPACITY=0',
    ].join('\n'))
    writeFileSync(join(root, '.env.local'), 'OPENAGENT_CHAT_AUTH_MODE=Basic\nOPENAGENT_CHAT_LOGIN_FLOW_CAPACITY=0')
    const { base } = await startHost({ OPENAGENT_CHAT_LOGIN_FLOW_CAPACITY: '10' }, false, join(root, 'server'))
    expect(await (await fetch(base + '/auth/session', { headers })).json()).toMatchObject({ mode: 'Basic' })
  })

  it('replaces only the oldest pending login at capacity and keeps established sessions', async () => {
    const { call, begin, login, advance, grants } = await setup('', 'JwtBearer', { OPENAGENT_CHAT_LOGIN_FLOW_CAPACITY: '2' })
    const auth = await login()
    const oldest = await begin()
    await advance(1)
    await begin()
    await advance(1)
    const newest = await begin()
    expect((await oldest('alice')).headers.get('location')).toContain('loginError')
    expect(grants).toHaveLength(1)
    expect((await newest('alice')).headers.get('location')).toBe('/#/workspace')
    expect((await newest('alice')).headers.get('location')).toContain('loginError')
    expect((await (await call('/auth/session', { headers: auth })).json()).authenticated).toBe(true)
  })

  it('opts in to silent OIDC, rejects stale callbacks and respects logout', async () => {
    const { call } = await setup('', 'JwtBearer', { OPENAGENT_CHAT_OIDC_AUTO_LOGIN: 'true' })
    const context = '__Host-browser-context=active-first'
    const send = cookie => call('/auth/login?silent=1', { method: 'POST', headers: { ...headers, cookie } })
    expect((await send('__Host-browser-context=pending-1')).status).toBe(403)
    expect((await send(context + '; __Host-openagent-reauth=active-first')).status).toBe(403)
    const start = await send(context + '; __Host-openagent-reauth=active-old')
    const url = new URL((await start.json()).url)
    expect(url.searchParams.get('prompt')).toBe('none')
    const cookie = start.headers.get('set-cookie').split(';')[0] + '; __Host-browser-context=active-other'
    const result = await call('/auth/callback?code=alice&state=' + url.searchParams.get('state'), { headers: { cookie } })
    expect(result.headers.get('location')).toContain('silentDone')
  })

  it.each([
    ['OPENAGENT_CHAT_AUTH_MODE', 'unknown'],
    ['OPENAGENT_CHAT_LOGIN_MODE', 'unknown'],
    ['OPENAGENT_ALLOW_INSECURE_TLS', 'invalid'],
    ['OPENAGENT_CHAT_PUBLIC_ORIGIN', 'http://chat.example'],
    ['OPENAGENT_CHAT_OIDC_ISSUER', 'http://sso.example'],
    ['OPENAGENT_CHAT_ROUTER_URL', 'https://router.example/api?token=x'],
  ])('rejects invalid %s', async (name, value) => {
    await expect(startHost({
      OPENAGENT_CHAT_AUTH_MODE: 'JwtBearer',
      OPENAGENT_CHAT_PUBLIC_ORIGIN: origin,
      OPENAGENT_CHAT_ROUTER_URL: 'http://router:5001',
      OPENAGENT_CHAT_OIDC_ISSUER: 'https://sso.example',
      OPENAGENT_CHAT_OIDC_CLIENT_ID: 'chat',
      [name]: value,
    })).rejects.toThrow(`Invalid ${name}`)
  })

  it('rejects self-signed discovery by default and when verification is explicitly enabled', async () => {
    const tls = selfSignedCertificate()
    for (const options of [{}, { OPENAGENT_ALLOW_INSECURE_TLS: 'false' }]) {
      const { call } = await setup('', 'JwtBearer', options, { tls })
      expect((await call('/auth/login', post)).status).toBe(502)
    }
  })

  it('allows self-signed OIDC and Router connections only by opt-in and still validates ID tokens', async () => {
    const { router, begin, login, call, revoked, advance } = await setup('', 'JwtBearer',
      { OPENAGENT_ALLOW_INSECURE_TLS: 'true' }, { tls: selfSignedCertificate() })
    expect((await (await begin())('bad-signature')).headers.get('location')).toContain('loginError')
    const auth = await login()
    router.get('/api/v1/agent/me', (req, res) => res.sendStatus(req.headers.authorization === 'Bearer renewed' ? 200 : 401))
    await advance(105)
    expect((await call('/api/v1/agent/me', { headers: auth })).status).toBe(200)
    const logout = await call('/auth/logout', { method: 'POST', headers: auth })
    expect(new URL((await logout.json()).url).searchParams.get('post_logout_redirect_uri')).toBe(origin + '/')
    expect(revoked).toEqual(['rotated'])
  })

  it('routes authenticated requests through the configured gateway prefix', async () => {
    const { router, login, call } = await setup('/gateway/')
    router.get('/gateway/ready', (req, res) => res.sendStatus(req.headers.authorization?.startsWith('Bearer ') ? 200 : 401))
    const headers = await login()
    expect((await call('/ready', { headers })).status).toBe(200)
  })

  it('binds a one-use callback to state, nonce, PKCE and the issuer signing key', async () => {
    const { call, begin, grants } = await setup()
    const callback = await begin()
    expect((await call('/auth/callback?code=alice')).headers.get('location')).toContain('loginError')
    expect((await callback('alice', 'wrong')).headers.get('location')).toContain('loginError')
    expect((await callback('alice')).headers.get('location')).toContain('loginError')
    expect(grants).toHaveLength(0)
    for (const code of ['bad-signature', 'wrong-nonce']) {
      const failed = await (await begin())(code)
      expect(failed.headers.get('location')).toContain('loginError')
      expect(failed.headers.get('set-cookie')).not.toContain('__Host-openagent=')
    }
    expect(grants).toHaveLength(2)
  })

  it('enforces CSRF checks before login, proxy and logout, and isolates users', async () => {
    const { router, login, call } = await setup()
    expect((await call('/auth/login', { method: 'POST', headers: { origin } })).status).toBe(403)
    expect((await call('/auth/login', { method: 'POST', headers: { ...headers, origin: 'https://evil.example' } })).status).toBe(403)
    expect((await call('/api/v1/agent/me')).status).toBe(401)
    const alice = await login()
    const bob = await login('bob')
    router.get('/api/v1/agent/me', (req, res) => {
      res.set('Set-Cookie', 'untrusted=1')
      res.json({ name: req.headers.authorization === 'Bearer access-alice' ? 'alice' : 'bob',
        tenant: req.headers['x-tenant-id'], cookie: req.headers.cookie, csrf: req.headers['x-csrf-token'] })
    })
    for (const path of ['/auth/logout', '/api/v1/agent/chat/stream']) {
      expect((await call(path, { method: 'POST', headers: { ...alice, origin: 'https://other.example' } })).status).toBe(403)
      expect((await call(path, { method: 'POST', headers: { ...alice, cookie: bob.cookie } })).status).toBe(401)
    }
    const result = await call('/api/v1/agent/me', { headers: { ...alice, 'x-tenant-id': 'fake', authorization: 'Bearer fake' } })
    expect(result.headers.getSetCookie().map(x => x.split(';')[0])).toEqual([alice.cookie])
    expect(await result.json()).toEqual({ name: 'alice' })
    expect(await (await call('/api/v1/agent/me', { headers: bob })).json()).toEqual({ name: 'bob' })
    expect((await call('/auth/login/password', { method: 'POST', headers: alice })).status).toBe(404)
  })

  it('keeps the renewed session when an older request returns 401', async () => {
    const { advance, router, login, call } = await setup()
    const auth = await login()
    const started = Promise.withResolvers()
    router.post('/api/v1/agent/old', (req, res) => started.resolve(res))
    router.get('/api/v1/agent/me', (req, res) => res.sendStatus(req.headers.authorization === 'Bearer renewed' ? 200 : 401))
    const pending = call('/api/v1/agent/old', { method: 'POST', headers: auth })
    const old = await started.promise
    await advance(105)
    expect((await call('/api/v1/agent/me', { headers: auth })).status).toBe(200)
    old.sendStatus(401)
    expect((await pending).status).toBe(409)
    expect((await call('/api/v1/agent/me', { headers: auth })).status).toBe(200)
  })

  it('returns through the public Chat root after SSO logout and suppresses silent login', async () => {
    const { call, begin, revoked } = await setup('', 'JwtBearer', { OPENAGENT_CHAT_OIDC_AUTO_LOGIN: 'true' })
    const reply = await (await begin())('alice')
    const cookie = reply.headers.getSetCookie().find(x => x.startsWith('__Host-openagent=')).split(';')[0]
    const session = await (await call('/auth/session', { headers: { ...headers, cookie } })).json()
    const response = await call('/auth/logout', { method: 'POST', headers: { ...headers, cookie, 'x-csrf-token': session.csrf } })
    expect(response.headers.has('location')).toBe(false)
    const endpoint = new URL((await response.json()).url)
    expect(endpoint.pathname).toBe('/logout')
    expect(endpoint.searchParams.get('client_id')).toBe('chat')
    expect(endpoint.searchParams.get('post_logout_redirect_uri')).toBe(origin + '/')
    expect(revoked).toEqual(['refresh-alice'])
    const marker = response.headers.getSetCookie().find(x => x.startsWith('__Host-openagent-reauth=')).split(';')[0]
    const signedOut = { ...headers, cookie: marker }
    expect(await (await call('/auth/session', { headers: signedOut })).json()).toMatchObject({ authenticated: false, autoLogin: false })
    expect((await call('/auth/login?silent=1', { method: 'POST', headers: signedOut })).status).toBe(403)
  })

  it('supports a provider requiring a validated hint without a client_id query parameter', async () => {
    const { login, call } = await setup('', 'JwtBearer', { OPENAGENT_CHAT_OIDC_LOGOUT_HINT: 'true' })
    const response = await call('/auth/logout', { method: 'POST', headers: await login() })
    const params = new URL((await response.json()).url).searchParams
    expect(params.get('id_token_hint').split('.')).toHaveLength(3)
    expect(params.has('client_id')).toBe(false)
    expect(params.get('post_logout_redirect_uri')).toBe(origin + '/')
  })

  it('rejects missing response issuer in strict mode', async () => {
    const { begin, grants } = await setup('', 'JwtBearer', { OPENAGENT_CHAT_OIDC_REQUIRE_RESPONSE_ISSUER: 'true' })
    expect((await (await begin())('alice')).headers.get('location')).toContain('loginError')
    expect(grants).toHaveLength(0)
  })

  it('serializes concurrent renewals, revokes the rotated refresh token and invalidates logout immediately', async () => {
    const { advance, router, login, call, grants, revoked } = await setup()
    const auth = await login()
    router.get('/api/v1/agent/me', (req, res) => res.sendStatus(req.headers.authorization === 'Bearer renewed' ? 200 : 401))
    await advance(105)
    const results = await Promise.all(Array.from({ length: 20 }, () => call('/api/v1/agent/me', { headers: auth })))
    expect(results.map(r => r.status)).toEqual(Array(20).fill(200))
    expect(grants.map(item => item.grant_type)).toEqual(['authorization_code', 'refresh_token'])
    const response = await call('/auth/logout', { method: 'POST', headers: auth })
    expect(response.headers.get('set-cookie')).toMatch(/expires=Thu, 01 Jan 1970/i)
    const { url } = await response.json()
    expect(new URL(url).pathname).toBe('/logout')
    expect(url).not.toContain('id_token')
    expect(revoked).toEqual(['rotated'])
    const cookie = response.headers.getSetCookie().find(item => item.startsWith('__Host-openagent-reauth=')).split(';')[0]
    const next = await call('/auth/login', { method: 'POST', headers: { ...headers, cookie } })
    expect(new URL((await next.json()).url).searchParams.get('prompt')).toBe('login')
    expect((await call('/api/v1/agent/me', { headers: auth })).status).toBe(401)
  })

  it('fails closed on refresh rejection and expires idle sessions without touching Router', async () => {
    const { advance, login, call, grants } = await setup()
    const rejected = await login('bob')
    const expired = await login()
    await advance(125)
    expect((await call('/api/v1/agent/me', { headers: rejected })).status).toBe(401)
    expect((await call('/api/v1/agent/me', { headers: rejected })).status).toBe(401)
    await advance(9 * 3600)
    expect((await call('/ready', { headers: expired })).status).toBe(401)
    expect(grants).toHaveLength(3)
  })

  it('keeps active OIDC sessions beyond eight hours, including stable refresh credentials', async () => {
    const { login, call, advance, router, grants } = await setup('', 'JwtBearer', {}, {
      refresh: (_, res) => res.json({ token_type: 'Bearer', access_token: 'next', expires_in: 3600, refresh_expires_in: 18000 }),
    })
    router.get('/api/v1/agent/me', (req, res) => res.sendStatus(req.headers.authorization === 'Bearer next' ? 200 : 401))
    const auth = await login()
    for (let i = 0; i < 3; i++) {
      await advance(4 * 3600)
      const r = await call('/api/v1/agent/me', { headers: auth })
      expect(r.status).toBe(200)
      expect(r.headers.get('set-cookie')).toContain(auth.cookie)
    }
    expect(grants.slice(1).map(g => g.refresh_token)).toEqual(Array(3).fill('refresh-alice'))
    await advance(18001)
    expect((await call('/api/v1/agent/me', { headers: auth })).status).toBe(401)
    expect(grants).toHaveLength(4)
  })

  it('does not renew from background requests or invent a grant', async () => {
    const { login, call, advance, grants } = await setup('', 'JwtBearer', {}, { initial: { refresh_token: undefined } })
    const auth = await login()
    await advance(125)
    expect((await (await call('/auth/session', { headers: auth })).json()).authenticated).toBe(false)
    expect((await call('/api/v1/agent/me', { headers: auth })).status).toBe(401)
    expect(grants).toHaveLength(1)
  })

  it('backs off explicit temporary errors and shares the next attempt', async () => {
    let attempts = 0
    const { login, call, advance, grants, router } = await setup('', 'JwtBearer', {}, {
      refresh: (_, res) => ++attempts === 1 ? res.status(503).json({ error: 'temporarily_unavailable' })
        : res.json({ token_type: 'Bearer', access_token: 'next', expires_in: 120 }),
    })
    router.get('/api/v1/agent/me', (_, res) => res.sendStatus(200))
    const auth = await login()
    await advance(125)
    const get = () => call('/api/v1/agent/me', { headers: auth })
    expect((await call('/api/v1/agent/me', { headers: { ...auth, 'X-OpenAgent-Background': '1' } })).status).toBe(503)
    expect(grants).toHaveLength(1)
    expect((await Promise.all([get(), get()])).map(r => r.status)).toEqual([503, 503])
    expect(attempts).toBe(1)
    await advance(6)
    expect((await get()).status).toBe(200)
    expect(attempts).toBe(2)
  })

  it.each(['identity', 'unknown'])('fences an unsafe refresh result (%s)', async failure => {
    const { login, call, advance, grants } = await setup('', 'JwtBearer', {}, {
      refresh: (_, res, iss) => {
        if (failure === 'unknown') return res.destroy()
        const iat = Math.floor(Date.now() / 1000)
        res.json({ token_type: 'Bearer', access_token: 'next', id_token: jwt({ iss, aud: 'chat', sub: 'bob', iat, exp: iat + 300 }) })
      },
    })
    const auth = await login()
    await advance(125)
    for (let i = 0; i < 2; i++) expect((await call('/api/v1/agent/me', { headers: auth })).status).toBe(401)
    expect(grants).toHaveLength(2)
  })

  it('closes admission during rotation and revokes the final credential on logout', async () => {
    const pending = Promise.withResolvers()
    const { login, call, advance, revoked } = await setup('', 'JwtBearer', {}, {
      refresh: (_, res) => pending.resolve(res),
    })
    const auth = await login()
    await advance(105)
    const request = call('/api/v1/agent/me', { headers: auth })
    const exchange = await pending.promise
    const logout = call('/auth/logout', { method: 'POST', headers: auth })
    await new Promise(resolve => setTimeout(resolve, 100))
    exchange.json({ token_type: 'Bearer', access_token: 'next', refresh_token: 'rotated', expires_in: 120 })
    expect((await request).status).toBe(401)
    expect((await logout).status).toBe(200)
    expect(revoked).toHaveLength(1)
    expect(revoked[0]).toBe('rotated')
    expect((await (await call('/auth/session', { headers: auth })).json()).authenticated).toBe(false)
  })

  it('preserves 403 and Retry-After, invalidates on 401 and never replays writes', async () => {
    const { router, login, call } = await setup()
    const auth = await login()
    let count = 0
    router.post('/api/v1/admin/agents', (req, res) => {
      res.set('Retry-After', '2').status(++count === 1 ? 403 : 401).json({ title: 'Denied' })
    })
    const submit = () => call('/api/v1/admin/agents', { method: 'POST', headers: auth })
    const denied = await submit()
    expect(denied.status).toBe(403)
    expect(denied.headers.get('retry-after')).toBe('2')
    expect(await denied.json()).toEqual({ title: 'Denied' })
    expect((await submit()).status).toBe(401)
    expect((await submit()).status).toBe(401)
    expect(count).toBe(2)
    expect((await (await call('/auth/session', { headers: auth })).json()).authenticated).toBe(false)
  })

  it('delivers the first SSE frame before EOF and propagates browser cancellation', async () => {
    const { router, login, call } = await setup()
    const auth = await login()
    const closed = Promise.withResolvers()
    router.post('/api/v1/agent/chat/stream', express.json(), (req, res) => {
      res.on('close', closed.resolve)
      res.set('X-OpenAgent-Selected-Agent-Id', 'support').type('text/event-stream')
      res.write('data: ' + req.headers['x-conversation-id'] + '-' + req.body.message + '\n\n')
    })
    const controller = new AbortController()
    const stream = await call('/api/v1/agent/chat/stream', {
      method: 'POST', signal: controller.signal, body: JSON.stringify({ message: 'hello' }),
      headers: { ...auth, 'content-type': 'application/json', 'x-conversation-id': 'c1' },
    })
    expect(stream.headers.get('x-openagent-selected-agent-id')).toBe('support')
    expect(stream.headers.get('x-accel-buffering')).toBe('no')
    const chunk = await stream.body.getReader().read()
    expect(new TextDecoder().decode(chunk.value)).toBe('data: c1-hello\n\n')
    controller.abort()
    await closed.promise
  })

  it('forwards multipart bodies, encoded IDs, query strings, byte ranges and download metadata', async () => {
    const { router, login, call } = await setup()
    const auth = await login()
    router.post('/api/v1/agent/files', express.raw({ type: '*/*' }), (req, res) => {
      const boundary = req.headers['content-type'].split('boundary=')[1]
      res.json({ multipart: req.body.includes(boundary) && req.body.includes('data.bin') && req.body.includes(Buffer.from([0, 255])) })
    })
    const form = new FormData()
    form.set('file', new Blob([new Uint8Array([0, 255])]), 'data.bin')
    const upload = await call('/api/v1/agent/files', { method: 'POST', headers: auth, body: form })
    expect(await upload.json()).toEqual({ multipart: true })
    const path = '/api/v1/agent/files/a%2Fb/download?conversationId=x%2Fy'
    router.get(/.*/, (req, res) => {
      if (req.originalUrl !== path || req.headers.range !== 'bytes=0-1') return res.sendStatus(400)
      res.status(206).attachment('data.bin').set('Content-Range', 'bytes 0-1/3').send(Buffer.from([0, 255]))
    })
    const download = await call(path, { headers: { ...auth, range: 'bytes=0-1' } })
    expect(download.status).toBe(206)
    expect(download.headers.get('content-disposition')).toContain('data.bin')
    expect(download.headers.get('content-range')).toBe('bytes 0-1/3')
    expect([...new Uint8Array(await download.arrayBuffer())]).toEqual([0, 255])
  })

  it('downloads a public share from the same origin without a server session', async () => {
    const { router, call } = await setup()
    // Engine FileShareTokens.NewToken() uses Guid.ToString("N").
    const link = '/api/v1/share/6db30b95914d40a5bdab8c4b184a214c'
    let available = true
    const forwarded = []
    router.use((req, res, next) => {
      forwarded.push(req.originalUrl)
      next()
    })
    router.get(link, (req, res) => {
      expect(req.headers.authorization).toBeUndefined()
      expect(req.headers.cookie).toBeUndefined()
      expect(req.headers['x-conversation-id']).toBeUndefined()
      if (!available) return res.sendStatus(404)
      res.attachment('shared.txt').send('public fixture')
    })
    const open = await call(link + '?extra=ignored', { headers: {
      authorization: 'Bearer test', cookie: 'session=test', 'x-conversation-id': 'private',
    } })
    expect(open.status).toBe(200)
    expect(open.headers.get('content-disposition')).toContain('shared.txt')
    expect(open.headers.get('cache-control')).toBe('no-store')
    expect(await open.text()).toBe('public fixture')
    available = false
    const revoked = await call(link, { headers: {} })
    expect(revoked.status).toBe(404)
    expect(revoked.headers.get('cache-control')).toBe('no-store')
    expect((await call(link, { method: 'POST' })).status).toBe(405)
    for (const invalid of [link.slice(0, -1), link + '/extra', link.slice(0, -1) + 'z',
      '/api/v1/share/6db30b95-914d-40a5-bdab-8c4b184a214c']) {
      expect((await call(invalid)).status).toBe(404)
    }
    expect(forwarded).toEqual([link, link])
  })
  it('supports Basic without OIDC settings and keeps credentials on the server', async () => {
    const { advance, router, call } = await setup('', 'Basic')
    const expected = 'Basic ' + Buffer.from('dev:dev').toString('base64')
    router.get('/api/v1/agent/me', (req, res) => req.headers.authorization === expected
      ? res.json({ isAuthenticated: true, userId: 'dev', tenantId: 'local', roles: [], groups: [], audience: [], canManageSettings: true, canManageAgentRoles: true, initialAdministrator: 'dev', claims: { private: 'hidden' } }) : res.set('Retry-After', '30').sendStatus(401))
    router.get('/ready', (req, res) => res.sendStatus(req.headers.authorization === expected ? 200 : 401))
    expect((await (await call('/auth/session')).json()).mode).toBe('Basic')
    const denied = await call('/auth/login/password', {
      method: 'POST', body: JSON.stringify({ username: 'dev', password: 'wrong' }), headers: { ...headers, 'content-type': 'application/json' },
    })
    expect(denied.status).toBe(401)
    expect(denied.headers.get('retry-after')).toBe('30')
    expect(denied.headers.has('set-cookie')).toBe(false)
    const response = await call('/auth/login/password', {
      method: 'POST', body: JSON.stringify({ username: 'dev', password: 'dev' }), headers: { ...headers, 'content-type': 'application/json' },
    })
    const result = await response.json()
    expect(result).toEqual({ mode: 'Basic', authenticated: true, csrf: expect.any(String),
      user: { userId: 'dev', tenantId: 'local', isAuthenticated: true, roles: [], groups: [], audience: [],
        canManageSettings: true, canManageAgentRoles: true, initialAdministrator: 'dev', username: null, email: null } })
    const cookie = response.headers.get('set-cookie').split(';')[0]
    const auth = { ...headers, cookie, 'x-csrf-token': result.csrf }
    for (let i = 0; i < 3; i++) {
      await advance(4 * 3600)
      const active = await call('/api/v1/agent/me', { headers: auth })
      expect(active.status).toBe(200)
      expect(active.headers.get('set-cookie')).toContain(cookie)
    }
    await advance(5 * 3600)
    expect((await call('/ready', { headers: auth })).status).toBe(200)
    expect((await call('/api/v1/agent/me', { headers: { ...auth, 'X-OpenAgent-Background': '1' } })).headers.has('set-cookie')).toBe(false)
    await advance(4 * 3600)
    expect((await call('/api/v1/agent/me', { headers: auth })).status).toBe(401)
  })
})
