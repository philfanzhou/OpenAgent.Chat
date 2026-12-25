import assert from 'node:assert/strict'
import { chromium } from 'playwright'
import { preview } from 'vite'

// Exercise the production bundle, including lazy chunks, without an IdP or live writes.
const server = await preview({ build: { outDir: process.env.TEST_DIST || 'dist' }, preview: { host: '127.0.0.1', port: 0 } })
const browser = await chromium.launch()
try {
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, timezoneId: 'Asia/Shanghai' })
  page.setDefaultTimeout(12000)
  if (process.env.DEBUG_WORKSPACE) {
    page.on('framenavigated', frame => console.log(frame.url()))
    page.on('console', msg => console.log(msg.text().slice(0,160)))
    page.on('request', req => console.log(req.url()))
  }
  const errors = []
  page.on('pageerror', error => { errors.push(error.message); console.error(error) })
  let admin = true
  const writes = []
  let pending = true
  let taskOnPage = true
  let resumed = false
  const agents = [
    ['analysis', '数据分析助手', '分析销售数据，汇总报表与经营指标'],
    ['support', '客户服务', '查询订单状态，整理客户反馈'],
    ['docs', '知识库助手', '检索项目资料与技术文档'],
    ['review', '代码审查', '检查代码变更与测试覆盖'],
    ['office', '办公助手', '整理会议记录与待办事项'],
  ].map(([agentId, name, description], i) => ({ agentId, name, description, status: i === 3 ? 0 : 2,
    tenantId: 'demo', defaultLlmProfileId: 'default', currentVersion: String(5 - i) }))
  const mcp = [
    { name: 'order-lookup', url: 'https://orders.example.com/mcp', type: 'Http', tokenHeader: 'Authorization', agentIds: ['support'] },
    { name: 'sales-reports', url: 'https://reports.example.com/mcp', type: 'Http', tokenHeader: 'X-API-Key', protocolVersion: '2025-11-25', agentIds: ['analysis'] },
    { name: 'calendar', url: 'https://calendar.example.com/sse', type: 'SSE', agentIds: [] },
  ]
  const skills = [
    { name: 'weekly-report', description: '汇总各渠道销售情况，生成周报', resourceCount: 3, packageFileName: 'sales.zip', enabled: true, agentIds: ['analysis'] },
    { name: 'order-status', description: '跟踪订单和配送进度', packageFileName: 'order-status.md', enabled: false, agentIds: ['support'] },
  ].map(item => ({ ...item, skillId: item.name, packageFormat: 'Directory', source: 'ObjectStorage' }))
  const rag = [
    { id: 'handbook', name: '员工手册', collectionName: 'company-guide', type: 'ragflow', enabled: true, agentIds: [] },
    { id: 'service', name: '服务规范', collectionName: 'tickets', type: 'qdrant', enabled: false, agentIds: ['support'] },
  ].map(item => ({ agentId: 'support', instance: { ...item, apiEndpoint: 'https://kb.example.com/' + item.id } }))
  const mcpReads = []
  const startedAt = '2026-12-19T01:30:00Z'
  const turn = { id: 't1', input: '汇总本周各区域的销售情况', state: 'completed', startedAt,
    endedAt: '2026-12-19T01:30:08Z', queueMilliseconds: 52, steps: [
      { kind: 'tool', id: 'a', name: '读取销售明细', sequence: 1, state: 'completed', durationMilliseconds: 325 },
      { kind: 'tool', id: 'b', name: '生成汇总报表', sequence: 2, state: 'completed', durationMilliseconds: 2400 },
    ] }
  const record = { conversationId: 'c1', title: '本周销售数据汇总', agentId: 'analysis', updatedAt: startedAt,
    lastMessageAt: startedAt, status: 'Completed', turns: [
      { id: 't0', input: '核对工单', state: 'interrupted', operations: [
        { id: 'a', name: 'create_ticket', state: 'unknown' },
      ] },
      turn,
    ],
    messages: [turn.input, '本周销售额为 **128,600 元**，环比增长 8.2%。\n\n| 区域 | 销售额 | 环比 |\n| --- | ---: | ---: |\n| 华东 | 58,900 | +10.5% |\n| 华南 | 41,200 | +7.1% |\n| 西南 | 28,500 | +5.3% |'].map((content, i) => ({
      messageId: 'm' + i, role: i ? 'assistant' : 'user', sequence: i + 1, content, timestamp: startedAt,
      metadata: { extensions: { turnId: turn.id, runtimeProvider: 'OpenCode' } },
    })) }
  record.messages[1].processActivities = [
    { kind: 'reasoning', content: '正在读取销售明细' },
    { kind: 'tool', tool: { name: 'mcp__sales__weekly_report', callId: 'a', arguments: { period: '本周' }, result: '销售额 128,600 元' } },
  ]
  let detailReads = 0
  const nextDetail = Promise.withResolvers()
  const base = server.resolvedUrls.local[0]
  await page.route('**/*', async route => {
    const request = route.request()
    const path = new URL(request.url()).pathname
    if (!/^\/(api|auth)\//.test(path)) return route.continue()
    if (request.method() !== 'GET') writes.push(path)
    if (path === '/api/v1/agent/chat/stream') {
      assert.equal(request.postDataJSON().context.agentId, 'analysis')
      record.status = 'Running'
      record.messages.push({ sequence: 3, messageId: 'm2', role: 'user', content: '下周跟进', timestamp: startedAt })
      return route.fulfill({ contentType: 'text/event-stream', body: 'event: content\ndata: {"content":"部分"}\n\n' })
    }
    if (path === '/api/v1/agent/conversations/c1/stream') {
      assert.equal(request.method(), 'GET')
      resumed = true
      record.status = 'Completed'
      record.messages.push({ sequence: 4, messageId: 'm3', role: 'assistant', content: '恢复成功', timestamp: startedAt })
      return route.fulfill({ status: 204 })
    }
    if (path.endsWith('/approvals/ap1/approve')) pending = false
    const approval = { approvalId: 'ap1', state: pending ? 0 : 1, toolName: 'prepare_report', previewJson: '{}',
      createdAt: startedAt, execution: 0 }
    if (path === '/api/v1/agent/conversations/c1') detailReads++
    if (path === '/api/v1/agent/conversations/c2') {
      await nextDetail.promise
      return route.fulfill({ json: { ...record, conversationId: 'c2', title: '其他会话',
        messages: [{ ...record.messages[0], messageId: 'other' }] } })
    }
    // Return the full list like an older server, exercising the client's Agent boundary too.
    if (path === '/api/v1/admin/mcp') mcpReads.push(new URL(request.url()).searchParams.get('agentId'))
    if (path === '/api/v1/admin/mcp/order-lookup') {
      assert.equal(request.method(), 'PUT')
      const owners = request.postDataJSON().agentIds
      assert.deepEqual([...owners].sort(), ['analysis', 'support'])
      mcp[0].agentIds = owners
      return route.fulfill({ json: mcp[0] })
    }
    if (path === '/api/v1/admin/agents/support/config') {
      assert.equal(request.method(), 'PUT')
      const draft = request.postDataJSON()
      assert.equal(draft.currentVersion, agents[1].currentVersion)
      assert.equal(draft.status, agents[1].status - 1)
      agents[1].status = draft.status
      agents[1].currentVersion = String(Number(draft.currentVersion) + 1)
      return route.fulfill({ json: { ...draft, ...agents[1] } })
    }
    const responses = {
      '/auth/session': { mode: 'Basic', authenticated: true, csrf: 'fixture' },
      '/api/v1/agent/me': { tenantId: 'demo', userId: 'demo-user', username: '演示用户', isAuthenticated: true, canManageSettings: admin },
      '/api/v1/agent/agents': agents,
      '/api/v1/agent/models': { models: [{ id: 'default', name: '通用模型', modelId: 'general' }] },
      '/api/v1/agent/conversation-directory': { items: [{ ...record, messages: [], turns: [] }] },
      '/api/v1/agent/conversations/c1': record,
      '/api/v1/agent/conversations/c1/approvals': [approval],
      '/api/v1/agent/conversations/c1/approvals/ap1/approve': approval,
      '/api/v1/agent/tasks': { items: taskOnPage ? [{ ...turn, conversationId: 'c1', turnId: turn.id, title: record.title }] : [], pendingCount: pending ? 1 : 0 },
      '/api/v1/agent/files/catalog': { items: [] },
      '/api/v1/admin/mcp': mcp,
      '/api/v1/admin/skills': skills,
      '/api/v1/admin/rag/instances': rag,
      '/api/v1/admin/llm': [{ id: 'default', name: '通用模型', modelId: 'general', contextTokens: 128000 }],
      '/api/v1/admin/agents/support': { ...agents[1], config: { instructions: '', skills: { instances: [] }, mcp: { servers: [] } } },
    }
    if (!admin && path.startsWith('/api/v1/admin/')) errors.push(path)
    return route.fulfill({ json: responses[path] ?? [] })
  })
  async function capture(name) {
    if (!process.env.SCREEN_DIR) return
    await page.evaluate(() => document.fonts.ready)
    await page.locator('.el-message').first().waitFor({ state: 'hidden' })
    await page.screenshot({ path: process.env.SCREEN_DIR + '/' + name + '.png', animations: 'disabled' })
  }
  const button = name => page.getByRole('button', { name, exact: true })
  await page.goto(base)
  await page.getByText(record.title, { exact: true }).first().click()
  await page.locator('[data-message-id="m1"]').waitFor()
  await page.getByRole('button', { name: '执行', exact: true }).click()
  await page.getByText('生成汇总报表', { exact: true }).waitFor()
  await capture('execution')
  if (!process.env.TEST_DIST) {
    const processHead = page.locator('.reasoning > summary')
    const toolHead = page.locator('.reasoning details > summary')
    // 子组件内的折叠标题必须应用自身样式，防止原生三角和自定义箭头同时出现。
    assert.equal(await processHead.evaluate(el => getComputedStyle(el).display), 'flex')
    assert.equal(await toolHead.isVisible(), false)
    await processHead.press('Enter')
    await toolHead.getByText('sales / weekly_report').waitFor()
    await toolHead.press('Space')
    await page.getByText('销售额 128,600 元', { exact: true }).waitFor()
    assert.match(await page.locator('.reasoning pre').first().innerText(), /本周/)
    await processHead.click()
    assert.equal(await toolHead.isVisible(), false)

    const picker = page.getByLabel('执行轮次')
    await picker.selectOption('t0')
    const detail = page.locator('.context-panel .turn-detail')
    await detail.getByText('结果待确认', { exact: true }).waitFor()
    await detail.getByText('工具结果').click()
    assert.equal(await detail.getByText('create_ticket').isVisible(), false)
    await picker.selectOption('')
    await detail.getByText('技术详情').click()
    await detail.getByText('52 ms', { exact: true }).waitFor()
    assert.equal(await detail.getByText('create_ticket').count(), 0)
  }
  await page.locator('textarea').first().fill('下周跟进')
  await page.locator('.identity-button').click()
  for (const [kind, name] of [['MCP', 'order-lookup'], ['Skill', 'order-status'], ['RAG', '员工手册']]) {
    await page.getByRole('tab', { name: kind + ' 配置' }).click()
    await page.getByText(name, { exact: true }).first().waitFor()
    await capture(kind.toLowerCase())
    if (process.env.TEST_DIST) continue
    const panel = page.locator('.el-tab-pane:visible')
    if (kind === 'MCP') {
      await panel.locator('.catalog-row').filter({ hasText: 'order-lookup' }).getByText('编辑').click()
      const owner = page.locator('.mcp-edit .el-select').last()
      await owner.getByText('客户服务').waitFor()
      await owner.click()
      await page.getByRole('option', { name: '数据分析助手' }).click()
      await page.keyboard.press('Escape')
      await owner.getByText('数据分析助手').waitFor()
      await capture('mcp-binding')
      await button('保存 MCP 配置').click()
      await page.locator('.mcp-edit').waitFor({ state: 'hidden' })
      assert.equal(mcp[0].agentIds.length, 2)
    }
    const search = panel.getByRole('textbox')
    await search.fill('客户服务')
    await panel.getByText('没有匹配的 ' + kind).waitFor()
    await search.fill({ MCP: 'ORDERS lookup', Skill: '配送 .MD', RAG: 'company-guide' }[kind])
    assert.equal(await panel.locator('.catalog-row:not(.catalog-head)').count(), 1)
    await button('清除筛选').click()
    await panel.locator('.el-select').last().click()
    await page.getByRole('option', { name: kind === 'MCP' ? 'Bearer Token' : '已停用' }).click()
    assert.equal(await panel.locator('.catalog-row:not(.catalog-head)').count(), 1)
    if (kind === 'Skill') {
      const row = panel.locator('.catalog-row:not(.catalog-head)')
      await row.getByText('已停用', { exact: true }).waitFor()
      assert.equal(await row.getByRole('switch').count(), 0)
    }
    await button('清除筛选').click()
  }
  await page.getByRole('tab', { name: 'Agent 配置' }).click()
  await page.locator('.agent-overview .catalog-actions').last().waitFor()
  await capture('agents')
  if (!process.env.TEST_DIST) {
    await page.waitForURL('**/#/settings/agents')
    const support = page.locator('.agent-overview .catalog-row').filter({ hasText: '客户服务' })
    await support.getByText('编辑配置').click()
    await page.locator('.agent-editor').waitFor()
    await capture('editor')
    await button('工具与知识库').click()
    await page.locator('.agent-editor').getByText('order-lookup').waitFor()
    assert.equal(await page.locator('.agent-editor').getByText('sales-reports').count(), 0)
    await button('添加 MCP').click()
    await page.locator('.resource-picker').getByText('calendar', { exact: true }).waitFor()
    assert.equal(await page.locator('.resource-picker .pick-list label').count(), 1)
    assert.deepEqual(mcpReads.slice(-2), ['support', 'support'])
    await page.locator('.resource-picker').getByText('取消').click()
    await page.locator('.resource-picker').waitFor({ state: 'hidden' })
    await button('基础信息').click()
    for (const [label, version] of [['待审核', '5'], ['草稿', '6']]) {
      await page.locator('.agent-editor .el-radio-button').filter({ hasText: label }).click()
      await button('保存 Agent 配置').click()
      await support.getByText(label, { exact: true }).waitFor()
      await support.getByText(version, { exact: true }).waitFor()
      if (label === '待审核') {
        await support.getByText('编辑配置').click()
        await page.locator('.agent-version').filter({ hasText: '配置版本 5' }).waitFor()
      }
    }
    await button('＋ 新建 Agent').click()
    await page.locator('.agent-version').filter({ hasText: '首次保存后生成版本 1' }).waitFor()
    assert.ok(await page.getByRole('radio', { name: '草稿', exact: true }).isChecked())
    await page.locator('.agent-editor input').nth(1).fill('未保存')
    let prompted = false
    page.once('dialog', async dialog => { prompted = true; await dialog.accept() })
    await button('取消').click()
    assert.ok(prompted)
    await button('← 返回对话').click()
    await page.waitForURL('**/#/chat/c1')
    assert.equal(await page.locator('textarea').first().inputValue(), '下周跟进')
    assert.match(await page.locator('.route-indicator').locator('..').innerText(), /数据分析助手/)
    await page.getByText('1 待审批', { exact: true }).waitFor()
    await button('批准执行').click()
    await page.getByText('1 待审批', { exact: true }).waitFor({ state: 'hidden' })
    await button('发送').click()
    await button('恢复连接').waitFor()
    assert.equal(await button('发送').isDisabled(), true)
    await button('恢复连接').click()
    await page.getByText('恢复成功', { exact: true }).first().waitFor()
    assert.equal(resumed, true)
    await page.getByText('文件中心', { exact: true }).first().click()
    await page.locator('#file-title').waitFor()
    await page.goBack()
    await page.waitForURL('**/#/chat/c1')
    await page.getByText('任务中心', { exact: true }).first().click()
    await button('执行过程').click()
    await page.waitForURL('**/#/tasks/t1?conversation=c1')
    taskOnPage = false
    await page.reload()
    await page.locator('.task-center .timeline').getByText(/325 ms/).waitFor()
    await page.goBack()
    await page.waitForURL('**/#/tasks')
    await page.goBack()
    await page.waitForURL('**/#/chat/c1')
    await page.locator('[data-message-id="m1"]').waitFor()
    await page.locator('.new-chat-btn').click()
    await page.waitForURL('**/#/chat')
    await page.goBack()
    await page.waitForURL('**/#/chat/c1')
    await page.locator('[data-message-id="m1"]').waitFor()
    // Cold navigation from a task must reuse the detail used to find the input.
    taskOnPage = true
    await page.goto(base + '#/tasks')
    await page.evaluate(() => sessionStorage.clear())
    await page.reload()
    await button('原消息').waitFor()
    const before = detailReads
    await button('原消息').click()
    await page.locator('[data-message-id="m0"]:focus').waitFor()
    assert.equal(detailReads - before, 1)
    // Direct links can point outside the cached directory. Do not leave the
    // previous composer usable while the new detail is pending.
    await page.goto(base + '#/chat/c2')
    await page.getByText('正在载入会话…').waitFor()
    assert.equal(await page.locator('textarea').first().isVisible(), false)
    nextDetail.resolve()
    await page.locator('[data-message-id="other"]').waitFor()
    await page.setViewportSize({ width: 1000, height: 760 })
    await page.goto(base + '#/settings/agents')
    await page.locator('.agent-overview').waitFor()
    assert.equal((await page.locator(".settings-workspace").boundingBox()).y, 0)
    assert.equal(await page.locator(".app-shell").isVisible(), false)
    await capture('narrow')
    admin = false
    await page.reload()
    await page.waitForURL('**/#/settings/account')
    assert.equal(await page.getByRole('tab', { name: 'Agent 配置' }).count(), 0)
    assert.deepEqual(writes, ['/api/v1/admin/mcp/order-lookup', '/api/v1/admin/agents/support/config',
      '/api/v1/admin/agents/support/config', '/api/v1/agent/conversations/c1/approvals/ap1/approve', '/api/v1/agent/chat/stream'])
    // Let the identity check finish but keep the engine probe in flight until logout.
    let probe
    await page.route('**/health/report', route => route.fulfill({ json: { items: [], status: 'Healthy' } }))
    await page.route('**/api/v1/agent/health-report', route => { probe = route })
    await page.getByRole('tab', { name: '健康检查' }).click()
    await page.locator('.diagnostic-card').getByText('demo-user · demo · 已认证').waitFor()
    assert.ok(probe, 'engine probe must still be pending')
    await page.getByRole('tab', { name: '服务连接' }).click()
    await button('退出登录并清理会话').click()
    await page.waitForURL('**/#/login')
    await probe.fulfill({ json: { items: [] } })
    await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => resolve())))
    assert.equal(await page.evaluate(() => sessionStorage.getItem('openagent.health-check.cache')), null)
    assert.equal(writes.at(-1), '/auth/logout')
    assert.deepEqual(errors, [])
    console.log('Workspace browser checks passed')
  }
} finally {
  await browser.close()
  await server.close()
}
