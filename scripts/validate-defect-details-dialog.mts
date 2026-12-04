import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import vm from 'node:vm'
import * as Vue from 'vue'
import { renderToString } from 'vue/server-renderer'
import { compileScript, compileStyle, parse } from 'vue/compiler-sfc'
import ts from 'typescript'
import type { DefectDetailRow, DefectRankingType } from '../src/types/defectDetails.ts'
import { paginateDefectDetails, useDefectDetailsPagination, type DefectDetailPage } from '../src/composables/useDefectDetailsPagination.ts'
import { useFeederTablePagination } from '../src/composables/useFeederTablePagination.ts'

// In-memory Vue compilation and SSR only: no browser, network, files written or visual acceptance.
const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const popupPath = 'src/components/dashboard/DefectDetailsDialog.vue'
const dialogPath = 'src/components/common/UserAccountDialog.vue'
const tablePath = 'src/components/dashboard/DashboardTable.vue'
const source = readFileSync(resolve(root, popupPath), 'utf8')
const documentTarget = { activeElement: null, body: '#body', fullscreenElement: null as string | null }
const cache = new Map<string, Vue.Component>()
let renderedPage: DefectDetailPage | undefined

function component(path: string): Vue.Component {
  const cached = cache.get(path)
  if (cached) return cached
  const { descriptor, errors } = parse(readFileSync(resolve(root, path), 'utf8'))
  assert.deepEqual(errors, [])
  const script = compileScript(descriptor, { id: path.replace(/\W/g, '-'), inlineTemplate: true })
  const js = ts.transpileModule(script.content, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText
  const exports: Record<string, unknown> = {}
  vm.runInNewContext(js, {
    exports, document: documentTarget, HTMLElement: class {},
    require: (id: string) => {
      if (id === 'vue') return Vue
      if (id === '@tabler/icons-vue') return { IconX: Vue.defineComponent(() => () => Vue.h('svg')) }
      if (id.endsWith('UserAccountDialog.vue')) return { default: component(dialogPath) }
      if (id.endsWith('DashboardTable.vue')) return { default: component(tablePath) }
      if (id.endsWith('FeederDetailTablePagination.vue')) return { default: component('src/components/dashboard/FeederDetailTablePagination.vue') }
      if (id.endsWith('useDefectDetailsPagination')) return { useDefectDetailsPagination: () => ({
        page: Vue.ref(renderedPage), currentPage: Vue.ref(1), totalPages: Vue.ref(25), pageInput: Vue.ref('1'),
        ready: Vue.ref(true), error: Vue.ref(''), rebuild: () => {},
      }) }
      throw new Error(`Unexpected runtime import ${id}`)
    },
  })
  const result = exports.default as Vue.Component
  cache.set(path, result)
  return result
}

const rows: DefectDetailRow[] = Array.from({ length: 250 }, (_, index) => ({
  rankNo: index % 3 + 1,
  sn: `SN-CHECK-${index}-${'X'.repeat(120)}`,
  moCode: `MO-CHECK-${index}`,
  sscode: 'LINE-CHECK',
  failureDescription: `原因-${index}\n${'完整描述'.repeat(60)}<原文>`,
  status: index === 0 ? '后端自定义状态' : '发现不良',
}))
const original = JSON.stringify(rows)
type Props = { open: boolean; rankingType: DefectRankingType; loading: boolean; error: string; rows: DefectDetailRow[] }
async function render(overrides: Partial<Props> = {}, fullscreen = false, selectedPage?: DefectDetailPage) {
  documentTarget.fullscreenElement = fullscreen ? '#fullscreen' : null
  const props: Props = { open: true, rankingType: 'FIRST_PASS', loading: false, error: '', rows, ...overrides }
  renderedPage = selectedPage ?? { rows: props.rows.slice(0, 10), firstRecord: 1, lastRecord: Math.min(10, props.rows.length) }
  const context: { teleports?: Record<string, string> } = {}
  const html = await renderToString(Vue.createSSRApp({ render: () => Vue.h(component(popupPath), props) }), context)
  return { html: html + Object.values(context.teleports ?? {}).join(''), teleports: context.teleports ?? {} }
}

for (const rankingType of ['FIRST_PASS', 'FINAL_PASS'] as const) {
  const { html, teleports } = await render({ rankingType }, rankingType === 'FINAL_PASS')
  assert.ok(html.includes(rankingType === 'FIRST_PASS' ? '一次不良TOP3明细' : '最终不良TOP3明细'))
  const headers = [...html.matchAll(/<th\b[^>]*>(.*?)<\/th>/gs)].map(match => match[1]!.trim())
  assert.deepEqual(headers, ['TOP排名', 'SN', 'MOCODE工单号', 'SSCODE线体', '不良原因', '状态'])
  assert.equal((html.match(/<td\b/g) ?? []).length, 10 * 6, 'only current complete-row page is rendered')
  assert.ok(html.includes(rows[0]!.sn!), 'long SN is preserved')
  assert.ok(html.includes(rows[0]!.failureDescription!.replace('<原文>', '&lt;原文&gt;')), 'full multiline reason is escaped, not truncated')
  assert.ok(html.includes('后端自定义状态'), 'status is not inferred or remapped')
  assert.ok(html.includes('共 250 条'))
  assert.ok(teleports[rankingType === 'FINAL_PASS' ? '#fullscreen' : '#body'], 'reuse shared fullscreen host')
  assert.ok(!html.includes('>重试</button>'))
}
assert.equal(JSON.stringify(rows), original, 'presentation does not mutate or reorder backend rows')
const closed = await render({ open: false })
assert.deepEqual(closed.teleports, {})
assert.ok(!closed.html.includes('<table'))
const empty = (await render({ rows: [] })).html
assert.ok(empty.includes('暂无不良明细') && empty.includes('共 0 条'))
assert.ok(!empty.includes('加载失败') && !empty.includes('dashboard-skeleton--table'))
const failure = (await render({ error: '服务暂不可用' })).html
assert.ok(failure.includes('role="alert"') && failure.includes('服务暂不可用') && failure.includes('>重试</button>'))
assert.ok(!failure.includes(rows[0]!.sn!) && !failure.includes('共 250 条'), 'failed request must not display stale rows/count')
const loading = (await render({ loading: true, error: '旧错误' })).html
assert.ok(loading.includes('aria-busy="true"') && loading.includes('正在加载全部明细'))
assert.ok(!loading.includes(rows[0]!.sn!) && !loading.includes('>重试</button>') && !loading.includes('旧错误'))
assert.match(loading, /<button\b(?![^>]*disabled)[^>]*aria-label="关闭一次不良TOP3明细弹窗"/, 'loading remains closable')

const { descriptor } = parse(source)
assert.ok(descriptor.styles.length > 0 && descriptor.styles.every(style => style.scoped))
for (const style of descriptor.styles) {
  assert.deepEqual(compileStyle({ source: style.content, id: 'data-v-defect-details', scoped: true }).errors, [])
  assert.match(style.content, /white-space:\s*pre-wrap\s*!important/)
  assert.match(style.content, /word-break:\s*break-all/)
  assert.match(style.content, /text-overflow:\s*clip/)
}
assert.match(source, /@close="emit\('close'\)"/)
assert.match(source, /@click="retry"/)
assert.match(source, /layout="data-table"/)
assert.match(source, /data-detail-row-snap="managed"/)
assert.match(source, /tabindex="0"/)
assert.doesNotMatch(descriptor.styles.map(style => style.content).join(''), /overflow:\s*(?:auto|scroll|hidden)/)

// A deterministic measurement oracle exercises the data algorithm; it is not a browser layout claim.
const measure = (row: DefectDetailRow) => 20 + Math.max(...['sn', 'moCode', 'sscode', 'failureDescription', 'status']
  .map(key => String(row[key as keyof DefectDetailRow]).split('\n').reduce((total, line) => total + Math.max(1, Math.ceil(Array.from(line).length / 20)), 0))) * 20
const short = Array.from({ length: 25 }, (_, index) => ({ ...rows[index]!, sn: 'DUPLICATE-SN', failureDescription: '普通原因' }))
const normalPages = paginateDefectDetails(short, 200, measure)
assert.deepEqual(normalPages.flatMap(page => page.rows), short, 'all original records including duplicate SNs are accessible')
assert.ok(normalPages.every(page => !page.continuation && page.rows.reduce((n, row) => n + measure(row), 0) <= 200))
const huge = { ...short[0]!, sn: 'LONG-SN-' + '😀'.repeat(500), failureDescription: '超长\n原因'.repeat(1000) }
const continued = paginateDefectDetails([short[0]!, huge, short[1]!], 200, measure)
const parts = continued.filter(page => page.continuation)
assert.ok(parts.length > 1)
assert.ok(parts.every(page => page.firstRecord === 2 && page.lastRecord === 2 && measure(page.rows[0]!) <= 200))
for (const field of parts[0]!.continuation!.fields) {
  assert.equal(parts.map(page => page.rows[0]![field]).join(''), huge[field], `${field} is reconstructable without omission or rewriting`)
}
assert.ok(parts.every(page => page.rows[0]!.moCode === huge.moCode && page.rows[0]!.sscode === huge.sscode && page.rows[0]!.rankNo === huge.rankNo))
assert.equal(continued[0]!.continuation, undefined, 'ordinary records must not become continuation pages')
assert.equal(continued.at(-1)!.continuation, undefined)
assert.throws(() => paginateDefectDetails([huge], 1, measure), /可用空间不足/, 'a viewport that cannot fit even one character cannot silently clip')
const lastHtml = (await render({ rows: short }, false, normalPages.at(-1))).html
assert.ok(lastHtml.includes(short.at(-1)!.moCode!) && lastHtml.includes('共 25 条'))
const continuationHtml = (await render({ rows: [short[0]!, huge, short[1]!] }, false, parts[1])).html
assert.ok(continuationHtml.includes('同一记录第 2/') && continuationHtml.includes('共 3 条'), 'continuation does not inflate the original record count')
const nullRow = { ...huge, failureDescription: null, status: null }
const nullPages = paginateDefectDetails([nullRow], 200, measure)
assert.ok(nullPages.every(page => page.rows[0]!.failureDescription === null && page.rows[0]!.status === null))
const nullableHtml = (await render({ rows: [nullRow] }, false, nullPages[0])).html
const nullableCells = [...nullableHtml.matchAll(/<td\b[^>]*>(.*?)<\/td>/gs)]
  .map(match => match[1]!.replace(/<!--.*?-->/gs, '').trim())
assert.equal(nullableCells[4], '—', 'SQL null reason uses the existing placeholder')
assert.equal(nullableCells[5], '—', 'unknown status is not assigned an invented name')

const pageScope = Vue.effectScope()
const list = Vue.ref(short)
const group = Vue.ref<DefectRankingType>('FIRST_PASS')
const open = Vue.ref(true)
const pager = pageScope.run(() => useFeederTablePagination(Vue.ref(normalPages), Vue.ref(1), { autoAdvance: false }))!
pager.handleLastPage()
assert.deepEqual(pager.paginatedItems.value[0], normalPages.at(-1))
pager.handleNextPage()
assert.equal(pager.currentPage.value, normalPages.length, 'last-page navigation clamps')
pager.pageInput.value = '9999'
pager.commitPageInput()
assert.equal(pager.currentPage.value, normalPages.length)
const local = pageScope.run(() => useDefectDetailsPagination(() => list.value, () => [open.value, group.value], Vue.ref(null)))!
local.currentPage.value = 9
group.value = 'FINAL_PASS'
assert.equal(local.currentPage.value, 1, 'changing group resets page synchronously')
local.currentPage.value = 9
list.value = []
assert.equal(local.currentPage.value, 1, 'changing complete data resets page synchronously')
local.currentPage.value = 9
open.value = false
assert.equal(local.currentPage.value, 1, 'closing resets the page')
pageScope.stop()
console.log('PASS: six columns, complete-row pagination, all records/duplicates, overheight-only continuation with exact Unicode restoration, last page/reset, old states/fullscreen host and no scroll styles; no visual acceptance')
