import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { runInNewContext } from 'node:vm'
import ts from 'typescript'

const layout = readFileSync(new URL('../src/composables/useMotherboardRepairTableLayout.ts', import.meta.url), 'utf8')
const view = readFileSync(new URL('../src/views/dashboard/MotherboardRepairDashboard.vue', import.meta.url), 'utf8')
const css = readFileSync(new URL('../src/styles/dashboard-refresh.css', import.meta.url), 'utf8')

// 执行生产布局函数，用布局像素替身检查计算、刷新与滚动边界，不启动浏览器。
class ElementStub {
  style: Record<string, unknown> = { setProperty(key: string, value: string) { this[key] = value } }
  dataset: Record<string, string> = {}
  clientHeight = 0
  offsetHeight = 0
  scrollHeight = 0
  scrollTop = 0
  computed = { paddingTop: '0', paddingBottom: '12px', marginBottom: '8px' }
  section: ElementStub | null = null
  selectors = new Map<string, ElementStub>()
  closest() { return this.section }
  querySelector(selector: string) { return this.selectors.get(selector) ?? null }
}

function checkLayout(source: string) {
  const section = new ElementStub()
  const title = Object.assign(new ElementStub(), { offsetHeight: 46 })
  section.selectors.set('.section-title', title)
  const wrapper = new ElementStub()
  wrapper.section = section
  const table = new ElementStub()
  wrapper.selectors.set('.tech-table--sticky-head', table)
  const mounted: Array<() => void> = []
  const listeners = new Map<string, () => void>()
  const code = ts.transpileModule(source.replace(/^import .*$/m, ''), {
    compilerOptions: { target: ts.ScriptTarget.ES2018, module: ts.ModuleKind.CommonJS },
  }).outputText
  const context = {
    exports: {} as { useMotherboardRepairTableLayout: (ref: unknown) => { refreshLayout: () => void } },
    HTMLElement: ElementStub,
    getComputedStyle: (el: ElementStub) => el.computed,
    nextTick: (fn: () => void) => fn(),
    requestAnimationFrame: (fn: () => void) => fn(),
    onMounted: (fn: () => void) => mounted.push(fn),
    onUnmounted: () => {},
    ResizeObserver: class { observe() {} disconnect() {} },
    window: { addEventListener: (name: string, fn: () => void) => listeners.set(name, fn), removeEventListener() {} },
  }
  runInNewContext(code, context)
  const api = context.exports.useMotherboardRepairTableLayout({ value: wrapper })
  mounted.forEach(fn => fn())
  for (const available of [576, 540, 504, 270]) {
    section.clientHeight = available + 46 + 8 + 12
    wrapper.scrollHeight = available * 3
    wrapper.scrollTop = 32
    api.refreshLayout()
    const rowHeight = Math.floor(available / 9)
    assert.equal(wrapper.style.height, `${rowHeight * 9}px`, '表头 + 8 行正文')
    assert.equal(wrapper.style['--repair-table-row-height'], `${rowHeight}px`)
    assert.equal(wrapper.style['--dash-font-table'], `${Math.min(24, Math.max(18, Math.floor(rowHeight * 0.4)))}px`)
    assert.equal(table.style['--dash-font-table'], wrapper.style['--dash-font-table'])
    assert.equal(wrapper.style['--detail-table-scroll-padding-top'], `${rowHeight * 2}px`)
    assert.equal(wrapper.dataset.detailRowSnap, 'managed')
    assert.equal(wrapper.style.overflow, 'auto')
    assert.equal(wrapper.scrollTop, 32, '刷新保留有效滚动位置')
  }
  section.clientHeight = 642
  wrapper.clientHeight = 576
  wrapper.scrollHeight = 576
  wrapper.scrollTop = 500
  listeners.get('resize')!()
  assert.equal(wrapper.scrollTop, 0, '数据变少后收回越界滚动位置')
}

function checkView(source: string, style: string) {
  assert.equal((source.match(/:data-fixed-body-rows="MOTHERBOARD_REPAIR_TABLE_BODY_ROWS"/g) ?? []).length, 2)
  assert.match(source, /--repair-table-header-bg:\s*#c77b82;/i)
  assert.match(source, /--repair-table-summary-bg:\s*#0088c7;/i)
  assert.match(style, /thead th\s*\{[^}]*background:\s*var\(--repair-table-header-bg,[^;]+\) !important;/)
  assert.match(style, /tbody tr:first-child td\s*\{[^}]*background:\s*var\(--repair-table-summary-bg,[^;]+\) !important;/)
  assert.match(style, /tbody tr:first-child:hover td\s*\{[^}]*background:\s*var\(--repair-table-summary-bg,[^;]+\) !important;/)
}

checkLayout(layout)
checkView(view, css)
for (const [name, original, mutated, check] of [
  ['15 行旧布局', layout, layout.replace('BODY_ROWS = 8', 'BODY_ROWS = 15'), (s: string) => checkLayout(s)],
  ['恢复过大字号', layout, layout.replace('Math.min(24, Math.max(18, Math.floor(rowHeight * 0.4)))', 'Math.max(18, Math.floor(rowHeight * 0.5))'), (s: string) => checkLayout(s)],
  ['表头失去填充', css, css.replace('background: var(--repair-table-header-bg,', 'background: var(--missing-header-bg,'), (s: string) => checkView(view, s)],
  ['ALL 失去填充', css, css.replace('background: var(--repair-table-summary-bg,', 'background: var(--missing-summary-bg,'), (s: string) => checkView(view, s)],
] as const) {
  assert.notEqual(original, mutated)
  assert.throws(() => check(mutated), undefined, `应识别变异：${name}`)
}
console.log('KBN-16 表格布局：4 档容器高度、字号等比、刷新/滚动边界、MES 填充及 4 项反向变异通过（无浏览器）。')
