/**
 * KBN-15 板测制程段测试状态监控看板「制程段状态监控」面板加载态回归（不启动浏览器）。
 *
 * 用户口径（2026-10-23，原话）：
 *   「板测制程段测试状态监控看板 给 surface-panel data-panel 增加 loading 动画
 *     现在用户在明细版和简化版之间进行切换 列表会先出现暂无数据提示 然后才显示获取到的数据
 *     这样会让用户体验感降低」。
 *
 * 根因（本轮查证）：`src/views/Portal.vue` 用 `dashboardRenderKey`（含 `mode` 与整包
 * `confirmedPreviewQuery`）当 `<component :key>`，切一次「简化版/明细版」= **整个看板组件重建**
 * （全屏路由同理，`currentDashboardComponent.value = null` 后再 `router.push`）。
 * 重建后本组件 `testStatusData` 从 `[]` 起步、快照 hook 重新拉取，那一个往返里 tbody 就是 0 行，
 * 旧实现直接命中「暂无板测状态数据」分支 —— 于是「先暂无、后有数据」。
 * 注意 `boardTestSnapshotScopeKey` 不含 `mode`，后端本不必重查，但前端重建后仍要等一次 RTT，
 * 所以吸收这个空窗的只有 UI 层（骨架行 / 加载提示）。
 *
 * 钉住 6 类不变量：
 *   F1 加载态判定：只有「API 模式 + 阶段属于 loading/warming/queue_busy + 当前 0 行」才算加载中；
 *      ready / empty / error / cancelled / idle 与「已有行」一律不算（不遮挡真实数据）。
 *   F2 空态让位：模板里骨架分支是 `v-if="statusPanelLoading"`，空态是 `v-else-if`，
 *      且骨架分支在前 —— 「暂无板测状态数据」不可能在加载中渲染。
 *   F3 几何一致：骨架 20 行（= 真实行数）× 11 列（= 表列数 / 空态 colspan），加载态与数据态等高。
 *   F4 动画存在：骨架格复用全局 `.dashboard-skeleton`（工业风渐变 + 微光），标题栏有转圈提示。
 *   F5 Chrome 70 安全：新样式不用 flex `gap` / `max()` / `min()` / 逻辑属性，只有 `calc()`/`var()`。
 *   F6 无障碍：`role="status"` + `aria-live`、骨架行 `aria-hidden`、表格 `aria-busy`。
 *
 * 运行：`npm run test:kbn15-loading`
 */
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import vm from 'node:vm'
import postcss from 'postcss'
import ts from 'typescript'
import { parse as parseSfc } from '@vue/compiler-sfc'
import { baseParse } from '@vue/compiler-dom'
import type { DashboardSnapshotPhase } from '../src/utils/dashboardSnapshotStatus.ts'

const results: Array<{ name: string; ok: boolean; message?: string }> = []

function test(name: string, fn: () => void): void {
  try {
    fn()
    results.push({ name, ok: true })
  } catch (error) {
    results.push({ name, ok: false, message: error instanceof Error ? error.message : String(error) })
  }
}

const read = (path: string) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8')
const VIEW_PATH = 'src/views/dashboard/BoardTestStatusDashboard.vue'
const viewSource = read(VIEW_PATH)

const sliceBetween = (source: string, startMarker: string, endMarker: string) => {
  const start = source.indexOf(startMarker)
  const end = source.indexOf(endMarker, start)
  assert.ok(start >= 0, `找不到起点：${startMarker}`)
  assert.ok(end > start, `找不到终点：${endMarker}`)
  return source.slice(start, end)
}

