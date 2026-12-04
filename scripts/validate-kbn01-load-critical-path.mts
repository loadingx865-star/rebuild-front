/** Development contracts only: deferred modules/transports, no browser or real-data acceptance. */
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import vm from 'node:vm'
import ts from 'typescript'
import { computed, createRenderer, defineAsyncComponent, effectScope, onScopeDispose, ref, shallowRef, watch, type Component } from 'vue'
import { createPinia, setActivePinia } from 'pinia'
import { AxiosError, type AxiosResponse, type InternalAxiosRequestConfig } from 'axios'
import { httpClient } from '../src/utils/request.ts'
import { resolveDashboardRouteId } from '../src/api/dashboardSnapshots.ts'
import { getAuthCacheNamespace } from '../src/security/authCacheSession.ts'
import { useSmtProductionStore } from '../src/store/smtProduction.ts'
import { useSmtProductionDashboard } from '../src/hooks/useSmtProductionDashboard.ts'
import { useKbn01Esd } from '../src/features/smt-production/useKbn01Esd.ts'
import { resolveSmtDashboardRouteContext, toSmtProductionQuery } from '../src/utils/smtDashboardRoute.ts'
import { resolveLineBoardPreviewQuery } from '../src/utils/portalPreviewSession.ts'
import { resolveDashboardTitle } from '../src/config/smtLayoutProfiles.ts'
import { SMT_PRODUCTION_REFRESH_INTERVAL, isRepairLineCode } from '../src/config/smtProduction.ts'
import { DEFAULT_DASHBOARD_STALE_SLA_MS } from '../src/composables/useDashboardHeaderChrome.ts'
import { resolveSmtProductionHeaderUpdatedAt, withKbn01EsdStatus } from '../src/api/smtProduction.ts'
import { loadWithChunkRecovery } from '../src/utils/chunkLoadRecovery.ts'
import { DashboardLoadError } from '../src/config/dashboardComponents.ts'

const page = readFileSync(new URL('../src/features/smt-production/SmtProductionPage.vue', import.meta.url), 'utf8')
const pageScript = page.match(/<script setup lang="ts">([\s\S]*?)<\/script>/)![1]!
const snapshotScript = readFileSync(new URL('../src/api/dashboardSnapshots.ts', import.meta.url), 'utf8')
const ast = (source: string) => ts.createSourceFile('contract.ts', source, ts.ScriptTarget.Latest, true)
const staticImports = (source: string) => ast(source).statements.filter(ts.isImportDeclaration)
assert.ok(!staticImports(pageScript).some((node) => node.moduleSpecifier.getText().includes('LineStyleRenderer')))
assert.ok(!staticImports(snapshotScript).some((node) => node.moduleSpecifier.getText().includes('dashboardRouteResolve')))

