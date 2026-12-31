import assert from 'node:assert/strict'
import { chromium } from 'playwright'
import { preview } from 'vite'
import { checkMcpTools } from './mcpTools.mjs'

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
  let apiKey = null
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
    { name: 'weekly-report', currentVersion: '7', status: 2, description: '汇总各渠道销售情况，生成周报', resourceCount: 3, packageFileName: 'sales.zip', enabled: true, agentIds: ['analysis', 'support'] },
    { name: 'order-status', currentVersion: '2', status: 1, description: '跟踪订单和配送进度', packageFileName: 'order-status.md', enabled: false, agentIds: ['support'] },
    { name: 'refund-guide', description: '检查退款申请并整理需要补充的材料', packageFileName: 'refund-guide.md', enabled: true, status: 0, currentVersion: '1', agentIds: [] },
  ].map(item => ({ ...item, skillId: item.name, packageFormat: 'Directory', source: 'ObjectStorage' }))
  const rag = [
    { id: 'handbook', name: '员工手册', collectionName: 'company-guide', type: 'ragflow', enabled: true, agentIds: [] },
    { id: 'service', name: '服务规范', collectionName: 'tickets', type: 'qdrant', enabled: false, agentIds: ['support'] },
    { id: 'finance', name: '财务制度', collectionName: 'finance', type: 'qdrant', enabled: true, agentIds: ['analysis'] },
  ].map(item => ({ selectionKey: 'key-' + item.id, agentId: item.id === 'handbook' ? '' : 'support',
    sourceVersion: item.id === 'handbook' ? null : '4', instance: { ...item, apiEndpoint: 'https://kb.example.com/' + item.id } }))
  const resourceReads = new Map()
  const delayedReads = new Map()
  async function duringLoad(path, start, check) {
    let release
    delayedReads.set(path, new Promise(resolve => { release = resolve }))
    try {
      await start()
      await check()
    } finally {
      delayedReads.delete(path)
      release()
    }
  }
  let config = {
    instructions: '', skills: { instances: [], enabledSkills: [], selectedSkillIds: ['order-status'] },
    mcp: { servers: [], selectedServerIds: ['order-lookup'] },
    rag: { instances: [], enabledRagInstanceIds: [], enabled: false, selectedInstanceKeys: ['key-service'] },
  }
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
  const previewReads = []
  const pdf = await page.pdf()
  if (!process.env.TEST_DIST) record.messages[0].metadata.files = [
    { fileId: 'pdf', fileName: 'report.pdf', mediaType: 'application/octet-stream', length: pdf.length },
    { fileId: 'office', fileName: 'report.docx', mediaType: 'application/octet-stream', length: 1024 },
  ]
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
    if (request.method() === 'GET' && delayedReads.has(path)) await delayedReads.get(path)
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
    if (path.startsWith('/api/v1/agent/files/') && path !== '/api/v1/agent/files/catalog') {
      previewReads.push(path)
      return route.fulfill({ contentType: 'application/octet-stream', body: pdf })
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
    if (request.method() === 'GET' && ['/api/v1/admin/mcp', '/api/v1/admin/skills', '/api/v1/admin/rag/instances'].includes(path)) {
      resourceReads.set(path, new URL(request.url()).searchParams.get('agentId'))
    }
    if (path === '/api/v1/admin/mcp/order-lookup') {
      assert.equal(request.method(), 'PUT')
      const owners = request.postDataJSON().agentIds
      assert.deepEqual([...owners].sort(), ['analysis', 'support'])
      mcp[0].agentIds = owners
      return route.fulfill({ json: mcp[0] })
    }
    if (path === '/api/v1/admin/skills/weekly-report/status') {
      assert.deepEqual(request.postDataJSON(), { currentVersion: '7', status: 1 })
      Object.assign(skills[0], { currentVersion: '8', status: 1 })
      return route.fulfill({ json: skills[0] })
    }
    if (path === '/api/v1/admin/agents/support/config') {
      assert.equal(request.method(), 'PUT')
      const draft = request.postDataJSON()
      assert.equal(draft.currentVersion, agents[1].currentVersion)
      assert.equal(draft.status, agents[1].currentVersion === '4' ? 2 : agents[1].status - 1)
      assert.deepEqual(draft.config.skills.selectedSkillIds.slice().sort(), ['order-status', 'weekly-report'])
      assert.deepEqual(draft.config.mcp.selectedServerIds.slice().sort(), draft.status === 0 ? [] : ['calendar', 'order-lookup'])
      assert.deepEqual(draft.config.rag.selectedInstanceKeys.slice().sort(), ['key-handbook', 'key-service'])
      assert.deepEqual(draft.config.rag.instances, [])
      config = draft.config
      agents[1].status = draft.status
      agents[1].currentVersion = String(Number(draft.currentVersion) + 1)
      return route.fulfill({ json: { ...draft, ...agents[1] } })
    }
    const responses = {
      '/auth/session': { mode: 'Basic', authenticated: true, csrf: 'fixture' },
      '/api/v1/agent/me': { tenantId: 'demo', userId: 'demo-user', username: '演示用户', isAuthenticated: true, canManageSettings: admin, canManageAgentRoles: admin },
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
      '/api/v1/admin/skills/weekly-report/source': { ...skills[0],
        markdown: '---\nname: weekly-report\ndescription: Weekly sales report\n---\n\nSummarize the sales data.' },
      '/api/v1/admin/rag/instances': rag,
      '/api/v1/admin/llm': [{ id: 'default', name: '通用模型', modelId: 'general', contextTokens: 128000 }],
      '/api/v1/admin/agents/support': { ...agents[1], config },
      '/api/v1/admin/role-access/configuration': { roles: [], agents, policies: [] },
      '/api/v1/admin/role-access/users': { users: [], hasMore: false },
      '/api/v1/admin/role-access/users/summary': { total: 0, unassigned: 0, pending: 0, roles: [] },
      '/api/v1/admin/api-keys': apiKey ?? { key: null, plainKey: null, usage: null, canCreate: true },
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
  async function checkCatalogLoading(kind, captureFirst = false) {
    const panel = page.locator('.el-tab-pane:visible')
    const grid = panel.locator('.catalog-grid[aria-busy="true"]')
    await grid.getByRole('status', { name: '正在加载 ' + kind }).waitFor()
    assert.equal(await grid.locator('.catalog-empty').count(), 0)
    assert.equal(await grid.locator('.catalog-actions').count(), 0)
    assert.ok(await button('刷新列表').isDisabled())
    assert.ok(await grid.locator('.skeleton-row').count() > 0)
    if (captureFirst) await capture('skill-loading')
  }
  await page.goto(base)
  await page.getByText(record.title, { exact: true }).first().click()
  await page.locator('[data-message-id="m1"]').waitFor()
  await page.getByRole('button', { name: '执行', exact: true }).click()
  await page.getByText('生成汇总报表', { exact: true }).waitFor()
  await capture('execution')
  if (!process.env.TEST_DIST) {
    // 预览按钮的 Enter 不能触发外层卡片下载，Office 仅显示提示。
    const preview = page.locator('.user-files .message-file-preview-btn')
    const dialog = page.locator('.file-preview-dialog')
    await preview.first().press('Enter')
    const frame = dialog.locator('iframe')
    await frame.waitFor()
    assert.equal(await frame.evaluate(async el => (await fetch(el.src)).headers.get('content-type')), 'application/pdf')
    await dialog.locator('.el-dialog__headerbtn').click()
    await dialog.waitFor({ state: 'hidden' })
    await preview.last().click()
    await dialog.getByText('Word 文档（.docx）暂不支持在线预览，请下载后查看原文。').waitFor()
    await dialog.locator('.el-dialog__headerbtn').click()
    await dialog.waitFor({ state: 'hidden' })
    assert.deepEqual(previewReads, ['/api/v1/agent/files/pdf/content'])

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
  if (!process.env.TEST_DIST) {
    const busyTable = page.locator('.el-tab-pane:visible .el-table[aria-busy="true"]:visible')
    for (const [name, path, label] of [
      ['运行时配置', '/api/v1/admin/runtimes', '运行时配置'],
      ['模型配置', '/api/v1/admin/llm', '模型配置'],
      ['角色配置', '/api/v1/admin/role-access/configuration', '用户和角色'],
    ]) {
      await duringLoad(path, () => page.getByRole('tab', { name }).click(), async () => {
        await busyTable.getByText('正在加载' + label + '…').waitFor()
        assert.ok(await button('刷新').isDisabled())
        if (name === '角色配置') {
          await button('Agent 访问范围').click()
          await busyTable.getByText('正在加载 Agent 访问范围…').waitFor()
        }
      })
      await busyTable.waitFor({ state: 'hidden' })
    }
  }
  for (const [kind, name] of [['MCP', 'order-lookup'], ['Skill', 'order-status'], ['RAG', '员工手册']]) {
    const open = () => page.getByRole('tab', { name: kind + ' 配置' }).click()
    const path = { MCP: '/api/v1/admin/mcp', Skill: '/api/v1/admin/skills', RAG: '/api/v1/admin/rag/instances' }[kind]
    if (process.env.TEST_DIST) await open()
    else await duringLoad(path, open, () => checkCatalogLoading(kind, kind === 'Skill'))
    await page.getByText(name, { exact: true }).first().waitFor()
    await capture(kind.toLowerCase())
    if (process.env.TEST_DIST) continue
    const panel = page.locator('.el-tab-pane:visible')
    if (kind === 'MCP') {
      await checkMcpTools(page, capture)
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
    await panel.locator('.catalog-filters .el-select').last().click()
    await page.getByRole('option', { name: { MCP: 'Bearer Token', RAG: '已停用', Skill: '待审核' }[kind] }).click()
    assert.equal(await panel.locator('.catalog-row:not(.catalog-head)').count(), 1)
    if (kind === 'Skill') {
      const row = panel.locator('.catalog-row:not(.catalog-head)')
      await row.getByText('版本 2', { exact: true }).waitFor()
      await row.getByText('待审核', { exact: true }).waitFor()
      assert.equal(await row.getByRole('switch').count(), 0)
      assert.equal(await row.getByRole('combobox').count(), 0)
      await duringLoad(path, () => button('刷新列表').click(), () => checkCatalogLoading(kind))
      await row.getByText('待审核', { exact: true }).waitFor()
      assert.equal(await row.count(), 1)
    }
    await button('清除筛选').click()
    if (kind === 'Skill') {
      await page.getByRole('option', { name: '待审核', exact: true }).waitFor({ state: 'hidden' })
      const weekly = panel.locator('.catalog-row').filter({ hasText: 'weekly-report' })
      await weekly.getByText('已发布', { exact: true }).waitFor()
      assert.equal(await panel.locator('.catalog-grid .el-select').count(), 0)
      const beforeStatus = writes.length
      await duringLoad('/api/v1/admin/skills/weekly-report/source',
        () => weekly.getByRole('button', { name: '编辑' }).click(),
        () => weekly.locator('button.is-loading').waitFor())
      await page.getByText('编辑 Skill · weekly-report').waitFor()
      await page.locator('.skill-status .el-radio-button').filter({ hasText: '待审核' }).click()
      await capture('skill-edit-status')
      assert.equal(writes.length, beforeStatus)
      await button('校验并保存 Skill').click()
      await weekly.getByText('待审核', { exact: true }).waitFor()
      await panel.getByText('版本 8', { exact: true }).waitFor()
      await button('＋ 编写 Skill').click()
      await page.locator('.skill-version').filter({ hasText: '首次保存后生成版本 1' }).waitFor()
      assert.ok(await page.getByRole('radio', { name: '草稿', exact: true }).isChecked())
      await capture('skill-editor')
      await button('取消').click()
    }
  }
  const openAgents = () => page.getByRole('tab', { name: 'Agent 配置' }).click()
  if (process.env.TEST_DIST) await openAgents()
  else await duringLoad('/api/v1/agent/agents', openAgents, () => checkCatalogLoading('Agent'))
  await page.locator('.agent-overview .catalog-actions').last().waitFor()
  await capture('agents')
  if (!process.env.TEST_DIST) {
    await page.waitForURL('**/#/settings/agents')
    const examples = [
      ['ticket-summary', '提取工单要点，整理待跟进事项'],
      ['reply-draft', '根据客户问题起草回复'],
      ['shipment-tracker', '查询物流轨迹，标记延迟订单'],
      ['feedback-tags', '按问题类型为客户反馈打标签'],
    ]
    skills.push(...Array.from({ length: 1000 }, (_, i) => {
      const [name, description] = examples[i] ?? ['service-guide-' + (i + 1), '客户服务指引 ' + (i + 1)]
      return { ...skills[0], skillId: name, name, description, packageFileName: name + '.md',
        status: 2, currentVersion: String(i + 1), agentIds: i === 998 ? ['office'] : i % 2 ? [] : ['office', 'support'] }
    }))
    const support = page.locator('.agent-overview .catalog-row').filter({ hasText: '客户服务' })
    await duringLoad('/api/v1/admin/agents/support', () => support.getByText('编辑配置').click(),
      () => support.locator('button.is-loading').waitFor())
    await page.locator('.agent-editor').waitFor()
    await capture('editor')
    await button('资源选用').click()
    await page.locator('.agent-editor').getByText('order-lookup').waitFor()
    assert.equal(await page.locator('.agent-editor').getByText('sales-reports').count(), 0)
    const selection = page.locator('.resource-selection')
    const picker = page.locator('.resource-picker')
    const checkbox = name => picker.getByRole('checkbox', { name, exact: true })
    const searchResources = picker.getByRole('textbox')
    const lines = selection.locator('.resource-line')
    const beforeBinding = writes.length
    const openPicker = async kind => {
      await selection.getByRole('button', { name: '添加 ' + kind, exact: true }).click()
      await picker.getByRole('textbox', { name: '搜索 ' + kind }).waitFor()
    }
    const acceptPicker = async (count = 1) => {
      await picker.getByRole('button', { name: '添加所选 (' + count + ')' }).click()
      await picker.waitFor({ state: 'hidden' })
    }
    assert.equal(resourceReads.size, 3)
    for (const agent of resourceReads.values()) assert.equal(agent, 'support')
    // Inactive catalog tabs share the same data. They must not render thousands of hidden rows.
    assert.equal(await page.locator(':is(.skill-overview, .mcp-overview, .rag-overview) .catalog-row:not(.catalog-head)').count(), 0)
    assert.deepEqual(await lines.locator('strong').allTextContents(), ['order-status', 'order-lookup', '服务规范'])
    assert.equal(await selection.getByRole('checkbox').count(), 0)
    await capture('resources')
    await page.setViewportSize({ width: 390, height: 844 })
    assert.ok(await selection.evaluate(el => el.scrollWidth <= el.clientWidth + 1))
    await capture('resources-mobile')
    await openPicker('Skill')
    await picker.getByText('共 1001 项').waitFor()
    assert.equal(await picker.getByRole('checkbox').count(), 6)
    assert.equal(await checkbox('Skill order-status').count(), 0)
    await checkbox('Skill weekly-report').check()
    assert.ok(await picker.evaluate(el => el.scrollWidth <= el.clientWidth + 1 && el.scrollHeight <= el.clientHeight + 1))
    assert.ok(await picker.locator('.picker-list').evaluate(el => el.scrollHeight <= el.clientHeight + 1))
    await capture('picker-mobile')
    await page.setViewportSize({ width: 360, height: 568 })
    assert.ok(await picker.evaluate(el => el.getBoundingClientRect().bottom <= innerHeight &&
      el.scrollWidth <= el.clientWidth + 1 && el.scrollHeight <= el.clientHeight + 1))
    await picker.locator('.btn-next').click()
    await checkbox('Skill service-guide-5').check()
    await capture('picker-compact')
    await page.keyboard.press('Escape')
    await picker.waitFor({ state: 'hidden' })
    assert.equal(await lines.count(), 3)
    await page.setViewportSize({ width: 1440, height: 900 })
    await openPicker('Skill')
    assert.ok(!await checkbox('Skill weekly-report').isChecked())
    await checkbox('Skill weekly-report').check()
    await capture('picker-skill')
    await picker.locator('.btn-next').click()
    await checkbox('Skill service-guide-5').check()
    await searchResources.fill('service-guide-1000')
    await checkbox('Skill service-guide-1000').check()
    await button('已选 3').click()
    assert.equal(await picker.getByRole('checkbox', { checked: true }).count(), 3)
    await capture('picker-selected')
    await button('显示全部').click()
    for (const name of ['ticket-summary', 'reply-draft', 'shipment-tracker']) await checkbox('Skill ' + name).check()
    await acceptPicker(6)
    const skillGroup = selection.getByRole('region', { name: 'Skill 资源' })
    assert.equal(await skillGroup.locator('.resource-line').count(), 4)
    await skillGroup.locator('.btn-next').click()
    await skillGroup.getByText('service-guide-1000', { exact: true }).waitFor()
    await selection.getByRole('textbox').fill('周报')
    assert.equal(await lines.count(), 1)
    await button('撤销更改').click()
    assert.equal(await lines.count(), 3)
    await openPicker('Skill')
    await searchResources.fill('汇总 周报')
    assert.equal(await picker.getByRole('checkbox').count(), 1)
    await checkbox('Skill weekly-report').check()
    await acceptPicker()
    await openPicker('Skill')
    await searchResources.fill('weekly-report')
    await picker.getByText('没有匹配的 Skill').waitFor()
    await button('清除搜索').click()
    await checkbox('Skill refund-guide').check()
    await picker.getByRole('button', { name: '取消' }).click()
    await picker.waitFor({ state: 'hidden' })
    assert.equal(await lines.count(), 4)
    await openPicker('MCP')
    assert.equal(await picker.getByRole('checkbox').count(), 1)
    assert.equal(await picker.getByText('sales-reports').count(), 0)
    await checkbox('MCP calendar').check()
    await capture('picker-mcp')
    await acceptPicker()
    await openPicker('RAG')
    assert.equal(await picker.getByText('财务制度').count(), 0)
    await checkbox('RAG 员工手册').check()
    await capture('picker-rag')
    await acceptPicker()
    assert.equal(writes.length, beforeBinding)
    await capture('changes')
    await button('查看变更').click()
    assert.equal(await lines.count(), 3)
    await capture('review')
    await button('返回列表').click()
    await page.setViewportSize({ width: 390, height: 844 })
    assert.ok(await selection.evaluate(el => el.scrollWidth <= el.clientWidth + 1))
    await capture('changes-mobile')
    await page.setViewportSize({ width: 1440, height: 900 })
    await button('保存配置').click()
    await page.locator('.agent-editor').waitFor({ state: 'hidden' })
    assert.deepEqual(writes.slice(beforeBinding), ['/api/v1/admin/agents/support/config'])
    assert.deepEqual(skills[0].agentIds, ['analysis', 'support'])
    assert.equal(skills[0].currentVersion, '8')
    assert.deepEqual(mcp[2].agentIds, [])
    assert.deepEqual(rag[0].instance.agentIds, [])
    await support.getByText('编辑配置').click()
    await button('资源选用').click()
    await selection.getByText('待审核 · v8', { exact: true }).waitFor()
    await page.locator('.selection-count').filter({ hasText: '已选用 6 项' }).waitFor()
    const calendar = lines.filter({ hasText: 'calendar' })
    const beforeRemove = writes.length
    const confirm = page.locator('.el-message-box')
    await calendar.getByRole('button', { name: '移除' }).click()
    await confirm.getByText('确认移除 1 项资源？').waitFor()
    await confirm.getByRole('button', { name: '取消' }).click()
    await confirm.waitFor({ state: 'hidden' })
    await calendar.getByRole('button', { name: '移除' }).click()
    await button('确认移除').click()
    await calendar.waitFor({ state: 'detached' })
    await page.locator('.selection-count').filter({ hasText: '移除 1 项' }).waitFor()
    await capture('removal-staged')
    await button('查看变更').click()
    await calendar.getByText('待移除').waitFor()
    await calendar.getByRole('button', { name: '撤销' }).click()
    await calendar.getByRole('button', { name: '移除' }).waitFor()
    assert.equal(writes.length, beforeRemove)
    await button('基础信息').click()
    for (const [label, version] of [['待审核', '6'], ['草稿', '7']]) {
      await page.locator('.agent-editor .el-radio-button').filter({ hasText: label }).click()
      const beforeSave = writes.length
      await button('保存配置').click()
      await support.getByText(label, { exact: true }).waitFor()
      assert.equal(writes.length, beforeSave + 1)
      await support.getByText(version, { exact: true }).waitFor()
      if (label === '待审核') {
        await support.getByText('编辑配置').click()
        await page.locator('.agent-version').filter({ hasText: '配置版本 6' }).waitFor()
        await button('资源选用').click()
        const mcpGroup = selection.getByRole('region', { name: 'MCP 资源' })
        await mcpGroup.getByRole('button', { name: '移除全部' }).click()
        await confirm.getByText('确认移除 2 项资源？').waitFor()
        await confirm.getByText('MCP · calendar').waitFor()
        await capture('confirm-removal')
        await button('确认移除').click()
        await mcpGroup.getByText('暂未选用 MCP').waitFor()
        assert.equal(await mcpGroup.locator('.resource-line').count(), 0)
        assert.equal(writes.length, beforeSave + 1)
        await button('基础信息').click()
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

    // The platform has one API key. Three states: the key, no key yet, and an outdated server
    // that still answers with a page — the last must surface as an error, never as a confusing empty state.
    const platformKey = { apiKeyId: 'k1', name: 'platform', userId: 'integration:1', tenantId: 'demo', username: null,
      scopes: 'agent.execute model.invoke', roles: '', isEnabled: true, createdAt: '2026-12-31T00:00:00Z', expiresAt: null }
    apiKey = { key: platformKey, plainKey: 'oa_fixture_plain_key_0000000000000000000000', usage: 'Authorization: Bearer oa_fixture', canCreate: false }
    await page.goto(base + '#/settings/api-keys')
    await page.locator('.oa-akdl-plain').getByText('oa_fixture_plain_key_0000000000000000000000').waitFor()
    assert.equal(await button('新建 Key').isDisabled(), true)
    await page.getByText('显示调用方法', { exact: true }).click()
    await page.getByText('X-OpenAgent-On-Behalf-Of', { exact: false }).first().waitFor()
    assert.equal(await page.locator('.oa-akdl-plain').locator('xpath=ancestor::section[1]').locator('.el-pagination, .oa-akpk-filter, .el-table, .el-date-editor').count(), 0)
    apiKey = { key: null, plainKey: null, usage: null, canCreate: true }
    await page.reload()
    await page.getByText('还没有 API Key', { exact: false }).waitFor()
    assert.equal(await button('新建 Key').isEnabled(), true)
    apiKey = { items: [platformKey], total: 1 }
    await page.reload()
    await page.getByText('服务端返回的不是单 Key 结构', { exact: false }).waitFor()
    assert.equal(await page.getByText('还没有 API Key', { exact: false }).count(), 0)
    apiKey = { key: platformKey, plainKey: 'oa_fixture_plain_key_0000000000000000000000', usage: 'Authorization: Bearer oa_fixture', canCreate: false }
    await page.goto(base + '#/settings/agents')
    await page.locator('.agent-overview').waitFor()
    admin = false
    await page.reload()
    await page.waitForURL('**/#/settings/account')
    assert.equal(await page.getByRole('tab', { name: 'Agent 配置' }).count(), 0)
    assert.deepEqual(writes, ['/api/v1/admin/mcp/order-lookup', '/api/v1/admin/skills/weekly-report/status',
      '/api/v1/admin/agents/support/config', '/api/v1/admin/agents/support/config',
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
