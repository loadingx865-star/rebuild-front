import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import vm from 'node:vm'
import { AxiosError, type InternalAxiosRequestConfig } from 'axios'
import * as Vue from 'vue'
import { compileScript, parse } from '@vue/compiler-sfc'
import ts from 'typescript'
import { httpClient } from '../src/api/http.ts'
import { encodeRouteId } from '../src/api/routeIdPath.ts'
import { fetchWorkOrderWipOperations, fetchWorkOrderWipReports } from '../src/api/kbn02WorkOrderWipPopups.ts'
import { useWorkOrderWipPopups } from '../src/composables/useWorkOrderWipPopups.ts'
import { getAuthCacheNamespace } from '../src/security/authCacheSession.ts'

// Development checks use synthetic transport responses and an in-memory Vue renderer only.
// They neither launch a browser nor replace the coordinator's real-source/API acceptance.
const originalAdapter = httpClient.defaults.adapter
const storageDescriptor = Object.getOwnPropertyDescriptor(globalThis, 'localStorage')
let authSession = '{}'
Object.defineProperty(globalThis, 'localStorage', {
  configurable: true, value: { getItem: () => authSession },
})
const requests: Array<{
  config: InternalAxiosRequestConfig
  resolve: (data: unknown, status?: number) => void
  reject: (status: number) => void
}> = []
httpClient.defaults.adapter = config => new Promise((resolve, reject) => {
  requests.push({
    config,
    resolve: (data, status = 200) => resolve({ config, data, status, statusText: 'OK', headers: {} }),
    reject: status => reject(new AxiosError('synthetic failure', String(status), config, undefined, {
      config, data: { code: 'SYNTHETIC_FAILURE' }, status, statusText: 'failure', headers: {},
    })),
  })
})
const flush = async () => { for (let i = 0; i < 50; i++) await Promise.resolve(); await Vue.nextTick() }
const filters = {
  routeId: 'KBN02_制造五部', base: '惠州', department: '制造五部', workshop: '车间A',
  processSection: ['预组', '组装'], line: 'L1', project: 'P1', workOrder: '', leader: '甲',
}
const moCode = 'MO +?#中文'
const opcode = 'OP+ #中文'
const operations = (routeId = filters.routeId, mo = moCode) => ({
  routeId, moCode: mo, rows: [
    { moCode: mo, opcode, opDescription: '工序甲', opSeq: 2, wipQty: 0, passQty: 7 },
    // Keep server order, peer sequences, NULL description, real zeros and duplicate operations.
    { moCode: mo, opcode: 'B', opDescription: null, opSeq: 1, wipQty: 7, passQty: 7 },
    { moCode: mo, opcode: 'B', opDescription: '', opSeq: 1, wipQty: 7, passQty: 7 },
    { moCode: mo, opcode: null, opDescription: null, opSeq: null, wipQty: 0, passQty: 0 },
  ],
})
const reports = (routeId = filters.routeId, mo = moCode, op = opcode) => ({
  routeId, moCode: mo, opcode: op, rows: [
    { moCode: mo, rcard: 'SN1', opcode: op, status: 'NG', sscode: 'HISTORICAL-LINE', resCode: 'RES', testTime: '2020-01-01 08:00:00' },
    { moCode: mo, rcard: 'SN1', opcode: op, status: 'NG', sscode: 'HISTORICAL-LINE', resCode: 'RES', testTime: '2020-01-01 08:00:00' },
  ],
})
type Popups = ReturnType<typeof useWorkOrderWipPopups>
const scopes: Vue.EffectScope[] = []
function harness() {
  const query = Vue.ref<Record<string, unknown>>({ ...filters, processSection: [...filters.processSection] })
  const scope = Vue.effectScope()
  scopes.push(scope)
  const popups = scope.run(() => useWorkOrderWipPopups(() => query.value))!
  return { query, scope, popups }
}
async function loadOperations(popups: Popups, mo = moCode, routeId = filters.routeId) {
  const load = popups.openOperations(mo)
  await flush()
  requests.at(-1)!.resolve(operations(routeId, mo))
  await load
  assert.equal(popups.operations.value?.loading, false)
}
async function loadReports(popups: Popups) {
  const load = popups.openReports(popups.operations.value!.rows[0]!)
  await flush()
  requests.at(-1)!.resolve(reports())
  await load
  assert.equal(popups.reports.value?.loading, false)
}