// Execute the actual setup/functions; replace only their module loader and unrelated UI bindings.
function compile(source: string, loader: string): string {
  return ts.transpileModule(source, {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext },
    transformers: { before: [(context) => {
      const visit: ts.Visitor = (node) => {
        if (ts.isImportDeclaration(node)) return undefined
        if (ts.isCallExpression(node) && node.expression.kind === ts.SyntaxKind.ImportKeyword) {
          return ts.factory.createCallExpression(ts.factory.createIdentifier(loader), undefined, [])
        }
        return ts.visitEachChild(node, visit, context)
      }
      return (sourceFile) => ts.visitNode(sourceFile, visit) as ts.SourceFile
    }] },
  }).outputText.replace(/^export /gm, '')
}
function deferred<T>() {
  let resolve!: (value: T) => void
  let reject!: (reason: unknown) => void
  const promise = new Promise<T>((yes, no) => { resolve = yes; reject = no })
  return { promise, resolve, reject }
}
const flush = async () => { for (let i = 0; i < 60; i += 1) await Promise.resolve() }
async function until(check: () => boolean): Promise<void> {
  for (let i = 0; i < 200; i += 1) {
    if (check()) return
    await new Promise((resolve) => setTimeout(resolve, 0))
  }
  assert.fail('expected data/module checkpoint was not reached')
}
function owner(id: string): void {
  localStorage.setItem('mioc-auth-snapshot', JSON.stringify({ token: id, cacheSessionId: id }))
  getAuthCacheNamespace()
}
const routeId = 'kbn01-hz-smt~SMT2~24S03~SMT'
const actualUrl = new URL('http://localhost:5173/smt-patch?base=%E6%83%A0%E5%B7%9E&department=%E6%83%A0%E5%B7%9E-%E9%BE%99%E6%97%97-%E5%88%B6%E9%80%A0%E4%B8%89%E9%83%A8%E3%80%90%E4%BA%8C%E6%9C%9F%E3%80%91&majorLine=%E5%88%B6%E9%80%A0%E5%85%AD%E9%83%A8&workshop=%E4%B8%89%E9%83%A8SMT%E8%B4%B4%E7%89%87%E8%BD%A6%E9%97%B4&line=24S03&processSection=SMT&date=2026-10-19&a6Variant=WIP&showDeploymentPoint=true&showEsd=true&showEnvironment=true&showTop3=true&mode=%E6%AD%A3%E5%B8%B8&customer=%E5%B0%8F%E7%B1%B3&routeId=kbn01-hz-smt~SMT2~24S03~SMT')
const route = { path: actualUrl.pathname, query: Object.fromEntries(actualUrl.searchParams), meta: { directDashboard: true } }
const mainSnapshot = {
  snapshotVersion: 'development-main', generatedAt: '2026-10-29T00:00:00Z',
  components: { workOrderSnapshot: { bizDate: '2026-10-29' }, processMetrics: { rows: [] },
    hourlyTrend: { rows: [] }, defectRanking: { rows: [] }, esdStatus: { available: false } },
}
type Pending = { config: InternalAxiosRequestConfig; resolve: (value: AxiosResponse) => void; reject: (reason: unknown) => void; settled?: boolean }
let pending: Pending[] = []
const originalAdapter = httpClient.defaults.adapter
httpClient.defaults.adapter = (config) => new Promise((resolve, reject) => pending.push({ config, resolve, reject }))
function answer(item: Pending, data: unknown): void {
  item.settled = true
  item.resolve({ config: item.config, data, status: 200, statusText: '200', headers: {} })
}
async function requestAt(path: string): Promise<Pending> {
  await until(() => pending.some((item) => item.config.url === path))
  return pending.find((item) => item.config.url === path)!
}
let passed = 0
async function test(name: string, run: () => Promise<void>) {
  await run()
  passed += 1
  console.log(`PASS ${name}`)
}
function mountWithoutDom(component: Component) {
  const renderer = createRenderer({
    patchProp() {}, insert() {}, remove() {},
    createElement: () => ({}), createText: () => ({}), createComment: () => ({}),
    setText() {}, setElementText() {}, parentNode: () => null, nextSibling: () => null,
  })
  const app = renderer.createApp(component)
  const handled: unknown[] = []
  app.config.errorHandler = (error) => { handled.push(error) }
  const timers: Array<{ id: ReturnType<typeof setTimeout>; delay: number | undefined; fire: () => void }> = []
  const originalSetTimeout = globalThis.setTimeout
  globalThis.setTimeout = ((callback, delay, ...args) => {
    const id = originalSetTimeout(callback, delay, ...args)
    timers.push({ id, delay, fire: () => callback(...args) })
    return id
  }) as typeof setTimeout
  try {
    app.mount({})
  } finally {
    globalThis.setTimeout = originalSetTimeout
  }
  return { app, handled, timers, unmount: () => {
    app.unmount()
    for (const timer of timers) clearTimeout(timer.id)
  } }
}

