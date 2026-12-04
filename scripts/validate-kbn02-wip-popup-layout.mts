import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import vm from 'node:vm'
import * as Vue from 'vue'
import { renderToString } from 'vue/server-renderer'
import { compileScript, compileStyle, parse } from '@vue/compiler-sfc'
import postcss from 'postcss'
import ts from 'typescript'

// Source/compiler checks only: no browser, layout engine, synthetic source database or visual claim.
const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const popupPath = 'src/components/dashboard/WorkOrderWipPopups.vue'
const dialogPath = 'src/components/common/UserAccountDialog.vue'
const tablePath = 'src/components/dashboard/DashboardTable.vue'
const popupSource = readFileSync(resolve(root, popupPath), 'utf8')
const dialogSource = readFileSync(resolve(root, dialogPath), 'utf8')
const documentTarget = { activeElement: null, body: '#wip-body', fullscreenElement: null as string | null }
const cache = new Map<string, Vue.Component>()

function component(path: string): Vue.Component {
  const cached = cache.get(path)
  if (cached) return cached
  const { descriptor } = parse(readFileSync(resolve(root, path), 'utf8'))
  const id = path.replace(/\W/g, '-')
  const script = compileScript(descriptor, { id, inlineTemplate: true })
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
      throw new Error(`Unexpected runtime import ${id}`)
    },
  })
  const result = exports.default as Vue.Component
  cache.set(path, result)
  return result
}

function css(source: string) {
  const { descriptor } = parse(source)
  const compiled = descriptor.styles.map(style => {
    const result = compileStyle({ source: style.content, id: 'data-v-wip-layout', scoped: style.scoped })
    assert.equal(result.errors.length, 0)
    return result.code
  }).join('\n')
  return postcss.parse(compiled)
}

function ruleValue(source: string, selector: string, property: string) {
  let value: string | undefined
  css(source).walkRules(rule => {
    const matches = selector.endsWith('[')
      ? rule.selector.replace(/\[data-v-[^\]]+\]/g, '') === selector.slice(0, -1)
      : rule.selector.includes(selector)
    if (!matches) return
    rule.walkDecls(property, declaration => { value = declaration.value })
  })
  return value
}

function assertLayout(popup: string, dialog: string) {
  const { descriptor } = parse(popup)
  assert(descriptor.styles.every(style => style.scoped))
  assert.equal((popup.match(/layout="data-table"/g) ?? []).length, 2, 'both layers use one size contract')
  assert.equal((popup.match(/data-detail-row-snap="managed"/g) ?? []).length, 2)
  assert.equal((popup.match(/tabindex="0"/g) ?? []).length, 2, 'table viewport supports keyboard scrolling')
  const panel = '.personal-dialog-backdrop--data-table .personal-dialog['
  assert.equal(ruleValue(dialog, panel, 'width'), 'calc(100vw - 48px)')
  assert.equal(ruleValue(dialog, panel, 'height'), 'calc(100vh - 48px)')
  assert.equal(ruleValue(dialog, panel, 'max-width'), '2000px')
  assert.equal(ruleValue(dialog, panel, 'max-height'), '1100px')
  const content = '.personal-dialog-backdrop--data-table .personal-dialog-content'
  assert.equal(ruleValue(dialog, content, 'display'), 'flex')
  assert.equal(ruleValue(dialog, content, 'overflow'), 'hidden', 'the parent cannot become a second scroller')
  assert.equal(ruleValue(popup, '.work-order-wip-table[', 'flex'), '1 1 0%')
  assert.equal(ruleValue(popup, '.work-order-wip-table[', 'min-height'), '0')
  assert.equal(ruleValue(popup, '.work-order-wip-table[', 'overflow'), 'auto')
  assert.equal(ruleValue(popup, '.work-order-wip-table[', 'scroll-snap-type'), 'none')
  assert.equal(ruleValue(popup, '.dashboard-table', 'table-layout'), 'fixed')
  assert.equal(ruleValue(popup, ' td', 'white-space'), 'normal')
  assert.equal(ruleValue(popup, ' td', 'word-break'), 'break-all')
  assert.equal(ruleValue(popup, ' td', 'text-overflow'), 'clip')
  assert.equal(ruleValue(popup, ' th', 'position'), 'sticky')
  assert.equal(ruleValue(popup, ' th', 'background'), '#172b43')
}