type TestNode = { type: string; props: Record<string, unknown>; children: TestNode[]; parent: TestNode | null }
const node = (type = 'root'): TestNode => ({ type, props: {}, children: [], parent: null })
const renderer = Vue.createRenderer<TestNode, TestNode>({
  patchProp: (n, key, _previous, value) => { n.props[key] = value },
  createElement: type => node(type), createText: () => node('text'), createComment: () => node('comment'),
  setText() {}, setElementText() {}, parentNode: n => n.parent,
  nextSibling: n => n.parent?.children[n.parent.children.indexOf(n) + 1] ?? null,
  insert(n, parent, anchor) {
    if (n.parent) n.parent.children.splice(n.parent.children.indexOf(n), 1)
    n.parent = parent
    const index = anchor ? parent.children.indexOf(anchor) : -1
    if (index < 0) parent.children.push(n); else parent.children.splice(index, 0, n)
  },
  remove(n) { if (n.parent) n.parent.children.splice(n.parent.children.indexOf(n), 1); n.parent = null },
})
const DialogStub = Vue.defineComponent({
  props: ['title', 'titleId'], emits: ['close'],
  setup(props, { slots, emit }) {
    return () => Vue.h('section', { title: props.title, onClose: () => emit('close') }, [slots.default?.(), slots.footer?.()])
  },
})
const TableStub = Vue.defineComponent({
  props: ['columns', 'rows', 'caption', 'state', 'stateMessage', 'emptyLabel'],
  setup(props, { slots }) {
    return () => Vue.h('table', {}, (props.rows as Array<Record<string, unknown>>).map(row =>
      Vue.h('tr', {}, (props.columns as Array<{ key: string }>).map(column =>
        Vue.h('td', {}, slots[`cell-${column.key}`]?.({ row, value: row[column.key] }) ?? String(row[column.key] ?? ''))))))
  },
})
function popupComponent() {
  const source = readFileSync(new URL('../src/components/dashboard/WorkOrderWipPopups.vue', import.meta.url), 'utf8')
  const descriptor = parse(source).descriptor
  assert.equal(descriptor.styles.length, 1, 'WIP popup owns its requested table layout')
  assert(descriptor.styles.every(style => style.scoped), 'popup styles must remain local')
  const script = compileScript(descriptor, { id: 'wip-popups-check', inlineTemplate: true })
  const js = ts.transpileModule(script.content, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText
  const exports: Record<string, unknown> = {}
  vm.runInNewContext(js, {
    exports,
    require: (id: string) => {
      if (id === 'vue') return Vue
      if (id.endsWith('UserAccountDialog.vue')) return { default: DialogStub }
      if (id.endsWith('DashboardTable.vue')) return { default: TableStub }
      throw new Error(`Unexpected runtime import ${id}`)
    },
  })
  return exports.default as Vue.Component
}
function find(n: TestNode, predicate: (n: TestNode) => boolean): TestNode | undefined {
  return predicate(n) ? n : n.children.map(child => find(child, predicate)).find(Boolean)
}

try {
  {
    const { popups } = harness()
    await loadOperations(popups)
    assert.deepEqual(popups.operations.value!.rows.map(row => [row.opcode, row.opSeq, row.wipQty, row.passQty]),
      [[opcode, 2, 0, 7], ['B', 1, 7, 7], ['B', 1, 7, 7], ['', null, 0, 0]])
    assert.equal(popups.operations.value!.rows[1]!.opDescription, '')
    const context = popups.operations.value!.context
    assert(Object.isFrozen(context) && Object.isFrozen(context.filters))
    assert.equal(context.filters.processSection, '预组,组装')
    const countBeforeBlankClick = requests.length
    assert.equal(await popups.openReports(popups.operations.value!.rows[3]!), false, 'unmatched route operation remains visible without a report query')
    assert.equal(requests.length, countBeforeBlankClick)
    const root = node()
    const app = renderer.createApp(popupComponent(), { popups })
    app.mount(root)
    const operationButton = find(root, n => n.props['aria-label'] === `查看 ${opcode} 工单详情`)!
    assert(operationButton, 'actual popup template must wire a zero-WIP operation button')
    const detailLoad = (operationButton.props.onClick as () => Promise<boolean>)()
    await flush()
    assert.equal(requests.at(-1)!.config.url,
      `/v1/dashboards/WORK_ORDER_WIP_GENERAL/routes/${encodeRouteId(filters.routeId)}/work-orders/${encodeURIComponent(moCode)}/operations/${encodeURIComponent(opcode)}/reports`)
    assert.equal(new URL(requests.at(-1)!.config.url!, 'http://unused').search, '', 'never append parent line/shift/date filters')
    requests.at(-1)!.resolve(reports())
    await detailLoad
    await flush()
    assert.equal(popups.reports.value!.rows.length, 2, 'retain duplicate historical reports and resource')
    assert.equal(popups.reports.value!.rows[0]!.resCode, 'RES')
    assert.equal(popups.operations.value!.context, context, 'parent remains behind child')
    const workOrderButton = find(root, n => n.props['aria-label'] === `返回 ${moCode} 工单WIP`)!
    assert(workOrderButton, 'actual second popup template must bind work-order return')
    const reopen = (workOrderButton.props.onClick as () => Promise<boolean>)()
    await flush()
    assert.equal(popups.reports.value, null)
    assert.equal(popups.operations.value!.context, context, 'reuse original immutable context')
    assert.equal(requests.at(-1)!.config.url,
      `/v1/dashboards/WORK_ORDER_WIP_GENERAL/routes/${encodeRouteId(filters.routeId)}/work-orders/${encodeURIComponent(moCode)}/wip-operations`)
    requests.at(-1)!.resolve(operations())
    await reopen
    await flush()
    assert.equal(popups.operations.value!.loading, false)
    app.unmount()
    popups.close()
    console.log('PASS compiled popup event handlers: zero WIP operation -> report work order -> original context')
  }
  {
    const { popups } = harness()
    await loadOperations(popups)
    const parentRows = popups.operations.value!.rows
    const pending = popups.openReports(parentRows[0]!)
    await flush()
    const request = requests.at(-1)!
    popups.closeReports()
    assert.equal(request.config.signal?.aborted, true)
    assert.equal(popups.operations.value!.rows, parentRows, 'closing child retains parent rows without a refetch')
    request.resolve(reports())
    await pending
    assert.equal(popups.reports.value, null, 'late child success cannot reopen child')
    await loadReports(popups)
    const staleRow = popups.reports.value!.rows[0]!
    popups.close()
    assert.equal(await popups.reopenOperations(staleRow), false, 'closed child event cannot resurrect a popup')
    console.log('PASS child close cancels only child; parent close and stale row clicks cannot reopen popups')
  }
  {
    const { popups, query, scope } = harness()
    const first = popups.openOperations('A')
    await flush()
    const requestA = requests.at(-1)!
    const second = popups.openOperations('B')
    await flush()
    const requestB = requests.at(-1)!
    requestA.resolve(operations(filters.routeId, 'A'))
    await first
    assert.equal(popups.operations.value!.loading, true, 'old finally cannot release successor loading')
    requestB.resolve(operations(filters.routeId, 'B'))
    await second
    assert.equal(popups.operations.value!.context.moCode, 'B')
    await loadReportsAfterScopeSwitch()
    async function loadReportsAfterScopeSwitch() {
      const pending = popups.openReports(popups.operations.value!.rows[0]!)
      await flush()
      const old = requests.at(-1)!
      query.value = { ...query.value, routeId: 'another-route' }
      assert.equal(popups.state.value.kind, 'closed', 'same MO in another route invalidates both dialogs')
      assert.equal(old.config.signal?.aborted, true)
      old.reject(503)
      await pending
      assert.equal(popups.state.value.kind, 'closed', 'stale child error cannot restore closed dialog')
    }
    await loadOperations(popups, moCode, 'another-route')
    query.value.processSection = ['包装']
    assert.equal(popups.state.value.kind, 'closed', 'filter change invalidates captured scope')
    await loadOperations(popups, moCode, 'another-route')
    authSession = JSON.stringify({ cacheSessionId: 'new-auth-scope' })
    getAuthCacheNamespace()
    assert.equal(popups.state.value.kind, 'closed', 'auth scope change invalidates both layers')
    const pending = popups.openOperations(moCode)
    await flush()
    const old = requests.at(-1)!
    scope.stop()
    old.resolve(operations('another-route'))
    await pending
    assert.equal(old.config.signal?.aborted, true)
    assert.equal(popups.state.value.kind, 'closed', 'unmount cancels and discards pending response')
    assert.equal(await popups.openOperations(moCode), false, 'disposed handler cannot issue a new request')
    console.log('PASS out-of-order MO requests, route/filter/auth changes and disposal suppress stale success/error/finally')
  }
  {
    const { popups } = harness()
    await loadOperations(popups)
    await loadReports(popups)
    const row = popups.reports.value!.rows[0]!
    authSession = JSON.stringify({ cacheSessionId: 'changed-before-click' })
    const count = requests.length
    assert.equal(await popups.reopenOperations(row), false, 'a click must detect an auth change even before a storage notification')
    assert.equal(popups.state.value.kind, 'closed')
    assert.equal(requests.length, count, 'stale work-order return must not start a request in a new auth session')
    console.log('PASS second-dialog click detects auth change before notification and cannot reuse the old context')
  }
  {
    const { popups } = harness()
    let pending = popups.openOperations(moCode)
    await flush()
    requests.at(-1)!.reject(503)
    await pending
    assert.match(popups.operations.value!.error, /暂不可用/)
    assert.deepEqual(popups.operations.value!.rows, [])
    pending = popups.openOperations(moCode)
    await flush()
    requests.at(-1)!.resolve({ routeId: filters.routeId, moCode, rows: [] })
    await pending
    assert.equal(popups.operations.value!.error, '')
    assert.deepEqual(popups.operations.value!.rows, [])
    pending = popups.openOperations(moCode)
    await flush()
    requests.at(-1)!.resolve(operations('WRONG-ROUTE'))
    await pending
    assert.match(popups.operations.value!.error, /不匹配/)
    assert.deepEqual(popups.operations.value!.rows, [], 'mismatched payload must never publish partial rows')
    for (const payload of [
      { routeId: filters.routeId, moCode, rows: [operations().rows[0], { ...operations().rows[1], wipQty: null }] },
      { routeId: filters.routeId, moCode, rows: Array.from({ length: 20_001 }, () => operations().rows[0]) },
    ]) {
      const check = assert.rejects(fetchWorkOrderWipOperations(filters.routeId, moCode), /不匹配/)
      await flush(); requests.at(-1)!.resolve(payload); await check
    }
    const warmup = assert.rejects(fetchWorkOrderWipOperations(filters.routeId, moCode), /暂不可用/)
    await flush(); requests.at(-1)!.resolve({ code: 'DATA_WARMING_UP', data: null }, 202); await warmup
    const wrongOpcode = assert.rejects(fetchWorkOrderWipReports(filters.routeId, moCode, opcode), /不匹配/)
    await flush(); requests.at(-1)!.resolve(reports(filters.routeId, moCode, 'WRONG')); await wrongOpcode
    const escapedRoute = encodeURIComponent('route中文')
    const encoded = fetchWorkOrderWipOperations(escapedRoute, moCode)
    await flush()
    assert.match(requests.at(-1)!.config.url!, new RegExp(`/routes/${escapedRoute}/`))
    assert(!requests.at(-1)!.config.url!.includes('%25'), 'preencoded route must not be double encoded')
    requests.at(-1)!.resolve(operations(escapedRoute)); await encoded
    const before = requests.length
    assert.equal(await popups.openReports({ ...operations().rows[0]!, opDescription: '' }), false, 'foreign/stale operation object is rejected')
    assert.equal(requests.length, before)
    console.log('PASS empty/error/retry, complete response guards, wrong identity, no warming polling and safe path encoding')
  }
  const mainSource = readFileSync(new URL('../src/views/dashboard/WorkOrderQueryDashboard.vue', import.meta.url), 'utf8')
  assert.match(mainSource, /useWorkOrderWipPopups\(\(\) => confirmedWorkOrderSnapshotQuery\.value\)/)
  assert.match(mainSource, /@click="apiMode && wipPopups\.openOperations\(item\.orderNo\)"/)
  assert.match(mainSource, /@keydown\.enter\.prevent="apiMode && wipPopups\.openOperations\(item\.orderNo\)"/)
  assert.match(mainSource, /@keydown\.space\.prevent="apiMode && wipPopups\.openOperations\(item\.orderNo\)"/)
  assert.match(mainSource, /<WorkOrderWipPopups :popups="wipPopups" \/>/)
  console.log('PASS dashboard binds current confirmed route context and accessible WIP click/keyboard entry')
} finally {
  for (const scope of scopes) scope.stop()
  httpClient.defaults.adapter = originalAdapter
  if (storageDescriptor) Object.defineProperty(globalThis, 'localStorage', storageDescriptor)
  else Reflect.deleteProperty(globalThis, 'localStorage')
  getAuthCacheNamespace()
}
