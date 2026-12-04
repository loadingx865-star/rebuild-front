import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import vm from 'node:vm'
import { AxiosError, type InternalAxiosRequestConfig } from 'axios'
import { computed, reactive, ref } from 'vue'
import ts from 'typescript'
import { resolveHmiLineDashboardPreviewQuery } from '../src/api/hmiLineDashboardPortalSnapshot.ts'
import { resolveKbn01SnapshotFromFilter } from '../src/api/kbn01SnapshotQuery.ts'
import { invalidateKbn01RoutesCache } from '../src/api/kbn01.ts'
import { httpClient } from '../src/utils/request.ts'
import { adaptKbn01SnapshotToSmtProduction, createEmptySmtProductionResponse, fetchSmtProductionData } from '../src/api/smtProduction.ts'
import { resolveSmtDashboardRouteContext, toSmtProductionQuery } from '../src/utils/smtDashboardRoute.ts'
import { resolveLineBoardPreviewQuery } from '../src/utils/portalPreviewSession.ts'
import type { PortalPreviewSession } from '../src/utils/portalPreviewSession.ts'
import type { Kbn01Snapshot } from '../src/types/kbn01.ts'

// Development checks only: no browser, source database, refresh or Redis access.
const savedQuery = {
  customer: '示例客户', processSection: '组装', line: 'HMI-LINE', routeId: 'hmi-confirmed-kbn01',
  base: '惠州', department: 'HMI-ACCOUNT', workshop: '组装车间', date: '2026-10-23',
}
const session: PortalPreviewSession = {
  currentDashboardCode: 'line-body', currentFullscreenPath: '/line-body',
  confirmedDashboardCode: 'hmi_line_dashboard', confirmedPreviewQuery: savedQuery,
  confirmedFilterValues: { ...savedQuery }, confirmedSelectedFields: [],
}
const tests: Array<[string, () => void | Promise<void>]> = []
const test = (name: string, run: () => void | Promise<void>) => tests.push([name, run])
const restore = (options: Partial<Parameters<typeof resolveHmiLineDashboardPreviewQuery>[0]> = {}) =>
  resolveHmiLineDashboardPreviewQuery({ routeQuery: {}, session, ...options })

function snapshotQuery(values: Record<string, string>) {
  const context = resolveSmtDashboardRouteContext({
    routeQuery: {}, previewQuery: values, defaultProcessSection: '', defaultLine: '',
  })
  return { ...toSmtProductionQuery(context), lineBoardVariant: 'HMI' as const }
}

function componentSource(file: string) {
  const component = readFileSync(new URL(`../src/${file}`, import.meta.url), 'utf8')
  const script = component.match(/<script setup lang="ts">([\s\S]*?)<\/script>/)![1]!
  return ts.createSourceFile(file, script, ts.ScriptTarget.Latest, true)
}

function componentSelections(file: string, names: string[], bindings: Record<string, unknown>) {
  const source = componentSource(file)
  const declarations = source.statements.filter((node) => ts.isVariableStatement(node)
    && node.declarationList.declarations.some((item) => ts.isIdentifier(item.name)
      && names.includes(item.name.text)))
  assert.equal(declarations.length, names.length)
  const program = ts.transpileModule([
    ...declarations.map((node) => node.getText(source)),
    `globalThis.selection = { ${names.join(', ')} };`,
  ].join('\n'), {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.None },
  }).outputText
  const context = vm.createContext(bindings)
  vm.runInContext(program, context)
  return context.selection
}

function sharedPage(previewQuery: Record<string, string>, saved: PortalPreviewSession | null = session,
  presentationVariant = 'demo-hmi', routeQuery = {}, directDashboard = true) {
  return componentSelections('features/smt-production/SmtProductionPage.vue',
    ['portalResumePreviewQuery', 'resolved', 'safeQuery'], {
      computed, route: { query: routeQuery, meta: { directDashboard } },
      props: { previewQuery, presentationVariant, defaultProcessSection: 'SMT', defaultLine: '24S04' },
      readPortalPreviewSession: () => saved, resolveLineBoardPreviewQuery,
      resolveSmtDashboardRouteContext, toSmtProductionQuery,
    })
}

