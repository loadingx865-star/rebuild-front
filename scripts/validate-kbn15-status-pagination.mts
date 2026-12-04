/**
 * KBN-15 板测看板「制程段状态监控」列表分页器回归（不启动浏览器）。
 *
 * 用户口径（2026-10-23，原话）：
 *   「制程段状态监控列表增加分页器 20 一页 列表保持一屏最多显示 20 条 每条行高固定
 *     不得因为数据少时调大行高 分页器需始终固定在底部左侧
 *     分页器参考 Feeder 保养预警看板的规格列表的分页器」。
 *
 * 落地：
 *   · 控件 = 飞达看板那张表用的共享组件 `FeederDetailTablePagination`（首页 / 上一页 / 页码输入框 /
 *     总页数 / 下一页 / 末页），逻辑 = `useFeederTablePagination`，只是传了 `autoAdvance: false`
 *     （飞达看板靠 15s 大屏轮播自动翻页，本看板是值班盯的列表，不自动翻）。
 *   · 每页 20 条 = 一屏 20 行（`BOARD_TEST_STATUS_PAGE_SIZE` 与 `BOARD_TEST_STATUS_VISIBLE_BODY_ROWS`
 *     同源），末页/空态用补白行补满整页，行高由 `targetBodyRowCount: 20` 算出、与真实行数无关。
 *   · 分页器是面板的最后一个直接子元素，前面有一条弹性空档把它压到面板底边，
 *     水平方向 `justify-content: flex-start` → 底部左侧。
 *
 * 钉住 7 类不变量：
 *   G1 分页逻辑（真实组合式函数直跑）：20/页、切片边界、页码夹紧、越界输入复原。
 *   G2 每页条数与行数契约同源，补白行把表体补满整页（加载态不补）。
 *   G3 模板：表体渲染分页切片、空态挂在分页行数上、补白行存在、分页器在面板最底部并绑全事件。
 *   G4 行高固定：行高来自 `targetBodyRowCount` 常量、补白行与数据行同高、表格不得自己声明行高。
 *   G5 布局预算：可用高度扣掉分页器；贴底用弹性空档而不是 `margin-top: auto`（会抖动）。
 *   G6 飞达看板回归：默认仍自动翻页（调用点没传第三个参数、选项默认开启）。
 *   G7 Chrome 70 安全：新增样式不用 flex `gap` / `max()` / `min()` / 逻辑属性。
 *
 * 运行：`npm run test:kbn15-pagination`
 */
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import vm from 'node:vm'
import postcss from 'postcss'
import ts from 'typescript'
import { nextTick, ref } from 'vue'
import { parse as parseSfc } from '@vue/compiler-sfc'
import { baseParse } from '@vue/compiler-dom'
import { useFeederTablePagination } from '../src/composables/useFeederTablePagination.ts'

const results: Array<{ name: string; ok: boolean; message?: string }> = []
const queue: Array<{ name: string; fn: () => void | Promise<void> }> = []

function test(name: string, fn: () => void | Promise<void>): void {
  queue.push({ name, fn })
}

const read = (path: string) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8')
const VIEW_PATH = 'src/views/dashboard/BoardTestStatusDashboard.vue'
const PAGER_PATH = 'src/components/dashboard/FeederDetailTablePagination.vue'
const COMPOSABLE_PATH = 'src/composables/useFeederTablePagination.ts'
const FEEDER_PATH = 'src/views/dashboard/FeederMaintenanceDashboard.vue'
const viewSource = read(VIEW_PATH)

const sliceBetween = (source: string, startMarker: string, endMarker: string) => {
  const start = source.indexOf(startMarker)
  const end = source.indexOf(endMarker, start)
  assert.ok(start >= 0, `找不到起点：${startMarker}`)
  assert.ok(end > start, `找不到终点：${endMarker}`)
  return source.slice(start, end)
}

