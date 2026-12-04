/** Development lifecycle contracts only; custom Vue host, no DOM/network/real-data acceptance. */
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import vm from 'node:vm'
import ts from 'typescript'
import { parse, compileScript } from 'vue/compiler-sfc'
import * as Vue from 'vue'
import { createPinia, setActivePinia } from 'pinia'
import { createMemoryHistory, createRouter, RouterView, useRoute } from 'vue-router'
import { AxiosError, type AxiosResponse, type InternalAxiosRequestConfig } from 'axios'
import { httpClient } from '../src/utils/request.ts'
import { useSmtProductionStore } from '../src/store/smtProduction.ts'
import { useAuthStore } from '../src/store/auth.ts'
import { useSmtProductionDashboard } from '../src/hooks/useSmtProductionDashboard.ts'
import { useKbn01Esd } from '../src/features/smt-production/useKbn01Esd.ts'
import { getAuthCacheNamespace } from '../src/security/authCacheSession.ts'
import { resolveSmtDashboardRouteContext, toSmtProductionQuery } from '../src/utils/smtDashboardRoute.ts'
import { resolveLineBoardPreviewQuery } from '../src/utils/portalPreviewSession.ts'
import { resolveDashboardTitle } from '../src/config/smtLayoutProfiles.ts'
import { SMT_PRODUCTION_REFRESH_INTERVAL, isRepairLineCode } from '../src/config/smtProduction.ts'
import { DEFAULT_DASHBOARD_STALE_SLA_MS } from '../src/composables/useDashboardHeaderChrome.ts'
import { createEmptySmtProductionResponse, resolveSmtProductionHeaderUpdatedAt, withKbn01EsdStatus } from '../src/api/smtProduction.ts'
import { loadWithChunkRecovery } from '../src/utils/chunkLoadRecovery.ts'
import { DASHBOARD_REQUERY_KEY, dashboardQueryKey } from '../src/utils/dashboardRequery.ts'
import type { UserProfile } from '../src/types/auth.ts'

// Compile the production setup AND unchanged template, stubbing only visual components.
const source = readFileSync(new URL('../src/features/smt-production/SmtProductionPage.vue', import.meta.url), 'utf8')
function compileForHost(source: string, id: string) {
  const { descriptor } = parse(source)
  const compiled = compileScript(descriptor, { id, inlineTemplate: true }).content
  const vueBindings: Record<string, unknown> = {}
  const program = ts.transpileModule(compiled, {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext },
    transformers: { before: [(context) => {
      const visit: ts.Visitor = (node) => {
        if (ts.isImportDeclaration(node)) {
          if ((node.moduleSpecifier as ts.StringLiteral).text === 'vue') {
            const names = node.importClause?.namedBindings
            if (names && ts.isNamedImports(names)) for (const entry of names.elements) {
              vueBindings[entry.name.text] = Vue[(entry.propertyName ?? entry.name).text as keyof typeof Vue]
            }
          }
          return undefined
        }
        if (ts.isExportAssignment(node)) return ts.factory.createVariableStatement(undefined,
          ts.factory.createVariableDeclarationList([ts.factory.createVariableDeclaration('Subject', undefined, undefined,
            ts.visitNode(node.expression, visit) as ts.Expression)], ts.NodeFlags.Const))
        if (ts.isCallExpression(node) && node.expression.kind === ts.SyntaxKind.ImportKeyword) {
          return ts.factory.createCallExpression(ts.factory.createIdentifier('loadRenderer'), undefined, [])
        }
        return ts.visitEachChild(node, visit, context)
      }
      return file => ts.visitNode(file, visit) as ts.SourceFile
    }] },
  }).outputText.replace(/^export \{\};?$/gm, '')
  return (bindings: Record<string, unknown>) => vm.runInNewContext(`${program}\nSubject`, { ...vueBindings, ...bindings })
}
const createPage = compileForHost(source.replace('</script>', '\ndefineExpose({ dashboard, renderResponse, rendererKey, esdPanel, dashboardHeaderUpdatedAt })\n</script>'), 'render-lifecycle')

