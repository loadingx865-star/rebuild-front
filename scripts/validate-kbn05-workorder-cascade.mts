/**
 * 生产工序WIP看板（HMI）· 明细表「工单」列级联筛左上角工站WIP 图（不启动浏览器）。
 *
 * 用户口径（2026-10-23，三句话叠起来才完整）：
 *   ①「点击明细表格工单列可级联筛选对应数据的左上角工站WIP柱状图」
 *   ②「即使工单列有很多相同的工单，左上角图也只筛选用户选择的那列数据，不要用同工单去累加」
 *   ③「不对 还是要按工单号聚合 但是工单号不需要选中样式」
 *   最终语义 = **按工单号聚合**（同号多行一起累加）+ **工单号不做任何选中样式**。
 *   ②被③推翻，但留下了关键约束：重复的工单号不能在视觉上“选成一片”。
 *
 * 落地口径：
 *   - 只改**左上角**「工站WIP」图；下方明细表不动（右侧点线体筛明细表是另一套，互不干扰）。
 *   - 点工单 → 用**与明细表同源**的行按工单号纵向求和；工序列顺序与数量不变（滚动条长度不跳）；
 *     标题里的工单号跟着换，命中的行同属一条线体时线体号也换。
 *   - 再点同一工单取消；数据刷新/换线后该工单不在表里时静默回退线体视图（不留空图）。
 *   - 工单号/明细行**没有选中态**：只有手型、hover 下划线、键盘聚焦描边；
 *     当前筛的是哪个工单由标题栏「工单：xxx」标签（+ 复位按钮）表达。
 *
 * 钉住的 12 类不变量：
 *   C1 `buildStationWipForWorkOrder` 聚合正确（同号跨线体求和、大小写/空格不敏感、null 跳过、
 *      列序不变、无匹配返回 null）；`resolveWorkOrderLine` 只在「全部命中行同线」时给线体号。
 *   C2 `buildWorkOrderStationTitle` 只换工单号（短号/通用/兜底三条路径），必要时换线体号。
 *   C3 模板结构：工单列是按钮且绑了点击、**没有选中态 class**、行**没有**选中态绑定、
 *      标题绑 `stationChartView.title`、`#actions` 里有「显示全部工站」复位按钮。
 *   C4 样式：可点提示在（手型/hover 下划线/focus-visible/disabled），
 *      选中态样式**必须完全不存在**（`.is-active`、`tr.is-workorder-selected` 都要没有）。
 *   C5 真组件逻辑（真 Vue 响应式）：同号多行累加、再点取消、切另一个工单、工序列为空回退、
 *      工单消失回退；C5b 单线工单标题连线条一起换。
 *   C6 图表 option 跟着视图走：类目 = 工序列显示名，数值 = 聚合值，Y 轴按新数据自适应。
 *   C7 联动清理：换快照作用域清空、工单从表里消失时回退、换数据整块重建（滚动回最左）。
 *   D1 Mock 数据自洽：工单号唯一、条数 = 右侧「工单数量」、每条工单有工序值、聚合等于该行本身。
 *   E1 接入共用外套 `HorizontalScrollingChart`（左侧固定 Y 轴 + 右侧滚动视口 + 固定图例）。
 *   E2 两张画布同刻度（线体视图/工单视图/大数/全 null 四种情况）。
 *   E3 option 描述全部工站、无 dataZoom 范围滑块。
 *   E4 跑**真实外套**的计算属性做 SSR：两图 grid 上下沿相等、刻度 y 像素逐个相等、
 *      横向平移不改刻度、轴栏放得下 5 位数标签、柱图画布不画轴标签。
 *
 * 运行：`npm run test:kbn05-workorder-cascade`
 */
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import vm from 'node:vm'
import ts from 'typescript'
import * as echarts from 'echarts'
import { ref, computed, watch, nextTick } from 'vue'
import { parse as parseSfc } from '@vue/compiler-sfc'
import { baseParse } from '@vue/compiler-dom'
import postcss from 'postcss'
import { chartColors, lineChartPalette } from '../src/config/chartColors.ts'
import {
  resolveNiceValueAxis,
  resolveSeriesAxisMaximum,
} from '../src/chart/horizontalCategoryScroll.ts'
import {
  createCategoryAxis,
  createDashboardBarSeries,
  createDashboardGrid,
  createDashboardTooltip,
  createLinearGradient,
  hexToRgba,
  createValueAxis,
} from '../src/chart/dashboardTheme.ts'
import {
  productionProcessWipLineMatches,
  buildStationWipForWorkOrder,
  resolveWorkOrderLine,
  buildWorkOrderStationTitle,
} from '../src/api/kbn05ProductionProcessWipStationWip.ts'
import { buildProductionProcessWipMockSnapshot } from '../src/api/mock/data/productionProcessWip.ts'

const results: Array<{ name: string; ok: boolean; message?: string }> = []

async function test(name: string, fn: () => void | Promise<void>): Promise<void> {
  try {
    await fn()
    results.push({ name, ok: true })
  } catch (error) {
    results.push({ name, ok: false, message: error instanceof Error ? error.message : String(error) })
  }
}

const plain = <T>(value: T): T => JSON.parse(JSON.stringify(value))
const dashboardSource = readFileSync(
  new URL('../src/views/dashboard/ProductionProcessWIPDashboard.vue', import.meta.url),
  'utf8',
)
const shellSource = readFileSync(
  new URL('../src/components/chart/HorizontalScrollingChart.vue', import.meta.url),
  'utf8',
)

