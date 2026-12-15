import { randomBytes } from 'node:crypto'
import * as oidc from 'openid-client'
import express from 'express'

const sessionCookie = '__Host-openagent'
const flowCookie = '__Host-openagent-login'
const reauthCookie = '__Host-openagent-reauth'
const cookieOptions = { secure: true, httpOnly: true, sameSite: 'lax', path: '/' }
const sessionLifetime = 8 * 60 * 60_000
const flowLifetime = 5 * 60_000
const randomId = () => randomBytes(32).toString('base64url')

function cookie(req, name) {
  return req.headers.cookie?.split(';').map(part => part.trim())
    .find(part => part.startsWith(name + '='))?.slice(name.length + 1)
}

// Independent limits keep abandoned login attempts from evicting authenticated users.
function store(name, lifetime, limit) {
  const entries = new Map()
  function get(req) {
    const id = cookie(req, name)
    const entry = entries.get(id)
    if (entry && entry.until > Date.now()) return entry
    entries.delete(id)
  }
  function remove(req) {
    entries.delete(cookie(req, name))
  }
  function issue(req, res, data) {
    remove(req)
    if (entries.size >= limit) throw new Error('Session capacity reached')
    const id = randomId()
    entries.set(id, { ...data, until: Date.now() + lifetime })
    res.cookie(name, id, { ...cookieOptions, maxAge: lifetime })
  }
  function sweep() {
    for (const [id, entry] of entries) {
      if (entry.until > Date.now()) break
      entries.delete(id)
    }
  }
  return { get, remove, issue, sweep }
}

function updateTokens(session, tokens) {
  if (tokens.token_type?.toLowerCase() !== 'bearer') throw new Error('Expected Bearer')
  const subject = tokens.claims()?.sub
  if (subject && session.subject && subject !== session.subject) throw new Error('OIDC subject changed')
  session.subject ??= subject
  session.authorization = 'Bearer ' + tokens.access_token
  session.refresh = tokens.refresh_token ?? session.refresh
  // expires_in is optional. Without it use the previous five-minute renewal
  // cadence, leaving access-token validation to Router.
  const lifetime = tokens.expires_in === undefined ? sessionLifetime : tokens.expires_in * 1000
  if (!(lifetime > 0)) throw new Error('Missing access token lifetime')
  session.expires = Date.now() + lifetime
  session.renewAt = tokens.expires_in === undefined ? Date.now() + 300_000 : session.expires - Math.min(60_000, lifetime / 5)
}

async function authorize(session) {
  if (session.refresh && Date.now() >= session.renewAt) {
    // One exchange per session, including concurrent uploads and stream reconnects.
    session.renewal ??= oidc.refreshTokenGrant(session.client, session.refresh)
      .then(tokens => updateTokens(session, tokens))
      .finally(() => { session.renewal = undefined })
    await session.renewal
  }
  if (session.expires <= Date.now()) throw new Error('Session expired')
  return session.authorization
}

