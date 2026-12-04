import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { parse, compileScript } from 'vue/compiler-sfc'
import { transpileModule, ModuleKind, ScriptTarget } from 'typescript'
import { createRenderer, nextTick, reactive } from 'vue'
import { routeLocationKey, routerKey } from 'vue-router'
import { AxiosError } from 'axios'
import { httpClient } from '../src/utils/request.ts'
import { buildStencilStatusMockSnapshot, STENCIL_STATUS_MOCK_ROUTES } from '../src/api/mock/data/stencilStatus.ts'

// Compile and mount the production template and event handlers. Only unrelated
// header/badge graphics are stubbed; pagination and error overlays stay real.
const vueUrl = import.meta.resolve('vue')
const stub = `data:text/javascript;base64,${Buffer.from(`import {defineComponent,h} from '${vueUrl}'; export default defineComponent({setup:()=>()=>h('span')})`).toString('base64')}`
function componentUrl(file: string): string {
  const source = readFileSync(new URL(file, import.meta.url), 'utf8')
  const { descriptor } = parse(source, { filename: file })
  const compiled = compileScript(descriptor, { id: file, inlineTemplate: true }).content
  const componentCode = file.endsWith('/StencilStatusDashboard.vue') && process.env.KBN12_MUTATION === 'ignore-model-subset'
    ? compiled.replace('&& !hasModelSubset', '&& true')
    : compiled
  const code = componentCode.replace(/from (['"])([^'"]+)\1/g, (_match, _quote, specifier: string) => {
    let url: string
    if (specifier.endsWith('.vue')) {
      url = /\/(DashboardSnapshotStatusBanner|FeederDetailTablePagination)\.vue$/.test(specifier)
        ? componentUrl(`../src/${specifier.slice(2)}`)
        : stub
    } else url = import.meta.resolve(specifier)
    return `from ${JSON.stringify(url)}`
  })
  const js = transpileModule(code, { compilerOptions: { module: ModuleKind.ESNext, target: ScriptTarget.ES2022 } }).outputText
  return `data:text/javascript;base64,${Buffer.from(js).toString('base64')}`
}

class HostNode {
  parent: HostNode | null = null
  children: HostNode[] = []
  props: Record<string, any> = {}
  text = ''
  clientWidth = 2560
  clientHeight = 800
  scrollTop = 0
  style = { setProperty() {} }
  tag: string
  constructor(tag = '') { this.tag = tag }
  closest() { return this.parent }
}
const renderer = createRenderer<HostNode, HostNode>({
  patchProp(node, key, _previous, value) { node.props[key] = value },
  createElement: tag => new HostNode(tag),
  createText: text => Object.assign(new HostNode('#text'), { text }),
  createComment: () => new HostNode('#comment'),
  setText(node, text) { node.text = text },
  setElementText(node, text) { node.text = text; node.children = [] },
  parentNode: node => node.parent,
  nextSibling: node => node.parent?.children[node.parent.children.indexOf(node) + 1] ?? null,
  insert(node, parent, anchor) {
    if (node.parent) node.parent.children.splice(node.parent.children.indexOf(node), 1)
    node.parent = parent
    const index = anchor ? parent.children.indexOf(anchor) : -1
    if (index < 0) parent.children.push(node)
    else parent.children.splice(index, 0, node)
  },
  remove(node) {
    if (node.parent) node.parent.children.splice(node.parent.children.indexOf(node), 1)
    node.parent = null
  },
})
const root = new HostNode('root')
function find(predicate: (node: HostNode) => boolean, parent = root): HostNode[] {
  return [...(predicate(parent) ? [parent] : []), ...parent.children.flatMap(child => find(predicate, child))]
}
const hasClass = (node: HostNode, name: string) => String(node.props.class ?? '').split(/\s+/).includes(name)
const overlays = () => find(node => hasClass(node, 'snapshot-loading-overlay'))
const textOf = (node: HostNode): string => node.text + node.children.map(textOf).join('')
const flush = async () => { for (let i = 0; i < 150; i++) await Promise.resolve(); await nextTick() }
async function click(node: HostNode) {
  assert.ok(node, 'interaction target must exist')
  assert.notEqual(node.props.disabled, true)
  node.props.onClick({ stopPropagation() {}, preventDefault() {} })
  await flush()
}
const card = (label: string) => find(node => node.tag === 'button' && String(node.props['aria-label'] ?? '').startsWith(`${label}，`))[0]!
const pageButton = (label: string) => find(node => node.tag === 'button' && node.props['aria-label'] === label)[0]!
const mainPayload = buildStencilStatusMockSnapshot() as any
const originalRows = mainPayload.components.stencilStatus.details
const rows = Array.from({ length: 240 }, (_, index) => ({ ...originalRows[index % originalRows.length], apid: `stencil-${index}` }))
mainPayload.sourceUpdatedAt = new Date().toISOString()
mainPayload.components.stencilStatus.details = rows
mainPayload.components.stencilStatus.header.sourceUpdatedAt = mainPayload.sourceUpdatedAt
const originalAdapter = httpClient.defaults.adapter
let holdDetails = false
let failDetails = false
let detailRequests = 0
let mainRequests = 0
const held: Array<() => void> = []
httpClient.defaults.adapter = async config => {
  const url = new URL(config.url || '', 'http://localhost/api/')
  let data: unknown
  if (url.pathname.endsWith('/routes')) data = STENCIL_STATUS_MOCK_ROUTES
  else if (url.pathname.endsWith('/snapshot')) { mainRequests++; data = mainPayload }
  else {
    assert.ok(url.pathname.endsWith('/details'))
    detailRequests++
    if (holdDetails) await new Promise<void>(resolve => held.push(resolve))
    if (failDetails) throw new AxiosError('synthetic detail failure', '500', config, undefined, {
      config, status: 500, statusText: 'failure', headers: {}, data: { code: 'REQUEST_FAILED', message: '明细测试失败' },
    })
    const page = Number(url.searchParams.get('page') || 1)
    data = { header: {}, summary: {}, details: rows.slice((page - 1) * 100, page * 100),
      page, pageSize: 100, total: rows.length, totalPages: 3, snapshotVersion: 'v1',
      sourceUpdatedAt: mainPayload.sourceUpdatedAt }
  }
  return { config, status: 200, statusText: 'OK', headers: {}, data }
}
const globals = {
  document: Object.assign(new EventTarget(), { hidden: false, visibilityState: 'visible',
    fonts: { ready: Promise.resolve() }, createElement: () => ({ getContext: () => null }) }),
  HTMLElement: HostNode,
  ResizeObserver: class { observe() {} disconnect() {} },
  getComputedStyle: () => ({ fontFamily: 'sans-serif' }),
  requestAnimationFrame: (callback: () => void) => setTimeout(callback, 0),
  cancelAnimationFrame: clearTimeout,
  addEventListener() {}, removeEventListener() {},
}
const descriptors = Object.keys(globals).map(key => [key, Object.getOwnPropertyDescriptor(globalThis, key)] as const)
for (const [key, value] of Object.entries(globals)) Object.defineProperty(globalThis, key, { configurable: true, value })
let dispose = () => {}
try {
  const { default: Dashboard } = await import(componentUrl('../src/views/dashboard/StencilStatusDashboard.vue'))
  const app = renderer.createApp(Dashboard)
  const route = reactive({ query: { routeId: STENCIL_STATUS_MOCK_ROUTES[0]!.routeId, base: '1', accountSet: '1', status: '' } as Record<string, string>, meta: {} })
  app.provide(routeLocationKey, route as any)
  app.provide(routerKey, {} as any)
  app.mount(root)
  dispose = () => app.unmount()
  assert.equal(overlays().length, 0, 'initial board load renders the board frame without a progress modal')
  assert.ok(find(node => node.tag === 'section' && node.props['aria-label'] === '钢网状态').length > 0, 'board frame is present before the response arrives')
  await flush()
  assert.equal(overlays().length, 0)
  assert.equal(mainRequests, 1)
  assert.ok(detailRequests > 0)
  const mainRequestCount = mainRequests
  const assertNoOverlay = () => {
    assert.equal(overlays().length, 0, 'in-board interactions must never reopen the loading modal')
    assert.equal(mainRequests, mainRequestCount, 'local interactions must not reload the whole board')
  }

  const renderedIds = () => {
    const body = find(node => node.tag === 'table' && node.props['aria-label'] === '钢网状态明细表数据')[0]!
    return new Set(find(node => node.tag === 'td', body).map(textOf).filter(value => /^stencil-\d+$/.test(value)))
  }
  const assertDistribution = () => {
    assert.equal(card('报废'), undefined, 'scrapped status is hidden from distribution cards')
    assert.equal(find(node => hasClass(node, 'status-mini-card')).length, 6)
    const rail = find(node => hasClass(node, 'stencil-status-rail'))[0]!
    assert.ok(rail)
    assert.ok(rail.props.segments.every((segment: { label: string }) => segment.label !== '报废'), 'scrapped status is excluded from the rail')
  }
  assertDistribution()
  await click(card('使用中')); assertNoOverlay()
  assert.equal(card('使用中').props['aria-pressed'], true)
  holdDetails = true
  await click(card('使用中')); assertNoOverlay()
  assert.equal(card('使用中').props['aria-pressed'], false)
  assert.ok(held.length > 0, 'cancelling a quick filter resumes server paging')
  assert.equal(pageButton('下一页').props.disabled, true, 'pending details disable pagination while retaining the board frame')
  held.splice(0).forEach(resolve => resolve()); holdDetails = false; await flush(); assertNoOverlay()
  process.stdout.write('PASS initial load renders its frame immediately; pending details disable pagination without a modal\n')

  for (const label of ['张力 30–35', '张力差 10–18', '次数 ＜7W', '出库']) {
    await click(card(label)); assertNoOverlay()
    await click(card(label)); assertNoOverlay()
  }
  await click(card('使用中')); await click(card('出库')); assertNoOverlay()
  await click(card('出库')); assertNoOverlay()
  process.stdout.write('PASS range filters, switching status buttons and repeated cancellation remain modal-free\n')

  holdDetails = true
  await click(pageButton('下一页')); assertNoOverlay()
  assert.ok(held.length > 0)
  held.splice(0).forEach(resolve => resolve()); holdDetails = false; await flush(); assertNoOverlay()
  assert.equal(find(node => node.tag === 'input' && node.props['aria-label'] === '当前页码')[0]!.props.value, '2')
  await click(pageButton('首页')); assertNoOverlay()
  await click(pageButton('末页')); assertNoOverlay()
  await click(pageButton('上一页')); assertNoOverlay()
  process.stdout.write('PASS delayed pagination and first/last/previous page updates never open a modal\n')

  await click(find(node => node.tag === 'button' && node.props['aria-label'] === '钢网编号，点击排序')[0]!)
  assertNoOverlay()
  assert.equal(find(node => node.tag === 'input' && node.props['aria-label'] === '当前页码')[0]!.props.value, '1')
  process.stdout.write('PASS sorting resets pagination without reopening a modal\n')

  failDetails = true
  await click(pageButton('下一页')); assertNoOverlay()
  const inlineError = find(node => hasClass(node, 'stencil-details-status'))[0]!
  assert.ok(textOf(inlineError).includes('加载失败'))
  failDetails = false
  await click(find(node => node.tag === 'button' && textOf(node) === '重试', inlineError)[0]!)
  assertNoOverlay()
  assert.equal(find(node => hasClass(node, 'stencil-details-status')).length, 0)
  process.stdout.write('PASS detail failures stay inline and retry recovers without a modal\n')

  route.query.status = ''
  for (const model of ['M149 MB', 'M149 MB,M150 MB', 'NOT-FOUND']) {
    const requestsBefore = detailRequests
    route.query.model = model
    await flush()
    const expected = rows.filter(row => model.split(',').includes(row.model))
    assert.equal(renderedIds().size, Math.min(100, expected.length))
    assert.ok([...renderedIds()].every(id => expected.some(row => row.apid === id)), 'every displayed row matches the selected models')
    assert.equal(detailRequests, requestsBefore, 'model subsets use the filtered snapshot rather than an unfiltered server page')
    if (expected.length > 100) {
      await click(pageButton('下一页'))
      assert.equal(renderedIds().size, expected.length - 100)
      assert.ok([...renderedIds()].every(id => expected.some(row => row.apid === id)))
      assert.equal(detailRequests, requestsBefore)
    }
  }
  const requestsBeforeClear = detailRequests
  route.query.model = ''
  await flush()
  assert.equal(renderedIds().size, 100)
  assert.ok(detailRequests > requestsBeforeClear, 'clearing the model selection resumes server pagination')
  route.query.model = 'M149 MB,M150 MB,M151 MB,M152 MB'
  await flush()
  assert.equal(renderedIds().size, 100, 'selecting every model retains full results')
  route.query.model = ''
  await flush()
  process.stdout.write('PASS single/multiple model selection, pagination, empty results, clear and select-all match the selected scope\n')

  for (const selection of ['报废', '使用中,报废']) {
    const requestsBefore = detailRequests
    route.query.status = selection
    await flush()
    const expected = rows.filter(row => selection.split(',').includes(row.status))
    assert.equal(renderedIds().size, Math.min(100, expected.length))
    assert.ok([...renderedIds()].every(id => expected.some(row => row.apid === id)), 'every displayed row matches the selected statuses')
    assert.equal(detailRequests, requestsBefore, 'status subsets use the filtered snapshot rather than an unfiltered server page')
    assertDistribution()
  }
  process.stdout.write('PASS distribution hides scrapped status while single/multiple Portal selections still filter its rows\n')
  const requestsBeforeDefault = detailRequests
  delete route.query.status
  await flush()
  const defaultRows = rows.filter(row => row.status !== '报废')
  assert.equal(renderedIds().size, Math.min(100, defaultRows.length))
  assert.ok([...renderedIds()].every(id => defaultRows.some(row => row.apid === id)), 'default selection excludes scrapped rows')
  assert.equal(detailRequests, requestsBeforeDefault, 'six default statuses remain a subset despite having six distribution cards')
  assertDistribution()
  process.stdout.write('PASS default status selection excludes scrapped rows while keeping 报废 selectable\n')
} finally {
  dispose()
  httpClient.defaults.adapter = originalAdapter
  for (const [key, descriptor] of descriptors) {
    if (descriptor) Object.defineProperty(globalThis, key, descriptor)
    else Reflect.deleteProperty(globalThis, key)
  }
}