/** 去掉注释后的源码：源码守卫只该看真代码，注释里提到旧标识符不算数。 */
const sourceNoComments = dashboardSource
  .replace(/<!--[\s\S]*?-->/g, '')
  .replace(/\/\*[\s\S]*?\*\//g, '')
  .replace(/^\s*\/\/.*$/gm, '')

const sliceBetween = (source: string, startMarker: string, endMarker: string) => {
  const start = source.indexOf(startMarker)
  const end = source.indexOf(endMarker, start)
  assert.ok(start >= 0, `找不到起点：${startMarker}`)
  assert.ok(end > start, `找不到终点：${endMarker}`)
  return source.slice(start, end)
}
const toJs = (code: string) =>
  ts.transpileModule(code, { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText

// ══ 被测源码切片 ═════════════════════════════════════════════════════════════════════════
/** 片 A：图表数据/option + 明细数据（含 selectedDetailWorkOrder / stationChartView）。 */
const viewCode = toJs(`
${sliceBetween(dashboardSource, 'type LineWIPData = {', 'const productionDetailTableRef')}
globalThis.view = {
  lineWIPData, stationChartView, lineWIPOption, projectInfoData, operationColumns,
  selectedDetailWorkOrder, filteredProjectInfoData, selectedDetailLine,
}`)

/** 片 B：级联交互（选中判断 / 切换 / 两个 watch）。 */
const cascadeBlock = sliceBetween(dashboardSource, '/** 该工单号是否就是当前级联的工单', 'let lineWIPAnalysisClickHandler')
const cascadeCode = toJs(`${cascadeBlock}
globalThis.cascade = { isSelectedWorkOrder, toggleDetailWorkOrder }`)

type Row = {
  rowKey?: string
  project: string
  partNumber: string
  workOrder: string
  plannedQuantity: number
  line: string
  operationValues: Record<string, number | null>
  wip: number | null
}
type Column = { columnKey?: string; opCode: string; opUnifiedName: string; sortNo: number; colNum: number | null }

type View = {
  lineWIPData: { value: { title: string; categories: string[]; values: Array<number | null> } }
  stationChartView: { value: { title: string; categories: string[]; values: Array<number | null> } }
  lineWIPOption: { value: any }
  projectInfoData: { value: Row[] }
  operationColumns: { value: Column[] }
  selectedDetailWorkOrder: { value: string }
  filteredProjectInfoData: { value: Row[] }
  selectedDetailLine: { value: string }
}
type Cascade = { isSelectedWorkOrder: (workOrder: string) => boolean; toggleDetailWorkOrder: (workOrder: string) => void }

/**
 * 跑真实组件脚本：Vue 的 ref/computed/watch/nextTick 都是真的，
 * 只额外补上图表主题函数、共享纯函数与 DOM ref。
 */
const runDashboard = (): { view: View; cascade: Cascade } => {
  const viewContext = vm.createContext({
    echarts,
    ref,
    computed,
    watch,
    nextTick,
    chartColors,
    lineChartPalette,
    resolveNiceValueAxis,
    createCategoryAxis,
    createDashboardBarSeries,
    createDashboardGrid,
    createDashboardTooltip,
    createLinearGradient,
    hexToRgba,
    createValueAxis,
    productionProcessWipLineMatches,
    buildStationWipForWorkOrder,
    resolveWorkOrderLine,
    buildWorkOrderStationTitle,
  })
  vm.runInContext(viewCode, viewContext)
  const view = (viewContext as unknown as { view: View }).view

  // 片 B 依赖片 A 的响应式状态：把同一批 ref 对象注入第二个上下文，watch 才能联动。
  const cascadeContext = vm.createContext({
    ref,
    computed,
    watch,
    productionProcessWipLineMatches,
    productionDetailTableRef: ref<HTMLElement | null>(null),
    selectedDetailWorkOrder: view.selectedDetailWorkOrder,
    filteredProjectInfoData: view.filteredProjectInfoData,
  })
  vm.runInContext(cascadeCode, cascadeContext)
  return { view, cascade: (cascadeContext as unknown as { cascade: Cascade }).cascade }
}

const columns: Column[] = [
  { columnKey: 'SVI', opCode: 'OP01', opUnifiedName: 'SVI', sortNo: 1, colNum: 1 },
  { columnKey: 'MBT', opCode: 'OP02', opUnifiedName: 'MBT', sortNo: 2, colNum: 2 },
  { columnKey: 'CAL', opCode: 'OP03', opUnifiedName: 'CAL', sortNo: 3, colNum: 3 },
]

const row = (workOrder: string, line: string, values: Record<string, number | null>, wip = 100): Row => ({
  project: `项目-${line}-${workOrder}`,
  partNumber: `PC-${line}-${workOrder}`,
  workOrder,
  plannedQuantity: 288,
  line,
  operationValues: values,
  wip,
})

const lineViewTitle = '34S08线（105THZ7L26721001ZB）工站WIP'

/**
 * 现场形状：**同一个工单号 WO-A 出现两行**（34S08 / 34S09），外加只在 34S08 上的 WO-B。
 * 前者覆盖「工单号重复 → 一起累加」，后者覆盖「单线工单 → 标题连线条一起换」。
 */
const seed = (): { view: View; cascade: Cascade } => {
  const runtime = runDashboard()
  runtime.view.lineWIPData.value = {
    title: lineViewTitle,
    categories: ['SVI', 'MBT', 'CAL'],
    values: [197, 0, 0],
  }
  runtime.view.operationColumns.value = columns
  runtime.view.projectInfoData.value = [
    row('WO-A', '34S08', { SVI: 197, MBT: 20, CAL: 0 }),
    row('WO-B', '34S08', { SVI: 5, MBT: null, CAL: 31 }),
    row('WO-A', '34S09', { SVI: 3, MBT: 7, CAL: null }),
  ]
  return runtime
}

// ══ C1：按工单号聚合 ═════════════════════════════════════════════════════════════════════
void test('C1 buildStationWipForWorkOrder：同号多行一起累加，列序不变，无匹配返回 null', () => {
  const rows = [
    { workOrder: 'WO-A', line: '34S08', operationValues: { SVI: 197, MBT: 20, CAL: 0 } },
    { workOrder: 'WO-A', line: '34S09', operationValues: { SVI: 3, MBT: null, CAL: null } },
    { workOrder: 'WO-B', line: '34S08', operationValues: { SVI: 5, MBT: 100, CAL: 31 } },
  ]
  const columnsIn = [
    { columnKey: 'SVI', opUnifiedName: 'SVI' },
    { columnKey: 'MBT', opUnifiedName: 'MBT' },
    { columnKey: 'CAL', opUnifiedName: 'CAL' },
  ]

  // 用户口径③：同工单号必须一起累加（197+3 / 20+null / 0+null）
  assert.deepEqual(plain(buildStationWipForWorkOrder(rows, 'WO-A', columnsIn)), {
    categories: ['SVI', 'MBT', 'CAL'],
    values: [200, 20, 0],
  })
  // 大小写 / 前后空格不敏感（工单号来自后端，可能有尾随空格）
  assert.deepEqual(plain(buildStationWipForWorkOrder(rows, ' wo-a ', columnsIn))?.values, [200, 20, 0])
  // 不能把别的工单的数值算进来
  assert.deepEqual(plain(buildStationWipForWorkOrder(rows, 'WO-B', columnsIn))?.values, [5, 100, 31])
  // 列数/列序严格跟着工序列走（横向滚动条长度不跳）
  assert.deepEqual(plain(buildStationWipForWorkOrder(rows, 'WO-B', columnsIn))?.categories, ['SVI', 'MBT', 'CAL'])
  // 无匹配 / 空工单号 → null（调用方回退线体视图）
  assert.equal(buildStationWipForWorkOrder(rows, 'WO-C', columnsIn), null)
  assert.equal(buildStationWipForWorkOrder(rows, '', columnsIn), null)
  assert.equal(buildStationWipForWorkOrder([], 'WO-A', columnsIn), null)

  // 命中行同属一条线体才给线体号（跨线体返回空串 → 标题不换线）
  assert.equal(resolveWorkOrderLine(rows, 'WO-B'), '34S08')
  assert.equal(resolveWorkOrderLine(rows, 'WO-A'), '', '跨两条线体时不给线体号')
  assert.equal(resolveWorkOrderLine(rows, 'WO-C'), '')
  assert.equal(resolveWorkOrderLine(rows, ''), '')
})

// ══ C2：标题只换工单号（必要时换线体） ═══════════════════════════════════════════════════
void test('C2 buildWorkOrderStationTitle：保留后端模板格式，只替换工单号/线体号', () => {
  assert.equal(
    buildWorkOrderStationTitle(lineViewTitle, 'WO-A', ['105THZ7L26721001ZB', '105THZ7L26729999ZB']),
    '34S08线（WO-A）工站WIP',
    '已知工单号命中时应原位替换，保留「线」「（）」等模板字符',
  )
  // 不知道旧工单号时，退到「长字母数字串」通用匹配
  assert.equal(
    buildWorkOrderStationTitle('34S08线（105THZ7L26721001ZB）工站WIP', 'WO-A'),
    '34S08线（WO-A）工站WIP',
  )
  // 旧工单号不足 6 位（通用正则匹配不到）时，必须靠「已知工单号」这条路径
  assert.equal(
    buildWorkOrderStationTitle('34S08线（A1B2）工站WIP', 'WO-A', ['A1B2']),
    '34S08线（WO-A）工站WIP',
    '短工单号必须命中「已知工单号」路径，不能只靠长串兜底',
  )
  // 已知列表没命中时，通用长串（≥6 位）匹配仍要生效（双保险）
  assert.equal(buildWorkOrderStationTitle('34S08线（B7C8D9）工站WIP', 'WO-A', ['ZZZZZZ']), '34S08线（WO-A）工站WIP')
  // 模板里实在找不出工单号 → 只做「拼在最前面」的兜底（不误伤标题正文）
  assert.equal(buildWorkOrderStationTitle('34S08线（B7）工站WIP', 'WO-A', ['ZZZZZZ']), 'WO-A 34S08线（B7）工站WIP')
  // 空标题 / 空工单号
  assert.equal(buildWorkOrderStationTitle('', 'WO-A'), 'WO-A 工站WIP')
  assert.equal(buildWorkOrderStationTitle(lineViewTitle, ''), lineViewTitle)
  // 旧工单号必须被换掉，而不是拼在后面
  assert.equal(
    buildWorkOrderStationTitle(lineViewTitle, 'WO-A', ['105THZ7L26721001ZB']).includes('105THZ7L26721001ZB'),
    false,
  )
  // 线体号：命中的行在另一条线体时一并换掉（否则标题写着 34S08、画的却是 34S09 的数）
  assert.equal(
    buildWorkOrderStationTitle(lineViewTitle, 'WO-A', ['105THZ7L26721001ZB'], {
      line: '34S09',
      knownLines: ['34S08', '34S09'],
    }),
    '34S09线（WO-A）工站WIP',
  )
  // 同线体时不动（避免把别的数字误替换）
  assert.equal(
    buildWorkOrderStationTitle(lineViewTitle, 'WO-A', ['105THZ7L26721001ZB'], {
      line: '34S08',
      knownLines: ['34S08', '34S09'],
    }),
    '34S08线（WO-A）工站WIP',
  )
  // 跨线体（调用方给空线体号）→ 不换线，只换工单号
  assert.equal(
    buildWorkOrderStationTitle(lineViewTitle, 'WO-A', ['105THZ7L26721001ZB'], { line: '', knownLines: ['34S08'] }),
    '34S08线（WO-A）工站WIP',
  )
})

// ══ C3：模板结构 ═════════════════════════════════════════════════════════════════════════
const VOID_TAGS = 'img|input|br|hr|col|source|area|base|embed|link|meta|track|wbr'
const sanitizeVoidTags = (content: string) =>
  content.replace(new RegExp(`<(${VOID_TAGS})\\b([^>]*?)\\s*/?>`, 'gi'), (_match, tag: string, attrs: string) =>
    `<${tag}${attrs.trimEnd().replace(/\s*\/$/, '')} />`)

const sfc = parseSfc(dashboardSource, { filename: 'ProductionProcessWIPDashboard.vue' })
const templateAst = baseParse(sanitizeVoidTags(sfc.descriptor.template?.content ?? ''))

type AstProp = {
  type: number
  name?: string
  arg?: { content?: string } | null
  value?: { content?: string } | null
  exp?: { content?: string } | null
}
type AstNode = { type: number; tag?: string; props?: AstProp[]; children?: AstNode[] }

const walkTemplate = (node: AstNode, visit: (node: AstNode) => void): void => {
  visit(node)
  for (const child of node.children ?? []) walkTemplate(child, visit)
}
const exprOf = (prop: AstProp): string | undefined => prop.exp?.content ?? prop.value?.content ?? undefined

/** 取属性值，支持普通属性、`:x` 绑定、`@x` 事件、`#x` 插槽与 `v-for`。 */
const attrOf = (node: AstNode, key: string): string | undefined => {
  for (const prop of (node.props ?? []) as AstProp[]) {
    const name = prop.name ?? ''
    if (key.startsWith(':')) {
      if (name === 'bind' && prop.arg?.content === key.slice(1)) return exprOf(prop)
    } else if (key.startsWith('@')) {
      if (name === 'on' && prop.arg?.content === key.slice(1)) return exprOf(prop)
    } else if (key.startsWith('#')) {
      if (name === 'slot' && prop.arg?.content === key.slice(1)) return exprOf(prop) ?? ''
    } else if (name === key || name === key.replace(/^v-/, '')) {
      return exprOf(prop) ?? ''
    }
  }
  return undefined
}

const findNodes = (predicate: (node: AstNode) => boolean): AstNode[] => {
  const hits: AstNode[] = []
  walkTemplate(templateAst as unknown as AstNode, (node) => {
    if (predicate(node)) hits.push(node)
  })
  return hits
}

void test('C3 模板：工单列可点但**没有选中态**，标题绑视图，标题栏有复位按钮', () => {
  const cascadeButton = findNodes((node) => node.tag === 'button' && attrOf(node, 'class') === 'work-order-cascade')
  assert.equal(cascadeButton.length, 1, '工单列必须有且只有一个级联按钮')
  const button = cascadeButton[0]!
  assert.equal(attrOf(button, '@click'), 'toggleDetailWorkOrder(item.workOrder)', '点击必须走按工单号切换')
  assert.equal(attrOf(button, ':aria-pressed'), 'isSelectedWorkOrder(item.workOrder)', '按钮要暴露按下态给读屏')
  assert.equal(attrOf(button, ':disabled'), '!item.workOrder', '空工单号不能点')

  // 用户口径③：工单号不要选中样式 → 按钮上没有 :class，明细行上没有 :class 绑定
  assert.equal(attrOf(button, ':class'), undefined, '工单号不允许有选中态 class（同号多行会一起亮）')
  const classBoundRows = findNodes(
    (node) => node.tag === 'tr' && (attrOf(node, ':class') ?? '').includes('is-workorder-selected'),
  )
  assert.equal(classBoundRows.length, 0, '明细行不允许有选中态高亮绑定')

  // 左上角图表标题绑视图（其它图不许跟着换）
  const frames = findNodes(
    (node) => node.tag === 'DashboardChartFrame' && attrOf(node, ':title') === 'stationChartView.title',
  )
  assert.equal(frames.length, 1)
  assert.equal(
    findNodes((node) => node.tag === 'DashboardChartFrame' && attrOf(node, ':title') === 'lineWIPData.title').length,
    0,
    '标题不能再直接绑 lineWIPData.title（那样点工单后标题不会变）',
  )

  // 复位按钮（DashboardChartFrame 的 actions 插槽）
  const resetButtons = findNodes(
    (node) => node.tag === 'button' && attrOf(node, '@click') === "selectedDetailWorkOrder = ''",
  )
  assert.equal(resetButtons.length, 1, '标题栏必须有一键复位按钮')
  const label = findNodes((node) => attrOf(node, 'class') === 'station-chart-workorder-filter__label')
  assert.equal(label.length, 1, '标题栏要显示当前工单号')
  assert.match(sourceNoComments, /工单：\{\{ selectedDetailWorkOrder \}\}/, '标题栏标签显示「工单：xxx」')
})

// ══ C4：样式 ═════════════════════════════════════════════════════════════════════════════
void test('C4 样式：只有最小可点提示，选中态样式必须不存在', () => {
  const root = postcss.parse(sfc.descriptor.styles.map((style) => style.content).join('\n'))
  const rules = new Map<string, string>()
  root.walkRules((rule) => rules.set(rule.selector.replace(/\s+/g, ' ').trim(), rule.toString()))

  const clickable = rules.get('.work-order-cascade')
  assert.ok(clickable, '缺少 .work-order-cascade 样式')
  assert.match(clickable!, /cursor:\s*pointer/, '工单号要看起来可点')
  assert.match(clickable!, /color:\s*inherit/, '工单号保持表格文字颜色（不上主色）')
  assert.match(clickable!, /text-overflow:\s*ellipsis/, '工单号很长时要省略而不是撑破列宽')
  // 只允许一处 background，且必须是 transparent（复位按钮默认底色），不能有实心底色
  assert.equal((clickable!.match(/background/g) ?? []).length, 1, '工单号只允许一处 background 复位')
  assert.match(clickable!, /background:\s*transparent/, '工单号不能有底色（有底色就是选中样式）')

  assert.match(rules.get('.work-order-cascade:hover') ?? '', /text-decoration:\s*underline/, 'hover 时给下划线提示')
  assert.ok(rules.get('.work-order-cascade:focus-visible'), '键盘聚焦必须有可见轮廓')
  assert.match(rules.get('.work-order-cascade:disabled') ?? '', /cursor:\s*default/, '空工单号不可点时不能是手型')

  // 选中态样式必须彻底不存在（用户口径③）
  assert.equal(rules.get('.work-order-cascade.is-active'), undefined, '不允许残留工单号选中态样式')
  assert.equal(
    rules.get('.production-detail-table tbody tr.is-workorder-selected'),
    undefined,
    '不允许残留行高亮样式',
  )
  assert.doesNotMatch(sourceNoComments, /is-workorder-selected/, '源码里不应再有行选中态 class')

  // 标题栏标签（表达「当前筛的是哪个工单」的唯一出口）
  assert.ok(rules.get('.station-chart-workorder-filter'), '缺少标题栏级联标签样式')
  assert.match(rules.get('.station-chart-workorder-filter button') ?? '', /cursor:\s*pointer/)
})

// ══ C5：真组件逻辑（真 Vue 响应式） ═════════════════════════════════════════════════════
void test('C5 点工单 → 同号多行累加；再点取消；切另一个工单；跨线体不换线', () => {
  const { view, cascade } = seed()

  // 初始：线体视图
  assert.equal(view.selectedDetailWorkOrder.value, '')
  assert.equal(view.stationChartView.value.title, lineViewTitle)
  assert.deepEqual(plain(view.stationChartView.value.values), [197, 0, 0])
  assert.equal(cascade.isSelectedWorkOrder('WO-A'), false, '没选任何工单时不能把空串当命中')

  // 点 WO-A：两条线体的同号行一起累加（197+3 / 20+7 / 0+null）
  cascade.toggleDetailWorkOrder('WO-A')
  assert.equal(view.selectedDetailWorkOrder.value, 'WO-A')
  assert.equal(cascade.isSelectedWorkOrder('WO-A'), true)
  assert.deepEqual(plain(view.stationChartView.value.values), [200, 27, 0], '同工单号跨线体必须累加')
  assert.deepEqual(plain(view.stationChartView.value.categories), ['SVI', 'MBT', 'CAL'])
  assert.equal(
    view.stationChartView.value.title,
    '34S08线（WO-A）工站WIP',
    '该工单跨两条线体 → 标题线体号保持原样（不猜哪条）',
  )

  // 再点同一工单 → 回线体视图
  cascade.toggleDetailWorkOrder('WO-A')
  assert.equal(view.selectedDetailWorkOrder.value, '')
  assert.equal(view.stationChartView.value.title, lineViewTitle)
  assert.deepEqual(plain(view.stationChartView.value.values), [197, 0, 0])

  // 点另一工单 → 直接切换（不需要先取消）；只在 34S08 上 → 线体号不变
  cascade.toggleDetailWorkOrder('WO-B')
  assert.equal(view.selectedDetailWorkOrder.value, 'WO-B')
  assert.deepEqual(plain(view.stationChartView.value.values), [5, null, 31], 'null 列保持 null，不补 0')
  assert.equal(view.stationChartView.value.title, '34S08线（WO-B）工站WIP')

  // 工序列还没下发（API 首帧）→ 回退线体视图，避免空白图
  view.operationColumns.value = []
  assert.equal(view.stationChartView.value.title, lineViewTitle)
  assert.deepEqual(plain(view.stationChartView.value.values), [197, 0, 0])
  view.operationColumns.value = columns

  // 选中的工单已经不在表里（数据刷新）→ 同步回退线体视图
  view.projectInfoData.value = [row('WO-C', '34S08', { SVI: 9, MBT: 9, CAL: 9 })]
  assert.equal(view.stationChartView.value.title, lineViewTitle, '工单消失时必须回退，不能画一张空图')
})

void test('C5b 单线工单：标题里的线体号跟着换（不会写着 34S08 画 34S09 的数）', () => {
  const { view, cascade } = seed()
  view.projectInfoData.value = [row('WO-D', '34S09', { SVI: 40, MBT: 2, CAL: 1 })]
  cascade.toggleDetailWorkOrder('WO-D')
  assert.equal(view.stationChartView.value.title, '34S09线（WO-D）工站WIP')
  assert.deepEqual(plain(view.stationChartView.value.values), [40, 2, 1])
})

// ══ C6：option 跟着视图走 ═════════════════════════════════════════════════════════════════
void test('C6 图表 option：类目=工序列显示名，数据=聚合值，Y 轴按新数据自适应', () => {
  const { view, cascade } = seed()
  assert.equal(view.lineWIPOption.value.yAxis.max, 200, '线体视图 197 → 0~200')

  cascade.toggleDetailWorkOrder('WO-B') // 5 / null / 31
  const option = view.lineWIPOption.value
  assert.deepEqual(plain(option.xAxis.data), ['SVI', 'MBT', 'CAL'])
  assert.deepEqual(plain(option.series[0].data), [5, null, 31])
  assert.equal(option.yAxis.max, 40, '工单视图峰值 31 → 0~40（不沿用线体的 200）')
  assert.equal(option.yAxis.interval, 10)

  // 同工单号累加后的峰值要按合计算（200 → 0~200）
  cascade.toggleDetailWorkOrder('WO-A')
  assert.equal(view.lineWIPOption.value.yAxis.max, 200)
  assert.deepEqual(plain(view.lineWIPOption.value.series[0].data), [200, 27, 0])

  // 只有一个工站有量也要铺满（沿用「柱状图自适应」口径）
  view.projectInfoData.value = [row('WO-D', '34S08', { SVI: 197, MBT: 0, CAL: 0 })]
  cascade.toggleDetailWorkOrder('WO-D')
  assert.equal(view.lineWIPOption.value.yAxis.max, 200)
  assert.equal(view.lineWIPOption.value.yAxis.interval, 50)
})

// ══ C7：联动清理 ═════════════════════════════════════════════════════════════════════════
void test('C7 联动清理：换作用域清空、工单消失回退、换数据整块重建（滚动回最左）', async () => {
  assert.match(
    sliceBetween(dashboardSource, 'watch(snapshotScopeKey, () => {', '})\n'),
    /selectedDetailWorkOrder\.value = ''/,
    '换快照作用域必须清空工单级联',
  )
  assert.match(cascadeBlock, /watch\(filteredProjectInfoData/, '必须监听明细数据变化，工单消失时回退')
  assert.match(sourceNoComments, /const stationChartKey = computed/, '换工单/换线体要给外套一个新 key')
  assert.match(
    sourceNoComments,
    /stationChartKey = computed\(\(\) => `\$\{selectedDetailWorkOrder\.value\}::\$\{lineWIPData\.value\.title\}`\)/,
    'key 必须同时带上工单与线体标题（任一变化都要重建外套 → 滚动位置回最左）',
  )
  assert.doesNotMatch(sourceNoComments, /scrollLeft = 0/, '不该再有手工 scrollLeft 复位（改由重建完成）')

  // 真实触发：工单消失后 watch 清空 selection
  const { view, cascade } = seed()
  cascade.toggleDetailWorkOrder('WO-A')
  assert.equal(view.selectedDetailWorkOrder.value, 'WO-A')
  view.projectInfoData.value = [row('WO-Z', '34S08', { SVI: 1, MBT: 1, CAL: 1 })]
  await nextTick()
  assert.equal(view.selectedDetailWorkOrder.value, '', '数据刷新后工单不在了要自动清空')
  assert.equal(view.stationChartView.value.title, lineViewTitle)
})

// ══ D1：Mock 数据自洽 ═════════════════════════════════════════════════════════════════════
void test('D1 Mock 明细：工单号唯一、项目料号不重复、条数 = 右侧工单数量', () => {
  type MockRow = {
    lineCode: string
    moCode: string
    projectName: string
    productCode: string
    operationValues: Record<string, number | null>
  }
  type MockAnalysis = { sscode: string; workOrderCount: number }
  type MockColumn = { columnKey?: string; opUnifiedName: string }

  const snapshot = buildProductionProcessWipMockSnapshot() as {
    components: {
      productionProcessWip: {
        detailTable: { rows: MockRow[] }
        lineWipAnalysis: { series: MockAnalysis[] }
        operationColumns: MockColumn[]
      }
    }
  }
  const payload = snapshot.components.productionProcessWip
  const rows = payload.detailTable.rows
  const analysis = payload.lineWipAnalysis.series
  const columnsIn = payload.operationColumns

  // Mock 必须保留一列现场实际会出现的长工序名，才能在模拟模式中直接看到 X 轴换行效果。
  assert.ok(
    columnsIn.slice(0, 8).some((column) => column.opUnifiedName === 'PCBA_CURRENT'),
    'Mock 首屏工序列必须包含 PCBA_CURRENT 长标签，覆盖 X 轴换行场景',
  )

  // ① 工单号全局唯一（改前同一线体两行共用一个 moCode）
  const moCodes = rows.map((item) => item.moCode.trim())
  assert.equal(new Set(moCodes).size, moCodes.length, '工单号必须全局唯一，否则表里会出现「两条一模一样的」')

  // ② 每条线体 1~3 条明细，且条数 = 右侧「工单数量」（图和表不再对不上）
  const byLine = new Map<string, MockRow[]>()
  for (const item of rows) {
    const list = byLine.get(item.lineCode) ?? []
    list.push(item)
    byLine.set(item.lineCode, list)
  }
  assert.equal(byLine.size, analysis.length, '每条线体都要有明细行')
  for (const [line, list] of byLine) {
    assert.ok(list.length >= 1 && list.length <= 3, `${line} 的工单条数应在 1~3，实际 ${list.length}`)
    const declared = analysis.find((item) => item.sscode === line)?.workOrderCount
    assert.equal(declared, list.length, `${line}：明细条数 ${list.length} 与「工单数量」${declared} 不一致`)
    for (let left = 0; left < list.length; left += 1) {
      for (let right = left + 1; right < list.length; right += 1) {
        assert.notEqual(list[left]!.moCode, list[right]!.moCode, `${line}：两行工单号重复`)
        assert.notEqual(list[left]!.projectName, list[right]!.projectName, `${line}：两行项目重复`)
        assert.notEqual(list[left]!.productCode, list[right]!.productCode, `${line}：两行料号重复`)
      }
    }
  }
  assert.equal(rows.length, analysis.reduce((total, item) => total + item.workOrderCount, 0), '明细总行数应等于工单数量之和')

  // ③ 每条工单至少有一个工序有值（级联过去不会是空图）；工单号唯一时聚合值 = 该行本身
  const runtimeRows = rows.map((item) => ({
    workOrder: item.moCode,
    line: item.lineCode,
    operationValues: item.operationValues,
  }))
  for (const item of runtimeRows) {
    const values = Object.values(item.operationValues).filter(
      (value): value is number => typeof value === 'number' && Number.isFinite(value),
    )
    assert.ok(values.length > 0, `工单 ${item.workOrder} 没有任何工序值，级联后会是空图`)
    const aggregated = buildStationWipForWorkOrder(runtimeRows, item.workOrder, columnsIn)
    assert.ok(aggregated, `工单 ${item.workOrder} 应能聚合出数据`)
    const expected = columnsIn.map((column) => item.operationValues[column.columnKey ?? column.opUnifiedName] ?? null)
    assert.deepEqual(plain(aggregated!.values), plain(expected), `工单 ${item.workOrder}：唯一工单的聚合值应等于该行`)
  }
})

// ══ E1：左上角图接入固定 Y 轴外套 ═════════════════════════════════════════════════════════
void test('E1 左上角图接入 HorizontalScrollingChart：固定 Y 轴 + 每屏 8 站 + 固定图例', () => {
  const shells = findNodes((node) => node.tag === 'HorizontalScrollingChart')
  assert.equal(shells.length, 1, '左上角图必须用共用外套（左侧独立 Y 轴画布 + 滚动视口）')
  const shell = shells[0]!
  assert.equal(attrOf(shell, ':option'), 'lineWIPOption')
  assert.equal(attrOf(shell, ':item-count'), 'stationChartView.categories.length', '类目数跟着当前视图走')
  assert.equal(attrOf(shell, ':visible-count'), 'MAX_VISIBLE_STATIONS', '每屏仍是 8 个工站')
  assert.equal(attrOf(shell, ':axis-width'), '76', '左侧固定轴栏宽度（5 位数的 WIP 刻度放得下）')
  assert.equal(attrOf(shell, ':grid-top'), '50', '顶部要给固定图例带 + 柱顶数值留位置')
  assert.equal(attrOf(shell, ':grid-bottom'), '48', '横轴上移 8px，标签与滚动条之间保留间距')
  assert.equal(attrOf(shell, ':scrollbar-band'), undefined, '单行标签不需要额外滚动条带')
  assert.doesNotMatch(sourceNoComments, /stationChartGridBottom/, '不应保留多行标签的动态底部计算')
  assert.equal(attrOf(shell, ':legend-items'), 'stationChartLegendItems', '图例走固定层（ECharts 图例会跟着画布滚走）')
  assert.equal(attrOf(shell, ':key'), 'stationChartKey')
  assert.equal(attrOf(shell, 'title'), '工站WIP')
  assert.equal(attrOf(shell, 'item-unit'), '个工站')

  // 手写滚动容器必须彻底退场（否则 Y 轴还是会跟着滚）
  assert.doesNotMatch(sourceNoComments, /station-chart-scroll/, '旧的 .station-chart-scroll 容器应已删除')
  assert.doesNotMatch(sourceNoComments, /stationChartScrollRef/, '旧的滚动容器 ref 应已删除')
  assert.doesNotMatch(sourceNoComments, /getStationChartScrollStyle/, '旧的画布撑宽函数应已删除（宽度由外套按视口算）')
  assert.match(sourceNoComments, /stationChartLegendItems = \[\{ name: 'WIP', color: lineChartPalette\.primary \}\]/)

  // 撑满内容区：外套本身是 grid，没有高度时视口测不到高度
  const cssRoot = postcss.parse(sfc.descriptor.styles.map((style) => style.content).join('\n'))
  let shellRule = ''
  cssRoot.walkRules((rule) => {
    if (rule.selector.trim() === '.station-chart-shell') shellRule = rule.toString()
  })
  assert.match(shellRule, /display:\s*grid/, '.station-chart-shell 要是 grid，才能让外套撑满内容区')
  assert.match(shellRule, /flex:\s*1/)
})

// ══ E2：两张画布同刻度 ═════════════════════════════════════════════════════════════════════
void test('E2 两张画布同刻度：外套算出的 min/max/interval 与本图 Y 轴完全一致', () => {
  const assertParity = (view: View) => {
    const option = view.lineWIPOption.value
    const shellAxis = resolveNiceValueAxis(resolveSeriesAxisMaximum(option.series))
    const axis = option.yAxis as { min: number; max: number; interval: number }
    assert.deepEqual(
      plain({ min: axis.min, max: axis.max, interval: axis.interval }),
      plain(shellAxis),
      '固定轴与柱图画布的刻度必须同源',
    )
    return axis
  }

  const { view, cascade } = seed()
  const lineAxis = assertParity(view)
  assert.deepEqual(plain({ max: lineAxis.max, interval: lineAxis.interval }), { max: 200, interval: 50 })

  cascade.toggleDetailWorkOrder('WO-B')
  const workOrderAxis = assertParity(view)
  assert.deepEqual(plain({ max: workOrderAxis.max, interval: workOrderAxis.interval }), { max: 40, interval: 10 })

  // 大数（12,684）也要一致：5 位数刻度在左侧固定轴栏里放得下（E1 的 76px）
  view.projectInfoData.value = [row('WO-BIG', '34S08', { SVI: 12684, MBT: 0, CAL: 0 })]
  cascade.toggleDetailWorkOrder('WO-BIG')
  const bigAxis = assertParity(view)
  assert.deepEqual(plain({ max: bigAxis.max, interval: bigAxis.interval }), { max: 15000, interval: 5000 })

  // 全 null：两边都退到 0~100，不能一边 NaN 一边 100
  view.projectInfoData.value = [row('WO-EMPTY', '34S08', { SVI: null, MBT: null, CAL: null })]
  cascade.toggleDetailWorkOrder('WO-EMPTY')
  const emptyAxis = assertParity(view)
  assert.deepEqual(plain({ max: emptyAxis.max, interval: emptyAxis.interval }), { max: 100, interval: 20 })
})

// ══ E3：option 描述全部工站（滚动只平移视口，不改数据窗口） ═══════════════════════════════
void test('E3 option 仍是全部工站的完整数据（不是窗口），且没有 dataZoom 范围滑块', () => {
  const { view, cascade } = seed()
  const all = view.lineWIPOption.value
  assert.deepEqual(plain(all.xAxis.data), ['SVI', 'MBT', 'CAL'])
  assert.equal(all.series[0].data.length, 3)
  assert.equal(all.dataZoom, undefined, '不能用 dataZoom：那是范围滚动条，Y 轴会跟着数据窗口重排')

  const before = view.stationChartView.value.categories.length
  cascade.toggleDetailWorkOrder('WO-B')
  assert.equal(view.stationChartView.value.categories.length, before, '切工单后类目数不变 → 滚动条长度不跳')
  assert.equal(view.lineWIPOption.value.xAxis.data.length, before)
})

// ══ E4：SSR 真渲染 —— 固定轴画布与柱图画布的刻度像素完全对齐 ══════════════════════════════
void test('E4 SSR 真渲染：左轴画布与柱图画布刻度 y 像素逐个相等（滚动不影响刻度）', () => {
  const GRID_TOP = 50
  const GRID_BOTTOM = 48
  const AXIS_WIDTH = 76
  const VIEWPORT_WIDTH = 900
  const HEIGHT = 190

  /** 用**真实外套组件**的 option 组合逻辑（跑它的 yAxis / barsOption / axisOption 计算属性）。 */
  const shellOptionsFor = (option: any) => {
    const code = toJs(`
${sliceBetween(shellSource, 'const yAxis = computed(() => {', 'const viewportLabel = computed(')}
globalThis.shell = { yAxis, barsOption, axisOption }
`)
    const context = vm.createContext({
      ref,
      computed,
      resolveNiceValueAxis,
      resolveSeriesAxisMaximum,
      props: {
        option,
        gridLeft: 0,
        gridTop: GRID_TOP,
        gridBottom: GRID_BOTTOM,
        axisWidth: AXIS_WIDTH,
        legendItems: [{ name: 'WIP', color: lineChartPalette.primary }],
      },
    })
    vm.runInContext(code, context)
    const shell = (context as unknown as {
      shell: { yAxis: { value: any }; barsOption: { value: any }; axisOption: { value: any } }
    }).shell
    return { yAxis: shell.yAxis.value, bars: shell.barsOption.value, axis: shell.axisOption.value }
  }

  const render = (option: any, width: number) => {
    const chart = echarts.init(null, null, { renderer: 'svg', ssr: true, width, height: HEIGHT })
    chart.setOption({ ...option, animation: false })
    return chart
  }

  const { view, cascade } = seed()
  cascade.toggleDetailWorkOrder('WO-B') // 5 / null / 31 → 0~40，步长 10，共 5 条刻度
  const { yAxis, bars, axis } = shellOptionsFor(view.lineWIPOption.value)

  // ⓪ option 级：两图共用同一组刻度，轴标签只在固定轴画布出现一次
  assert.deepEqual(plain({ min: yAxis.min, max: yAxis.max, interval: yAxis.interval }), { min: 0, max: 40, interval: 10 })
  assert.equal(bars.yAxis.axisLabel?.show, false, '柱图画布必须隐藏轴标签（否则会跟着画布滚走）')
  assert.equal(axis.yAxis.axisLabel?.show, undefined, '固定轴画布要保留轴标签')
  assert.equal(axis.yAxis.splitLine?.show, false, '固定轴栏里不画网格线（网格线属于柱图画布）')
  assert.equal(bars.grid.top, axis.grid.top, '两个 option 的 grid.top 必须一致')
  assert.equal(bars.grid.bottom, axis.grid.bottom, '两个 option 的 grid.bottom 必须一致')
  assert.equal(bars.dataZoom?.length ?? 0, 0, '柱图画布不能用 dataZoom（范围滑块）')

  const barsChart = render(bars, VIEWPORT_WIDTH)
  const axisChart = render(axis, AXIS_WIDTH)

  try {
    // ① 绘图区上下沿一致
    const gridBars = (barsChart as any).getModel().getComponent('grid').coordinateSystem.getRect()
    const gridAxis = (axisChart as any).getModel().getComponent('grid').coordinateSystem.getRect()
    assert.equal(Math.round(gridBars.y), Math.round(gridAxis.y), '两张画布的绘图区顶沿必须一致')
    assert.equal(
      Math.round(gridBars.y + gridBars.height),
      Math.round(gridAxis.y + gridAxis.height),
      '两张画布的绘图区底沿必须一致',
    )
    assert.equal(Math.round(gridBars.height), Math.round(gridAxis.height))

    // ② 每条刻度的 y 像素逐个相等（= 柱高与刻度严格对齐）
    const ticks: number[] = []
    for (let value = yAxis.min; value <= yAxis.max; value += yAxis.interval) ticks.push(value)
    assert.deepEqual(ticks, [0, 10, 20, 30, 40])
    const barsPixels = ticks.map((value) => Math.round((barsChart as any).convertToPixel({ yAxisIndex: 0 }, value) as number))
    const axisPixels = ticks.map((value) => Math.round((axisChart as any).convertToPixel({ yAxisIndex: 0 }, value) as number))
    assert.deepEqual(barsPixels, axisPixels, '固定轴与柱图画布的刻度必须逐像素重合')
    assert.equal(barsPixels.at(-1), Math.round(gridBars.y), '刻度上界要落在绘图区顶沿')

    // ③ 视口横向平移只影响柱图画布：刻度 y 像素不变
    barsChart.dispatchAction({ type: 'dataZoom', start: 0, end: 100 })
    const afterScroll = ticks.map((value) => Math.round((barsChart as any).convertToPixel({ yAxisIndex: 0 }, value) as number))
    assert.deepEqual(afterScroll, barsPixels, '横向平移（视口 scrollLeft）不会改变刻度 y 像素')

    // ④ 轴栏 76px 放得下 5 位数刻度
    const labelWidth = 5 * Math.round(17 * 0.62) + 10
    assert.ok(labelWidth <= AXIS_WIDTH, `5 位数刻度需要 ${labelWidth}px，轴栏只有 ${AXIS_WIDTH}px`)
  } finally {
    barsChart.dispose()
    axisChart.dispose()
  }
})

// ══ 汇总 ═════════════════════════════════════════════════════════════════════════════════
await new Promise((resolve) => setTimeout(resolve, 0))
const failed = results.filter((item) => !item.ok)
for (const item of results) {
  // eslint-disable-next-line no-console -- 回归脚本的用例输出
  console.log(item.ok ? `✓ ${item.name}` : `✗ ${item.name}: ${item.message}`)
}
if (failed.length > 0) {
  process.exitCode = 1
  throw new Error(`${failed.length} 工单级联 test(s) failed`)
}
// eslint-disable-next-line no-console -- 回归脚本的汇总行
console.log(
  `\n工单列级联工站WIP 图回归通过：${results.length} 项（按工单号聚合 / 无选中态 / 标题 / 模板 / 样式 / 真组件逻辑 / option / 联动清理 / Mock 自洽 / 固定Y轴与像素对齐），不启动浏览器`,
)