const toJs = (code: string) => ts.transpileModule(code, { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText

// ── 模板 AST 小工具（与 KBN-01 / KBN-08 / 本看板加载态回归同一套写法）────────────────
type TemplateNode = { type: number; tag?: string; props?: any[]; children?: TemplateNode[] }

const sanitizeVoidTags = (content: string) => content.replace(/<(col|br|hr)(\s[^>]*?)?>/g, '<$1$2 />')

const parseTemplate = () => {
  const { descriptor, errors } = parseSfc(viewSource)
  assert.equal(errors.length, 0, `SFC 解析报错：${JSON.stringify(errors)}`)
  assert.ok(descriptor.template, '缺少 <template>')
  const parseErrors: Array<{ message: string }> = []
  const ast = baseParse(sanitizeVoidTags(descriptor.template!.content), {
    onError: (error) => parseErrors.push(error as { message: string }),
  })
  assert.deepEqual(parseErrors.map((error) => error.message), [], '模板 AST 解析报错')
  return ast
}
const staticClass = (node: TemplateNode): string => {
  const prop = (node.props ?? []).find((item) => item.name === 'class')
  return typeof prop?.value?.content === 'string' ? prop.value.content : ''
}
const classTokens = (node: TemplateNode) => staticClass(node).split(/\s+/).filter(Boolean)
const elementChildren = (node: TemplateNode) => (node.children ?? []).filter((child) => child.type === 1)
const walk = (node: TemplateNode, visit: (item: TemplateNode) => void): void => {
  visit(node)
  for (const child of elementChildren(node)) walk(child, visit)
}
const directiveOf = (node: TemplateNode, name: string, argument?: string) =>
  (node.props ?? []).find((prop: any) => {
    if (prop.type !== 7 || prop.name !== name) return false
    return argument === undefined ? true : prop.arg?.content === argument
  })
const expressionOf = (node: TemplateNode, name: string, argument?: string): string => {
  const directive = directiveOf(node, name, argument)
  return typeof directive?.exp?.content === 'string' ? directive.exp.content : ''
}
const bindingsOf = (node: TemplateNode): Record<string, string> => {
  const bindings: Record<string, string> = {}
  for (const prop of node.props ?? []) {
    if (prop.type !== 7 || prop.name !== 'bind') continue
    const argument = prop.arg?.content
    if (typeof argument !== 'string') continue
    bindings[argument] = String(prop.exp?.content ?? '')
  }
  return bindings
}
const handlersOf = (node: TemplateNode): Record<string, string> => {
  const handlers: Record<string, string> = {}
  for (const prop of node.props ?? []) {
    if (prop.type !== 7 || prop.name !== 'on') continue
    const argument = prop.arg?.content
    if (typeof argument !== 'string') continue
    handlers[argument] = String(prop.exp?.content ?? '')
  }
  return handlers
}

const findStatusPanel = (): TemplateNode => {
  const root = parseTemplate()
  const panels: TemplateNode[] = []
  walk(root, (node) => {
    if (node.type !== 1) return
    const tokens = classTokens(node)
    if (tokens.includes('surface-panel') && tokens.includes('data-panel')) panels.push(node)
  })
  assert.equal(panels.length, 1, `应只有一块 .surface-panel.data-panel，实际 ${panels.length}`)
  return panels[0]
}
const findStatusTable = (panel: TemplateNode): TemplateNode => {
  const tables: TemplateNode[] = []
  walk(panel, (node) => {
    if (node.tag === 'table' && classTokens(node).includes('board-test-status-table')) tables.push(node)
  })
  assert.equal(tables.length, 1, `应恰好一张制程段状态表，实际 ${tables.length}`)
  return tables[0]
}

/** 执行组件里「补白行数」那段真实代码（不是文本匹配）。 */
const runPadLogic = (options: { loading: boolean; pageRows: number; pageSize?: number }) => {
  const code = toJs(sliceBetween(viewSource, 'const statusPadRowCount = computed', 'const {\n  showExitFullscreen'))
  assert.ok(code.includes('statusPadRowCount'), '切出来的代码里没有 statusPadRowCount，切分锚点已失效')
  const context = vm.createContext({
    computed: (fn: () => unknown) => ({ get value() { return fn() } }),
    statusPanelLoading: { value: options.loading },
    pagedTestStatusData: { value: new Array(options.pageRows).fill(null) },
    BOARD_TEST_STATUS_PAGE_SIZE: options.pageSize ?? 20,
  })
  vm.runInContext(`${code}\nglobalThis.extracted = { statusPadRowCount }`, context)
  return (context as unknown as { extracted: { statusPadRowCount: { value: number } } }).extracted.statusPadRowCount.value
}

/** 执行组件里「每页条数 / 一屏行数」两个常量，确认同源。 */
const runPageSizeConstants = () => {
  const code = toJs(sliceBetween(viewSource, 'const BOARD_TEST_STATUS_VISIBLE_BODY_ROWS', '/** 制程段状态表的列数'))
  const context = vm.createContext({})
  vm.runInContext(
    `${code}
globalThis.extracted = { BOARD_TEST_STATUS_VISIBLE_BODY_ROWS, BOARD_TEST_STATUS_PAGE_SIZE }`,
    context,
  )
  return (context as unknown as {
    extracted: { BOARD_TEST_STATUS_VISIBLE_BODY_ROWS: number; BOARD_TEST_STATUS_PAGE_SIZE: number }
  }).extracted
}

// ══ G1：分页逻辑（真实组合式函数）═════════════════════════════════════════════════════
test('G1 每页 20 条：切片边界正确、页码夹紧、非法输入复原（跑真实的 useFeederTablePagination）', async () => {
  const rows = Array.from({ length: 45 }, (_, index) => ({ id: index }))
  const source = ref(rows)
  const pageSize = ref(20)
  const pagination = useFeederTablePagination(source, pageSize, { autoAdvance: false })

  assert.equal(pagination.totalPages.value, 3, '45 条 / 20 一页 = 3 页')
  assert.equal(pagination.currentPage.value, 1)
  assert.deepEqual(
    pagination.paginatedItems.value.map((row) => row.id),
    Array.from({ length: 20 }, (_, index) => index),
    '第一页 = 0..19（一屏 20 条）',
  )

  pagination.handleNextPage()
  assert.equal(pagination.currentPage.value, 2)
  assert.deepEqual(
    pagination.paginatedItems.value.map((row) => row.id),
    Array.from({ length: 20 }, (_, index) => index + 20),
    '第二页 = 20..39，与第一页不重叠',
  )
  assert.equal(pagination.pageInput.value, '2', '页码输入框跟随翻页')

  pagination.handleNextPage()
  assert.equal(pagination.currentPage.value, 3)
  assert.equal(pagination.paginatedItems.value.length, 5, '末页只剩 5 条')
  assert.deepEqual(pagination.paginatedItems.value.map((row) => row.id), [40, 41, 42, 43, 44])

  pagination.handleNextPage()
  assert.equal(pagination.currentPage.value, 3, '末页再点「下一页」不得越界')

  pagination.handleLastPage()
  assert.equal(pagination.currentPage.value, 3)
  pagination.handleFirstPage()
  assert.equal(pagination.currentPage.value, 1)
  pagination.handlePreviousPage()
  assert.equal(pagination.currentPage.value, 1, '首页再点「上一页」不得越界')

  // 手输页码：合法值跳转、越界夹紧、非数字复原。
  pagination.pageInput.value = '3'
  pagination.commitPageInput()
  assert.equal(pagination.currentPage.value, 3)
  pagination.pageInput.value = '99'
  pagination.commitPageInput()
  assert.equal(pagination.currentPage.value, 3, '输入 99 夹到末页')
  assert.equal(pagination.pageInput.value, '3', '夹紧后输入框回填真实页码')
  pagination.pageInput.value = 'abc'
  pagination.commitPageInput()
  assert.equal(pagination.currentPage.value, 3, '非数字不改变页码')
  assert.equal(pagination.pageInput.value, '3', '非数字后输入框复原')

  // 数据变少 → 页码夹到新末页（不会停在已经不存在的页上）。
  source.value = rows.slice(0, 7)
  await nextTick()
  assert.equal(pagination.totalPages.value, 1)
  assert.equal(pagination.currentPage.value, 1)
  assert.equal(pagination.paginatedItems.value.length, 7)

  // 数据清空 → 仍显示 1 页（空态由表格自己画），页码回到 1。
  source.value = []
  await nextTick()
  assert.equal(pagination.totalPages.value, 1)
  assert.equal(pagination.paginatedItems.value.length, 0)

  // 页大小改变时同样夹紧。
  source.value = rows
  pageSize.value = 20
  await nextTick()
  pagination.handleLastPage()
  assert.equal(pagination.currentPage.value, 3)
  pageSize.value = 50
  await nextTick()
  assert.equal(pagination.totalPages.value, 1)
  assert.equal(pagination.currentPage.value, 1, '页大小变大后页码必须收回范围内')
})

// ══ G2：每页条数 / 一屏行数同源 + 补白行 ════════════════════════════════════════════
test('G2 每页条数与一屏行数同源（20），补白行把表体补满整页且加载态不补', () => {
  const constants = runPageSizeConstants()
  assert.equal(constants.BOARD_TEST_STATUS_VISIBLE_BODY_ROWS, 20, '一屏行数仍是 20（既有契约）')
  assert.equal(
    constants.BOARD_TEST_STATUS_PAGE_SIZE,
    constants.BOARD_TEST_STATUS_VISIBLE_BODY_ROWS,
    '每页条数必须等于一屏行数，否则第二页会有行被滚出可视区',
  )

  assert.equal(runPadLogic({ loading: false, pageRows: 20 }), 0, '整页 20 条时不需要补白行')
  assert.equal(runPadLogic({ loading: false, pageRows: 5 }), 15, '末页 5 条 → 补 15 行，仍是 20 行')
  assert.equal(runPadLogic({ loading: false, pageRows: 0 }), 19, '空态那 1 行「暂无…」之外补 19 行')
  assert.equal(runPadLogic({ loading: true, pageRows: 0 }), 0, '加载态已铺满 20 行骨架，不能再补')
  assert.equal(runPadLogic({ loading: true, pageRows: 5 }), 0, '加载态一律不补')
})

// ══ G3：模板结构 ══════════════════════════════════════════════════════════════════════
test('G3 表体渲染分页切片、空态挂在分页行数上、补白行存在、分页器在面板最底部', () => {
  const panel = findStatusPanel()
  const table = findStatusTable(panel)
  const bodies = elementChildren(table).filter((child) => child.tag === 'tbody')
  assert.equal(bodies.length, 1, '制程段状态表应恰好一个表体')
  const body = bodies[0]

  const dataRow = elementChildren(body).find((child) => expressionOf(child, 'for').includes('pagedTestStatusData'))
  assert.ok(dataRow, '数据行必须渲染分页切片（pagedTestStatusData），不能整表一次画完')
  assert.equal(
    elementChildren(body).some((child) => expressionOf(child, 'for').includes('filteredTestStatusData')),
    false,
    '不得再直接渲染筛选后的全量列表（那就是没分页）',
  )

  const emptyRow = elementChildren(body).find((child) => classTokens(child).includes('empty-row'))
  assert.ok(emptyRow, '缺少空态行')
  assert.equal(
    expressionOf(emptyRow!, 'else-if').replace(/\s+/g, ''),
    'pagedTestStatusData.length===0',
    '空态必须判断分页后的行数（筛选后非空但当前页越界时，组件已把页码夹回有效页）',
  )

  const padRow = elementChildren(body).find((child) => classTokens(child).includes('status-pad-row'))
  assert.ok(padRow, '缺少补白行（末页/空态补满整页，行高才不会跳）')
  assert.equal(
    expressionOf(padRow!, 'for').replace(/\s+/g, ' ').trim(),
    'padIndex in statusPadRowCount',
    '补白行数必须来自 statusPadRowCount',
  )
  const padHidden = (padRow!.props ?? []).find((prop: any) => prop.name === 'aria-hidden')
  assert.equal(padHidden?.value?.content, 'true', '补白行必须对读屏隐藏')
  const padCells = elementChildren(padRow!).filter((child) => child.tag === 'td')
  assert.equal(padCells.length, 1, '补白行应只有一个 td 模板（列靠 v-for 展开）')
  assert.equal(
    expressionOf(padCells[0], 'for').replace(/\s+/g, ' ').trim(),
    'columnIndex in BOARD_TEST_STATUS_COLUMN_COUNT',
    '补白行的列数必须与真实行列数同源',
  )

  // 分页器：面板的最后一个元素子节点（底部），前面紧跟弹性空档（贴底）。
  const panelChildren = elementChildren(panel)
  const pager = panelChildren[panelChildren.length - 1]
  assert.equal(
    classTokens(pager).includes('data-panel-pagination'),
    true,
    `分页器必须是面板的最后一个子元素（底部），实际最后一个是 <${pager.tag}>`,
  )
  assert.equal(pager.tag, 'FeederDetailTablePagination', '分页器必须用飞达看板那套共享组件')
  const spacer = panelChildren[panelChildren.length - 2]
  assert.ok(
    classTokens(spacer).includes('data-panel-pagination-spacer'),
    '分页器前面必须有弹性空档（负责把它压到面板底边）',
  )

  const bindings = bindingsOf(pager)
  assert.equal(bindings['current-page'], 'statusPage')
  assert.equal(bindings['total-pages'], 'statusPageCount')
  assert.equal(bindings['page-input'], 'statusPageInput')
  assert.equal(bindings.disabled, 'statusPanelLoading', '加载中分页器要禁用')
  const labelProp = (pager.props ?? []).find((prop: any) => prop.name === 'label')
  assert.equal(labelProp?.value?.content, '制程段状态列表分页', '分页器需要可读的 aria-label')
  assert.deepEqual(
    handlersOf(pager),
    {
      'update:page-input': 'statusPageInput = $event',
      first: 'handleStatusFirstPage',
      previous: 'handleStatusPreviousPage',
      next: 'handleStatusNextPage',
      last: 'handleStatusLastPage',
      commit: 'commitStatusPageInput',
    },
    '六个事件必须全部接上（缺一个按钮就点不动）',
  )
})

// ══ G4：行高固定 ══════════════════════════════════════════════════════════════════════
test('G4 行高固定：由 targetBodyRowCount 常量算出，补白行与数据行同高，表格不得自己声明行高', () => {
  const snapOptions = sliceBetween(viewSource, 'statusTableRowSnap = attachDetailTableRowSnap(wrap, {', '\n  wrap.dataset.detailRowSnap')
  assert.match(
    snapOptions,
    /targetBodyRowCount:\s*BOARD_TEST_STATUS_VISIBLE_BODY_ROWS/,
    '必须继续传 targetBodyRowCount（行高 = floor(可用高度/21)，与真实行数无关，数据少时不会被拉高）',
  )
  // 行高变量链路：hook 写到 wrapper → 表格只读不写（自己声明会把行内值覆盖掉，见 2026-09-24 R25）。
  assert.equal(
    /--board-test-status-row-height:\s*\d+px/.test(viewSource),
    false,
    '表格不得自己声明行高变量（会覆盖 hook 写在 .table-wrapper 上的行内值）',
  )

  const { descriptor } = parseSfc(viewSource)
  const root = postcss.parse(descriptor.styles.map((style) => style.content).join('\n'))
  const declarationsFor = (selector: string) => {
    const found: Record<string, string> = {}
    root.walkRules((rule) => {
      if (rule.selector.trim() !== selector) return
      rule.walkDecls((declaration) => {
        found[declaration.prop] = declaration.value
      })
    })
    return found
  }
  const rowDecls = declarationsFor('.main-content .board-test-status-table :is(th, td)')
  assert.match(
    rowDecls.height ?? '',
    /var\(--board-test-status-row-height/,
    '单元格高度必须来自行高变量（固定像素档），不得用百分比/auto 撑满',
  )
  const padDecls = declarationsFor('.status-pad-row td')
  assert.equal(
    padDecls.height,
    undefined,
    '补白行不得单独声明高度（必须继承与数据行同一个行高变量）',
  )
  assert.equal(
    /\.board-test-status-table\s*\{[^}]*height:\s*(100%|auto)/.test(
      descriptor.styles.map((style) => style.content).join('\n'),
    ),
    false,
    '表格不得声明 height: 100%/auto（否则行会被拉高填满表体）',
  )
})

// ══ G5：布局预算（分页器不吃表体高度 / 贴底不用 auto 外边距）══════════════════════════
test('G5 可用高度扣掉分页器，贴底靠弹性空档（不用 margin-top: auto，否则每次刷新会抖 0~20px）', () => {
  const snapOptions = sliceBetween(viewSource, 'statusTableRowSnap = attachDetailTableRowSnap(wrap, {', '\n  wrap.dataset.detailRowSnap')
  assert.match(
    snapOptions,
    /excludeSelectors:\s*\[[^\]]*'\.section-heading'[^\]]*'\.data-panel-pagination'/,
    '可用高度必须扣掉分页器，否则表体会把分页器顶出面板（overflow:hidden）',
  )
  assert.equal(
    snapOptions.includes('.data-panel-pagination-spacer'),
    false,
    '弹性空档不得进 excludeSelectors（它是用来吸收余量的，不是固定预算）',
  )

  const { descriptor } = parseSfc(viewSource)
  const root = postcss.parse(descriptor.styles.map((style) => style.content).join('\n'))
  const collected: Record<string, Record<string, string>> = {}
  root.walkRules((rule) => {
    const selector = rule.selector.trim()
    if (!selector.includes('data-panel-pagination')) return
    collected[selector] = collected[selector] ?? {}
    rule.walkDecls((declaration) => {
      collected[selector][declaration.prop] = declaration.value
    })
  })

  const pager = collected['.data-panel .data-panel-pagination']
  assert.ok(pager, '缺少分页器的定位样式（.data-panel .data-panel-pagination）')
  assert.equal(pager['justify-content'], 'flex-start', '分页器必须左对齐（底部左侧）')
  assert.equal(pager.flex, '0 0 auto', '分页器不得被压缩')
  assert.equal(pager['margin-top'], undefined, '不得用 margin-top: auto 贴底（会被 blockHeight() 算进可用高度而抖动）')

  const spacer = collected['.data-panel-pagination-spacer']
  assert.ok(spacer, '缺少弹性空档样式')
  assert.match(spacer.flex ?? '', /^1 1 (0|0%)$/, '空档必须可伸缩（flex: 1 1 0）')
})

// ══ G6：飞达看板回归（默认仍自动翻页）════════════════════════════════════════════════
test('G6 飞达保养预警看板的分页行为不变：默认自动轮播，只有本看板显式关掉', () => {
  const composable = read(COMPOSABLE_PATH)
  assert.match(
    composable,
    /autoAdvance\?: boolean/,
    '组合式函数必须暴露 autoAdvance 选项',
  )
  assert.match(
    composable,
    /options\.autoAdvance === false \? null : useBoardCarousel\(advancePage\)/,
    '默认（不传）必须仍然挂载 useBoardCarousel，否则飞达看板会丢掉 15s 自动轮播',
  )
  // 飞达的三个表格调用点都不许传第三个参数（保持默认自动轮播）。
  const feederSource = read(FEEDER_PATH)
  const calls = feederSource.match(/useFeederTablePagination\([^)]*\)/g) ?? []
  assert.equal(calls.length, 3, `飞达看板应有 3 处调用，实际 ${calls.length}`)
  for (const call of calls) {
    assert.equal(
      /autoAdvance/.test(call),
      false,
      `飞达看板的分页不得关掉自动轮播：${call}`,
    )
  }
  // 本看板显式关闭。
  assert.match(
    viewSource,
    /useFeederTablePagination\(filteredTestStatusData, statusPageSize, \{ autoAdvance: false \}\)/,
    '本看板必须显式 autoAdvance: false（值班盯的列表不自动翻页）',
  )
})

// ══ G7：Chrome 70 安全 ════════════════════════════════════════════════════════════════
test('G7 分页器新增样式在 Chrome 70 上可解析（不用 flex gap / max() / min() / 逻辑属性）', () => {
  const { descriptor } = parseSfc(viewSource)
  const root = postcss.parse(descriptor.styles.map((style) => style.content).join('\n'))
  const offenders: string[] = []
  root.walkRules((rule) => {
    const selector = rule.selector.trim()
    if (!selector.includes('data-panel-pagination')) return
    rule.walkDecls((declaration) => {
      if (/^(row-|column-)?gap$/.test(declaration.prop)) offenders.push(`${selector} { ${declaration.prop} }`)
      if (/\bmax\(/.test(declaration.value) || /\bmin\(/.test(declaration.value)) {
        offenders.push(`${selector} { ${declaration.prop}: ${declaration.value} }`)
      }
      if (/^(padding|margin|border|inset)-(inline|block)/.test(declaration.prop)) {
        offenders.push(`${selector} { ${declaration.prop} }`)
      }
    })
  })
  assert.deepEqual(offenders, [], `以下声明在 Chrome 70 内核上会失效：${offenders.join(' / ')}`)

  // 分页器组件的禁用逻辑仍在（边界上按钮要灰掉）。
  const pagerSource = read(PAGER_PATH)
  assert.match(pagerSource, /:disabled="disabled \|\| currentPage <= 1"/, '「首页/上一页」在首页必须禁用')
  assert.match(pagerSource, /:disabled="disabled \|\| currentPage >= totalPages"/, '「下一页/末页」在末页必须禁用')
})

for (const item of queue) {
  try {
    await item.fn()
    results.push({ name: item.name, ok: true })
  } catch (error) {
    results.push({ name: item.name, ok: false, message: error instanceof Error ? error.message : String(error) })
  }
}

const failed = results.filter((item) => !item.ok)
for (const item of results) {
  // eslint-disable-next-line no-console -- 回归脚本的用例输出
  console.log(item.ok ? `✓ ${item.name}` : `✗ ${item.name}: ${item.message}`)
}
if (failed.length > 0) {
  process.exitCode = 1
  throw new Error(`${failed.length} KBN-15 列表分页器 test(s) failed`)
}
// eslint-disable-next-line no-console -- 回归脚本的汇总行
console.log(`\nKBN-15 制程段状态列表分页器回归通过：${results.length} 项（分页 / 行数 / 模板 / 行高 / 预算 / 飞达回归 / 兼容），不启动浏览器`)
