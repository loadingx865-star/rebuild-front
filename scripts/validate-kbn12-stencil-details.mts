import assert from 'node:assert/strict'
import { AxiosError, type InternalAxiosRequestConfig } from 'axios'
import { createRenderer, defineComponent, h, nextTick, ref } from 'vue'
import { httpClient } from '../src/utils/request.ts'
import { fetchDashboardRoutes, fetchDashboardRouteEndpoint } from '../src/api/dashboardSnapshots.ts'
import { fetchStencilStatusDetailsPage, buildStencilStatusDetailsQuery } from '../src/api/legacyDashboardSnapshots.ts'
import { buildStencilStatusMockDetailsPage } from '../src/api/mock/data/stencilStatus.ts'
import { useStencilDetailsPagination } from '../src/composables/useStencilDetailsPagination.ts'

const routeId = 'KBN12_LCT_MESSMT~24S04'
const query = { routeId, base: '惠州', accountSet: '惠州-制造-SMT库', line: '24S04', model: 'M149 MB', status: '使用中' }
const originalAdapter = httpClient.defaults.adapter
const docDescriptor = Object.getOwnPropertyDescriptor(globalThis, 'document')
const doc = Object.assign(new EventTarget(), { hidden: false, visibilityState: 'visible' })
Object.defineProperty(globalThis, 'document', { configurable: true, value: doc })
const requests: URL[] = []
let version = 'v1'
let totalOverride: number | undefined
let holdPageTwo = false
let resolveHeld: (() => void) | undefined
let rejectStatus = 0
let invalidMetadata = false
function reply(config: InternalAxiosRequestConfig, data: unknown) {
  return { config, status: 200, statusText: 'OK', headers: {}, data }
}
httpClient.defaults.adapter = async config => {
  const url = new URL(config.url || '', 'http://localhost/api/')
  if (url.pathname.endsWith('/routes')) return reply(config, [{ routeId, factoryCode: 'LCT_MESSMT', sscode: '24S04' }])
  requests.push(url)
  if (rejectStatus) throw new AxiosError('synthetic', String(rejectStatus), config, undefined, {
    config, status: rejectStatus, statusText: 'failure', headers: { 'retry-after': '15' },
    data: { code: rejectStatus === 503 ? 'DATA_WARMING_UP' : 'REFRESH_QUEUE_BUSY', message: 'synthetic' },
  })
  const page = Number(url.searchParams.get('page') || 1)
  if (holdPageTwo && page === 2) await new Promise<void>(resolve => { resolveHeld = resolve })
  const payload = buildStencilStatusMockDetailsPage(page, Number(url.searchParams.get('pageSize') || 10), url.searchParams.getAll('sort'))
  payload.snapshotVersion = version
  // Deliberately return dates in the opposite order from the default sort:
  // the page adapter must trust server order, never locally resort the page.
  if (page === 1) payload.details = [
    { apid: 'z-first', resumeDate: '2020-01-01', resumeTime: '01:00:00', tensionF: null, tensionDiffF: null, moCode: '' },
    { apid: 'a-second', resumeDate: '2030-01-01', resumeTime: '01:00:00', tensionF: null, tensionDiffF: null, moCode: '' },
  ]
  if (totalOverride !== undefined) {
    payload.total = totalOverride
    payload.totalPages = Math.ceil(totalOverride / Number(payload.pageSize))
    if (totalOverride === 0 || page > Number(payload.totalPages)) payload.details = []
  }
  if (invalidMetadata) payload.totalPages = -1
  return reply(config, payload)
}

