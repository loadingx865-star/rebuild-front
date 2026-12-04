import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import vm from 'node:vm'
import ts from 'typescript'

// Execute the actual Portal functions with deferred I/O so response order is deterministic.
const source = readFileSync(new URL('../src/views/Portal.vue', import.meta.url), 'utf8')
const script = source.match(/<script setup lang="ts">([\s\S]*?)<\/script>/)![1]!
const ast = ts.createSourceFile('Portal.ts', script, ts.ScriptTarget.Latest, true)
const names = new Set([
  'restoreWorkOrderSnapshotFilters', 'loadWorkOrderSnapshotCascade',
  'loadWorkOrderWorkshopSegments', 'setWorkOrderSnapshotPanelState',
  'cancelWorkOrderSegments', 'retryFilterOptions', 'clearFilterOptionsError',
  'prefetchWorkOrderSnapshotInBackground',
])
const functions = ast.statements.filter((node) => ts.isFunctionDeclaration(node) && names.has(node.name?.text ?? ''))
assert.equal(functions.length, names.size)
const code = ts.transpileModule(functions.map((node) => node.getText(ast)).join('\n'), {
  compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.None },
}).outputText

function harness() {
  const pending: Array<{ resolve: (rows: unknown[]) => void; reject: (error: Error) => void; signal?: AbortSignal }> = []
  let snapshots = 0
  const snapshotPending: Array<{ resolve: (payload: unknown) => void; reject: (error: Error) => void }> = []
  const ctx = vm.createContext({
    Error, AbortController,
    console: { warn() {} },
    selectedDashboard: { value: { code: 'work_order_query' } },
    showFilterPanel: { value: true },
    filterValues: { value: { base: 'base', department: 'A', workshop: '' } },
    filterOptionsMap: { value: {} },
    filterOptionsError: { value: {} },
    workOrderSnapshotLoading: { value: {} }, workOrderSnapshotHint: { value: {} },
    workOrderSnapshotCascadeRequestId: 0,
    workOrderSegmentsController: null,
    namespace: 'scope-A',
    getAuthCacheNamespace: () => ctx.namespace,
    copyRecord: (value: object) => ({ ...value }),
    hasLoadedWorkOrderFilterOptions: () => true,
    loadFilterOptions: async () => {},
    workOrderSnapshotCache: new Map(), workOrderSegmentsCache: new Map(),
    isWorkOrderSnapshotDashboard: () => true,
    toWorkOrderSnapshotQuery: (_code: string, values: unknown) => values,
    getRealDashboardFilterOptions: () => ({ base: ['base'], department: ['A', 'B'] }),
    resolveWorkOrderSnapshotRouteId: (_code: string, values: { department?: string }) => values.department || null,
    emptyWorkOrderSnapshotFilterOptions: () => ({ workshop: [] }),
    mapAssemblyLineSnapshotOptions: (_code: string, options: unknown) => options,
    PERSONNEL_QUALIFICATION_SNAPSHOT_UNION_KEYS: new Set(),
    mergeRouteAndSnapshotFilterOptions: (a: object, b: object) => ({ ...a, ...b }),
    intersectRegisteredLineSnapshotOptions: (_code: string, options: unknown) => options,
    cascadeWorkOrderSnapshotFilterOptions: (payload: { segments: Array<{ segName: string }> }) => ({ workshop: payload.segments.map((s) => s.segName) }),
    fetchWorkOrderSnapshotPayloadForRoute: () => {
      snapshots += 1
      return new Promise((resolve, reject) => snapshotPending.push({ resolve, reject }))
    },
    applyWorkOrderSnapshotFilterOptions: () => {},
    toUserFacingFilterError: (error: Error) => error.message,
    fetchWorkOrderWipSegments: () => new Promise((resolve, reject) => pending.push({ resolve, reject })),
    fetchWorkOrderWipSegmentsWithRetry: (_route: string, options: { signal: AbortSignal }) => new Promise((resolve, reject) => pending.push({ resolve, reject, signal: options.signal })),
    workOrderSegmentErrorHint: (error: Error) => error.message,
  })
  vm.runInContext(code, ctx)
  return { ctx, pending, snapshotPending, snapshots: () => snapshots }
}

const flush = async () => { await Promise.resolve(); await Promise.resolve() }