function portalClose(saved: PortalPreviewSession | null = session) {
  const source = componentSource('views/Portal.vue')
  const declarations = source.statements.filter((node) => ts.isFunctionDeclaration(node)
    && node.name?.text === 'closePreview')
  assert.equal(declarations.length, 1)
  const program = ts.transpileModule(
    `${declarations[0]!.getText(source)}
    globalThis.close = closePreview;`,
    { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.None } },
  ).outputText
  let stored = saved
  let clears = 0
  const fields = Object.fromEntries([
    'selectedDashboard', 'filterValues', 'confirmedPreviewQuery', 'confirmedFilterValues',
    'confirmedDashboard', 'confirmedSelectedFields', 'currentDashboardCode',
    'currentDashboardPortalCode', 'currentDashboardComponent', 'currentFullscreenPath', 'showFilterPanel',
  ].map((name) => [name, ref(null)]))
  const context = vm.createContext({
    ...fields,
    clearPortalPreviewSession: () => { stored = null; clears += 1 },
    cancelSmtSnapshotPrefetch: () => undefined, cancelKbn04SnapshotPrefetch: () => undefined,
    cancelKbn17SnapshotPrefetch: () => undefined,
  })
  vm.runInContext(program, context)
  return { fields, close: () => context.close(), saved: () => stored, clears: () => clears }
}

test('reload restores the exact confirmed KBN-01D identity and filters', () => {
  const before = JSON.stringify(session)
  const restored = restore()
  for (const [key, value] of Object.entries(savedQuery)) assert.equal(restored[key], value)
  const query = snapshotQuery(restored)
  assert.equal(query.routeId, savedQuery.routeId)
  assert.equal(query.department, savedQuery.department)
  assert.equal(query.workshop, savedQuery.workshop)
  assert.equal(query.lineBoardVariant, 'HMI')
  assert.equal(JSON.stringify(session), before)
})

test('legacy HMI alias and saved filter values remain recoverable without extra org requirements', () => {
  const restored = restore({
    session: {
      ...session, confirmedDashboardCode: 'line_body',
      confirmedPreviewQuery: { routeId: savedQuery.routeId },
      confirmedFilterValues: { processSection: '组装', line: 'HMI-LINE' },
    },
  })
  assert.equal(restored.line, 'HMI-LINE')
  assert.equal(restored.routeId, savedQuery.routeId)
  assert.equal(restored.department, undefined)
})

test('complete URL takes priority over preview and saved identity', () => {
  const restored = restore({
    routeQuery: { ...savedQuery, routeId: 'url-kbn01', department: 'URL-ACCOUNT', line: [' URL-LINE ', 'ignored'] },
    previewQuery: { ...savedQuery, routeId: 'old-preview-kbn01' },
  })
  assert.equal(restored.routeId, 'url-kbn01')
  assert.equal(restored.line, 'URL-LINE')
  assert.equal(restored.department, 'URL-ACCOUNT')
  assert.equal(restored.customer, '示例客户')
})

test('legal short URL never inherits another account or opaque routeId', () => {
  const restored = restore({
    routeQuery: { processSection: '组装', line: 'SAME-LINE' },
    previewQuery: { ...savedQuery },
  })
  assert.equal(restored.line, 'SAME-LINE')
  for (const key of ['routeId', 'base', 'department', 'majorLine', 'workshop']) {
    assert.equal(restored[key], undefined, `unexpected inherited ${key}`)
  }
})

