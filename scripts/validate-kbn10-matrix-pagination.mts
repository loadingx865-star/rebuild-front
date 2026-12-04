import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { runInNewContext } from 'node:vm'
import ts from 'typescript'
import { baseParse, compile } from '@vue/compiler-dom'
import * as Vue from 'vue'
import type { RootNode, TemplateChildNode, ElementNode } from '@vue/compiler-dom'
import postcss from 'postcss'
import { compactOnlineLineSlots, computeMatrixPageOffsets } from '../src/api/kbn10UsageMapping.ts'

// Compile the production matrix template into Vue's custom renderer. No browser,
// layout engine or device is involved. A held leave callback models a stalled
// transition, without claiming this is the mechanism on the user's APK.
class HostNode {
  type: string
  text = ''
  props: Record<string, unknown> = {}
  children: HostNode[] = []
  parent: HostNode | null = null
  constructor(type: string) { this.type = type }
}
const renderer = Vue.createRenderer<HostNode, HostNode>({
  createElement: tag => new HostNode(tag),
  createText: text => Object.assign(new HostNode('#text'), { text }),
  createComment: text => Object.assign(new HostNode('#comment'), { text }),
  setText: (node, text) => { node.text = text },
  setElementText: (node, text) => { node.text = text; node.children = [] },
  patchProp: (node, key, _old, value) => { node.props[key] = value },
  insert(node, parent, anchor = null) {
    if (node.parent) node.parent.children.splice(node.parent.children.indexOf(node), 1)
    node.parent = parent
    const index = anchor ? parent.children.indexOf(anchor) : -1
    parent.children.splice(index < 0 ? parent.children.length : index, 0, node)
  },
  remove(node) {
    if (node.parent) node.parent.children.splice(node.parent.children.indexOf(node), 1)
    node.parent = null
  },
  parentNode: node => node.parent,
  nextSibling: node => node.parent?.children[node.parent.children.indexOf(node) + 1] ?? null,
})
const heldTransition = Vue.defineComponent({
  props: ['mode', 'name'],
  setup(props, { slots }) {
    return () => Vue.h(Vue.BaseTransition, { mode: props.mode, onLeave: (_el: unknown, _done: () => void) => {} }, slots)
  },
})