assertLayout(popupSource, dialogSource)
for (const [name, popup, dialog] of [
  ['missing stable size', popupSource, dialogSource.replace('height: calc(100vh - 48px);', '')],
  ['nested scroll', popupSource, dialogSource.replace('flex-direction: column;\n  overflow: hidden;', 'flex-direction: column;\n  overflow: auto;')],
  ['row snap takeover', popupSource.replaceAll('data-detail-row-snap="managed"', ''), dialogSource],
  ['clipped content', popupSource.replace('white-space: normal !important;', 'white-space: nowrap !important;'), dialogSource],
] as const) {
  assert.throws(() => assertLayout(popup, dialog), undefined, name)
}
console.log('PASS bounded single table scroller, common fixed size, full text and four regression mutations')

const context = { routeId: 'KBN02_CHECK', moCode: 'MO-CHECK', filters: {} }
const operationRows = Array.from({ length: 125 }, (_, index) => ({
  moCode: context.moCode, opcode: `OP-${index}`, opDescription: `完整工序名称${index}${'长'.repeat(80)}`,
  opSeq: index, wipQty: index, passQty: 125 - index,
}))
const reportRows = Array.from({ length: 250 }, (_, index) => ({
  moCode: context.moCode, rcard: `SN-${index}-${'X'.repeat(120)}`, opcode: 'OP-0',
  status: 'NG', sscode: 'LINE-1', resCode: 'RESOURCE-LONG', testTime: '2026-11-02 08:00:00',
}))

async function render(loading: boolean, reports: boolean, fullscreen: boolean, empty = false, error = false) {
  documentTarget.fullscreenElement = fullscreen ? '#wip-fullscreen' : null
  const message = error ? '读取失败，请重试' : ''
  const operations = { kind: 'operations', context, loading, error: message, rows: loading || empty || error ? [] : operationRows }
  const child = reports ? { kind: 'reports', context, operation: operationRows[0], loading, error: message, rows: loading || empty || error ? [] : reportRows } : null
  const popups = {
    operations: Vue.computed(() => operations), reports: Vue.computed(() => child),
    close() {}, closeReports() {}, openReports() {}, openOperations() {}, reopenOperations() {},
  }
  const ssr: { teleports?: Record<string, string> } = {}
  await renderToString(Vue.createSSRApp(component(popupPath), { popups }), ssr)
  return ssr.teleports?.[fullscreen ? '#wip-fullscreen' : '#wip-body'] ?? ''
}

for (const fullscreen of [false, true]) {
  const loading = await render(true, false, fullscreen)
  const childLoading = await render(true, true, fullscreen)
  const empty = await render(false, false, fullscreen, true)
  const error = await render(false, true, fullscreen, false, true)
  const operations = await render(false, false, fullscreen)
  const both = await render(false, true, fullscreen)
  assert(loading.includes('personal-dialog-backdrop--data-table'))
  assert.equal((childLoading.match(/personal-dialog-backdrop--data-table/g) ?? []).length, 2)
  assert(empty.includes('personal-dialog-backdrop--data-table'))
  assert.equal((error.match(/personal-dialog-backdrop--data-table/g) ?? []).length, 2)
  assert(operations.includes('OP-124'), 'first dialog includes the last returned WIP row')
  assert(operations.includes(operationRows[124]!.opDescription), 'the final long operation name is complete')
  assert(both.includes(`SN-249-${'X'.repeat(120)}`), 'second dialog keeps the full final serial number')
  assert.equal((both.match(/personal-dialog-backdrop--data-table/g) ?? []).length, 2)
  assert.equal((both.match(/data-detail-row-snap="managed"/g) ?? []).length, 2)
  assert(both.includes('共 250 条'))
  assert(!both.includes('text-overflow: ellipsis'))
}
console.log('PASS actual dialog/table SSR for loading, 125 operations, 250 full detail rows and fullscreen host')

const personalContext: { teleports?: Record<string, string> } = {}
await renderToString(Vue.createSSRApp(component(dialogPath), { title: '个人信息', titleId: 'personal-check' }), personalContext)
const personal = Object.values(personalContext.teleports ?? {}).join('')
assert(personal.includes('role="dialog"'))
assert(!personal.includes('personal-dialog-backdrop--data-table'), 'default dialog remains content-sized')
console.log('PASS existing personal dialogs do not opt into the WIP table size')