test('incomplete URL stays incomplete instead of mixing saved filters', () => {
  const restored = restore({ routeQuery: { line: 'OTHER-LINE' } })
  assert.equal(restored.line, 'OTHER-LINE')
  assert.equal(restored.processSection, undefined)
  assert.equal(restored.routeId, undefined)
})

test('preview selection precedes saved session and display-only URL preserves that scope', () => {
  const restored = restore({
    routeQuery: { date: '2026-10-22' },
    previewQuery: { processSection: '包装', line: 'PREVIEW-LINE', routeId: 'preview-kbn01' },
  })
  assert.equal(restored.routeId, 'preview-kbn01')
  assert.equal(restored.line, 'PREVIEW-LINE')
  assert.equal(restored.date, '2026-10-22')
  assert.equal(restored.department, undefined)
})

test('missing, incomplete and other-board sessions do not invent a default line', () => {
  assert.deepEqual(restore({ session: null }), {})
  assert.deepEqual(restore({ session: { ...session, confirmedPreviewQuery: {}, confirmedFilterValues: {} } }), {})
  for (const code of ['assembly_work_order', 'smt_production_achievement', 'work_order_query']) {
    assert.deepEqual(restore({ session: { ...session, confirmedDashboardCode: code } }), {})
  }
})

test('LineBodyDashboard executes recovery before the shared page receives its preview', () => {
  const component = readFileSync(new URL('../src/views/dashboard/LineBodyDashboard.vue', import.meta.url), 'utf8')
  const script = component.match(/<script setup lang="ts">([\s\S]*?)<\/script>/)![1]!
  const source = ts.createSourceFile('LineBodyDashboard.ts', script, ts.ScriptTarget.Latest, true)
  const declaration = source.statements.find((node) => ts.isVariableStatement(node)
    && node.declarationList.declarations.some((item) => ts.isIdentifier(item.name)
      && item.name.text === 'demoCustomerPreviewQuery'))
  assert.ok(declaration)
  const program = ts.transpileModule(
    `${declaration.getText(source)}\nglobalThis.query = demoCustomerPreviewQuery;`,
    { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.None } },
  ).outputText
  const compile = (directDashboard: boolean, previewQuery: Record<string, string> = {}, routeQuery = {}) => {
    const context = vm.createContext({
      computed, route: { query: routeQuery, meta: { directDashboard } }, props: { previewQuery },
      readPortalPreviewSession: () => session,
      resolveHmiLineDashboardPreviewQuery: process.env.HMI_LINE_RECOVERY_MUTATION === 'drop-session'
        ? (options: Parameters<typeof restore>[0]) => restore({ ...options, session: null })
        : resolveHmiLineDashboardPreviewQuery,
    })
    vm.runInContext(program, context)
    return context.query.value as Record<string, string>
  }
  assert.equal(compile(true).routeId, savedQuery.routeId)
  assert.equal(Object.keys(compile(false)).length, 0)
  assert.equal(compile(false, savedQuery).routeId, savedQuery.routeId)
  assert.equal(compile(false, savedQuery, { line: 'UNCONFIRMED-LINE' }).line, savedQuery.line)
})

function routeRecord(path: string) {
  const source = ts.createSourceFile('router.ts',
    readFileSync(new URL('../src/router/index.ts', import.meta.url), 'utf8'),
    ts.ScriptTarget.Latest, true)
  let record: ts.ObjectLiteralExpression | undefined
  const visit = (node: ts.Node) => {
    if (ts.isObjectLiteralExpression(node) && ts.isArrayLiteralExpression(node.parent)
      && ts.isVariableDeclaration(node.parent.parent)
      && node.parent.parent.name.getText(source) === 'routes'
      && node.properties.some((property) =>
      ts.isPropertyAssignment(property) && property.name.getText(source) === 'path'
      && ts.isStringLiteral(property.initializer) && property.initializer.text === path)) record = node
    ts.forEachChild(node, visit)
  }
  visit(source)
  assert.ok(record, `missing route ${path}`)
  const program = ts.transpileModule(`globalThis.route = (${record.getText(source)});`, {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.None },
  }).outputText
  const context = vm.createContext({})
  vm.runInContext(program, context)
  return context.route
}

