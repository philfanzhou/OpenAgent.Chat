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
  const changes = []
  let reads = 0
  const mock = route => {
    const request = route.request()
    const url = new URL(request.url()).pathname
    if (url === path && request.method() === 'GET') {
      reads++
      return route.fulfill({ json: { serverId: 'order-lookup', piSupported: true, tools,
        agents: [{ agentId: 'support', name: '客户服务' }] } })
    }
    if (url === path && request.method() === 'PUT') {
      const change = request.postDataJSON()
      changes.push(change)
      tools.find(tool => tool.name === change.name).enabled = change.enabled
      return route.fulfill({ status: 204 })
    }
    if (url === path + '/test' && request.method() === 'POST') {
      const body = request.postDataJSON()
      calls.push(body)
      return route.fulfill({ json: body.approvalId
        ? { success: true, latencyMs: 128, blocks: 2, output: 'MCP_OUTPUT_MUST_STAY_HIDDEN' }
        : { approvalId: 'trial-1', expiresAt: new Date(Date.now() + 120000).toISOString() } })
    }
    return route.fulfill({ status: 405 })
  }
  const dialog = page.locator('.mcp-tools-dialog')
  const detail = dialog.locator('.tool-detail')
  const tool = name => dialog.locator('.tool-list button').filter({ hasText: name })
  const button = (root, name) => root.getByRole('button', { name, exact: true })
  const open = () => button(page.locator('.catalog-row').filter({ hasText: 'order-lookup' }), '工具').click()
  async function close() {
    await page.keyboard.press('Escape')
    await dialog.waitFor({ state: 'hidden' })
  }

  await page.route(pattern, mock)
  try {
    await open()
    const orderId = detail.getByRole('textbox', { name: 'orderId', exact: true })
    await orderId.waitFor()
    await capture('mcp-tools')
    await button(dialog, '查看可用范围').click()
    await page.locator('.scope-agents').getByText('support', { exact: true }).waitFor()
    await button(dialog, '查看可用范围').click()
    await dialog.locator('.btn-next').click()
    await tool('export_orders').waitFor()
    await dialog.locator('.filter-line .el-select').click()
    await page.getByRole('option', { name: /已停用/ }).click()
    assert.equal(await dialog.locator('.tool-list button').count(), 3)
    await button(detail, '启用工具').waitFor()
    assert.equal(await button(detail, '测试调用').count(), 0)
    await dialog.locator('.filter-line .el-select').click()
    await page.getByRole('option', { name: /全部状态/ }).click()
    const search = dialog.getByRole('textbox', { name: '搜索工具' })
    await search.fill('includeItems')
    assert.equal(await dialog.locator('.tool-list button').count(), 1)
    await search.fill('list_orders')
    await tool('get_order').waitFor({ state: 'hidden' })
    await tool('list_orders').waitFor()
    await search.clear()
    await tool('get_order').click()

    const disable = button(detail, '停用工具')
    await disable.click()
    await button(page, '确认停用').waitFor()
    await button(page.locator('.el-message-box'), '取消').click()
    await button(page, '确认停用').waitFor({ state: 'hidden' })
    assert.deepEqual(changes, [])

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
    await capture('mcp-tools-confirm')
    await button(page, '确认调用').click()
    await detail.getByText(/调用成功/).first().waitFor()
    assert.deepEqual(calls, [trial, { ...trial, approvalId: 'trial-1', confirm: true }])
    const summary = await detail.getByRole('status').filter({ hasText: '调用成功' }).innerText()
    assert.match(summary, /128\s*(ms|毫秒)/i)
    assert.match(summary, /2 个内容块.*正文已隐藏/)
    assert.doesNotMatch(await dialog.innerText(), /MCP_OUTPUT_MUST_STAY_HIDDEN/)
    await capture('mcp-tools-success')

    await disable.click()
    const before = reads
    await button(page, '确认停用').click()
    await button(detail, '启用工具').waitFor()
    assert.deepEqual(changes, [{ name: 'get_order', enabled: false }])
    assert.ok(reads > before)
    await close()

    await page.setViewportSize({ width: 390, height: 844 })
    await open()
    await tool('list_orders').waitFor()
    assert.ok(await detail.isHidden())
    await capture('mcp-tools-mobile')
    await tool('list_orders').click()
    await detail.filter({ hasText: 'list_orders' }).waitFor()
    await capture('mcp-tools-detail-mobile')
    await button(dialog, '返回列表').click()
    await tool('list_orders').waitFor()
    assert.ok(await detail.isHidden())
    await close()
  } finally {
    await page.unroute(pattern, mock)
    await page.setViewportSize(viewport)
  }
}
