#!/usr/bin/env node
import assert from 'node:assert/strict'
import { mkdirSync } from 'node:fs'
import { resolve } from 'node:path'
import { resolvePlaywright, VIEWPORTS } from './lib.mjs'

const base = process.env.ADMIN_BASE ?? 'http://127.0.0.1:5213'
const output = resolve(process.env.ADMIN_OUTPUT ?? '/tmp/admin-api-20261013')
mkdirSync(output, { recursive: true })
const { chromium } = resolvePlaywright()
const browser = await chromium.launch({ executablePath: process.env.PW_CHROME ?? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome' })
const stamp = '2026-10-13T06:00:00Z'
const profile = { userId: '1', account: 'admin', displayName: '测试管理员', roleCodes: ['ADMIN'], permissions: ['admin:user:manage', 'dashboard:view:all'] }

try {
  for (const [name, viewport] of Object.entries({ ...VIEWPORTS, narrow: { width: 760, height: 850 } })) {
    const context = await browser.newContext({ viewport })
    await context.addInitScript((profile) => localStorage.setItem('mioc-auth-snapshot', JSON.stringify({ token: 'contract-test-only', scopeSelected: false, activeScope: {}, userProfile: profile })), profile)
    const page = await context.newPage()
    const errors = []; const writes = []; const reads = []
    page.on('pageerror', (error) => errors.push(error.message))
    const directories = [{ directoryId: 'dir_a', name: '生产监控', description: '生产', sortNo: 20, dashboardCount: 2 }, { directoryId: 'dir_b', name: '质量管控', description: null, sortNo: 10, dashboardCount: 1 }, { directoryId: 'dir_empty', name: '空目录', description: null, sortNo: 30, dashboardCount: 0 }]
    const boards = [{ dashboardCode: 'CONTROL_CENTER_GENERAL', directoryId: 'dir_a', sortNo: 20, displayName: null, note: null, status: 'published', updatedAt: stamp }, { dashboardCode: 'PRODUCTION_PROCESS_WIP', directoryId: 'dir_a', sortNo: 10, displayName: '自定义 WIP', note: null, status: 'published', updatedAt: stamp }, { dashboardCode: 'ZERO_DEFECT', directoryId: 'dir_b', sortNo: 10, displayName: null, note: null, status: 'draft', updatedAt: stamp }]
    let emptyPortal = false; let portalFailure = false; let saveFailure = null; let unknownPoint = false; let scopeFailure = false
    let sso = { enabled: false, issuer: 'https://iam.example.test', authorizationEndpoint: 'https://iam.example.test/auth', tokenEndpoint: 'https://iam.example.test/token', clientId: 'dashboard', redirectUri: 'https://dashboard.example.test/api/v1/auth/sso/callback', accountClaim: 'preferred_username', nameClaim: 'name', buttonLabel: '企业微信登录', clientSecretSet: true, revision: 3, updatedAt: stamp }
    let policy = { personalIdleMinutes: 120, exemptSharedAccounts: true, revision: 1, updatedAt: stamp }
    let sync = { configured: true, running: false, stale: false, total: 10, upserted: 7, failed: 3, lastSyncedAt: stamp, runStatus: 'PARTIAL', lastAttemptedAt: stamp, lastCompletedAt: stamp, failureCode: 'ACCOUNT_UPSERT_FAILURE' }
    const users = ['1', '2'].map((userId) => ({ userId, account: userId === '1' ? 'iam01' : 'kiosk', displayName: userId === '1' ? 'IAM用户' : '共享用户', employmentStatus: 'active', accountType: userId === '1' ? 'personal' : 'shared', localEnabled: true, accessState: userId === '1' ? 'ok' : 'locked', expiresAt: userId === '1' ? '2027-06-30T00:00:00Z' : null, lastLoginAt: null, roleNames: ['产线主管'], dataPermission: { visibleDashboards: 2, configuredDashboards: 0 } }))
    const roles = [{ roleId: '7', name: '产线主管', description: '测试角色', permissionKeys: [], builtin: false, enabled: true, userCount: 2 }]
    let dimensions = [{ level: 'line', values: [{ code: 'old_line', label: '旧线体名称' }] }]
    await page.route('**/api/**', async (route) => {
      const request = route.request()
      if (!new URL(request.url()).pathname.startsWith('/api/')) return route.continue()
      const path = new URL(request.url()).pathname.replace(/^\/api/, ''); const method = request.method()
      const body = request.postData() ? request.postDataJSON() : undefined
      if (method === 'GET') reads.push(path); else writes.push({ path, method, body, headers: request.headers(), at: Date.now() })
      const reply = (data, status = 200) => route.fulfill({ status, contentType: 'application/json', body: status === 204 || data === undefined ? '' : JSON.stringify(data) })
      const failure = (status, code, message) => reply({ code, message, traceId: 'contract-trace' }, status)
      if (path === '/v1/auth/me') return reply(profile)
      if (path === '/v1/auth/activity') return reply(undefined, 204)
      if (path === '/v1/auth/sso') return reply({ enabled: true, buttonLabel: '企业微信登录' })
      if (path === '/v1/directories') return reply(directories)
      if (path === '/v1/dashboards') {
        if (portalFailure) return failure(503, 'PORTAL_SYSTEM_CONFIGURATION_UNAVAILABLE', '系统配置未初始化')
        return reply(emptyPortal ? [] : [...boards.filter((board) => board.status === 'published'), { dashboardCode: 'UNKNOWN_BOARD', directoryId: 'dir_empty', sortNo: 1, displayName: '不应显示' }])
      }
      if (path === '/v1/admin/system/sso') {
        if (method === 'GET') return reply(sso)
        if (saveFailure) return failure(...saveFailure)
        assert.deepEqual(Object.keys(body).sort(), ['enabled', 'issuer', 'authorizationEndpoint', 'tokenEndpoint', 'clientId', 'redirectUri', 'accountClaim', 'nameClaim', 'buttonLabel'].sort())
        sso = { ...sso, ...body, revision: sso.revision + 1 }; return reply(sso)
      }
      if (path === '/v1/admin/system/sso/revisions') { const { updatedAt: _, ...fields } = sso; return reply([{ ...fields, revision: 2, changedAt: stamp }]) }
      if (path === '/v1/admin/system/sso/revisions/2/restore') { assert.equal(body, undefined); sso = { ...sso, revision: sso.revision + 1 }; return reply(sso) }
      if (path === '/v1/admin/system/session-policy') {
        if (method === 'GET') return reply(policy)
        assert.deepEqual(body, { personalIdleMinutes: 90, exemptSharedAccounts: true })
        policy = { ...policy, ...body, revision: 2 }; return reply(policy)
      }
      if (path === '/v1/admin/system/iam-sync') { if (method === 'POST') sync = { ...sync, running: true, runStatus: 'RUNNING' }; return reply(sync) }
      if (path === '/v1/admin/users') return reply({ items: users, page: 1, size: 200, total: 2 })
      const userMatch = /^\/v1\/admin\/users\/(\d+)$/.exec(path)
      if (userMatch) {
        const user = users.find((user) => user.userId === userMatch[1]); const { dataPermission: _, ...detail } = user
        if (method === 'PATCH') { assert.ok(Object.keys(body).every((key) => ['roleIds', 'expiresAt', 'localEnabled'].includes(key))); Object.assign(user, body) }
        return reply({ ...detail, iamSubjectId: user.userId === '1' ? 'iam-subject' : null, roleIds: ['7'], createdAt: stamp, updatedAt: stamp })
      }
      if (path === '/v1/admin/users/2/unlock') { users[1].accessState = 'ok'; return reply(undefined) }
      if (path === '/v1/admin/roles') return reply(roles)
      if (path === '/v1/admin/roles/7/users') return reply({ items: users, page: 1, size: 50, total: 2 })
      if (path === '/v1/admin/permission-points') return reply([{ key: 'admin:user:manage', label: '管理系统', group: unknownPoint ? 'unknown' : 'admin' }, { key: 'dashboard:view:all', label: '全部看板（仅查看）', group: 'view' }, { key: 'dashboard:view:CONTROL_CENTER_GENERAL', label: '中控看板', group: 'view' }])
      if (path === '/v1/admin/roles/7/grants') return reply(body ?? { directories: [{ directoryId: 'dir_a', view: true, edit: false, dashboards: [{ dashboardCode: 'CONTROL_CENTER_GENERAL', view: true, create: false, edit: false }] }], systemPermissions: [] })
      if (path === '/v1/admin/data-permissions/users') return reply({ items: users.map((user) => ({ ...user, visibleDashboards: 2, configuredDashboards: 1 })), page: 1, size: 50, total: 2 })
      if (/^\/v1\/admin\/data-permissions\/\d+$/.test(path)) return reply({ dashboards: [{ ...boards[0], configured: true, dimensions }] })
      if (/^\/v1\/admin\/data-permissions\/\d+\/CONTROL_CENTER_GENERAL$/.test(path)) {
        if (scopeFailure) return failure(503, 'SCOPE_MAPPING_UNAVAILABLE', '数据范围功能未就绪')
        dimensions = body.dimensions; return reply({ ...boards[0], configured: true, dimensions })
      }
      if (path === '/v1/admin/scope-dimensions') return reply({ lastRefreshedAt: stamp, levels: [{ level: 'line', label: '线体', options: [{ value: 'new_line', label: '新线体' }] }] })
      if (path === '/v1/admin/directories') return reply(directories)
      if (path === '/v1/admin/dashboards') return reply(boards)
      if (path === '/v1/admin/directories/order') { assert.deepEqual([...body.orderedIds].sort(), directories.map((dir) => dir.directoryId).sort()); return reply(undefined) }
      if (path === '/v1/admin/dashboards/ZERO_DEFECT') return reply({ ...boards[2], visibleUserCount: 20, unconfiguredDataPermissionCount: 5 })
      if (path === '/v1/admin/dashboards/ZERO_DEFECT/publish') { assert.deepEqual(body, { acknowledgeUnlimitedData: true }); boards[2].status = 'published'; return reply(boards[2]) }
      return failure(404, 'RESOURCE_NOT_FOUND', `测试未定义接口 ${method} ${path}`)
    })

    await page.goto(`${base}/dashboards`)
    await page.locator('.catalog-card').first().waitFor().catch(async (error) => { process.stderr.write(JSON.stringify({ url: page.url(), text: await page.locator('body').innerText(), errors, reads }) + '\n'); throw error })
    assert.deepEqual(await page.locator('.card-title').allTextContents(), ['自定义 WIP', '中控看板', '中控看板-HMI'])
    assert.deepEqual(await page.locator('.directory-parent .directory-name').allTextContents(), ['生产监控'])
    await page.getByPlaceholder('搜索看板...').fill('不匹配'); await page.getByText('没有匹配的看板').waitFor()
    await page.getByPlaceholder('搜索看板...').fill('')
    await page.screenshot({ path: `${output}/${name}-portal.png`, fullPage: true })
    emptyPortal = true; await page.reload(); await page.getByText('暂无可访问的看板').waitFor()
    portalFailure = true; await page.reload(); await page.getByRole('alert').getByText('系统配置未初始化', { exact: false }).waitFor()
    portalFailure = false; emptyPortal = false; await page.getByRole('button', { name: '重试', exact: true }).click(); await page.locator('.catalog-card').first().waitFor()

    await page.goto(`${base}/admin/system`)
    await page.getByRole('button', { name: '配置', exact: true }).waitFor()
    await page.locator('input[type=number]').fill('90'); await page.getByRole('button', { name: '保存', exact: true }).click(); await page.getByText('会话策略已保存').waitFor()
    assert.equal(await page.locator('.check-label input').isDisabled(), true)
    await page.getByRole('button', { name: '配置', exact: true }).click()
    assert.equal(await page.getByRole('dialog').getByLabel('Client Secret').inputValue(), '')
    await page.getByRole('dialog').getByRole('button', { name: '保存', exact: true }).click(); await page.getByText('单点登录配置已保存').waitFor()
    await page.getByRole('button', { name: '历史版本', exact: true }).click(); await page.getByRole('dialog').getByRole('button', { name: '恢复此版本' }).waitFor()
    page.once('dialog', (dialog) => dialog.accept()); await page.getByRole('button', { name: '恢复此版本' }).click(); await page.getByText('历史配置已恢复为新版本').waitFor()
    await page.getByRole('button', { name: '配置', exact: true }).click()
    saveFailure = [409, 'CONFIG_VERSION_CONFLICT', '系统配置已被其他管理员修改']
    assert.equal(Math.round((await page.getByRole('dialog').boundingBox()).width), Math.min(760, viewport.width - 32))
    await page.getByRole('dialog').getByLabel('Client ID', { exact: true }).fill('保留输入')
    await page.getByRole('dialog').getByRole('button', { name: '保存', exact: true }).click(); await page.getByRole('dialog').getByRole('alert').waitFor()
    assert.equal(await page.getByRole('dialog').getByLabel('Client ID', { exact: true }).inputValue(), '保留输入')
    saveFailure = [503, 'PORTAL_METADATA_BUSY', '元数据更新繁忙，本次写入未提交']
    await page.getByRole('dialog').getByRole('button', { name: '保存', exact: true }).click(); await page.getByRole('dialog').getByText(/元数据更新繁忙/).waitFor()
    assert.equal(await page.getByRole('dialog').getByRole('button', { name: '保存', exact: true }).isEnabled(), true)
    saveFailure = [503, 'SSO_PROVIDER_UNAVAILABLE', '单点登录暂不可用，请用本地登录']
    await page.getByRole('dialog').getByRole('button', { name: '保存', exact: true }).click(); await page.getByRole('dialog').getByText(/单点登录暂不可用/).waitFor()
    assert.equal(await page.getByRole('dialog').getByRole('button', { name: '保存', exact: true }).isDisabled(), true)
    await page.getByRole('dialog').getByRole('button', { name: '取消' }).click(); saveFailure = null
    await page.getByRole('button', { name: '重新加载配置' }).click()
    await page.getByText(/部分账号同步失败/).waitFor()
    await page.getByRole('button', { name: '立即同步', exact: true }).click(); await page.getByRole('button', { name: '同步中…', exact: true }).waitFor()
    assert.equal(await page.getByRole('button', { name: '同步中…', exact: true }).isDisabled(), true)
    sync = { ...sync, running: false, runStatus: 'SUCCEEDED', failed: 0, upserted: 10 }
    await page.getByRole('button', { name: '刷新状态' }).click(); await page.getByRole('button', { name: '立即同步', exact: true }).waitFor()
    await page.locator('.admin-content').evaluate((element) => { element.scrollTop = 0 })
    await page.screenshot({ path: `${output}/${name}-system.png`, fullPage: true })
    await page.getByRole('button', { name: '配置', exact: true }).click(); await page.screenshot({ path: `${output}/${name}-sso.png`, fullPage: true }); await page.getByRole('dialog').getByRole('button', { name: '取消' }).click()

    await page.goto(`${base}/admin/users`); await page.locator('.users-table tbody tr').first().waitFor()
    assert.ok(reads.includes('/v1/admin/users/1') && reads.includes('/v1/admin/users/2'), '来源须从详情确认')
    await page.getByRole('button', { name: /IAM 同步/ }).click(); assert.equal(await page.locator('.users-table tbody tr').count(), 1)
    assert.equal(await page.locator('.users-table tbody .a-switch').count(), 0)
    await page.getByRole('button', { name: /本地账号/ }).first().click(); await page.getByRole('button', { name: '激活', exact: true }).click(); await page.getByText('账号已激活').waitFor()
    await page.screenshot({ path: `${output}/${name}-users.png`, fullPage: true })

    await page.goto(`${base}/admin/permissions`); await page.getByRole('button', { name: '数据权限', exact: true }).click()
    await page.getByText('旧线体名称（已不在候选中）').waitFor()
    await page.getByLabel('新线体', { exact: true }).check(); await page.getByRole('button', { name: '保存', exact: true }).click(); await page.getByText('数据权限已保存').waitFor()
    assert.deepEqual(dimensions[0].values, [{ code: 'old_line', label: '旧线体名称' }, { code: 'new_line', label: '新线体' }])
    scopeFailure = true; await page.getByRole('button', { name: '保存', exact: true }).click(); await page.getByRole('alert').getByText(/数据范围功能未就绪/).waitFor()
    assert.equal(await page.getByRole('button', { name: '保存', exact: true }).isDisabled(), true)
    assert.equal(await page.getByLabel('新线体', { exact: true }).isChecked(), true)
    await page.screenshot({ path: `${output}/${name}-permissions.png`, fullPage: true })
    unknownPoint = true; await page.reload(); await page.getByRole('alert').getByText('权限点分组与前端契约不一致').waitFor()
    if (await page.getByRole('button', { name: '保存授权' }).count()) assert.equal(await page.getByRole('button', { name: '保存授权' }).isDisabled(), true)

    await page.goto(`${base}/admin/catalog`); await page.locator('.board-row').first().waitFor()
    assert.deepEqual(await page.locator('.board-row').first().locator('.a-action-row button').allTextContents(), ['分享', '修改', '移动'])
    await page.locator('.board-row').filter({ hasText: '零缺陷看板' }).getByRole('switch').click(); await page.getByRole('dialog').getByText(/20/).waitFor()
    await page.getByRole('dialog').getByRole('button', { name: '确认上线' }).click(); await page.getByText('看板已上线').waitFor()
    await page.screenshot({ path: `${output}/${name}-catalog.png`, fullPage: true })
    const authenticated = writes.filter((write) => write.path !== '/v1/auth/sso')
    assert.ok(authenticated.length > 0)
    for (const write of authenticated) { assert.equal(write.headers.authorization, 'Bearer contract-test-only'); assert.match(write.headers.accept, /application\/json/) }
    const activityWrites = writes.filter((write) => write.path === '/v1/auth/activity')
    assert.ok(activityWrites.length <= 1 || activityWrites.every((write, index) => index === 0 || write.at - activityWrites[index - 1].at >= 59_000), '真实操作活跃上报每分钟最多一次')
    assert.deepEqual(errors, [])
    await context.close()
    process.stdout.write(`[admin-api-contract] ${name}: raw JSON / 请求体 / 200 空体 / 409 / 503 / 目录空态通过\n`)
  }
  for (const probeStatus of [200, 503]) {
    const context = await browser.newContext()
    const page = await context.newPage()
    await page.route('**/api/**', (route) => {
      const path = new URL(route.request().url()).pathname
      if (!path.startsWith('/api/')) return route.continue()
      if (path === '/api/v1/auth/sso') return route.fulfill({ status: probeStatus, contentType: 'application/json', body: JSON.stringify(probeStatus === 200 ? { enabled: true, buttonLabel: '企业微信登录' } : { code: 'SSO_FLOW_UNAVAILABLE', message: '暂不可用' }) })
      assert.equal(path, '/api/v1/auth/sso/login')
      assert.equal(route.request().isNavigationRequest(), true)
      return route.fulfill({ status: 200, contentType: 'text/html', body: '<p>SSO 导航测试</p>' })
    })
    await page.goto(`${base}/login`)
    await page.getByRole('button', { name: '登录', exact: true }).waitFor()
    if (probeStatus === 200) { await page.getByRole('button', { name: '企业微信登录' }).click(); await page.waitForURL('**/api/v1/auth/sso/login') }
    else { await page.waitForLoadState('networkidle'); assert.equal(await page.getByRole('button', { name: '企业微信登录' }).count(), 0) }
    await context.close()
  }
  process.stdout.write('[admin-api-contract] SSO 匿名探测 / 整页跳转 / 探测失败保留本地登录通过\n')
  const idleContext = await browser.newContext()
  await idleContext.addInitScript((profile) => localStorage.setItem('mioc-auth-snapshot', JSON.stringify({ token: 'idle-test-only', scopeSelected: false, activeScope: {}, userProfile: profile })), profile)
  const idlePage = await idleContext.newPage()
  await idlePage.route('**/api/**', (route) => {
    const path = new URL(route.request().url()).pathname
    if (!path.startsWith('/api/')) return route.continue()
    const anonymous = path === '/api/v1/auth/sso'
    return route.fulfill({ status: anonymous ? 200 : 401, contentType: 'application/json', body: JSON.stringify(anonymous ? { enabled: false } : { code: 'SESSION_IDLE_EXPIRED', message: '会话已过期' }) })
  })
  await idlePage.goto(`${base}/dashboards`)
  await idlePage.waitForURL('**/login?**reason=session-idle-expired*')
  await idlePage.getByText('长时间未操作，登录状态已失效，请重新登录').waitFor()
  assert.equal(await idlePage.evaluate(() => JSON.parse(localStorage.getItem('mioc-auth-snapshot')).token), null)
  await idleContext.close()
  process.stdout.write('[admin-api-contract] 个人闲置 401 清登录态与原因提示通过\n')
} finally { await browser.close() }