export function installAuth(app, config) {
  const sessions = store(sessionCookie, sessionLifetime, 10_000)
  const flows = store(flowCookie, flowLifetime, 2_000)
  const timer = setInterval(() => { sessions.sweep(); flows.sweep() }, 60_000)
  timer.unref()
  const callback = config.origin + '/bff/callback'
  let discovery
  function client() {
    const execute = [oidc.enableNonRepudiationChecks]
    if (config.issuer.protocol === 'http:') execute.push(oidc.allowInsecureRequests)
    discovery ??= oidc.discovery(config.issuer, config.clientId, config.secret,
      config.secret ? oidc.ClientSecretBasic(config.secret) : oidc.None(), { execute, timeout: 10 })
      .catch(error => { discovery = undefined; throw error })
    return discovery
  }

  const describe = session => ({
    mode: config.basic ? 'Basic' : 'JwtBearer',
    authenticated: !!session,
    csrf: session?.csrf,
  })

  // The cross-site top-level IdP redirect is bound to a single browser and consumed once.
  app.get('/bff/callback', async (req, res) => {
    const flow = flows.get(req)
    if (flow) {
      flows.remove(req)
      res.clearCookie(flowCookie, cookieOptions)
      try {
        const url = new URL(req.originalUrl, config.origin)
        const tokens = await oidc.authorizationCodeGrant(flow.client, url, {
          expectedState: flow.state, expectedNonce: flow.nonce, pkceCodeVerifier: flow.verifier,
          idTokenExpected: true,
        })
        const session = { client: flow.client, csrf: randomId() }
        updateTokens(session, tokens)
        sessions.issue(req, res, session)
        res.clearCookie(reauthCookie, cookieOptions)
        return res.redirect(303, '/#/workspace')
      } catch {
        // Never echo provider errors, codes or tokens into the SPA or logs.
      }
    }
    res.redirect(303, '/?loginError=1#/login')
  })

  app.use((req, res, next) => {
    const checkOrigin = req.headers.origin !== undefined || !['GET', 'HEAD'].includes(req.method)
    if (req.headers['x-openagent-request'] !== '1' || (checkOrigin && req.headers.origin !== config.origin)) {
      return res.sendStatus(403)
    }
    next()
  })

  app.get('/api/v1/auth/config', (req, res) => res.json(describe(sessions.get(req))))
  if (config.basic) {
    app.post('/api/v1/auth/password/token', express.json({ limit: '8kb' }), async (req, res) => {
      const { username, password } = req.body ?? {}
      if (typeof username !== 'string' || typeof password !== 'string') return res.sendStatus(400)
      const upstream = await fetch(config.router + '/api/v1/auth/password/token', {
        method: 'POST', redirect: 'error', signal: AbortSignal.timeout(10_000),
        headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username, password }),
      })
      if (!upstream.ok) {
        await upstream.body?.cancel()
        return res.sendStatus(upstream.status)
      }
      const tokens = await upstream.json()
      if (!tokens.access_token || (tokens.token_type ?? 'Basic').toLowerCase() !== 'basic') return res.sendStatus(502)
      const session = {
        csrf: randomId(), authorization: 'Basic ' + tokens.access_token,
        expires: Date.now() + (tokens.expires_in ? tokens.expires_in * 1000 : sessionLifetime),
      }
      sessions.issue(req, res, session)
      res.json(describe(session))
    })
  } else {
    app.post('/bff/login', async (req, res) => {
      const flow = {
        client: await client(), state: oidc.randomState(), nonce: oidc.randomNonce(),
        verifier: oidc.randomPKCECodeVerifier(),
      }
      const url = oidc.buildAuthorizationUrl(flow.client, {
        redirect_uri: callback, response_type: 'code', scope: config.scope,
        ...(cookie(req, reauthCookie) ? { prompt: 'login' } : {}),
        state: flow.state, nonce: flow.nonce, code_challenge_method: 'S256',
        code_challenge: await oidc.calculatePKCECodeChallenge(flow.verifier),
      })
      flows.issue(req, res, flow)
      res.json({ url: url.href })
    })
  }

  app.use((req, res, next) => {
    const session = sessions.get(req)
    if (!session || req.headers['x-csrf-token'] !== session.csrf) return res.sendStatus(401)
    res.locals.session = session
    next()
  })

  app.post('/bff/logout', async (req, res) => {
    const session = res.locals.session
    sessions.remove(req)
    flows.remove(req)
    res.clearCookie(sessionCookie, cookieOptions)
    res.clearCookie(flowCookie, cookieOptions)
    const metadata = session.client?.serverMetadata()
    if (metadata) res.cookie(reauthCookie, '1', cookieOptions)
    if (metadata?.revocation_endpoint && session.refresh) {
      await session.renewal?.catch(() => {})
      await oidc.tokenRevocation(session.client, session.refresh, { token_type_hint: 'refresh_token' }).catch(() => {})
    }
    // Keep even the ID token out of front-channel URLs.
    const url = metadata?.end_session_endpoint && oidc.buildEndSessionUrl(session.client, {
      client_id: config.clientId, post_logout_redirect_uri: config.origin + '/',
    })
    res.json({ url: url?.href })
  })

  app.use(async (req, res, next) => {
    const session = res.locals.session
    try {
      res.locals.authorization = await authorize(session)
    } catch {
      sessions.remove(req)
      return res.sendStatus(401)
    }
    if (sessions.get(req) !== session) return res.sendStatus(401)
    res.locals.invalidate = () => {
      if (session.authorization === res.locals.authorization) sessions.remove(req)
    }
    next()
  })

  return () => clearInterval(timer)
}