test('legacy Portal redirects to the catalog with its complete query and hash', () => {
  const route = routeRecord('/portal')
  assert.equal(route.component, undefined)
  assert.equal(route.name, undefined)
  const query = { ...savedQuery, repeated: ['one', 'two'], empty: null }
  const target = route.redirect({ query, hash: '#filters' })
  assert.equal(target.path, '/dashboards')
  assert.equal(target.query, query)
  assert.equal(target.hash, '#filters')
})

test('catalog is the authenticated entry and Portal has no automatic preview resurrection', () => {
  const catalog = routeRecord('/dashboards')
  assert.equal(catalog.name, 'dashboards')
  assert.equal(catalog.meta.requiresAuth, true)
  assert.match(String(catalog.component), /DashboardCatalog\.vue/)
  const source = componentSource('views/Portal.vue')
  const identifiers = new Set<string>()
  const visit = (node: ts.Node) => {
    if (ts.isIdentifier(node)) identifiers.add(node.text)
    ts.forEachChild(node, visit)
  }
  visit(source)
  assert.equal(identifiers.has('tryRestorePortalPreview'), false)
  assert.equal(identifiers.has('PORTAL_RESUME_PREVIEW_QUERY'), false)
})

test('actively closing preview clears its persisted session and displayed identity', () => {
  const portal = portalClose()
  portal.fields.currentDashboardCode!.value = 'line-body'
  portal.fields.confirmedPreviewQuery!.value = { ...savedQuery }
  portal.close()
  assert.equal(portal.saved(), null)
  assert.equal(portal.clears(), 1)
  assert.equal(portal.fields.currentDashboardCode!.value, null)
  assert.equal(portal.fields.currentDashboardComponent!.value, null)
  assert.equal(portal.fields.currentFullscreenPath!.value, null)
  assert.equal(Object.keys(portal.fields.confirmedPreviewQuery!.value).length, 0)
})

test('Portal preview consumer uses confirmed filters instead of an editing URL', () => {
  const page = sharedPage(restore(), session, 'demo-hmi', {
    editDashboard: 'hmi_line_dashboard', processSection: 'SMT', line: 'UNCONFIRMED-LINE',
    routeId: 'unconfirmed-route',
  }, false)
  assert.equal(page.safeQuery.value.line, savedQuery.line)
  assert.equal(page.safeQuery.value.routeId, savedQuery.routeId)
})

test('shared consumer cannot refill a foreign session after HMI rejected it', async () => {
  for (const saved of [null, { ...session, confirmedDashboardCode: 'smt_production_achievement' }]) {
    const page = sharedPage(restore({ session: saved }), saved)
    assert.equal(page.resolved.value.context, null)
    assert.match(page.resolved.value.error, /请选择|请先选择/)
    const requests: InternalAxiosRequestConfig[] = []
    httpClient.defaults.adapter = transport([], requests)
    await assert.rejects(fetchSmtProductionData(page.safeQuery.value), /不能为空/)
    assert.equal(requests.length, 0)
  }
  const restored = sharedPage(restore())
  assert.equal(restored.safeQuery.value.routeId, savedQuery.routeId)
  assert.equal(restored.safeQuery.value.lineBoardVariant, 'HMI')
  assert.equal(sharedPage({}, session, 'default').safeQuery.value.routeId, savedQuery.routeId)
})

