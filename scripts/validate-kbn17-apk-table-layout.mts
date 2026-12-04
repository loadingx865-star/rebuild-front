import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { runInNewContext } from 'node:vm'
import ts from 'typescript'

const source = readFileSync(new URL('../src/views/dashboard/SMTRepairWorkOrderDashboard.vue', import.meta.url), 'utf8')

// 执行生产函数；仅提供尺寸/DOM API 替身，不启动浏览器，也不把模拟当成视觉验收。
class ElementStub {
  style: Record<string, unknown> = { setProperty(key: string, value: string) { this[key] = value } }
  children: ElementStub[] = []
  selectors = new Map<string, ElementStub[]>()
  clientWidth = 0
  clientHeight = 0
  offsetHeight = 0
  offsetWidth = 0
  offsetTop = 0
  scrollWidth = 0
  scrollHeight = 0
  scrollTop = 0
  cellIndex = 0
  section: ElementStub | null = null
  get firstChild() { return this.children[0] ?? null }
  appendChild(child: ElementStub) { this.children.push(child); return child }
  removeChild(child: ElementStub) { this.children.splice(this.children.indexOf(child), 1); return child }
  prepend(child: ElementStub) { this.children.unshift(child); this.selectors.set('colgroup', [child]) }
  querySelector(selector: string) { return this.selectors.get(selector)?.[0] ?? null }
  querySelectorAll(selector: string) { return this.selectors.get(selector) ?? [] }
  closest() { return this.section }
}
class TableStub extends ElementStub {}
class CellStub extends ElementStub {}