type Host = { parent: Host | null; children: Host[] }
const node = (): Host => ({ parent: null, children: [] })
const host = Vue.createRenderer<Host, Host>({
  createElement: node, createText: node, createComment: node, patchProp() {}, setText() {}, setElementText() {},
  parentNode: n => n.parent, nextSibling: n => n.parent?.children[n.parent.children.indexOf(n) + 1] ?? null,
  insert(n, parent, anchor) {
    if (n.parent) n.parent.children.splice(n.parent.children.indexOf(n), 1)
    n.parent = parent
    const index = anchor ? parent.children.indexOf(anchor) : -1
    parent.children.splice(index < 0 ? parent.children.length : index, 0, n)
  },
  remove(n) { if (n.parent) n.parent.children.splice(n.parent.children.indexOf(n), 1); n.parent = null },
})
const original = { adapter: httpClient.defaults.adapter, now: Date.now, setTimeout, clearTimeout, setInterval, clearInterval }
let now = Date.parse('2026-10-29T00:00:00Z')
let timerId = 0
const timers = new Map<number, { at: number; callback: () => void; interval?: number }>()
Date.now = () => now
globalThis.setTimeout = ((callback: () => void, delay = 0) => {
  const id = ++timerId
  timers.set(id, { at: now + delay, callback })
  return id
}) as unknown as typeof setTimeout
globalThis.clearTimeout = ((id: number) => { timers.delete(id) }) as unknown as typeof clearTimeout
globalThis.setInterval = ((callback: () => void, delay: number) => {
  const id = Number(setTimeout(callback, delay))
  timers.get(id)!.interval = delay
  return id
}) as unknown as typeof setInterval
globalThis.clearInterval = globalThis.clearTimeout
const flush = async () => { for (let i = 0; i < 120; i += 1) await Promise.resolve(); await Vue.nextTick() }
async function advance(ms: number) {
  const end = now + ms
  while (true) {
    const next = [...timers].filter(([, t]) => t.at <= end).sort((a, b) => a[1].at - b[1].at)[0]
    if (!next) break
    const [id, timer] = next
    now = timer.at
    if (timer.interval) timer.at += timer.interval
    else timers.delete(id)
    timer.callback()
    await flush()
  }
  now = end
  await flush()
}
type Pending = { config: InternalAxiosRequestConfig; resolve: (value: AxiosResponse) => void; reject: (error: unknown) => void; settled?: boolean }
let requests: Pending[] = []
httpClient.defaults.adapter = config => new Promise((resolve, reject) => requests.push({ config, resolve, reject }))
function answer(request: Pending, data: unknown) {
  request.settled = true
  request.resolve({ config: request.config, data, status: 200, statusText: '200', headers: {} })
}
function fail(request: Pending, status: number, code: string) {
  request.settled = true
  request.reject(new AxiosError(code, 'ERR_BAD_RESPONSE', request.config, undefined,
    { config: request.config, data: { code, message: code }, status, statusText: String(status), headers: {} }))
}
async function request(path: string): Promise<Pending> {
  await flush()
  const found = requests.find(item => !item.settled && item.config.url === path && !item.config.signal?.aborted)
  assert.ok(found, `missing deferred request ${path}`)
  return found
}
function owner(id: string | null) {
  localStorage.setItem('mioc-auth-snapshot', JSON.stringify({ token: id, cacheSessionId: id }))
  getAuthCacheNamespace()
}
const main = (version: string, target = 1234) => ({ snapshotVersion: version, generatedAt: new Date(now).toISOString(),
  components: { workOrderSnapshot: { generalTodayTarget: target, todayTarget: target }, processMetrics: { rows: [] },
    hourlyTrend: { rows: [] }, defectRanking: { rows: [] }, esdStatus: { available: false } } })
