import { createServer } from 'node:http'
import { createServer as createSecureServer } from 'node:https'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import express from 'express'
import { createApp } from './app.mjs'
import { readConfig } from './config.mjs'

const dev = process.argv.includes('--dev')
const config = readConfig(process.env, dev)
const { app, close } = createApp(config)
const origin = new URL(config.origin)
const server = dev && origin.protocol === 'https:'
  ? createSecureServer({ key: readFileSync(process.env.TLS_KEY), cert: readFileSync(process.env.TLS_CERT) }, app)
  : createServer(app)

if (dev) {
  const { createServer: createViteServer } = await import('vite')
  const vite = await createViteServer({
    server: { middlewareMode: true, hmr: { server }, cors: false },
  })
  app.use(vite.middlewares)
} else {
  app.use('/assets', express.static('dist/assets', { immutable: true, maxAge: '1y', fallthrough: false }))
  const sendShell = (_req, res) => {
    res.set('Cache-Control', 'no-cache, no-store, must-revalidate')
    res.sendFile(resolve('dist/index.html'), { cacheControl: false })
  }
  app.get('/index.html', sendShell)
  app.use(express.static('dist', { index: false, redirect: false }))
  app.get(/.*/, sendShell)
}

server.requestTimeout = 600_000
server.on('close', close)
server.listen(dev ? Number(origin.port || (origin.protocol === 'https:' ? 443 : 80)) : Number(process.env.PORT || 8080),
  dev ? origin.hostname.replace(/[\[\]]/g, '') : '0.0.0.0', () => console.log(`OpenAgent.Chat at ${config.origin}`))

// Node runs as PID 1 in the image. Stop accepting work on container shutdown.
process.once('SIGTERM', () => {
  server.close()
  server.closeAllConnections()
})