function matrixNode(node: RootNode | TemplateChildNode): ElementNode | undefined {
  if (node.type === 1 && node.props.some(p => p.type === 6
    && p.name === 'class' && p.value?.content === 'panel-section__body nozzle-slot-board')) return node
  if ('children' in node && Array.isArray(node.children)) {
    for (const child of node.children) {
      const found = matrixNode(child)
      if (found) return found
    }
  }
}
function named(source: string, names: string[]): string {
  const script = source.match(/<script setup lang="ts">([\s\S]*?)<\/script>/)?.[1]
  assert.ok(script)
  const ast = ts.createSourceFile('subject.ts', script, ts.ScriptTarget.Latest, true)
  return names.map(name => {
    const node = ast.statements.find(n => ts.isVariableStatement(n)
      && n.declarationList.declarations.some(d => d.name.getText(ast) === name))
    assert.ok(node, name)
    return node.getText(ast)
  }).join('\n')
}
function find(root: HostNode, className: string): HostNode[] {
  return [root, ...root.children.flatMap(child => find(child, className))]
    .filter(node => String(node.props.class ?? '').split(' ').includes(className))
}
function lines(count: number) {
  return Array.from({ length: count }, (_, index) => ({
    line: `LINE-${index + 1}`,
    slots: { 2: 'warning', 5: 'normal', 34: 'overdue' },
    slotLabels: { 2: 'PH02', 5: 'PH05', 34: 'PH34' },
  }))
}
async function check(source: string, paste: boolean) {
  const template = source.match(/<template>([\s\S]*?)<\/template>\s*<style/)?.[1]
  assert.ok(template)
  const node = matrixNode(baseParse(template))
  assert.ok(node)
  const { code } = compile(node.loc.source, { mode: 'function', prefixIdentifiers: true })
  const render = new Function('Vue', code)({ ...Vue, Transition: heldTransition })
  let detailTurns = 0
  const output: Record<string, unknown> = {}
  const onlineNozzleLines = Vue.ref(lines(18))
  const program = named(source, [
    'MAX_NOZZLE_SLOTS', 'MAX_VISIBLE_LINES', 'matrixPage', 'matrixBorderHost', 'matrixBordersReady', 'matrixPageOffsets',
    'matrixPageCount', 'matrixWindowStart', 'visibleNozzleLines', 'advanceBoardCarousel',
    'resetMatrixPage', 'slotClass', ...(paste ? ['compactedLineSlots'] : ['matrixPositions', 'formatPosition']),
  ]) + '\nObject.assign(output, { MAX_VISIBLE_LINES, onlineNozzleLines, matrixWindowStart, visibleNozzleLines, slotClass, matrixBorderHost, matrixBordersReady, matrixPending: false, '
    + (paste ? 'compactedLineSlots' : 'matrixPositions, formatPosition')
    + ', advanceBoardCarousel, resetMatrixPage });'
  runInNewContext(ts.transpileModule(program, {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.None },
  }).outputText, {
    ...Vue, computeMatrixPageOffsets, compactOnlineLineSlots, onlineNozzleLines, output,
    statusCarouselItems: Vue.ref([{}, {}, {}]), statusCarouselIndex: Vue.ref(0),
    advanceUsageTablePage: () => { detailTurns++ },
  })
  const state = Vue.proxyRefs(output)
  const root = new HostNode('root')
  const app = renderer.createApp({ setup: () => state, render })
  // Screen-space drawing is covered by the browser regression, independently of pagination.
  app.component('ScreenPixelTableLines', { render: () => null })
  app.mount(root)
  const originalGrid = find(root, 'nozzle-lines')[0]
  const verify = (start: number, count: number, stable = true) => {
    const grids = find(root, 'nozzle-lines')
    assert.equal(grids.length, 1, '每页只有一个完整矩阵')
    const grid = grids[0]!
    const captions = find(grid, 'nozzle-line__label').map(n => n.text)
    assert.deepEqual(captions, Array.from({ length: 8 }, (_, i) => i < count ? `LINE-${start + i + 1}` : ''),
      '下一页数据应立即显示，不等待离场回调')
    if (stable) assert.equal(grid, originalGrid, '翻页保留矩阵容器')
    assert.equal(find(grid, 'nozzle-line').length, 8)
    assert.equal(find(grid, 'nozzle-slot').length, 8 * 34, '每页保留8列34格及基础样式类')
    const cells = find(find(grid, 'nozzle-line')[0]!, 'nozzle-slot')
    const filled = cells.filter(n => n.text).map(n => [n.text, n.props.class])
    assert.deepEqual(filled, (paste ? [
      ['PH34', 'nozzle-slot is-overdue'], ['PH05', 'nozzle-slot is-normal'], ['PH02', 'nozzle-slot is-warning'],
    ] : [
      ['34', 'nozzle-slot is-overdue'], ['05', 'nozzle-slot is-normal'], ['02', 'nozzle-slot is-warning'],
    ]))
  }
  try {
    verify(0, 8)
    for (let round = 0; round < 3; round++) {
      for (const start of [8, 10, 0]) {
        (output.advanceBoardCarousel as () => void)()
        await Vue.nextTick()
        verify(start, 8)
      }
    }
    assert.equal(detailTurns, 9, '共享轮播仍推进明细表')
    ;(output.advanceBoardCarousel as () => void)()
    await Vue.nextTick()
    onlineNozzleLines.value = lines(3)
    ;(output.resetMatrixPage as () => void)()
    await Vue.nextTick()
    verify(0, 3)
    assert.equal(find(root, 'is-placeholder').length, 5, '少于一页时补空白列')
    onlineNozzleLines.value = []
    ;(output.resetMatrixPage as () => void)()
    await Vue.nextTick()
    assert.equal(find(root, 'nozzle-lines').length, 0)
    assert.equal(find(root, 'matrix-empty').length, 1)
    onlineNozzleLines.value = lines(9)
    await Vue.nextTick()
    verify(0, 8, false)
    ;(output.advanceBoardCarousel as () => void)()
    await Vue.nextTick()
    verify(1, 8, false)
  } finally { app.unmount() }

  const css = postcss.parse(source.match(/<style scoped>([\s\S]*?)<\/style>/)![1]!)
  const properties = new Map<string, string>()
  css.walkRules('.nozzle-lines', rule => { rule.walkDecls(d => { properties.set(d.prop, d.value) }) })
  for (const [prop, value] of [['display', 'grid'], ['width', '100%'], ['height', '100%'], ['min-height', '0']]) {
    assert.equal(properties.get(prop!), value)
  }
  assert.equal(properties.get('grid-template-columns'), 'repeat(var(--line-count), minmax(0, 1fr))')
}

let mutations = 0
for (const [filename, paste] of [['PasteHeadUsageDashboard.vue', false], ['SmtPasteHeadUsageDashboard.vue', true]] as const) {
  const source = readFileSync(new URL(`../src/views/dashboard/${filename}`, import.meta.url), 'utf8')
  await check(source, paste)
  const unsafe = source.replace(/(            <div\s+v-if="visibleNozzleLines.length > 0")/,
    '            <Transition name="matrix-slide" mode="out-in">\n$1\n              :key="matrixWindowStart"')
    // 空态条件后面可能还跟着「加载中」闸门（如 `&& !matrixPending`），这里只锚定前半段。
    .replace(/(            <p\s+v-if="onlineNozzleLines\.length === 0[^"]*")/, '            </Transition>\n$1')
  assert.notEqual(unsafe, source)
  await assert.rejects(() => check(unsafe, paste), /下一页数据应立即显示/)
  mutations++
}
process.stdout.write(`KBN-10 matrix pagination passed (2 entries, repeated/tail/wrap/refresh/empty/recovery, ${mutations} mutations)\n`)
