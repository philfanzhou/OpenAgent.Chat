import assert from 'node:assert/strict'

export async function checkMcpTools(page, capture) {
  const path = '/api/v1/admin/mcp/order-lookup/tools'
  const pattern = '**' + path + '**'
  const viewport = page.viewportSize()
  const names = [
    'get_order', 'list_orders', 'get_shipment', 'track_package', 'list_order_items', 'get_invoice',
    'cancel_order', 'refund_order', 'get_customer', 'check_inventory', 'get_payment_status',
    'update_delivery_address', 'list_returns', 'export_orders', 'generate_consolidated_order_fulfillment_report_by_warehouse',
  ]
  const tools = names.map(name => ({
    name, enabled: !['cancel_order', 'refund_order', 'export_orders'].includes(name),
    supported: name.length + 'order-lookup'.length <= 55,
    inputSchema: name === 'list_orders'
      ? { type: 'object', properties: { status: { type: 'string' }, limit: { type: 'integer' } } }
      : { type: 'object', required: ['orderId'], properties: {
          orderId: { type: 'string' }, ...(name === 'get_order' && { includeItems: { type: 'boolean' } }),
        } },
  }))
  const calls = []
  let policyWrites = 0
  let approvals = 0
  const mock = route => {
    const request = route.request()
    const url = new URL(request.url()).pathname
    if (url === path && request.method() === 'GET') {
      return route.fulfill({ json: { serverId: 'order-lookup', piSupported: true, tools,
        agents: [{ agentId: 'support', name: '客户服务' }] } })
    }
    if (request.method() === 'PUT') policyWrites++
    if (url === path + '/test' && request.method() === 'POST') {
      const body = request.postDataJSON()
      calls.push(body)
      if (body.confirm === false) return route.fulfill({ status: 204 })
      return route.fulfill({ json: body.approvalId
        ? { success: true, latencyMs: 128, blocks: 2, output: 'MCP_OUTPUT_MUST_STAY_HIDDEN' }
        : { approvalId: 'trial-' + ++approvals, expiresAt: new Date(Date.now() + 120000).toISOString() } })
    }
    return route.fulfill({ status: 405 })
  }
  const dialog = page.locator('.mcp-tools-dialog')
  const detail = dialog.locator('.tool-detail')
  const tool = name => dialog.locator('.tool-list button').filter({ hasText: name })
  const button = (root, name) => root.getByRole('button', { name, exact: true })
  const open = () => button(page.locator('.catalog-row').filter({ hasText: 'order-lookup' }), '工具').click()
  async function assertNoPolicyControls() {
    assert.equal(await dialog.getByRole('button', { name: /启用工具|停用工具/ }).count(), 0)
    assert.equal(await dialog.getByRole('combobox', { name: '工具状态' }).count(), 0)
    assert.doesNotMatch(await dialog.locator('aside').innerText(), /全部状态|已启用|已停用|不支持/)
  }
  async function close() {
    await page.keyboard.press('Escape')
    await dialog.waitFor({ state: 'hidden' })
  }

  await page.route(pattern, mock)
  try {
    await open()
    const orderId = detail.getByRole('textbox', { name: 'orderId', exact: true })
    await orderId.waitFor()
    await assertNoPolicyControls()
    await capture('mcp-tools')
    await button(dialog, '查看可用范围').click()
    await page.locator('.scope-agents').getByText('support', { exact: true }).waitFor()
    await button(dialog, '查看可用范围').click()
    await dialog.locator('.btn-next').click()
    const historical = tool('export_orders')
    await historical.getByText('仅查看', { exact: true }).waitFor()
    await historical.click()
    await detail.getByText('此工具已由现有配置停用，仅可查看参数。', { exact: true }).waitFor()
    await detail.getByText('orderId', { exact: true }).waitFor()
    assert.equal(await button(detail, '测试调用').count(), 0)
    await assertNoPolicyControls()
    assert.deepEqual(calls, [])

    const search = dialog.getByRole('textbox', { name: '搜索工具' })
    await search.fill('includeItems')
    assert.equal(await dialog.locator('.tool-list button').count(), 1)
    await search.fill('list_orders')
    await tool('get_order').waitFor({ state: 'hidden' })
    await tool('list_orders').waitFor()
    await search.clear()
    await tool('get_order').click()

    const test = button(detail, '测试调用')
    await test.click()
    await dialog.getByRole('alert').filter({ hasText: /必填|orderId|请填写/ }).first().waitFor()
    assert.deepEqual(calls, [])
    await orderId.fill('SO-20261225-1024')
    await button(detail, 'JSON').click()
    const json = detail.getByRole('textbox', { name: '测试参数 JSON' })
    const original = await json.inputValue()
    assert.deepEqual(JSON.parse(original), { orderId: 'SO-20261225-1024' })
    await json.fill('{"unlisted":true}')
    await button(detail, '表单').click()
    await detail.getByRole('alert').filter({ hasText: '请继续使用 JSON 模式' }).waitFor()
    assert.equal(await json.inputValue(), '{"unlisted":true}')
    await json.fill(original)
    await button(detail, '表单').click()
    assert.equal(await orderId.inputValue(), 'SO-20261225-1024')
    await test.click()
    await button(page, '确认调用').waitFor()
    assert.equal(calls.length, 1)
    const [trial] = calls
    assert.equal(trial.name, 'get_order')
    assert.equal(trial.agentId, 'support')
    assert.equal(trial.arguments.orderId, 'SO-20261225-1024')
    assert.equal(trial.approvalId, undefined)
    assert.equal(trial.confirm, undefined)
    const cancelled = page.waitForResponse(response =>
      new URL(response.url()).pathname === path + '/test' && response.status() === 204)
    await button(page.locator('.el-message-box'), '取消').click()
    await cancelled
    await button(page, '确认调用').waitFor({ state: 'hidden' })
    const declined = { ...trial, approvalId: 'trial-1', confirm: false }
    assert.deepEqual(calls, [trial, declined])
    assert.equal(await detail.getByText(/调用成功/).count(), 0)

    await test.click()
    await button(page, '确认调用').waitFor()
    assert.deepEqual(calls, [trial, declined, trial])
    await capture('mcp-tools-confirm')
    await button(page, '确认调用').click()
    await detail.getByText(/调用成功/).first().waitFor()
    assert.deepEqual(calls, [trial, declined, trial, { ...trial, approvalId: 'trial-2', confirm: true }])
    const summary = await detail.getByRole('status').filter({ hasText: '调用成功' }).innerText()
    assert.match(summary, /128\s*(ms|毫秒)/i)
    assert.match(summary, /2 个内容块.*正文已隐藏/)
    assert.doesNotMatch(await dialog.innerText(), /MCP_OUTPUT_MUST_STAY_HIDDEN/)
    await capture('mcp-tools-success')
    await close()

    await page.setViewportSize({ width: 390, height: 844 })
    await open()
    await tool('list_orders').waitFor()
    assert.ok(await detail.isHidden())
    await assertNoPolicyControls()
    await capture('mcp-tools-mobile')
    await tool('list_orders').click()
    await detail.filter({ hasText: 'list_orders' }).waitFor()
    await capture('mcp-tools-detail-mobile')
    await button(dialog, '返回列表').click()
    await tool('list_orders').waitFor()
    assert.ok(await detail.isHidden())
    await close()
    assert.equal(policyWrites, 0)
    assert.equal(calls.length, 4)
  } finally {
    await page.unroute(pattern, mock)
    await page.setViewportSize(viewport)
  }
}