type Reply = { status: number; data: unknown; headers?: Record<string, string> }
function transport(replies: Reply[], requests: InternalAxiosRequestConfig[]) {
  return async (config: InternalAxiosRequestConfig) => {
    requests.push(config)
    const reply = replies.shift()
    assert.ok(reply, `unexpected request: ${config.url}`)
    const response = {
      ...reply, statusText: String(reply.status), headers: reply.headers ?? {}, config,
    }
    if (config.validateStatus && !config.validateStatus(reply.status)) {
      throw new AxiosError('development transport response', 'ERR_BAD_RESPONSE', config, undefined, response)
    }
    return response
  }
}
const payload: Kbn01Snapshot = {
  snapshotVersion: 'hmi-development-version', sourceUpdatedAt: '2026-10-23T01:00:00Z',
  components: {
    workOrderSnapshot: { sscode: savedQuery.line }, processMetrics: {}, hourlyTrend: {},
    defectRanking: {}, esdStatus: {},
  },
}

test('direct HMI entry gets its first model from the snapshot without opening filters', async () => {
  const directQuery = {
    base: '惠州', department: '惠州-制造-制造一部【三期】', workshop: '三期二楼组装车间',
    line: '32F13', processSection: '组装', mode: '正常', date: '2026-11-03', customer: '示例客户',
    routeId: 'kbn01-hz-mes3hzb~FA~32F13~KanBanDetail',
  }
  const preview = resolveHmiLineDashboardPreviewQuery({ routeQuery: directQuery, session: null })
  const page = sharedPage(preview, null, 'demo-hmi', directQuery)
  const query = page.safeQuery.value
  assert.equal(query.model, undefined)
  assert.equal(query.lineBoardVariant, 'HMI')
  const props = reactive({
    presentationVariant: 'demo-hmi', routeContext: query,
    response: createEmptySmtProductionResponse(query),
  })
  const identity = componentSelections('features/smt-production/ProductionDashboardRenderer.vue',
    ['regions', 'selectedModel', 'selectedModels', 'identityInfo'], { computed, props }).identityInfo
  assert.equal(identity.value.model, '')
  const requests: InternalAxiosRequestConfig[] = []
  httpClient.defaults.adapter = transport([
    { status: 202, data: { code: 'DATA_WARMING_UP', retryAfterMillis: 0 } },
    { status: 200, data: {
      ...payload,
      components: { ...payload.components, workOrderSnapshot: {
        sscode: directQuery.line, moCode: 'CURRENT-MO',
        generalModelName: 'GENERAL-MODEL', customerProjectName: 'HMI-CURRENT-MODEL',
      } },
    }, headers: { etag: '"hmi-first-screen"' } },
    { status: 304, data: null, headers: { etag: '"hmi-first-screen"' } },
  ], requests)
  for (let attempt = 0; attempt < 2; attempt += 1) {
    const resolved = await resolveKbn01SnapshotFromFilter(query, {
      warmupRetryMs: 1, retryRandom: () => 0.5, maxWarmupAttempts: 2,
    })
    props.response = adaptKbn01SnapshotToSmtProduction(query, resolved.route, resolved.snapshot)
    assert.equal(identity.value.model, 'HMI-CURRENT-MODEL')
    assert.equal(identity.value.line, directQuery.line)
  }
  assert.equal(requests.length, 3)
  assert.ok(requests.every((request) => request.url === `/v1/kbn01/snapshots/${directQuery.routeId}`),
    'first-screen model must not depend on filter catalog or model-option requests')
})

test('restored query retries 202 then retains the KBN-01D body on ETag 304', async () => {
  const requests: InternalAxiosRequestConfig[] = []
  httpClient.defaults.adapter = transport([
    { status: 202, data: { code: 'DATA_WARMING_UP', retryAfterMillis: 0 } },
    { status: 200, data: payload, headers: { etag: '"hmi-version"' } },
    { status: 304, data: null, headers: { etag: '"hmi-version"' } },
  ], requests)
  const query = snapshotQuery(restore())
  let warmups = 0
  const first = await resolveKbn01SnapshotFromFilter(query, {
    warmupRetryMs: 1, retryRandom: () => 0.5, maxWarmupAttempts: 2,
    onWarmupAttempt: () => { warmups += 1 },
  })
  assert.equal(warmups, 1)
  assert.deepEqual(first.snapshot, payload)
  const second = await resolveKbn01SnapshotFromFilter(query)
  assert.equal(second.notModified, true)
  assert.deepEqual(second.snapshot, payload)
  assert.equal(second.etag, '"hmi-version"')
  assert.equal(requests.length, 3)
  assert.ok(requests.every((request) => request.url === `/v1/kbn01/snapshots/${savedQuery.routeId}`))
  assert.equal(requests[2]!.headers.get('If-None-Match'), '"hmi-version"')
})

