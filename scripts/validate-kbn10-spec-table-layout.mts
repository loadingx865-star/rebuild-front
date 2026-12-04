import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { runInNewContext } from 'node:vm'
import ts from 'typescript'
import postcss from 'postcss'

const read = (path: string) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8')
const source = read('src/composables/useUsageTableRowSnap.ts')
const suction = read('src/views/dashboard/PasteHeadUsageDashboard.vue')
const paste = read('src/views/dashboard/SmtPasteHeadUsageDashboard.vue')

class ElementStub {
  style: Record<string, string | ((key: string, value: string) => void)> = {
    setProperty(key: string, value: string) { this[key] = value },
  }
  clientHeight = 0
  clientWidth = 400
  offsetWidth = 400
  offsetHeight = 0
  offsetTop = 0
  scrollTop = 0
  children: ElementStub[] = []
  parentElement: ElementStub | null = null
  selectors = new Map<string, ElementStub | ElementStub[]>()
  shell: ElementStub | null = null
  closest() { return this.shell }
  querySelector(key: string) { return this.selectors.get(key) as ElementStub ?? null }
  querySelectorAll(key: string) { return this.selectors.get(key) as ElementStub[] ?? [] }
  // Deliberately use scaled visual dimensions. Allocation must use clientHeight.
  getBoundingClientRect() { return { height: this.offsetHeight * 0.5 } }
}

function optionsFrom(view: string): string {
  const script = view.match(/<script setup lang="ts">([\s\S]*?)<\/script>/)![1]!
  const ast = ts.createSourceFile('view.ts', script, ts.ScriptTarget.Latest, true)
  let result = ''
  const visit = (node: ts.Node) => {
    if (ts.isCallExpression(node) && node.expression.getText(ast) === 'useUsageTableRowSnap'
      && node.arguments[0]?.getText(ast) === 'specTableWrapper') result = node.arguments[1]!.getText(ast)
    ts.forEachChild(node, visit)
  }
  visit(ast)
  assert.ok(result)
  return result
}
const suctionOptions = runInNewContext(`(${optionsFrom(suction)})`)
const pasteOptions = runInNewContext(`(${optionsFrom(paste)})`)

function run(text: string, height: number, initialHeader: number, count = 4, fixedHeader = true) {
  const header = Object.assign(new ElementStub(), { offsetHeight: initialHeader })
  const section = Object.assign(new ElementStub(), { clientHeight: height, offsetHeight: height })
  const shell = Object.assign(new ElementStub(), { clientHeight: height, offsetHeight: height, parentElement: section })
  shell.selectors.set('.usage-table-header', header)
  const body = Object.assign(new ElementStub(), { shell, scrollTop: 7 })
  const rows = Array.from({ length: count }, (_, i) => Object.assign(new ElementStub(), {
    offsetHeight: 52, offsetTop: i * 52, children: Array.from({ length: 4 }, () => new ElementStub()),
  }))
  body.selectors.set('.usage-table tbody tr', rows)
  const result: Record<string, () => void> = {}
  const options = fixedHeader ? suctionOptions : { ...suctionOptions, fixedHeaderRowCount: undefined }
  const program = text.replace(/^import[^\n]*\n/gm, '').replace(/export /g, '')
    + '\nresult.refresh = useUsageTableRowSnap({ value: body }, options).refreshLayout;'
  runInNewContext(ts.transpileModule(program, {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.None },
  }).outputText, {
    HTMLElement: ElementStub, body, options, result,
    onMounted: () => {}, onUnmounted: () => {},
    getComputedStyle: () => ({ paddingTop: '0', paddingBottom: '0', marginBottom: '0' }),
  })
  result.refresh!()
  return { header, shell, body, rows, refresh: result.refresh!, height }
}

function check(text: string) {
  assert.equal(suctionOptions.fixedHeaderRowCount, 1)
  assert.equal(pasteOptions.fixedHeaderRowCount, undefined, '贴片头fill布局保持原计算')
  let scenarios = 0
  for (const height of [300, 417, 512, 700]) {
    for (const initialHeader of [0, 30, 52, 180]) {
      const state = run(text, height, initialHeader)
      const row = Math.floor(height / 5)
      const verify = () => {
        assert.equal(state.header.style.height, `${row}px`, '独立表头必须写入布局像素高度')
        assert.equal(state.header.style.flex, `0 0 ${row}px`)
        assert.equal(state.header.style.minHeight, `${row}px`)
        assert.equal(state.header.style.maxHeight, `${row}px`)
        assert.equal(state.body.style.height, `${row * 4}px`)
        assert.equal(state.shell.style['--usage-table-adaptive-row-h'], `${row}px`)
        assert.ok(row * 5 <= height)
        assert.ok(height - row * 5 < 5, '余量只能是底部取整误差，不能留下整行空白')
        assert.equal(state.body.scrollTop, 7)
        for (const tr of state.rows) {
          assert.equal(tr.style.height, `${row}px`)
          for (const cell of tr.children) assert.equal(cell.style.height, `${row}px`)
        }
      }
      verify()
      state.header.offsetHeight = row
      for (let n = 0; n < 4; n++) { state.refresh(); verify() }
      scenarios++
    }
  }
  const empty = run(text, 500, 30, 0)
  assert.equal(empty.header.style.height, '100px', '空态初始化也分配完整表头')
  const legacy = run(text, 500, 52, 4, false)
  assert.equal(legacy.header.style.height, undefined, '未启用的调用方不被改写表头')
  assert.equal(legacy.body.style.height, '448px')
  return scenarios + 2
}

const count = check(source)
const unsafe = source.replace('shell.clientHeight / (visibleCount + headerRows)', 'available / visibleCount')
assert.notEqual(unsafe, source)
assert.throws(() => check(unsafe), assert.AssertionError, '恢复依赖旧表头测高的公式必须失败')
const noHeaderSize = source.replace('fixedHeader.style.height = headerHeight', '')
assert.notEqual(noHeaderSize, source)
assert.throws(() => check(noHeaderSize), assert.AssertionError)

function checkCss(view: string) {
  const css = postcss.parse(view.match(/<style scoped>([\s\S]*?)<\/style>/)![1]!)
  const properties = (selector: string) => {
    const values: Record<string, string> = {}
    css.walkRules(selector, rule => { rule.walkDecls(decl => { values[decl.prop] = decl.value }) })
    return values
  }
  const header = properties('.spec-table-shell .usage-table-header')
  assert.equal(header.flex, '0 0 auto')
  assert.equal(header.height, 'var(--usage-table-adaptive-row-h, 52px)')
  assert.equal(header.background, 'rgb(6, 30, 57)', '表头背景不透明')
  assert.equal(properties('.nozzle-spec-table').height, 'auto', '避免原生表格百分比高度循环')
}
checkCss(suction)
const percentHeader = suction.replace('height: var(--usage-table-adaptive-row-h, 52px);', 'height: 20%;')
assert.notEqual(percentHeader, suction)
assert.throws(() => checkCss(percentHeader), assert.AssertionError)
const percentTable = suction.replace(/(\.nozzle-spec-table \{[^}]*?)height: auto;/, '$1height: 100%;')
assert.notEqual(percentTable, suction)
assert.throws(() => checkCss(percentTable), assert.AssertionError)
process.stdout.write(`KBN-10 specification header layout passed (${count} scenarios, 4 mutations)\n`)
