const loopback = host => ['localhost', '127.0.0.1', '[::1]'].includes(host)

function endpoint(value, name, { originOnly = false, internal = false } = {}) {
  if (!value) throw new Error(`Missing ${name}`)
  const url = new URL(value)
  if (url.username || url.password || url.search || url.hash || (originOnly && url.pathname !== '/')
    || !(url.protocol === 'https:' || (url.protocol === 'http:' && (internal || loopback(url.hostname))))) {
    throw new Error(`Invalid ${name}`)
  }
  return url
}

export function readConfig(env, dev = false) {
  const origin = endpoint(env.PUBLIC_ORIGIN || (dev && 'http://localhost:5173'), 'PUBLIC_ORIGIN', { originOnly: true })
  const router = endpoint(env.ROUTER_URL || (dev && 'http://127.0.0.1:5001'), 'ROUTER_URL', { internal: true })
  const basic = env.DEV_BASIC === 'true'
  if (basic && (!dev || !loopback(origin.hostname))) {
    throw new Error('DEV_BASIC is only available on the local dev server')
  }
  const config = { origin: origin.origin, router: router.href.replace(/\/+$/, ''), basic }
  if (basic) return config
  const issuer = endpoint(env.OIDC_ISSUER, 'OIDC_ISSUER')
  if (issuer.pathname.includes('/.well-known/')) throw new Error('OIDC_ISSUER must be an issuer, not a discovery URL')
  if (!env.OIDC_CLIENT_ID) throw new Error('Missing OIDC_CLIENT_ID')
  const scope = env.OIDC_SCOPES || 'openid profile email'
  if (!scope.split(/\s+/).includes('openid')) throw new Error('OIDC_SCOPES must include openid')
  return { ...config, issuer, scope, clientId: env.OIDC_CLIENT_ID, secret: env.OIDC_CLIENT_SECRET }
}
