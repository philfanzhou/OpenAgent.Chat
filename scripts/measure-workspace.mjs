// Run against a local production build with Playwright installed beside this script.
// Each trial uses an isolated browser context and intercepts all API calls.
import { chromium } from 'playwright'
const browser = await chromium.launch({ channel: 'chromium' })
try {
  const timestamp = '2026-12-01T12:00:00Z'
  const messageCount = Number(process.argv[3] || 600)
  const c = {
    conversationId: 'sample',
    title: 'Demo',
    agentId: 'a',
    createdAt: timestamp,
    updatedAt: timestamp,
    lastMessageAt: timestamp,
    status: 'Completed',
    messageCount,
    version: 1,
  }
  const messages = Array.from({ length: messageCount }, (_, i) => ({
    messageId: 'm' + i,
    sequence: i + 1,
    timestamp,
    role: i % 2 ? 'assistant' : 'user',
    content: 'Message ' + i + ' **hello**\n\n' + (i % 10 === 1 ? '```js\nlet x=1\n```' : ''),
    metadata:
      i % 10 === 1
        ? {
            files: [
              { fileId: 'f' + i, fileName: 'file' + i + '.txt', mediaType: 'text/plain', length: 30000 },
            ],
          }
        : {},
  }))
  for (let n = 0; n < 3; n++) {
    const page = await browser.newPage({ viewport: { width: 1536, height: 900 } })
    const cdp = await page.context().newCDPSession(page)
    await cdp.send('Network.enable')
    await cdp.send('Network.setCacheDisabled', { cacheDisabled: true })
    await page.addInitScript(() => {
      sessionStorage.setItem('openagent.chat.selected-conversation-id', 'sample')
    })
    let req = [],
      bytes = 0
    cdp.on('Network.loadingFinished', ({ encodedDataLength }) => {
      bytes += encodedDataLength
    })
    page.on('pageerror', (e) => console.log(e.message))
    await page.route('**/auth/session', route => route.fulfill({
      json: { authenticated: true, mode: 'Basic', csrf: 'sample-csrf' },
    }))
    await page.route('**/api/**', async (r) => {
      const u = new URL(r.request().url()).pathname
      req.push(u)
      if (u.includes('/files/')) {
        await new Promise((resolve) => setTimeout(resolve, 80))
        return r.fulfill({ body: 'x'.repeat(30000) })
      }
      return r.fulfill({
        json: u.endsWith('/me')
          ? { userId: 'u', tenantId: 't', isAuthenticated: true, username: 'Demo' }
          : u.endsWith('/config')
            ? { mode: 'Basic' }
            : u.endsWith('/conversation-directory')
              ? { items: [c] }
            : u.endsWith('/models')
              ? { models: [{ id: 'model', name: 'Demo', modelId: 'sample', contextTokens: 128000 }] }
            : u.endsWith('/tasks')
              ? { items: [], pendingCount: 0 }
            : u.endsWith('conversations')
              ? [c]
              : u.endsWith('sample')
                ? { ...c, messages }
                : u.endsWith('/agents')
                  ? [{ agentId: 'a', name: 'Demo' }]
                  : [],
      })
    })
    try {
      await page.goto('http://127.0.0.1:' + process.argv[2], { waitUntil: 'domcontentloaded' })
      await page.getByText('Message ' + (messageCount - 1), { exact: false }).first().waitFor({ timeout: 12000 })
      const ms = await page.evaluate(() => performance.now())
      await page.waitForTimeout(1200)
      await cdp.send('HeapProfiler.collectGarbage')
      console.log({
        ms,
        rows: await page.locator(".message-row").count(),
        bytes,
        resources: await page.evaluate(() => performance.getEntriesByType('resource').length),
        api: req.length,
        me: req.filter((a) => a.endsWith('/me')).length,
        files: req.filter((a) => a.includes('/files/')).length,
        heap: (await cdp.send('Runtime.getHeapUsage')).usedSize,
      })
    } finally {
      await page.close()
    }
  }
} finally {
  await browser.close()
}