test('warming cancellation stops the restored route without another request', async () => {
  const requests: InternalAxiosRequestConfig[] = []
  httpClient.defaults.adapter = transport([
    { status: 202, data: { code: 'DATA_WARMING_UP', retryAfterMillis: 0 } },
  ], requests)
  const controller = new AbortController()
  await assert.rejects(resolveKbn01SnapshotFromFilter(snapshotQuery(restore()), {
    signal: controller.signal, warmupRetryMs: 1,
    onWarmupAttempt: () => controller.abort(new Error('HMI selection changed')),
  }), /HMI selection changed/)
  assert.equal(requests.length, 1)
})

test('warming attempt limit returns a retryable state instead of a blank successful snapshot', async () => {
  const requests: InternalAxiosRequestConfig[] = []
  httpClient.defaults.adapter = transport([
    { status: 202, data: { code: 'DATA_WARMING_UP', retryAfterMillis: 0 } },
    { status: 202, data: { code: 'DATA_WARMING_UP', retryAfterMillis: 0 } },
  ], requests)
  await assert.rejects(resolveKbn01SnapshotFromFilter(snapshotQuery(restore()), {
    maxWarmupAttempts: 1, warmupRetryMs: 1,
  }), (error: Error & { snapshotError?: { code: string; status: number } }) => {
    assert.equal(error.snapshotError?.code, 'DATA_WARMING_UP')
    assert.equal(error.snapshotError?.status, 202)
    return true
  })
  assert.equal(requests.length, 2)
})

test('revoked access is a terminal failure and does not switch route or retry', async () => {
  const requests: InternalAxiosRequestConfig[] = []
  httpClient.defaults.adapter = transport([
    { status: 403, data: { code: 'ACCESS_DENIED' } },
  ], requests)
  await assert.rejects(resolveKbn01SnapshotFromFilter(snapshotQuery(restore()), {
    maxWarmupAttempts: 2, warmupRetryMs: 1,
  }), (error: Error & { snapshotError?: { code: string; status: number } }) => {
    assert.equal(error.snapshotError?.code, 'FORBIDDEN')
    assert.equal(error.snapshotError?.status, 403)
    return true
  })
  assert.equal(requests.length, 1)
})

test('preview display overrides survive into the snapshot query', () => {
  const query = snapshotQuery({
    customer: '示例客户', processSection: 'SMT', line: '23S02', date: '2026-10-24',
    attendance: '25', attendanceStandard: '24', dailyTarget: '3500', hourlyStandardOutput: '350',
  })
  assert.equal(query.attendance, 25)
  assert.equal(query.attendanceStandard, 24)
  assert.equal(query.dailyTarget, 3500)
  assert.equal(query.hourlyStandardOutput, 350)
})

const originalAdapter = httpClient.defaults.adapter
let failures = 0
try {
  for (const [name, run] of tests) {
    invalidateKbn01RoutesCache()
    try {
      await run()
    } catch (error) {
      failures += 1
      console.error(`FAIL ${name}:`, error)
    }
  }
} finally {
  httpClient.defaults.adapter = originalAdapter
  invalidateKbn01RoutesCache()
}
assert.equal(failures, 0, `${failures} HMI recovery development checks failed`)
console.log(`HMI line recovery: ${tests.length} development checks passed`)