{
  const { ctx, pending, snapshots } = harness()
  await ctx.restoreWorkOrderSnapshotFilters(ctx.filterValues.value, { fetchIfMissing: true })
  assert.equal(pending.length, 1, 'reopening saved account filters starts one discovery')
  assert.equal(ctx.workOrderSnapshotLoading.value.work_order_query, true)
  pending[0]!.resolve([{ segName: 'saved' }])
  await flush()
  assert.equal(ctx.workOrderSnapshotLoading.value.work_order_query, false, 'discovery must release loading')
  assert.equal(ctx.filterOptionsMap.value.work_order_query.workshop[0], 'saved')
  assert.equal(snapshots(), 0, 'selecting an account must not prefetch the full WIP snapshot')
}
{
  const { ctx, pending } = harness()
  await ctx.restoreWorkOrderSnapshotFilters(ctx.filterValues.value, { fetchIfMissing: true })
  ctx.filterValues.value = { base: 'base', department: '' }
  await ctx.loadWorkOrderSnapshotCascade('department', ctx.filterValues.value)
  assert.equal(pending[0]!.signal?.aborted, true, 'clearing parent aborts the selected directory request')
  assert.equal(ctx.workOrderSnapshotLoading.value.work_order_query, false, 'clearing parent releases loading')
  pending[0]!.resolve([{ segName: 'obsolete' }])
  await flush()
  assert.equal(ctx.filterOptionsMap.value.work_order_query.workshop.length, 0, 'late response must not restore cleared options')
  assert.equal(ctx.workOrderSegmentsCache.size, 0, 'late response must not repopulate the directory cache')
}
{
  const { ctx, pending } = harness()
  await ctx.restoreWorkOrderSnapshotFilters(ctx.filterValues.value, { fetchIfMissing: true })
  ctx.filterValues.value = { base: 'base', department: 'B' }
  await ctx.loadWorkOrderSnapshotCascade('department', ctx.filterValues.value, { fetchIfMissing: true })
  pending[0]!.resolve([{ segName: 'obsolete' }])
  await flush()
  assert.equal(ctx.workOrderSnapshotLoading.value.work_order_query, true, 'old completion cannot clear successor loading')
  pending[1]!.reject(new Error('discovery unavailable'))
  await flush()
  assert.equal(ctx.workOrderSnapshotLoading.value.work_order_query, false, 'failure releases loading')
  assert.equal(ctx.workOrderSnapshotHint.value.work_order_query, 'discovery unavailable')
  assert.equal(ctx.filterOptionsError.value.work_order_query, 'discovery unavailable', 'directory failure reaches the existing retry button')
}
{
  const { ctx, pending, snapshots } = harness()
  ctx.workOrderSnapshotHint.value.work_order_query = 'old failure'
  ctx.filterOptionsError.value.work_order_query = 'old failure'
  ctx.retryFilterOptions()
  await flush()
  assert.equal(pending.length, 1, 'manual retry must issue a new segments request')
  assert.notEqual(ctx.workOrderSnapshotHint.value.work_order_query, 'old failure')
  ctx.filterOptionsMap.value.work_order_query.workshop = ['obsolete']
  pending[0]!.resolve([])
  await flush()
  assert.equal(ctx.filterOptionsMap.value.work_order_query.workshop.length, 0, 'successful empty directory clears obsolete workshop options')
  assert.equal(ctx.filterOptionsError.value.work_order_query, undefined)
  assert.equal(ctx.workOrderSnapshotHint.value.work_order_query, null)
  assert.equal(ctx.workOrderSnapshotLoading.value.work_order_query, false)
  assert.equal(snapshots(), 0)
}
{
  const { ctx, pending } = harness()
  await ctx.restoreWorkOrderSnapshotFilters(ctx.filterValues.value, { fetchIfMissing: true })
  ctx.namespace = 'scope-B'
  pending[0]!.resolve([{ segName: 'obsolete' }])
  await flush()
  assert.equal(ctx.workOrderSegmentsCache.size, 0, 'old auth scope cannot publish or cache its directory')
}
{
  const { ctx, pending } = harness()
  await ctx.restoreWorkOrderSnapshotFilters(ctx.filterValues.value, { fetchIfMissing: true })
  ctx.cancelWorkOrderSegments()
  ctx.showFilterPanel.value = false
  pending[0]!.resolve([{ segName: 'obsolete' }])
  await flush()
  assert.equal(pending[0]!.signal?.aborted, true)
  assert.equal(ctx.workOrderSegmentsCache.size, 0, 'closed panel cannot cache a late directory response')
}
{
  const { ctx, pending } = harness()
  let release!: () => void
  ctx.loadFilterOptions = () => new Promise<void>((resolve) => { release = resolve })
  ctx.retryFilterOptions()
  ctx.workOrderSnapshotCascadeRequestId += 1
  release()
  await flush()
  assert.equal(pending.length, 0, 'superseded retry must not restore an obsolete selection')
}
{
  const { ctx, pending, snapshots } = harness()
  ctx.filterValues.value.workshop = 'saved'
  await ctx.restoreWorkOrderSnapshotFilters(ctx.filterValues.value, { fetchIfMissing: true })
  assert.equal(snapshots(), 1, 'restoring a workshop prefetches the snapshot for downstream processSection/line options')
  assert.equal(pending.length, 0, 'restoring a workshop must not replay the account discovery')
}
console.log('KBN-02 filter loading: restoration, cancellation, stale scope, manual retry, empty directory, no account snapshot prefetch and workshop snapshot prefetch passed')