const functions = [
  'measureOccupiedHeight', 'applyColgroupWidths', 'expandWidthsToFill', 'measureNowrapColumnWidths',
  'applySmtMoColumnWidths', 'applyDetailColumnWidths', 'measureSmtMoRowStride',
  'horizontalScrollbarSize', 'applySmtMoTableLayout',
]
function program(text: string) {
  const script = text.match(/<script setup lang="ts">([\s\S]*?)<\/script>/)?.[1]
  assert.ok(script)
  const ast = ts.createSourceFile('subject.ts', script, ts.ScriptTarget.Latest, true)
  return functions.map(name => {
    const node = ast.statements.find(n => ts.isFunctionDeclaration(n) && n.name?.text === name)
    assert.ok(node, name)
    return node.getText(ast)
  }).join('\n')
}
function table(widths: number[], header: boolean, withCols = true) {
  const result = new TableStub()
  const cells = widths.map((width, i) => Object.assign(new CellStub(), { scrollWidth: width, cellIndex: i }))
  result.selectors.set('th, td', cells)
  result.selectors.set('thead th', header ? cells : [])
  if (withCols) {
    const cols = new ElementStub()
    cols.children.push(new ElementStub(), new ElementStub(), new ElementStub())
    result.selectors.set('colgroup', [cols])
    result.selectors.set('col', cols.children)
  }
  return result
}
function check(text: string, modern: boolean, available: number, overflowing = false) {
  class ColgroupStub extends ElementStub {}
  if (modern) Object.defineProperty(ColgroupStub.prototype, 'replaceChildren', {
    value: function (...children: ElementStub[]) { this.children = children },
  })
  const header = table([60, 80, 60, 60, 75, 60, 60, 80], true)
  const bodyTable = table([180, overflowing ? 1100 : 300, 30, 30, 30, 30, 30, 30], false)
  for (const t of [header, bodyTable]) {
    const group = Object.assign(new ColgroupStub(), { children: t.querySelector('colgroup')!.children })
    t.selectors.set('colgroup', [group])
    t.selectors.set('col', group.children)
  }
  header.offsetHeight = 88
  const section = Object.assign(new ElementStub(), { clientHeight: 650 })
  section.selectors.set('.section-title', [Object.assign(new ElementStub(), { offsetHeight: 29 })])
  const shell = Object.assign(new ElementStub(), { clientWidth: available, clientHeight: 621, section })
  const scroller = Object.assign(new ElementStub(), { clientWidth: available })
  shell.selectors.set('.smt-mo-table-head', [header])
  shell.selectors.set('.smt-mo-table-hscroll', [scroller])
  const body = new ElementStub()
  body.selectors.set('.smt-mo-table-body', [bodyTable])
  body.selectors.set('tbody tr', [new ElementStub(), Object.assign(new ElementStub(), { offsetTop: 44 })])
  const detail = table([220, 180, 60, 180], true, false)
  const detailWrap = Object.assign(new ElementStub(), { clientWidth: 1200 })
  detailWrap.selectors.set('table', [detail])
  const viewport = { value: {} as Record<string, string> }
  const completed: string[] = []
  const code = ts.transpileModule(program(text) + '\napplySmtMoTableLayout();', {
    compilerOptions: { target: ts.ScriptTarget.ES2018, module: ts.ModuleKind.None },
  }).outputText
  const context = {
    HTMLElement: ElementStub, HTMLTableElement: TableStub, HTMLTableCellElement: CellStub,
    document: { createElement: (tag: string) => tag === 'colgroup' ? new ColgroupStub() : new ElementStub() },
    getComputedStyle: () => ({ marginTop: '0', marginBottom: '0', paddingTop: '0', paddingBottom: '0' }),
    smtMoTableShellRef: { value: shell }, smtMoBodyScrollRef: { value: body },
    detailTableWrapRef: { value: detailWrap }, smtMoBodyViewportStyle: viewport,
    TABLE_COL_PAD_PX: 10, SMT_MO_COL_MIN_PX: 52, DETAIL_COL_MIN_PX: 64,
    SMT_MO_MIN_ROW_HEIGHT_PX: 22, SMT_MO_VISIBLE_BODY_ROWS: 12,
    detailTableSnap: { refreshLayout: () => completed.push('detail') },
    fitDetailTableToCompleteRows: () => completed.push('fit'), snapSmtMoBodyScroll: () => completed.push('snap'),
  }
  const verify = () => {
    const widths = (t: TableStub) => t.querySelector('colgroup')!.children.map(c => Number.parseFloat(String(c.style.width)))
    const actual = widths(header)
    assert.equal(actual.length, 8)
    assert.deepEqual(widths(bodyTable), actual, '表头/ALL与正文逐列同宽')
    const total = actual.reduce((a, b) => a + b, 0)
    assert.ok(total >= available, '宽度铺满；内容过长则允许横向滚动')
    assert.ok(actual[0]! >= 190 && actual[1]! >= (overflowing ? 1110 : 310), '机型与长工单完整宽度')
    for (const t of [header, bodyTable]) {
      assert.equal(t.style.tableLayout, 'fixed')
      assert.equal(t.style.width, `${total}px`)
      assert.equal(t.style.minWidth, `${total}px`)
    }
    assert.equal(shell.style['--smt-mo-table-min-width'], `${total}px`)
    assert.equal(shell.style['--smt-mo-row-height'], '44px')
    assert.equal(shell.style['--smt-mo-font-size'], '26px')
    assert.equal(viewport.value.height, '528px', '列宽更新后继续计算12行高度')
    assert.equal(widths(detail).length, 4, '右侧表无colgroup也能创建并完成布局')
    assert.equal(detail.style.width, '1200px')
    assert.deepEqual(completed.splice(0), ['detail', 'fit', 'snap'])
  }
  runInNewContext(code, context)
  verify()
  runInNewContext(code, context)
  verify() // 重复刷新必须替换旧列，不能累积。
}
for (const modern of [false, true]) {
  for (const width of [1280, 960, 683, 640]) check(source, modern, width)
  check(source, modern, 1280, true)
}
const unsafe = source.replace(
  /while \(colgroup.firstChild\)[\s\S]*?colgroup.appendChild\(col\)\n  }/,
  'colgroup.replaceChildren(...widths.map(width => { const col = document.createElement("col"); col.style.width = `${width}px`; return col }))',
)
assert.notEqual(unsafe, source)
check(unsafe, true, 1280)
assert.throws(() => check(unsafe, false, 1280), /replaceChildren/, '恢复旧调用应在缺少API时失败')
process.stdout.write('KBN-17 APK table layout passed (10 scenarios, repeated refresh, 1 mutation)\n')