type Node = { parent: Node | null; children: Node[] }
const node = (): Node => ({ parent: null, children: [] })
const renderer = createRenderer<Node, Node>({
  patchProp() {}, createElement: node, createText: node, createComment: node,
  setText() {}, setElementText() {}, parentNode: n => n.parent, nextSibling: () => null,
  insert(n, parent) { n.parent = parent; parent.children.push(n) },
  remove(n) { if (n.parent) n.parent.children.splice(n.parent.children.indexOf(n), 1) },
})
const flush = async () => { for (let i = 0; i < 100; i++) await Promise.resolve(); await nextTick() }
let dispose = () => {}
try {
  await fetchDashboardRoutes('STENCIL_STATUS')
  const sorts = [{ column: 'date', direction: 'desc' as const }, { column: 'time', direction: 'asc' as const }]
  const page = await fetchStencilStatusDetailsPage(query, 1, 10, sorts)
  assert.equal(page.status, 200)
  assert.deepEqual(requests.at(-1)!.searchParams.getAll('sort'), ['resumeDate,desc', 'resumeTime,asc'])
  assert.deepEqual([...requests.at(-1)!.searchParams.keys()], ['page', 'pageSize', 'sort', 'sort'])
  assert.deepEqual(page.data?.details.map(row => row.stencilNo), ['z-first', 'a-second'])
  assert.equal(page.data?.details[0].tensionF, null)
  assert.equal(page.data?.details[0].tensionDiffF, null)
  assert.equal(page.data?.details[0].workOrderCode, '')
  assert.equal(page.data?.total, 40)
  assert.equal(page.data?.snapshotVersion, 'v1')
  await fetchStencilStatusDetailsPage(query)
  assert.equal(requests.at(-1)!.searchParams.get('pageSize'), '100')
  process.stdout.write('PASS details adapter preserves repeated sort order, page metadata, NULL F and blank work order\n')

  const bounded = buildStencilStatusDetailsQuery(Infinity, 999, [...sorts, sorts[0]])
  assert.equal(bounded.get('page'), '1')
  assert.equal(bounded.get('pageSize'), '500')
  assert.deepEqual(bounded.getAll('sort'), ['resumeDate,desc', 'resumeTime,asc'])
  invalidMetadata = true
  assert.equal((await fetchStencilStatusDetailsPage(query)).error?.code, 'INVALID_RESPONSE')
  invalidMetadata = false
  for (const status of [503, 429]) {
    rejectStatus = status
    const failure = await fetchStencilStatusDetailsPage(query)
    assert.equal(failure.error?.status, status)
    assert.equal(failure.error?.retryAfterMs, 15000)
  }
  rejectStatus = 0
  const aborted = new AbortController()
  aborted.abort()
  assert.equal((await fetchDashboardRouteEndpoint('STENCIL_STATUS', routeId, 'details', new URLSearchParams(), { signal: aborted.signal })).error?.code, 'LOAD_CANCELLED')
  process.stdout.write('PASS pagination boundaries, malformed metadata, Retry-After and cancellation\n')

  const sortStack = ref(sorts)
  const resetKey = ref('initial')
  const serverEnabled = ref(true)
  const localTotal = ref(230)
  totalOverride = 400
  let api!: ReturnType<typeof useStencilDetailsPagination>
  const app = renderer.createApp(defineComponent({ setup() {
    api = useStencilDetailsPagination({ query: () => query, resetKey, sortStack, serverEnabled, localTotal })
    return () => h('div')
  } }))
  app.mount(node())
  dispose = () => app.unmount()
  await flush()
  assert.equal(api.pageSize, 100)
  assert.equal(requests.at(-1)!.searchParams.get('pageSize'), '100')
  assert.equal(api.total.value, 400)
  assert.equal(api.totalPages.value, 4)
  api.setPage(2); await flush()
  assert.equal(requests.at(-1)!.searchParams.get('page'), '2')
  assert.equal(api.currentPage.value, 2)
  api.pageInput.value = '999'; api.commitPage(); await flush()
  assert.equal(api.currentPage.value, 4)
  api.pageInput.value = '2.5'; api.commitPage(); await flush()
  assert.equal(api.currentPage.value, 4)
  assert.equal(api.pageInput.value, '4')
  process.stdout.write('PASS next page, last-page clamp and invalid page input restoration\n')

  holdPageTwo = true
  api.setPage(2); await flush()
  assert.ok(resolveHeld)
  sortStack.value = [{ column: 'stencilNo', direction: 'asc' }]
  resetKey.value = 'sort-changed'
  await flush()
  assert.equal(api.currentPage.value, 1)
  assert.deepEqual(requests.at(-1)!.searchParams.getAll('sort'), ['apid,asc'])
  resolveHeld!(); holdPageTwo = false; await flush()
  assert.equal(api.snapshot.data.value?.page, 1, 'late prior-page response must not overwrite new-sort page')
  process.stdout.write('PASS sort change resets page and discards a late previous-page response\n')

  api.setPage(2); await flush()
  version = 'v2'
  await api.snapshot.refresh(); await flush()
  assert.equal(api.currentPage.value, 1)
  assert.equal(requests.at(-1)!.searchParams.get('page'), '1')
  assert.equal(api.snapshot.data.value?.snapshotVersion, 'v2')
  api.setPage(4); await flush()
  totalOverride = 120
  await api.snapshot.refresh(); await flush()
  assert.equal(api.currentPage.value, 2)
  totalOverride = 0
  await api.snapshot.refresh(); await flush()
  assert.equal(api.currentPage.value, 1)
  assert.equal(api.displayedPage.value, 0)
  assert.equal(api.totalPages.value, 0)
  process.stdout.write('PASS snapshot-version change returns to page one, shrinking/empty results recover\n')

  serverEnabled.value = false; await flush()
  assert.equal(api.total.value, 230)
  assert.equal(api.totalPages.value, 3)
  api.setPage(3)
  localTotal.value = 3; await flush()
  assert.equal(api.currentPage.value, 1)
  process.stdout.write('PASS existing local filter path retains full-result pagination\n')
} finally {
  dispose()
  httpClient.defaults.adapter = originalAdapter
  if (docDescriptor) Object.defineProperty(globalThis, 'document', docDescriptor)
  else Reflect.deleteProperty(globalThis, 'document')
}