{
  const { ctx, snapshotPending } = harness()
  ctx.filterValues.value.workshop = 'saved'
  await ctx.restoreWorkOrderSnapshotFilters(ctx.filterValues.value, { fetchIfMissing: true })
  assert.equal(ctx.workOrderSnapshotLoading.value.work_order_query, true)
  snapshotPending[0]!.reject(new Error('snapshot still warming'))
  await flush()
  assert.equal(ctx.workOrderSnapshotLoading.value.work_order_query, false)
  assert.equal(ctx.filterOptionsError.value.work_order_query, 'snapshot still warming')
  assert.equal(ctx.workOrderSnapshotCache.size, 0)
  ctx.retryFilterOptions()
  await flush()
  assert.equal(snapshotPending.length, 2)
  snapshotPending[1]!.resolve({ rows: [] })
  await flush()
  assert.equal(ctx.filterOptionsError.value.work_order_query, undefined)
  assert.equal(ctx.workOrderSnapshotLoading.value.work_order_query, false)
}
{
  const { ctx, snapshotPending } = harness()
  ctx.filterValues.value.workshop = 'saved'
  await ctx.restoreWorkOrderSnapshotFilters(ctx.filterValues.value, { fetchIfMissing: true })
  ctx.namespace = 'another-session'
  snapshotPending[0]!.resolve({ rows: [] })
  await flush()
  assert.equal(ctx.workOrderSnapshotCache.size, 0)
}
console.log('KBN-02 full snapshot loading, retry and authentication isolation passed')

// Isolate the real request-sharing function from the cascade harness above.
const fetchNode = ast.statements.find((node) => ts.isFunctionDeclaration(node)
  && node.name?.text === 'fetchWorkOrderSnapshotPayloadForRoute')!
const preserveNode = ast.statements.find((node) => ts.isFunctionDeclaration(node)
  && node.name?.text === 'preserveWorkOrderSnapshotRequest')!
assert.match(script, /dashboardCode !== 'work_order_query' \|\| !preserveWorkOrderSnapshotRequest\(key, value\)/)
const fetchCode = ts.transpileModule(fetchNode.getText(ast) + '\n' + preserveNode.getText(ast), {
  compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.None },
}).outputText
{
  let requests = 0
  let release!: (response: unknown) => void
  const ctx = vm.createContext({
    workOrderSnapshotPending: new Map(),
    getAuthCacheNamespace: () => 'session',
    showFilterPanel: { value: true },
    selectedDashboard: { value: { code: 'work_order_query' } },
    filterValues: { value: { department: 'A', workshop: 'first' } },
    resolveWorkOrderSnapshotRouteId: (_code: string, values: { department: string }) => values.department,
    fetchPortalSnapshotWithRetry: () => {
      requests++
      return new Promise((resolve) => { release = resolve })
    },
    isSnapshotRetryable: () => false,
  })
  vm.runInContext(fetchCode, ctx)
  assert.equal(ctx.preserveWorkOrderSnapshotRequest('workshop', 'second'), true)
  assert.equal(ctx.preserveWorkOrderSnapshotRequest('workshop', ''), false)
  assert.equal(ctx.preserveWorkOrderSnapshotRequest('department', 'B'), false)
  const first = ctx.fetchWorkOrderSnapshotPayloadForRoute('work_order_query', 'A', 1)
  ctx.filterValues.value.workshop = 'second'
  const second = ctx.fetchWorkOrderSnapshotPayloadForRoute('work_order_query', 'A', 2)
  assert.equal(requests, 1, 'same account workshop changes share one complete snapshot transport')
  const data = { rows: [] }
  release({ data })
  assert.equal(await first, data)
  assert.equal(await second, data)
  assert.equal(ctx.workOrderSnapshotPending.size, 0)
  const failed = ctx.fetchWorkOrderSnapshotPayloadForRoute('work_order_query', 'A', 3)
  release({ data: null, error: {} })
  await assert.rejects(failed)
  assert.equal(ctx.workOrderSnapshotPending.size, 0, 'failed reads cannot lock subsequent retry')
}
console.log('KBN-02 same-route in-flight sharing reduces two workshop reads to one transport')