try {
  for (const rendererFirst of [false, true]) {
    await test(`actual URL starts renderer and main together; rendererFirst=${rendererFirst}`, async () => {
      owner(`development-page-${rendererFirst}`)
      setActivePinia(createPinia())
      pending = []
      const renderer = deferred<unknown>()
      const component = { name: 'DevelopmentRenderer', render: () => null }
      let moduleStarted = false
      const scope = effectScope()
      const state = scope.run(() => vm.runInNewContext(`${compile(pageScript, 'loadRenderer')}\n({ dashboard, safeQuery, renderResponse, responseMatchesContext, esdPanel, LineStyleRenderer })`, {
        computed, defineAsyncComponent, effectScope, onScopeDispose, shallowRef, watch, useRoute: () => route,
        defineProps: () => ({ defaultProcessSection: '', defaultLine: '', presentationVariant: 'default', previewQuery: {}, previewScope: {} }),
        withDefaults: (props: object) => props, smtLineBoardStaticTables: {},
        resolveSmtDashboardRouteContext, toSmtProductionQuery, resolveLineBoardPreviewQuery,
        readPortalPreviewSession: () => null, useSmtProductionDashboard, useKbn01Esd,
        resolveDashboardTitle, resolveSmtProductionHeaderUpdatedAt, withKbn01EsdStatus,
        SMT_PRODUCTION_REFRESH_INTERVAL, DEFAULT_DASHBOARD_STALE_SLA_MS, isRepairLineCode,
        useDashboardHeaderChrome: () => ({ showExitFullscreen: ref(false), dataLoadedStale: ref(false), staleMinutesLabel: ref(''), exitToPortal: () => {} }),
        loadWithChunkRecovery, DashboardLoadError, loadRenderer: () => { moduleStarted = true; return renderer.promise },
      }))!
      const store = useSmtProductionStore()
      try {
        assert.equal(moduleStarted, true, 'renderer must start before a snapshot can mount it')
        const main = await requestAt(`/v1/kbn01/snapshots/${routeId}`)
        const esd = await requestAt(`/v1/kbn01/routes/${routeId}/esd`)
        assert.equal(pending.length, 2, 'routeId shortcut cannot fetch a directory before main')
        assert.equal(main.config.params, undefined)
        assert.equal(esd.config.params.date, '2026-10-19')
        assert.equal(state.safeQuery.value.department, '惠州-制造-制造三部【二期】')
        assert.equal(state.safeQuery.value.workshop, '三部SMT贴片车间')
        assert.equal(state.safeQuery.value.customer, '示例客户')
        assert.equal(state.safeQuery.value.a6Variant, 'WIP')
        assert.equal(state.safeQuery.value.showEsd, true)
        assert.equal(state.dashboard.snapshotResponse.value, null)
        const loadedRenderer = state.LineStyleRenderer.__asyncLoader()
        if (rendererFirst) {
          renderer.resolve({ __esModule: true, default: component })
          assert.equal(await loadedRenderer, component)
          assert.equal(state.dashboard.snapshotResponse.value, null, 'renderer readiness cannot fabricate a snapshot')
        }
        answer(main, mainSnapshot)
        await until(() => Boolean(state.dashboard.snapshotResponse.value))
        assert.equal(state.dashboard.loading.value, false)
        assert.equal(state.responseMatchesContext.value, true)
        assert.equal(state.renderResponse.value.regions.a2.date, '2026-10-29')
        assert.equal(state.dashboard.snapshotResponse.value.inspection, undefined)
        assert.equal(state.esdPanel.loading.value, true)
        if (!rendererFirst) {
          const mounted = mountWithoutDom(state.LineStyleRenderer)
          try {
            const timeout = mounted.timers.find((timer) => timer.delay === 30_000)
            assert.ok(timeout, 'renderer retains the existing 30-second timeout')
            timeout.fire()
            await until(() => mounted.app._instance?.subTree.type === DashboardLoadError)
            assert.match(String(mounted.handled[0]), /timed out after 30000ms/)
            assert.equal(state.dashboard.snapshotResponse.value.snapshotVersion, 'development-main')
            assert.equal(state.dashboard.loading.value, false)
            assert.equal(state.dashboard.error.value, null)
            assert.equal(esd.config.signal?.aborted, false, 'a stalled renderer cannot cancel data work')
            renderer.resolve({ __esModule: true, default: component })
            assert.equal(await loadedRenderer, component)
          } finally {
            mounted.unmount()
          }
        }
        answer(await requestAt('/v1/kbn01/routes'), [{ routeId, factoryCode: 'HZ', sourceSystemCode: 'MES_ORACLE_HZ_SMT', bigsscode: 'LCT_MESSMT',
          paramAlias: '制造六部', segcode: 'SMT2', segDesc: '三部SMT贴片车间', sscode: '24S03', kanbanType: 'SMT', processSectionCode: '0', esdApplicable: true }])
        answer(await requestAt('/v1/dashboards/EQUIPMENT_MAINTENANCE/routes'), [{ routeId: 'development-day', factoryCode: 'HZ', sourceSystemCode: 'MES_ORACLE_HZ_SMT', kanbanType: 'DayTV' }])
        const inspection = await requestAt('/v1/dashboards/EQUIPMENT_MAINTENANCE/routes/development-day/snapshot')
        assert.equal(inspection.config.params, undefined, 'inspection keeps its current-day scope')
        inspection.settled = true
        inspection.reject(new AxiosError('development denied', 'ERR_BAD_REQUEST', inspection.config, undefined,
          { config: inspection.config, data: { code: 'ACCESS_DENIED' }, status: 403, statusText: '403', headers: {} }))
        await until(() => Boolean(state.dashboard.snapshotResponse.value.inspection))
        assert.equal(state.dashboard.snapshotResponse.value.inspection.state, 'unavailable')
        assert.equal(state.dashboard.snapshotResponse.value.meta.degraded, false)
        scope.stop()
        assert.equal(esd.config.signal?.aborted, true)
        answer(esd, { available: false })
        await flush()
        assert.equal(state.esdPanel.esd.value, null, 'disposed ESD cannot publish late data')
      } finally {
        scope.stop()
        store.$dispose()
      }
    })
  }
  await test('renderer chunk recovery retries while data work stays independent', async () => {
    let attempts = 0
    const value = { default: { name: 'RecoveredRenderer' } }
    const recovering = loadWithChunkRecovery(async () => {
      attempts += 1
      if (attempts === 1) throw new Error('Failed to fetch dynamically imported module')
      return value
    }, 'development-renderer')
    assert.equal(attempts, 1)
    assert.equal(await recovering, value)
    assert.equal(attempts, 2)
  })
  await test('eager renderer failure is observed and Vue selects the existing error component', async () => {
    const setup = ast(pageScript).statements.filter((node) => /^(const rendererModule|void rendererModule\.catch|const LineStyleRenderer)/.test(node.getText())).map((node) => node.getText()).join('\n')
    const module = deferred<unknown>()
    const component = vm.runInNewContext(`${compile(setup, 'loadRenderer')}\nLineStyleRenderer`, {
      defineAsyncComponent, loadWithChunkRecovery, DashboardLoadError, loadRenderer: () => module.promise,
    })
    const failures: unknown[] = []
    const onUnhandled = (error: unknown) => { failures.push(error) }
    process.on('unhandledRejection', onUnhandled)
    try {
      const error = new Error('development renderer load failure')
      module.reject(error)
      await new Promise((resolve) => setTimeout(resolve, 0))
      assert.equal(failures.length, 0)
      const mounted = mountWithoutDom(component)
      try {
        await until(() => mounted.app._instance?.subTree.type === DashboardLoadError)
        assert.deepEqual(mounted.handled, [error])
      } finally {
        mounted.unmount()
      }
    } finally {
      process.off('unhandledRejection', onUnhandled)
    }
  })
  await test('lazy generic resolver preserves matching and missing-route behavior', async () => {
    owner('development-resolver')
    pending = []
    const routeLookup = resolveDashboardRouteId('DEVELOPMENT_LOAD', { routeId: 'DEVELOPMENT-ROUTE' })
    answer(await requestAt('/v1/dashboards/DEVELOPMENT_LOAD/routes'), [{ routeId: 'development-route', factoryCode: 'HZ' }])
    assert.equal(await routeLookup, 'development-route')
    await assert.rejects(resolveDashboardRouteId('DEVELOPMENT_LOAD', { routeId: 'missing' }), /ROUTE_NOT_FOUND/)
  })
  await test('session change during the new resolver import cannot return an old route', async () => {
    const resolverNode = ast(snapshotScript).statements.find((node) => ts.isFunctionDeclaration(node) && node.name?.text === 'resolveDashboardRouteId')!
    const module = deferred<unknown>()
    let resolverCalled = false
    owner('development-resolver-before')
    const resolve = vm.runInNewContext(`${compile(resolverNode.getText(), 'loadResolver')}\nresolveDashboardRouteId`, {
      getCacheNamespace: getAuthCacheNamespace,
      fetchDashboardRoutes: async () => [{ routeId: 'old-route' }],
      loadResolver: () => module.promise,
    })
    const result = resolve('DEVELOPMENT_LOAD')
    await flush()
    owner('development-resolver-after')
    module.resolve({ resolveLoadedDashboardRouteId: () => { resolverCalled = true; return 'old-route' } })
    await assert.rejects(result, /请求所属会话已变更/)
    assert.equal(resolverCalled, false)
  })
  await test('published individual icon modules are identical to original barrel exports', async () => {
    // Vite uses the package's ESM entry; Node's root package import selects its separate CJS build.
    const metadata = JSON.parse(readFileSync(new URL('../node_modules/@tabler/icons-vue/package.json', import.meta.url), 'utf8'))
    const esmEntry = `@tabler/icons-vue/${metadata.module.replace(/^\.\//, '')}`
    const barrel = await import(esmEntry) as typeof import('@tabler/icons-vue')
    for (const file of ['components/common/AppMessage.vue', 'components/dashboard/DashboardSnapshotStatusBanner.vue', 'components/dashboard/DashboardHeaderChrome.vue']) {
      const source = readFileSync(new URL(`../src/${file}`, import.meta.url), 'utf8').match(/<script setup lang="ts">([\s\S]*?)<\/script>/)![1]!
      for (const declaration of staticImports(source)) {
        const specifier = (declaration.moduleSpecifier as ts.StringLiteral).text
        assert.notEqual(specifier, '@tabler/icons-vue', `${file} must not load the entire runtime barrel`)
        if (!specifier.startsWith('@tabler/icons-vue/')) continue
        const name = declaration.importClause!.name!.text
        assert.equal((await import(specifier)).default, barrel[name as keyof typeof barrel], name)
      }
    }
  })
} finally {
  httpClient.defaults.adapter = originalAdapter
}
console.log(`${passed} KBN-01 load-path development contracts passed; real-data performance is separate.`)