const toJs = (code: string) => ts.transpileModule(code, { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText

/** 模板 AST 小工具（与 KBN-01 / KBN-08 的回归脚本同一套写法）。 */
type TemplateNode = { type: number; tag?: string; props?: any[]; children?: TemplateNode[] }

/**
 * 本文件的 `<col>` 是既有写法（没写自闭合），`compiler-dom` 的 baseParse 会报
 * `MISSING_END_TAG`（与本次改动无关、SFC 编译本身不报错）。先给空元素补 `/` 再解析，
 * 解析后仍要求 0 错误 —— 这样本轮新增的标记写错依旧会被抓到。
 */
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
/** 取指令（`v-if` / `v-else-if` / `:prop` …）；模板 AST 里 `v-if` 的 name 是 `if`、`:x` 是 bind。 */
const directiveOf = (node: TemplateNode, name: string, argument?: string) =>
  (node.props ?? []).find((prop: any) => {
    if (prop.type !== 7 || prop.name !== name) return false
    return argument === undefined ? true : prop.arg?.content === argument
  })
const expressionOf = (node: TemplateNode, name: string, argument?: string): string => {
  const directive = directiveOf(node, name, argument)
  return typeof directive?.exp?.content === 'string' ? directive.exp.content : ''
}

/** 找到「制程段状态监控」那块 `.surface-panel.data-panel`（用户点名的面板）。 */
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

/** 执行组件里「加载态判定」那段真实代码（不是文本匹配）。 */
const runLoadingLogic = (options: {
  apiMode: boolean
  phase: DashboardSnapshotPhase
  rows: number
}) => {
  const code = toJs(sliceBetween(viewSource, 'const STATUS_PANEL_PENDING_PHASES', 'const {\n  showExitFullscreen'))
  assert.ok(code.includes('statusPanelLoading'), '切出来的代码里没有 statusPanelLoading，切分锚点已失效')
  const context = vm.createContext({
    computed: (fn: () => unknown) => ({ get value() { return fn() } }),
    apiMode: options.apiMode,
    apiDisplay: { phase: { value: options.phase } },
    filteredTestStatusData: { value: new Array(options.rows).fill(null) },
    BOARD_TEST_STATUS_VISIBLE_BODY_ROWS: 20,
    BOARD_TEST_STATUS_COLUMN_COUNT: 11,
  })
  vm.runInContext(
    `${code}
globalThis.extracted = { statusPanelLoading, statusSkeletonRows, BOARD_TEST_STATUS_COLUMN_COUNT }`,
    context,
  )
  const extracted = (context as unknown as {
    extracted: { statusPanelLoading: { value: boolean }; statusSkeletonRows: number; BOARD_TEST_STATUS_COLUMN_COUNT: number }
  }).extracted
  return {
    loading: extracted.statusPanelLoading.value,
    skeletonRows: extracted.statusSkeletonRows,
    columns: extracted.BOARD_TEST_STATUS_COLUMN_COUNT,
  }
}

// ══ F1：加载态判定 ═══════════════════════════════════════════════════════════════════
test('F1 只有「API 模式 + 还在等数 + 一行都没有」才算加载中', () => {
  const pendingPhases: DashboardSnapshotPhase[] = ['loading', 'warming', 'queue_busy']
  const otherPhases: DashboardSnapshotPhase[] = ['idle', 'ready', 'empty', 'error', 'cancelled']
  for (const phase of pendingPhases) {
    assert.equal(
      runLoadingLogic({ apiMode: true, phase, rows: 0 }).loading,
      true,
      `phase=${phase} 且 0 行时必须显示加载态（切模式重建后正是这个窗口）`,
    )
  }
  for (const phase of otherPhases) {
    assert.equal(
      runLoadingLogic({ apiMode: true, phase, rows: 0 }).loading,
      false,
      `phase=${phase} 不是「还在等数」，不得再画骨架`,
    )
  }
  // 已经有真实行 → 任何阶段都不许用骨架盖掉数据（refresh / 轮询期间也不闪）。
  for (const phase of [...pendingPhases, ...otherPhases]) {
    assert.equal(
      runLoadingLogic({ apiMode: true, phase, rows: 5 }).loading,
      false,
      `phase=${phase} 且已有 5 行时不得显示加载态`,
    )
  }
  // Mock / WebSocket 模式（非 API）：数据本地即时给出，永远不进加载态。
  for (const phase of ['idle', 'loading'] as DashboardSnapshotPhase[]) {
    assert.equal(
      runLoadingLogic({ apiMode: false, phase, rows: 0 }).loading,
      false,
      `非 API 模式（phase=${phase}）不得显示加载态`,
    )
  }
  // 空快照（后端确实没有数据）仍走「暂无数据」，不是加载态。
  assert.equal(runLoadingLogic({ apiMode: true, phase: 'empty', rows: 0 }).loading, false)
})

// ══ F2：空态让位给加载态（模板结构） ═════════════════════════════════════════════════
test('F2 骨架分支在前、空态是 v-else-if：加载中不可能出现「暂无板测状态数据」', () => {
  const panel = findStatusPanel()
  // 面板里还有「最近20条 SN 明细」那张表，这里只取 `.board-test-status-table` 的表体。
  const statusTables: TemplateNode[] = []
  walk(panel, (node) => {
    if (node.tag === 'table' && classTokens(node).includes('board-test-status-table')) statusTables.push(node)
  })
  assert.equal(statusTables.length, 1, `面板里应恰好一张制程段状态表，实际 ${statusTables.length}`)
  const bodies = elementChildren(statusTables[0]).filter((child) => child.tag === 'tbody')
  assert.equal(bodies.length, 1, '制程段状态表应恰好一个表体')
  const body = bodies[0]

  const skeletonBranch = elementChildren(body).find((child) => expressionOf(child, 'if') === 'statusPanelLoading')
  assert.ok(skeletonBranch, '表体缺少 `v-if="statusPanelLoading"` 的骨架分支')
  assert.equal(skeletonBranch!.tag, 'template', '骨架分支应是 <template> 里 v-for 出多行')

  const emptyRow = elementChildren(body).find((child) => classTokens(child).includes('empty-row'))
  assert.ok(emptyRow, '表体缺少空态行（.empty-row）')
  assert.equal(
    expressionOf(emptyRow!, 'else-if'),
    // 2026-10-23 加入分页器后，这里的判据换成「当前页没有行」（筛选后非空但页码越界时组件已夹回有效页）；
    // 语义不变：仍然只表达「真的没有数据」，且仍然挂在骨架分支之后。
    'pagedTestStatusData.length === 0',
    '空态行必须挂在骨架分支之后（v-else-if），且条件只表达「真的没有数据」',
  )
  assert.equal(
    expressionOf(emptyRow!, 'if'),
    '',
    '空态行不得再用独立的 v-if（那会和加载态同时成立，先闪「暂无数据」）',
  )

  const bodyChildren = elementChildren(body)
  assert.ok(
    bodyChildren.indexOf(skeletonBranch!) < bodyChildren.indexOf(emptyRow!),
    '骨架分支必须排在空态行之前',
  )
  // 数据行仍是独立的 v-for（不受加载态影响；分页后渲染当页切片）。
  const dataRow = bodyChildren.find((child) => expressionOf(child, 'for').includes('pagedTestStatusData'))
  assert.ok(dataRow, '数据行 v-for 不得被加载态改动')
})

// ══ F3：几何一致（骨架 20 行 × 11 列） ════════════════════════════════════════════════
test('F3 骨架 20 行 × 11 列，与真实行数/空态 colspan 同源，切数据不跳动', () => {
  const logic = runLoadingLogic({ apiMode: true, phase: 'loading', rows: 0 })
  assert.equal(logic.skeletonRows, 20, '骨架行数必须等于真实行数（BOARD_TEST_STATUS_VISIBLE_BODY_ROWS）= 20')
  assert.equal(logic.columns, 11, '骨架列数必须等于表列数 = 11')

  const panel = findStatusPanel()
  let skeletonRow: TemplateNode | undefined
  let skeletonCell: TemplateNode | undefined
  walk(panel, (node) => {
    if (classTokens(node).includes('status-skeleton-row')) skeletonRow = node
    if (classTokens(node).includes('status-skeleton-cell')) skeletonCell = node
  })
  assert.ok(skeletonRow, '缺少骨架行 class（.status-skeleton-row）')
  assert.equal(
    expressionOf(skeletonRow!, 'for').replace(/\s+/g, ' ').trim(),
    'rowIndex in statusSkeletonRows',
    '骨架行必须按 statusSkeletonRows 渲染（与真实行数同一个常量）',
  )
  const cellHost = (skeletonRow!.children ?? []).find((child) => child.type === 1 && child.tag === 'td')
  assert.ok(cellHost, '骨架行里没有单元格')
  assert.equal(
    expressionOf(cellHost!, 'for').replace(/\s+/g, ' ').trim(),
    'columnIndex in BOARD_TEST_STATUS_COLUMN_COUNT',
    '骨架单元格必须按列数常量渲染',
  )
  assert.ok(skeletonCell, '缺少骨架格（.status-skeleton-cell）')
  assert.ok(
    classTokens(skeletonCell!).includes('dashboard-skeleton'),
    '骨架格必须带上全局 .dashboard-skeleton（渐变 + 微光动画由它提供）',
  )

  // 空态 colspan 与列数同源：硬编码 11 会与表头列数脱钩。
  let emptyRow: TemplateNode | undefined
  walk(panel, (node) => {
    if (classTokens(node).includes('empty-row')) emptyRow = node
  })
  assert.ok(emptyRow, '缺少空态行')
  const colspanHost = (emptyRow!.children ?? []).find((child) => child.type === 1 && child.tag === 'td')
  assert.ok(colspanHost, '空态行里没有单元格')
  assert.equal(
    expressionOf(colspanHost!, 'bind', 'colspan'),
    'BOARD_TEST_STATUS_COLUMN_COUNT',
    '空态 colspan 必须复用列数常量',
  )
})

// ══ F4：动画存在（骨架微光 + 标题栏转圈） ═════════════════════════════════════════════
test('F4 加载动画：骨架微光 + 顶栏转圈，且尊重 prefers-reduced-motion', () => {
  const { descriptor } = parseSfc(viewSource)
  const css = descriptor.styles.map((style) => style.content).join('\n')
  const root = postcss.parse(css)

  const declarations = (selector: string) => {
    const found: Record<string, string> = {}
    root.walkRules((rule) => {
      if (rule.selector.trim() !== selector) return
      rule.walkDecls((declaration) => {
        found[declaration.prop] = declaration.value
      })
    })
    return found
  }

  const spinner = declarations('.panel-loading-hint__spinner')
  assert.match(spinner.animation ?? '', /board-test-loading-spin/, '转圈提示缺少 animation')
  assert.equal(spinner['border-radius'], '50%')
  assert.match(spinner['border-top-color'] ?? '', /currentColor/, '转圈要用 currentColor 取主题色（不用 color-mix）')

  let spinKeyframes = 0
  let reducedMotionBlock = ''
  root.walkAtRules((atRule) => {
    if (atRule.name === 'keyframes' && atRule.params === 'board-test-loading-spin') spinKeyframes += 1
    if (atRule.name === 'media' && atRule.params.includes('prefers-reduced-motion')) reducedMotionBlock = atRule.toString()
  })
  assert.equal(spinKeyframes, 1, '缺少 @keyframes board-test-loading-spin')
  assert.match(reducedMotionBlock, /\.status-skeleton-cell\s*\{\s*animation:\s*none;/, '降级动效下骨架必须停掉流光')
  assert.match(reducedMotionBlock, /\.panel-loading-hint__spinner/, '降级动效下转圈要放慢而不是继续高速转')

  // 骨架格的尺寸与行高挂钩（不是写死的像素），换分辨率/换画布仍然居中；
  // 上一行是 chrome70 静态回退，两行都要在。
  const cell = declarations('.status-skeleton-cell')
  assert.match(cell.height ?? '', /calc\(var\(--board-test-status-row-height/, '骨架格高度必须跟随行高变量')
  assert.match(cell.width ?? '', /%$/, '骨架格宽度用百分比（随列宽伸缩）')
})

// ══ F5：Chrome 70 安全 ════════════════════════════════════════════════════════════════
test('F5 新增样式在 Chrome 70 上可解析（不用 flex gap / max() / min() / 逻辑属性）', () => {
  const { descriptor } = parseSfc(viewSource)
  const css = descriptor.styles.map((style) => style.content).join('\n')
  const root = postcss.parse(css)
  const watched = ['.panel-loading-hint', '.panel-loading-hint__spinner', '.status-skeleton-cell']
  const offenders: string[] = []
  root.walkRules((rule) => {
    const selector = rule.selector.trim()
    if (!selector.includes('panel-loading-hint') && !selector.includes('status-skeleton')) return
    rule.walkDecls((declaration) => {
      const value = declaration.value
      if (declaration.prop === 'gap' || declaration.prop === 'row-gap' || declaration.prop === 'column-gap') {
        offenders.push(`${selector} { ${declaration.prop} }`)
      }
      if (/\bmax\(/.test(value) || /\bmin\(/.test(value)) {
        offenders.push(`${selector} { ${declaration.prop}: ${value} }`)
      }
      if (/^(padding|margin|border|inset)-(inline|block)/.test(declaration.prop)) {
        offenders.push(`${selector} { ${declaration.prop} }`)
      }
    })
  })
  assert.deepEqual(offenders, [], `以下声明在 Chrome 70 内核上会失效：${offenders.join(' / ')}`)
  assert.ok(watched.length > 0)
  // 骨架行的左右内边距必须是物理属性写法（`padding-inline` 在 Chrome 70 不认）。
  const skeletonCells: Record<string, string> = {}
  root.walkRules((rule) => {
    if (rule.selector.includes('status-skeleton-row') && rule.selector.includes('td')) {
      rule.walkDecls((declaration) => {
        skeletonCells[declaration.prop] = declaration.value
      })
    }
  })
  assert.equal(skeletonCells['padding-left'], '6px')
  assert.equal(skeletonCells['padding-right'], '6px')
})

// ══ F6：无障碍 ════════════════════════════════════════════════════════════════════════
test('F6 读屏：加载提示 role=status 播报一次、骨架行对读屏隐藏、表格 aria-busy', () => {
  const panel = findStatusPanel()

  let hint: TemplateNode | undefined
  let skeletonRow: TemplateNode | undefined
  let table: TemplateNode | undefined
  walk(panel, (node) => {
    if (node.type !== 1) return
    if (classTokens(node).includes('panel-loading-hint')) hint = node
    if (classTokens(node).includes('status-skeleton-row')) skeletonRow = node
    if (node.tag === 'table' && classTokens(node).includes('board-test-status-table')) table = node
  })

  assert.ok(hint, '缺少加载提示（.panel-loading-hint）')
  const roleProp = (hint!.props ?? []).find((prop: any) => prop.name === 'role')
  assert.equal(roleProp?.value?.content, 'status', '加载提示必须是 role="status"')
  assert.equal(expressionOf(hint!, 'bind', 'aria-live'), '', 'aria-live 写成静态属性即可')
  const liveProp = (hint!.props ?? []).find((prop: any) => prop.name === 'aria-live')
  assert.equal(liveProp?.value?.content, 'polite', '加载提示必须 aria-live="polite"')
  assert.equal(expressionOf(hint!, 'if'), 'statusPanelLoading', '加载提示只在加载中渲染')

  assert.ok(skeletonRow, '缺少骨架行')
  const hiddenProp = (skeletonRow!.props ?? []).find((prop: any) => prop.name === 'aria-hidden')
  assert.equal(hiddenProp?.value?.content, 'true', '骨架行必须 aria-hidden（否则读屏会念一堆空单元格）')

  assert.ok(table, '缺少制程段状态表')
  assert.equal(expressionOf(table!, 'bind', 'aria-busy'), 'statusPanelLoading', '表格 aria-busy 必须跟随加载态')
})

const failed = results.filter((item) => !item.ok)
for (const item of results) {
  // eslint-disable-next-line no-console -- 回归脚本的用例输出
  console.log(item.ok ? `✓ ${item.name}` : `✗ ${item.name}: ${item.message}`)
}
if (failed.length > 0) {
  process.exitCode = 1
  throw new Error(`${failed.length} KBN-15 面板加载态 test(s) failed`)
}
// eslint-disable-next-line no-console -- 回归脚本的汇总行
console.log(`\nKBN-15 制程段状态面板加载态回归通过：${results.length} 项（判定 / 模板 / 几何 / 动画 / 兼容 / 无障碍），不启动浏览器`)