const firstRoute = 'kbn01-hz-smt~SMT2~24S03~SMT'
const snapshotPath = (id = firstRoute) => `/v1/kbn01/snapshots/${id}`
const esdPath = (id = firstRoute) => `/v1/kbn01/routes/${id}/esd`
const visualStub = { render: () => null }
let ownerId = 0
function mount(variant: 'default' | 'demo-hmi' = 'default', profile?: UserProfile) {
  owner(`development-render-${++ownerId}`)
  const pinia = createPinia()
  setActivePinia(pinia)
  if (profile) {
    const auth = useAuthStore()
    auth.initialize()
    auth.setUserProfile(profile)
  }
  requests = []
  const route = Vue.reactive({ path: '/smt-patch', meta: { directDashboard: true }, query: {
    customer: '示例客户', processSection: 'SMT', line: '24S03', date: '2026-10-19', routeId: firstRoute,
    a6Variant: 'WIP', showEsd: 'true', showEnvironment: 'true',
  } as Record<string, string> })
  const instances: Vue.ComponentInternalInstance[] = []
  let moduleStarted = false
  const Renderer = Vue.defineComponent({ props: ['response'], setup() {
    instances.push(Vue.getCurrentInstance()!)
    return () => Vue.h('prepared-renderer')
  } })
  const Page = createPage({
    useRoute: () => route,
    DashboardSnapshotStatusBanner: visualStub, SmtProductionHeader: visualStub, DashboardLoadError: visualStub,
    smtLineBoardStaticTables: {}, useSmtProductionDashboard, useKbn01Esd,
    resolveSmtDashboardRouteContext, toSmtProductionQuery, resolveLineBoardPreviewQuery, readPortalPreviewSession: () => null,
    resolveDashboardTitle, resolveSmtProductionHeaderUpdatedAt, withKbn01EsdStatus,
    SMT_PRODUCTION_REFRESH_INTERVAL, DEFAULT_DASHBOARD_STALE_SLA_MS, isRepairLineCode,
    useDashboardHeaderChrome: () => ({ showExitFullscreen: Vue.ref(false), dataLoadedStale: Vue.ref(false), staleMinutesLabel: Vue.ref(''), exitToPortal() {} }),
    loadWithChunkRecovery, loadRenderer: () => { moduleStarted = true; return Promise.resolve({ __esModule: true, default: Renderer }) },
  })
  const app = host.createApp(Page, { defaultProcessSection: '', defaultLine: '', presentationVariant: variant })
  app.use(pinia)
  app.config.warnHandler = message => { throw new Error(message) }
  const errors: unknown[] = []
  app.config.errorHandler = error => { errors.push(error) }
  app.mount(node())
  const state = app._instance!.exposed! as any
  return { app, route, state, instances, errors, moduleStarted,
    dispose() { app.unmount(); useSmtProductionStore(pinia).$dispose() } }
}

async function mountPackaging() {
  owner(`development-packaging-${++ownerId}`)
  const pinia = createPinia()
  setActivePinia(pinia)
  requests = []
  const pageInstances: Vue.ComponentInternalInstance[] = []
  const rendererInstances: Vue.ComponentInternalInstance[] = []
  const unrelatedInstances: Vue.ComponentInternalInstance[] = []
  const Renderer = Vue.defineComponent({ props: ['response', 'routeContext'], setup() {
    rendererInstances.push(Vue.getCurrentInstance()!)
    return () => Vue.h('prepared-renderer')
  } })
  const Page = createPage({
    useRoute, DashboardSnapshotStatusBanner: visualStub, SmtProductionHeader: visualStub, DashboardLoadError: visualStub,
    smtLineBoardStaticTables: {}, useSmtProductionDashboard, useKbn01Esd,
    resolveSmtDashboardRouteContext, toSmtProductionQuery, resolveLineBoardPreviewQuery, readPortalPreviewSession: () => null,
    resolveDashboardTitle, resolveSmtProductionHeaderUpdatedAt, withKbn01EsdStatus,
    SMT_PRODUCTION_REFRESH_INTERVAL, DEFAULT_DASHBOARD_STALE_SLA_MS, isRepairLineCode,
    useDashboardHeaderChrome: () => ({ showExitFullscreen: Vue.ref(false), dataLoadedStale: Vue.ref(false), staleMinutesLabel: Vue.ref(''), exitToPortal() {} }),
    loadWithChunkRecovery, loadRenderer: () => Promise.resolve({ __esModule: true, default: Renderer }),
  })
  const setup = Page.setup
  Page.setup = (props: unknown, context: unknown) => {
    pageInstances.push(Vue.getCurrentInstance()!)
    return setup(props, context)
  }
  const Packaging = compileForHost(readFileSync(new URL('../src/views/dashboard/PackagingDashboard.vue', import.meta.url), 'utf8'), 'packaging-wrapper')({ SmtProductionPage: Page })
  const Unrelated = Vue.defineComponent({ setup() {
    unrelatedInstances.push(Vue.getCurrentInstance()!)
    return () => Vue.h('other-dashboard')
  } })
  const Layout = compileForHost(readFileSync(new URL('../src/layouts/AppLayout.vue', import.meta.url), 'utf8')
    .replace('</script>', '\ndefineExpose({ dashboardRevision })\n</script>'), 'dashboard-layout')({
    RouterView, useRoute, DASHBOARD_REQUERY_KEY, dashboardQueryKey, AppMessage: visualStub,
    ScreenLayout: Vue.defineComponent({ setup: (_, { slots }) => () => slots.default?.() }),
    loadRenderer: () => Promise.resolve({ default: visualStub }),
  })
  const router = createRouter({ history: createMemoryHistory(), routes: [
    { path: '/packaging', component: Packaging, meta: { directDashboard: true } },
    { path: '/unrelated', component: Unrelated },
  ] })
  const query = { customer: 'OV', processSection: '包装', line: '32VP3', routeId: 'development-packaging-32VP3',
    date: '2026-10-29', base: 'HZ', department: 'development-packaging-account', workshop: 'PK', showDeploymentPoint: 'false' }
  await router.push({ path: '/packaging', query })
  const app = host.createApp(Layout)
  app.use(pinia)
  app.use(router)
  app.config.warnHandler = message => { throw new Error(message) }
  const errors: unknown[] = []
  app.config.errorHandler = error => { errors.push(error) }
  app.mount(node())
  await flush()
  return { router, query, pageInstances, rendererInstances, unrelatedInstances, errors,
    state: () => pageInstances.at(-1)!.exposed! as any,
    requery: () => { (app._instance!.exposed! as any).dashboardRevision.value++ },
    dispose() { app.unmount(); useSmtProductionStore(pinia).$dispose() } }
}
let passed = 0
async function test(name: string, run: () => Promise<void>) {
  await run()
  passed += 1
  console.log(`PASS ${name}`)
}

try {
  for (const variant of ['default', 'demo-hmi'] as const) await test(`${variant}: prepares before data; one instance through warming/main/auxiliary`, async () => {
    const page = mount(variant)
    try {
      assert.equal(page.moduleStarted, true)
      const first = await request(snapshotPath())
      assert.equal(page.instances.length, 1, 'the production template mounts the renderer while main is pending')
      const instance = page.instances[0]!
      const profile = page.state.renderResponse.value.context.profile
      assert.equal(page.state.dashboard.snapshotResponse.value, null)
      assert.equal(page.state.dashboard.snapshotDisplay.phase.value, 'loading')
      assert.equal(page.state.dashboardHeaderUpdatedAt.value, null)
      assert.equal(resolveSmtProductionHeaderUpdatedAt(page.state.renderResponse.value), null)
      assert.equal(page.state.dashboard.refreshMetrics.value.snapshotGeneratedAt, null)
      assert.equal(page.state.renderResponse.value.regions.a1.dailyTarget, null)
      assert.equal(page.state.renderResponse.value.regions.a5.attendance, null)
      fail(first, 503, 'DATA_WARMING_UP')
      await flush()
      assert.equal(page.state.dashboard.isSnapshotWarming.value, true)
      assert.equal(page.state.dashboard.snapshotDisplay.phase.value, 'warming')
      assert.equal(page.instances.length, 1)
      await advance(5_000)
      answer(await request(snapshotPath()), main('progressive'))
      await flush()
      assert.equal(page.state.dashboard.snapshotResponse.value.snapshotVersion, 'progressive')
      assert.deepEqual(page.state.renderResponse.value.context.profile, profile, 'preparation profile matches the real GENERAL/HMI adapter')
      assert.equal(page.instances[0], instance)
      assert.equal(page.instances.length, 1)
      answer(await request(esdPath()), { available: true, machines: [], points: [] })
      const store = useSmtProductionStore()
      const key = Object.keys(store.snapshots)[0]!
      store.snapshots[key] = { ...store.snapshots[key]!, inspection: { state: 'unavailable' } as any }
      await flush()
      const retry = page.state.dashboard.retry()
      answer(await request(snapshotPath()), main('complete', 4321))
      await retry
      await flush()
      assert.equal(page.state.dashboard.snapshotResponse.value.snapshotVersion, 'complete')
      assert.equal(page.instances.length, 1, 'progressive, complete, ESD and inspection update existing instances')
      assert.deepEqual(page.errors, [])
    } finally { page.dispose() }
  })
  for (const warming of [false, true]) await test(`cancelled request warming=${warming} cannot publish; retry reuses the prepared instance`, async () => {
    const page = mount()
    try {
      let first = await request(snapshotPath())
      if (warming) {
        fail(first, 503, 'DATA_WARMING_UP')
        await advance(5_000)
        first = await request(snapshotPath())
      }
      const esd = await request(esdPath())
      page.state.dashboard.cancelLoading()
      await flush()
      assert.equal(first.config.signal?.aborted, true)
      assert.equal(esd.config.signal?.aborted, true)
      answer(first, main('cancelled'))
      answer(esd, { available: true, machines: [{ name: 'old' }], points: [] })
      await flush()
      assert.equal(page.state.dashboard.snapshotResponse.value, null)
      assert.equal(page.state.esdPanel.esd.value, null)
      assert.equal(page.state.dashboard.snapshotDisplay.phase.value, 'cancelled')
      assert.equal(page.instances.length, 1)
      const retry = page.state.dashboard.retry()
      answer(await request(snapshotPath()), main('retry'))
      await retry
      await flush()
      assert.equal(page.state.dashboard.snapshotResponse.value.snapshotVersion, 'retry')
      assert.equal(page.instances.length, 1)
      assert.deepEqual(page.errors, [])
    } finally { page.dispose() }
  })
  await test('terminal and refresh errors stay visible without inventing a snapshot', async () => {
    const page = mount()
    try {
      fail(await request(snapshotPath()), 403, 'ACCESS_DENIED')
      await flush()
      assert.equal(page.state.dashboard.snapshotResponse.value, null)
      assert.equal(page.state.dashboard.snapshotDisplay.phase.value, 'error')
      assert.equal(page.state.dashboard.snapshotDisplay.showBanner.value, true)
      assert.ok(page.state.dashboard.error.value)
      const retry = page.state.dashboard.retry()
      answer(await request(snapshotPath()), main('before-error'))
      await retry
      const refresh = page.state.dashboard.retry()
      fail(await request(snapshotPath()), 403, 'ACCESS_DENIED')
      await refresh
      await flush()
      assert.equal(page.state.dashboard.snapshotResponse.value.snapshotVersion, 'before-error')
      assert.equal(page.state.dashboard.snapshotDisplay.showBanner.value, true)
      assert.equal(page.instances.length, 1)
      assert.deepEqual(page.errors, [])
    } finally { page.dispose() }
  })
  await test('route changes clear old real/cancelled values and reject late main/ESD', async () => {
    const page = mount()
    try {
      answer(await request(snapshotPath()), main('old-route'))
      await flush()
      const oldEsd = await request(esdPath())
      const nextRoute = 'kbn01-hz-smt~SMT2~24S04~SMT'
      page.state.dashboard.cancelLoading()
      page.route.query = { ...page.route.query, line: '24S04', routeId: nextRoute }
      assert.equal(page.state.dashboard.snapshotResponse.value, null, 'route ownership clears synchronously')
      assert.equal(page.state.renderResponse.value.context.line, '24S04')
      await flush()
      answer(oldEsd, { available: true, machines: [{ name: 'old-route' }], points: [] })
      await flush()
      assert.equal(page.state.esdPanel.esd.value, null)
      answer(await request(snapshotPath(nextRoute)), main('new-route'))
      await flush()
      assert.equal(page.state.dashboard.snapshotResponse.value.snapshotVersion, 'new-route')
      assert.equal(page.instances.length, 1, 'same-account same-profile line changes reuse the renderer')
      assert.deepEqual(page.errors, [])
    } finally { page.dispose() }
  })
  await test('a delayed main request cannot publish after switching routes', async () => {
    const page = mount()
    try {
      const oldMain = await request(snapshotPath())
      const nextRoute = 'kbn01-hz-smt~SMT2~24S04~SMT'
      page.route.query = { ...page.route.query, line: '24S04', routeId: nextRoute }
      assert.equal(page.state.renderResponse.value.context.line, '24S04')
      assert.equal(oldMain.config.signal?.aborted, true)
      answer(oldMain, main('late-old-route'))
      await flush()
      assert.equal(page.state.dashboard.snapshotResponse.value, null)
      answer(await request(snapshotPath(nextRoute)), main('new-route'))
      await flush()
      assert.equal(page.state.dashboard.snapshotResponse.value.snapshotVersion, 'new-route')
      assert.deepEqual(page.errors, [])
    } finally { page.dispose() }
  })
  await test('logout/session replacement drops prepared/main/ESD state, including late values', async () => {
    const page = mount()
    try {
      answer(await request(snapshotPath()), main('old-session'))
      await flush()
      const oldEsd = await request(esdPath())
      owner(null)
      assert.equal(page.state.dashboard.snapshotResponse.value, null)
      assert.equal(page.state.renderResponse.value, null)
      assert.equal(page.state.dashboardHeaderUpdatedAt.value, null)
      assert.equal(oldEsd.config.signal?.aborted, true)
      owner('new-session')
      const retry = page.state.dashboard.retry()
      answer(oldEsd, { available: true, machines: [{ name: 'old-session' }], points: [] })
      await flush()
      assert.equal(page.state.esdPanel.esd.value, null)
      answer(await request(snapshotPath()), main('new-session'))
      await retry
      await flush()
      assert.equal(page.state.dashboard.snapshotResponse.value.snapshotVersion, 'new-session')
      assert.equal(page.instances.length, 2)
      assert.deepEqual(page.errors, [])
    } finally { page.dispose() }
  })
  await test('profile arrival restarts an active query and rejects the prior request', async () => {
    const page = mount()
    try {
      const oldMain = await request(snapshotPath())
      const oldEsd = await request(esdPath())
      const auth = useAuthStore()
      auth.initialize()
      auth.setUserProfile({ userId: 'development-user', account: 'development-user', displayName: 'Development', roleCodes: ['ROLE_A', 'ROLE_B'], permissions: ['READ_A', 'READ_B'] })
      assert.equal(page.state.dashboard.snapshotResponse.value, null)
      assert.equal(oldMain.config.signal?.aborted, true)
      assert.equal(oldEsd.config.signal?.aborted, true)
      const currentMain = await request(snapshotPath())
      assert.notEqual(currentMain, oldMain)
      answer(oldMain, main('old-profile'))
      answer(oldEsd, { available: true, machines: [{ name: 'old-profile' }], points: [] })
      await flush()
      assert.equal(page.state.dashboard.snapshotResponse.value, null)
      assert.equal(page.state.esdPanel.esd.value, null)
      answer(currentMain, main('current-profile'))
      await flush()
      assert.equal(page.state.dashboard.snapshotResponse.value.snapshotVersion, 'current-profile')
      const count = requests.length
      const instanceCount = page.instances.length
      const namespace = getAuthCacheNamespace()
      auth.setUserProfile({ permissions: ['READ_B', 'READ_A'], roleCodes: ['ROLE_B', 'ROLE_A'], displayName: 'Renamed', account: 'development-user', userId: 'development-user' })
      await flush()
      assert.equal(getAuthCacheNamespace(), namespace)
      assert.equal(requests.length, count, 'cosmetic/reordered auth/me does not cancel or reload')
      assert.equal(page.instances.length, instanceCount)
      assert.equal(page.state.dashboard.snapshotResponse.value.snapshotVersion, 'current-profile')
      assert.deepEqual(page.errors, [])
    } finally { page.dispose() }
  })
  await test('token/profile changes coalesce into one replacement query and logout sends no request', async () => {
    const page = mount()
    try {
      const oldMain = await request(snapshotPath())
      const auth = useAuthStore()
      auth.initialize()
      auth.setToken('development-rotated-token')
      auth.setUserProfile({ userId: 'development-next', account: 'development-next', displayName: 'Next', roleCodes: [], permissions: ['READ'] })
      assert.equal(oldMain.config.signal?.aborted, true)
      const currentMain = await request(snapshotPath())
      assert.equal(requests.filter(item => item.config.url === snapshotPath()).length, 2)
      answer(oldMain, main('old-token'))
      await flush()
      assert.equal(page.state.dashboard.snapshotResponse.value, null)
      answer(currentMain, main('new-token'))
      await flush()
      assert.equal(page.state.dashboard.snapshotResponse.value.snapshotVersion, 'new-token')
      const esd = await request(esdPath())
      const count = requests.length
      auth.clearAuth()
      assert.equal(page.state.dashboard.snapshotResponse.value, null)
      assert.equal(page.state.dashboardHeaderUpdatedAt.value, null)
      assert.equal(esd.config.signal?.aborted, true)
      await flush()
      assert.equal(requests.length, count, 'logout never restarts the query')
      answer(esd, { available: true, machines: [{ name: 'old-token' }], points: [] })
      await flush()
      assert.equal(page.state.renderResponse.value, null)
      assert.deepEqual(page.errors, [])
    } finally { page.dispose() }
  })
  await test('permission revocation clears loaded data and automatically reloads the current query', async () => {
    const page = mount('default', { userId: 'development-user', account: 'development-user', displayName: 'Development', roleCodes: [], permissions: ['READ'] })
    try {
      answer(await request(snapshotPath()), main('before-revocation'))
      await flush()
      const auth = useAuthStore()
      auth.initialize()
      auth.setUserProfile({ userId: 'development-user', account: 'development-user', displayName: 'Development', roleCodes: [], permissions: [] })
      assert.equal(page.state.dashboard.snapshotResponse.value, null)
      assert.equal(page.state.dashboardHeaderUpdatedAt.value, null)
      const current = await request(snapshotPath())
      fail(current, 403, 'ACCESS_DENIED')
      await flush()
      assert.equal(page.state.dashboard.snapshotResponse.value, null)
      assert.equal(page.state.dashboard.snapshotDisplay.phase.value, 'error')
      assert.deepEqual(page.errors, [])
    } finally { page.dispose() }
  })
  await test('natural packaging 32VP3 to 32VP4 navigation reuses page/charts and updates the exact query', async () => {
    const page = await mountPackaging()
    try {
      answer(await request(snapshotPath(page.query.routeId)), main('packaging-32VP3', 3030))
      await flush()
      assert.equal(page.state().dashboard.snapshotResponse.value.context.line, '32VP3')
      const oldEsd = await request(esdPath(page.query.routeId))
      const next = { ...page.query, line: '32VP4', routeId: 'development-packaging-32VP4' }
      await page.router.replace({ path: '/packaging', query: next })
      await flush()
      assert.equal(page.pageInstances.length, 1)
      assert.equal(page.rendererInstances.length, 1)
      assert.equal(page.state().dashboard.snapshotResponse.value, null)
      assert.equal(page.state().renderResponse.value.context.line, '32VP4')
      assert.equal(page.state().renderResponse.value.regions.a1.dailyTarget, null)
      assert.equal(page.state().dashboardHeaderUpdatedAt.value, null)
      assert.equal(oldEsd.config.signal?.aborted, true)
      answer(oldEsd, { available: true, machines: [{ name: '32VP3-old' }], points: [] })
      answer(await request(snapshotPath(next.routeId)), main('packaging-32VP4', 4040))
      await flush()
      assert.equal(page.state().dashboard.snapshotResponse.value.snapshotVersion, 'packaging-32VP4')
      assert.equal(page.state().dashboard.snapshotResponse.value.context.line, '32VP4')
      assert.equal(page.state().renderResponse.value.regions.a1.dailyTarget, 4040)
      assert.equal(page.state().esdPanel.esd.value, null)
      const rendered = page.rendererInstances[0]!.props as any
      assert.equal(rendered.routeContext.line, '32VP4')
      assert.equal(rendered.response.query.routeId, next.routeId)
      await page.router.replace({ path: '/packaging', query: { ...next, date: '2026-10-28', model: 'Development Model' } })
      assert.equal(page.state().dashboard.snapshotResponse.value, null)
      assert.equal(page.state().dashboardHeaderUpdatedAt.value, null)
      answer(await request(snapshotPath(next.routeId)), main('packaging-new-query', 5050))
      await flush()
      assert.equal(page.state().dashboard.query.value.date, '2026-10-28')
      assert.equal((page.rendererInstances[0]!.props as any).routeContext.model, 'Development Model')
      assert.equal(page.pageInstances.length, 1)
      assert.equal(page.rendererInstances.length, 1)
      assert.deepEqual(page.errors, [])
    } finally { page.dispose() }
  })
  await test('packaging account/profile boundaries and explicit requery still remount; other boards keep query keys', async () => {
    const page = await mountPackaging()
    try {
      answer(await request(snapshotPath(page.query.routeId)), main('before-account'))
      await flush()
      const query = { ...page.query, department: 'development-other-account', routeId: 'development-other-packaging-32VP3' }
      await page.router.replace({ path: '/packaging', query })
      await flush()
      assert.equal(page.pageInstances.length, 1)
      assert.equal(page.rendererInstances.length, 2, 'account changes replace the renderer')
      assert.equal(page.state().dashboard.snapshotResponse.value, null)
      const variant = page.state().renderResponse.value.context.profile.a6 === 'WIP' ? 'STAFF' : 'WIP'
      await page.router.replace({ path: '/packaging', query: { ...query, a6Variant: variant } })
      await flush()
      assert.equal(page.pageInstances.length, 1)
      assert.equal(page.rendererInstances.length, 3, 'profile changes replace the renderer')
      const pending = await request(snapshotPath(query.routeId))
      page.requery()
      await flush()
      assert.equal(page.pageInstances.length, 2, 'explicit requery retains its forced remount')
      assert.equal(pending.config.signal?.aborted, true)
      await page.router.push({ path: '/unrelated', query: { line: 'A' } })
      await page.router.replace({ path: '/unrelated', query: { line: 'B' } })
      assert.equal(page.unrelatedInstances.length, 2, 'other dashboards keep their original query remount behavior')
      assert.deepEqual(page.errors, [])
    } finally { page.dispose() }
  })
  await test('retained renderer clears previous query freshness while its next query is preparing', async () => {
    const rendererSource = readFileSync(new URL('../src/features/smt-production/ProductionDashboardRenderer.vue', import.meta.url), 'utf8')
    const rendererScript = rendererSource.match(/<script setup lang="ts">([\s\S]*?)<\/script>/)![1]!
    const ast = ts.createSourceFile('renderer.ts', rendererScript, ts.ScriptTarget.Latest, true)
    const clockWatch = ast.statements.find(node => ts.isExpressionStatement(node)
      && ts.isCallExpression(node.expression) && node.expression.expression.getText() === 'watch'
      && node.expression.arguments[0]?.getText() === 'snapshotUpdatedAt')!
    assert.ok(clockWatch, 'exercise the production freshness watcher')
    const query = toSmtProductionQuery(resolveSmtDashboardRouteContext({
      routeQuery: { customer: '示例客户', processSection: 'SMT', line: '24S03', date: '2026-10-19', routeId: firstRoute },
      defaultLine: '', defaultProcessSection: '',
    }))
    const empty = createEmptySmtProductionResponse(query)
    const props = Vue.reactive({ apiMode: true, response: { ...empty, requestId: 'real-first', snapshotVersion: 'first', serverTime: '2026-10-29T01:00:00Z' } })
    const dataLoadedAt = Vue.ref<string | null>(null)
    const snapshotUpdatedAt = Vue.computed(() => resolveSmtProductionHeaderUpdatedAt(props.response))
    const scope = Vue.effectScope()
    try {
      scope.run(() => vm.runInNewContext(ts.transpileModule(clockWatch.getText(), { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText,
        { watch: Vue.watch, snapshotUpdatedAt, dataLoadedAt, props, applyDashboardSourceUpdatedAt: () => assert.fail('API mode must not invent a local update time') }))
      assert.equal(dataLoadedAt.value, '2026-10-29T01:00:00Z')
      props.response = { ...createEmptySmtProductionResponse({ ...query, date: '2026-10-20' }), snapshotVersion: '0' }
      await Vue.nextTick()
      assert.equal(dataLoadedAt.value, null)
      props.response = { ...empty, requestId: 'real-second', snapshotVersion: 'second', serverTime: '2026-10-29T01:01:00Z' }
      await Vue.nextTick()
      assert.equal(dataLoadedAt.value, '2026-10-29T01:01:00Z')
    } finally { scope.stop() }
  })
} finally {
  httpClient.defaults.adapter = original.adapter
  Date.now = original.now
  globalThis.setTimeout = original.setTimeout
  globalThis.clearTimeout = original.clearTimeout
  globalThis.setInterval = original.setInterval
  globalThis.clearInterval = original.clearInterval
}
console.log(`${passed} KBN-01 render lifecycle development contracts passed; real-data acceptance remains separate.`)
