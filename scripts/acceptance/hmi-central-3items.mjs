#!/usr/bin/env node
/**
 * 「HMI-中控 / 通用-中控」0927 六项修改的真实验收（压缩构建 + 真实后端）。
 *
 * 对应规格：`docs/packaging-hmi-3items-20260927.md`
 *   ① 柱状图点击 → 新标签页不再「加载失败」（并入来源看板组织维度）
 *   ② 柱内数值 深灰 + 2px；「累计目标」表示线加粗一倍且与柱等宽（通用-中控 同步改为与柱等宽，R59）
 *   ③ 项目参数信息：固定 5 行完整可见 + 表头固定 + 行高一致 + 超出可滑动
 *   ④ 通用-中控 明细表固定 8 行（不足补空白行、多余上下滚动）
 *   ⑤ 通用-中控 项目参数信息无数据时也要铺满容器的空白网格
 *   ⑥ 通用-中控 点线体跳新标签页不再「加载失败」
 *
 * 纪律（agent.md）：
 *  - 口令只从 `ACC_PASS` 环境变量读，不落盘；
 *  - 被测站点是压缩构建：`npm run build` → `server.cjs`（dist + /api 反代 127.0.0.1:8080）→ 默认 4180；
 *  - 快照 503 `DATA_WARMING_UP` 是缓存预热，不算失败（跳转验收里会退避等待）。
 *
 * 用法：
 *   ACC_USER=admin ACC_PASS=*** node scripts/acceptance/hmi-central-3items.mjs \
 *     --base=http://127.0.0.1:4180 --out=artifacts/hmi-central-3items --viewports=2k,fhd,wxga,hd
 */

import {
  baseUrl,
  ensureDir,
  isIgnorableApiError,
  launch,
  login,
  outDir,
  selectViewports,
  VIEWPORTS,
  writeReport,
} from './lib.mjs'

const E = encodeURIComponent
const BASE = baseUrl()
const OUT = ensureDir(outDir('hmi-central-3items'))

/** 同一条中控 route 在 HMI（示例客户定制 zkkbsscode）与通用（zkkbsscode_longcheer）下都能打开。 */
const CENTRAL_ROUTE_3F_ASSEMBLY = 'kbn03-hz-md3-demoCustomer~b4e3c197-ba4c-4d5f-9260-2a91c32a0f1d'
const CENTRAL_ROUTE_3H_BOARD_TEST = 'kbn03-hz-3hsmt-longcheer~915b2e5c-52a4-4b56-aa3c-d88dc3df23f4'

const BOARDS = {
  /** HMI-中控：三部·2 号楼三楼（组装）——实测该屏有 23F05 / 23F06 两根有数据的柱可点。 */
  packaging: {
    path: '/packaging-production',
    query: {
      customer: '示例客户',
      base: '惠州',
      accountSet: '惠州制造三部库',
      department: '惠州-制造-制造一部【二期2&3楼】',
      workshop: '2号楼三楼生产达成看板（组装）',
      routeId: CENTRAL_ROUTE_3F_ASSEMBLY,
    },
  },
  /** 通用-中控：同一车间（明细 3 行 → 补 5 空白行 = 8 行）。 */
  centralAssembly: {
    path: '/central-control',
    query: {
      customer: '通用',
      base: '惠州',
      accountSet: '惠州-制造-制造三部',
      workshop: '2号楼三楼生产达成看板（组装）',
      routeId: CENTRAL_ROUTE_3F_ASSEMBLY,
    },
  },
  /** 通用-中控：三部三期·三号楼四楼（板测）——明细 9 行 → 只显示 8 行并可上下滚动。 */
  centralBoardTest: {
    path: '/central-control',
    query: {
      customer: '通用',
      base: '惠州',
      accountSet: '惠州-制造-制造三部【三期】',
      workshop: '三号楼四楼SMT(板测)',
      routeId: CENTRAL_ROUTE_3H_BOARD_TEST,
    },
  },
}

const url = (spec) => `${spec.path}?${new URLSearchParams(spec.query).toString()}`

/** 从 Vue 组件树里取每个 `BaseChart` 的 ECharts `getOption()`（生产压缩构建下 `app._instance` 为空）。 */
const CHART_PROBE = `(() => {
  const app = (document.querySelector('#app') || {}).__vue_app__
  if (!app) return []
  const out = []
  const seen = new Set()
  const visit = (instance) => {
    if (!instance || seen.has(instance)) return
    seen.add(instance)
    if (instance.exposed && typeof instance.exposed.getInstance === 'function') {
      const chart = instance.exposed.getInstance()
      if (chart) { try { out.push(chart.getOption()) } catch (error) { out.push({ error: String(error) }) } }
      return
    }
    const walk = (vnode) => {
      if (!vnode) return
      if (Array.isArray(vnode)) { vnode.forEach(walk); return }
      if (vnode.component) visit(vnode.component)
      if (vnode.suspense) { walk(vnode.suspense.activeBranch); walk(vnode.suspense.ssContent) }
      walk(vnode.children)
    }
    walk(instance.subTree)
  }
  const walkRoot = (vnode) => {
    if (!vnode) return
    if (Array.isArray(vnode)) { vnode.forEach(walkRoot); return }
    if (vnode.component) visit(vnode.component)
    walkRoot(vnode.children)
  }
  walkRoot(app && app._container && app._container._vnode)
  return out.map((option) => ({
    series: (option.series || []).map((s) => ({
      name: s.name,
      type: s.type,
      barWidth: s.barWidth ?? null,
      symbolSize: s.symbolSize ?? null,
      label: s.label ? { show: !!s.label.show, color: s.label.color ?? null, fontSize: s.label.fontSize ?? null } : null,
    })),
    barValues: (option.series || [])
      .filter((s) => s.type === 'bar' && s.name === '实际达成')
      .map((s) => (s.data || []).map((d) => (d && typeof d === 'object' ? d.value : d)))[0] || [],
    // R59：目标标识线的逐项 symbolSize —— 通用-中控要校验「有目标的线体与柱等宽、
    // 目标为 0 的未生产线体不画基线白线」（该实现用逐项 symbolSize 而不是 filter 数组，
    // 以免 scatter 的 dataIndex 与 rows 错位）。
    markerItems: (option.series || [])
      .filter((s) => s.type === 'scatter' && s.name === '累计目标')
      .map((s) =>
        (s.data || []).map((d) => {
          const point = d && typeof d === 'object' && !Array.isArray(d) ? d.value : d
          return {
            target: Array.isArray(point) ? Number(point[1]) : Number(point),
            symbolSize: d && typeof d === 'object' && !Array.isArray(d) ? (d.symbolSize ?? null) : null,
          }
        }),
      )[0] || [],
    categories: ((option.xAxis || [])[0] || {}).data || [],
  }))
})()`

/**
 * 用 ECharts `convertToPixel` 精确算出「有数据的那根柱」中部的页面坐标。
 * 比网格盲点快且稳：柱高随数值变化，盲点会漏掉矮柱（实测 23F05 就漏过）。
 */
const CLICK_TARGET_PROBE = `((excludeLines) => {
  const app = (document.querySelector('#app') || {}).__vue_app__
  if (!app) return null
  const charts = []
  const seen = new Set()
  const visit = (instance) => {
    if (!instance || seen.has(instance)) return
    seen.add(instance)
    if (instance.exposed && typeof instance.exposed.getInstance === 'function') {
      const chart = instance.exposed.getInstance()
      if (chart && chart.getDom) charts.push(chart)
      return
    }
    const walk = (vnode) => {
      if (!vnode) return
      if (Array.isArray(vnode)) { vnode.forEach(walk); return }
      if (vnode.component) visit(vnode.component)
      if (vnode.suspense) { walk(vnode.suspense.activeBranch); walk(vnode.suspense.ssContent) }
      walk(vnode.children)
    }
    walk(instance.subTree)
  }
  const walkRoot = (vnode) => {
    if (!vnode) return
    if (Array.isArray(vnode)) { vnode.forEach(walkRoot); return }
    if (vnode.component) visit(vnode.component)
    walkRoot(vnode.children)
  }
  walkRoot(app && app._container && app._container._vnode)
  for (const chart of charts) {
    let option
    try { option = chart.getOption() } catch (error) { continue }
    const series = option.series || []
    const barIndex = series.findIndex((s) => s.type === 'bar' && s.name === '实际达成')
    if (barIndex < 0) continue
    const data = series[barIndex].data || []
    const categories = ((option.xAxis || [])[0] || {}).data || []
    const dom = chart.getDom()
    const rect = dom.getBoundingClientRect()
    if (rect.width < 200 || rect.height < 100) continue
    // 大屏画布在非 2K 视口是 transform:scale() 缩放渲染：rect 是屏幕像素，
    // convertToPixel 是布局像素，必须按比例换算，否则点不到柱子（实测 2K 命中、fhd/wxga/hd 全部偏位）。
    const scaleX = dom.offsetWidth > 0 ? rect.width / dom.offsetWidth : 1
    const scaleY = dom.offsetHeight > 0 ? rect.height / dom.offsetHeight : 1
    for (let index = 0; index < data.length; index += 1) {
      const raw = data[index]
      const value = raw && typeof raw === 'object' ? raw.value : raw
      const category = categories[index]
      if (!(value > 0) || !category || excludeLines.includes(String(category))) continue
      let point = null
      try { point = chart.convertToPixel({ seriesIndex: barIndex }, [category, value * 0.5]) } catch (error) { point = null }
      if (!point || !Number.isFinite(point[0]) || !Number.isFinite(point[1])) continue
      return { category: String(category), x: rect.left + point[0] * scaleX, y: rect.top + point[1] * scaleY }
    }
  }
  return null
})`

const TABLE_PROBE = `(() => {
  const num = (values) => [...new Set(values.map((value) => Number(value.toFixed(1))))]
  const uniq = (values) => [...new Set(values)]
  const result = {}
  const shell = document.querySelector('.project-table-shell')
  if (shell) {
    const theadCells = [...shell.querySelectorAll('thead th')]
    const bodyRows = [...shell.querySelectorAll('tbody tr')]
    const topBeforeScroll = num(theadCells.map((th) => th.getBoundingClientRect().top))
    shell.scrollTop = shell.scrollHeight
    const topAfterScroll = num(theadCells.map((th) => th.getBoundingClientRect().top))
    // ⚠️ 先复位到顶部再量第 5 行/注释：否则在「>5 行可滚动」分支里
    // 行已经随滚动上移（实测会得到 −156 的假“完美”值，断言形同虚设）。
    shell.scrollTop = 0
    const shellTop = Number(shell.getBoundingClientRect().top.toFixed(1))
    const shellRect = shell.getBoundingClientRect()
    const shellBottom = Number(shellRect.bottom.toFixed(3))
    // 设计画布是 2560×1440 加 CSS transform 缩放（scale(s)），getBoundingClientRect 给的是**缩放后**坐标，
    // 而 clientHeight 是布局（逻辑）px、不受 transform 影响 → 两者之比可还原缩放 s。
    // R60：第 5 行（索引 4）底边框画在行盒下沿外 0.5 **逻辑** px（border-collapse: collapse），
    // 比较时必须把 0.5 也乘上 s，否则缩放后会出现 0.12~0.25px 的假溢出。
    const canvasScale = shell.clientHeight > 0 ? shellRect.height / shell.clientHeight : 1
    const fifthRow = bodyRows[4]
    const fifthRowBorderInset = fifthRow
      ? Number((fifthRow.getBoundingClientRect().bottom + 0.5 * canvasScale - shellBottom).toFixed(3))
      : null
    const noteEl = document.querySelector('.project-note')
    result.hmiProjectTable = {
      shellClientHeight: shell.clientHeight,
      shellScrollHeight: shell.scrollHeight,
      shellBottom,
      canvasScale: Number(canvasScale.toFixed(4)),
      fifthRowBorderInset,
      noteTop: noteEl ? Number(noteEl.getBoundingClientRect().top.toFixed(2)) : null,
      noteBottom: noteEl ? Number(noteEl.getBoundingClientRect().bottom.toFixed(2)) : null,
      theadCellHeights: num(theadCells.map((th) => th.getBoundingClientRect().height)),
      bodyRowHeights: num(bodyRows.map((tr) => tr.getBoundingClientRect().height)),
      bodyRowCount: bodyRows.length,
      rowTexts: bodyRows.map((tr) => tr.textContent.trim()),
      fullyVisibleRows: bodyRows.filter((tr) => {
        const row = tr.getBoundingClientRect()
        const box = shell.getBoundingClientRect()
        return row.top >= box.top - 0.6 && row.bottom <= box.bottom + 0.6
      }).length,
      theadSticky: uniq(theadCells.map((th) => getComputedStyle(th).position)),
      theadTopBeforeScroll: topBeforeScroll,
      theadTopAfterScroll: topAfterScroll,
      shellTop,
      canScroll: shell.scrollHeight > shell.clientHeight + 1
    }
  }
  const detail = document.querySelector('.production-table-container')
  if (detail) {
    const rows = [...detail.querySelectorAll('tbody tr')]
    const padRows = rows.filter((tr) => tr.classList.contains('detail-table-pad-row'))
    const dataRows = rows.filter((tr) => !tr.classList.contains('detail-table-pad-row'))
    const ths = [...detail.querySelectorAll('thead th')]
    const topBeforeScroll = num(ths.map((th) => th.getBoundingClientRect().top))
    detail.scrollTop = detail.scrollHeight
    const topAfterScroll = num(ths.map((th) => th.getBoundingClientRect().top))
    detail.scrollTop = 0
    result.centralDetailTable = {
      shellClientHeight: detail.clientHeight,
      shellScrollHeight: detail.scrollHeight,
      canScroll: detail.scrollHeight > detail.clientHeight,
      theadHeights: num(ths.map((th) => th.getBoundingClientRect().height)),
      theadSticky: uniq(ths.map((th) => getComputedStyle(th).position)),
      theadTopBeforeScroll: topBeforeScroll,
      theadTopAfterScroll: topAfterScroll,
      shellTop: Number(detail.getBoundingClientRect().top.toFixed(1)),
      rowCount: rows.length,
      dataRowCount: dataRows.length,
      padRowCount: padRows.length,
      padRowCellCounts: uniq(padRows.map((tr) => tr.children.length)),
      dataRowCellCounts: uniq(dataRows.map((tr) => tr.children.length)),
      rowHeights: num(rows.map((tr) => tr.getBoundingClientRect().height)),
      fullyVisibleRows: rows.filter((tr) => {
        const row = tr.getBoundingClientRect()
        const box = detail.getBoundingClientRect()
        return row.top >= box.top - 0.6 && row.bottom <= box.bottom + 0.6
      }).length,
      borderWidths: uniq(dataRows.flatMap((tr) => [...tr.children].map((td) => getComputedStyle(td).borderTopWidth)))
    }
  }
  const projectShell = document.querySelector('.project-param-panel .table-shell')
  if (projectShell) {
    const table = projectShell.querySelector('table')
    const rows = [...projectShell.querySelectorAll('tbody tr')]
    result.centralProjectTable = {
      shellClientHeight: projectShell.clientHeight,
      tableHeight: Number(table.getBoundingClientRect().height.toFixed(1)),
      bottomGap: Number((projectShell.getBoundingClientRect().bottom - table.getBoundingClientRect().bottom).toFixed(1)),
      headRowHeight: Number(projectShell.querySelector('thead tr').getBoundingClientRect().height.toFixed(1)),
      bodyRowHeights: num(rows.map((tr) => tr.getBoundingClientRect().height)),
      rowCount: rows.length,
      cellCounts: uniq(rows.map((tr) => tr.children.length)),
      borderWidths: uniq(
        rows.flatMap((tr) =>
          [...tr.children].map((td) => getComputedStyle(td).borderBottomWidth + '/' + getComputedStyle(td).borderRightWidth)
        )
      ),
      firstCellTexts: rows.map((tr) => (tr.children[0] ? tr.children[0].textContent.trim() : ''))
    }
  }
  return result
})()`

/**
 * 真实快照的 `components.controlCenter` 在响应里的层级不固定（实测在 `components` 下，
 * 不在 `data` 下），这里递归找，避免拦截改写「看起来生效其实没生效」。
 */
const OVERRIDE_PATTERN = '**/dashboards/CONTROL_CENTER_GENERAL/**'

/** 等主体（`v-if="showMainContent"`）真正挂上；返回是否等到。选择器按看板区分。 */
async function waitForMainContent(selector, timeoutMs = 45000) {
  return page
    .waitForSelector(selector, { timeout: timeoutMs })
    .then(() => true)
    .catch(() => false)
}

const MAIN_CONTENT_SELECTOR = {
  packaging: '.project-table-shell',
  centralAssembly: '.project-param-panel .project-table',
  centralBoardTest: '.project-param-panel .project-table',
}

/** 打开看板并等主体挂上；快照可能 503 预热（主体被 v-if 挡掉），最多重开 3 次。 */
async function openBoardUntilMainContent(spec, id) {
  const selector = MAIN_CONTENT_SELECTOR[id] ?? '.tech-dashboard'
  let ready = false
  for (let attempt = 0; attempt < 3 && !ready; attempt += 1) {
    await openBoard(spec, 8000)
    ready = await waitForMainContent(selector)
  }
  return ready
}

async function interceptControlCenter(mutate) {
  await page.route(OVERRIDE_PATTERN, async (route) => {
    if (!/\/snapshot\b/.test(route.request().url())) return route.continue()
    const response = await route.fetch()
    if (!response.ok()) return route.fulfill({ response })
    const body = await response.json()
    const findControlCenter = (node) => {
      if (!node || typeof node !== 'object') return null
      if (node.controlCenter && typeof node.controlCenter === 'object') return node.controlCenter
      for (const value of Object.values(node)) {
        const hit = findControlCenter(value)
        if (hit) return hit
      }
      return null
    }
    const root = findControlCenter(body)
    if (root) mutate(root)
    return route.fulfill({ response, json: body })
  })
}

/** 表头顶部在滚动前后允许 ≤1.5px 的亚像素漂移（滚动条/取整），否则判为「表头跟着滚走了」。 */
const sameTops = (before, after) =>
  Array.isArray(before) &&
  Array.isArray(after) &&
  before.length === after.length &&
  before.every((value, index) => Math.abs(value - after[index]) <= 1.5)
const isStickyFixed = (table) => !!table && table.theadSticky.join() === 'sticky' && sameTops(table.theadTopBeforeScroll, table.theadTopAfterScroll)

const results = []
const failures = []

function check(scope, name, ok, detail) {
  results.push({ scope, name, ok, detail })
  if (!ok) failures.push(`${scope} ${name}: ${JSON.stringify(detail ?? null).slice(0, 300)}`)
}

/**
 * 数据态导致的「无可断言」：不计失败，但必须在报告里留痕（`skipped: true`），
 * 不能静默当通过 —— 后端快照预热 / 空集合时，线体图与明细表可能根本没渲染。
 */
function skip(scope, name, detail) {
  results.push({ scope, name, ok: true, skipped: true, detail })
}

const account = process.env.ACC_USER ?? 'admin'
const password = process.env.ACC_PASS
if (!password) throw new Error('ACC_PASS 未设置（口令只从环境变量读取）')

const viewports = selectViewports()
const { browser, context, page } = await launch({ viewport: VIEWPORTS[viewports[0].name] })

// 记录 `window.open`（`noopener` 会让 Playwright 的 popup 事件失效，只能拦 URL）。
await page.addInitScript(() => {
  window.__opened = []
  const raw = window.open
  window.open = function (target, ...rest) {
    window.__opened.push(String(target))
    return raw.call(window, target, ...rest)
  }
})

const { loginStatus } = await login(page, BASE, account, password)
console.log(`login=${loginStatus} base=${BASE} viewports=${viewports.map((item) => item.name).join(',')}`)

async function openBoard(spec, waitMs = 14000) {
  const target = BASE + url(spec)
  let ready = false
  for (let attempt = 0; attempt < 2 && !ready; attempt += 1) {
    await page.goto(target, { waitUntil: 'domcontentloaded' })
    // 极端情况下会落到错误页/JSON 页（没有 #app）——重载一次再判定，避免整轮被瞬时失败打断。
    ready = await page
      .waitForSelector('#app', { timeout: 15000 })
      .then(() => true)
      .catch(() => false)
    if (!ready) {
      console.warn(`⚠️ 第 ${attempt + 1} 次未找到 #app：${page.url()} :: ${(await page.content()).slice(0, 100)}`)
      await page.waitForTimeout(3000)
    }
  }
  await page.evaluate(() => {
    window.__opened = []
  })
  await page.waitForTimeout(waitMs)
}

/** 网格兜底扫描：返回第一根「线体不在 excludeLines 里」的柱子对应的新标签页 URL。 */
async function scanBar({ excludeLines = [] } = {}) {
  const boxes = await page.evaluate(() =>
    [...document.querySelectorAll('canvas')].map((el) => {
      const rect = el.getBoundingClientRect()
      return { x: rect.x, y: rect.y, width: rect.width, height: rect.height }
    }),
  )
  const usable = boxes
    .map((box, index) => ({ box, index }))
    .filter((item) => item.box.width > 200 && item.box.height > 100)
    .reverse()
  const xs = [0.06, 0.12, 0.18, 0.25, 0.32, 0.4, 0.48, 0.55, 0.62, 0.7, 0.78, 0.86, 0.94]
  const ys = [0.55, 0.7, 0.85]
  for (const { box, index } of usable) {
    for (const fy of ys) {
      for (const fx of xs) {
        await page.mouse.click(box.x + box.width * fx, box.y + box.height * fy, { clickCount: 2 })
        await page.waitForTimeout(420)
        const opened = await page.evaluate(() => window.__opened ?? [])
        if (opened.length === 0) continue
        const href = opened[opened.length - 1]
        const line = new URLSearchParams(href.split('?')[1] ?? '').get('line') ?? ''
        if (line && excludeLines.includes(line)) continue
        return { canvas: index, fx, fy, href, line }
      }
    }
  }
  return { canvas: null, href: null, line: '' }
}

/**
 * R59：「各线体实时累计达成情况」的「累计目标」标识线验收（通用-中控）。
 *
 *  - 与柱等宽：series 级 `symbolSize[0] === bar.barWidth`，笔高 `3`（与 HMI-中控 `[柱宽,12]` 同源、只是笔高不同）；
 *  - 未生产（目标=0）不画：逐项 `symbolSize` 必须为 `[0,0]`，否则会在 X 轴基线上留下白色横线。
 *
 * `charts[0]` 是左上角「当前年间汇总情况」，线体图从 `charts[1]` 开始（单行时只有两张图）。
 */
function checkTargetMarkerParity(scope, charts) {
  const lineCharts = charts.slice(1)
  const markerItems = lineCharts.flatMap((chart) => chart.markerItems)
  // 快照预热 / 该车间当前无数据时，线体图可能不渲染 → 记 skipped 而不是失败。
  if (lineCharts.length === 0) {
    skip(scope, '②「累计目标」表示线与柱等宽（通用-中控）', { reason: '本次打开无数据/预热，未渲染线体图', chartCount: charts.length })
    skip(scope, '②目标标记与线体槽位一一对齐（未用 filter 丢行）', { reason: '同上' })
    return
  }
  check(
    scope,
    '②「累计目标」表示线与柱等宽（通用-中控）',
    lineCharts.every((chart) => {
      const marker = chart.series.find((item) => item.type === 'scatter')
      const bar = chart.series.find((item) => item.type === 'bar')
      return marker && bar && Array.isArray(marker.symbolSize) && marker.symbolSize[0] === bar.barWidth && marker.symbolSize[1] === 3
    }),
    lineCharts.map((chart) => ({ marker: chart.series.find((item) => item.type === 'scatter')?.symbolSize, barWidth: chart.series.find((item) => item.type === 'bar')?.barWidth })),
  )
  check(
    scope,
    '②未生产（目标=0）线体不画目标标识线',
    markerItems.every((item) => (item.target > 0 ? Array.isArray(item.symbolSize) && item.symbolSize[0] > 0 : Array.isArray(item.symbolSize) && item.symbolSize[0] === 0)),
    markerItems,
  )
  // 数据无关的不变量：scatter 的 data 长度必须等于线体槽位数（用逐项 symbolSize 而非 filter 的目的，
  // 保证 `params.dataIndex` 与 `rows` 不错位 → 点柱跳线体不会跳错）。
  check(
    scope,
    '②目标标记与线体槽位一一对齐（未用 filter 丢行）',
    lineCharts.every((chart) => chart.markerItems.length === chart.categories.length),
    lineCharts.map((chart) => ({ markerItems: chart.markerItems.length, categories: chart.categories.length })),
  )
}

/** 点柱：优先用 `convertToPixel` 精确点位，命中不了再退回网格扫描。 */
async function clickBar({ excludeLines = [] } = {}) {
  const target = await page.evaluate(`${CLICK_TARGET_PROBE}(${JSON.stringify(excludeLines)})`)
  if (target) {
    await page.mouse.click(target.x, target.y, { clickCount: 2 })
    await page.waitForTimeout(700)
    const opened = await page.evaluate(() => window.__opened ?? [])
    if (opened.length > 0) {
      const href = opened[opened.length - 1]
      const line = new URLSearchParams(href.split('?')[1] ?? '').get('line') ?? ''
      if (line && !excludeLines.includes(line)) return { line, href, mode: 'convertToPixel', category: target.category }
    }
  }
  return { ...(await scanBar({ excludeLines })), mode: 'grid-scan' }
}

/** 打开新标签页并判定是否真的渲染出看板（503 预热按 6s 退避，最多 60s）。 */
async function openNewTab(href, scope) {
  const target = await context.newPage()
  const apiErrors = []
  target.on('response', (response) => {
    if (response.url().includes('/api/') && response.status() >= 400) {
      apiErrors.push({ status: response.status(), url: response.url().slice(0, 160) })
    }
  })
  await target.goto(BASE + href, { waitUntil: 'domcontentloaded' })
  let text = ''
  let root = false
  for (let attempt = 0; attempt < 10; attempt += 1) {
    await target.waitForTimeout(6000)
    const info = await target.evaluate(() => ({
      root: !!document.querySelector('.tech-dashboard, .smt-production-page'),
      text: document.body.innerText.replace(/\s+/g, ' ')
    }))
    text = info.text
    root = info.root
    if (root && !/数据正在初始化|排队中|加载中|正在等待数据服务响应/.test(text)) break
  }
  const failureMarkers = ['加载失败', 'ROUTE_NOT_FOUND', '未配置', '无法加载', '请求失败'].filter((marker) => text.includes(marker))
  const fatalApiErrors = apiErrors.filter(
    (item) => item.status !== 503 && item.status !== 429 && !isIgnorableApiError(item),
  )
  const line = new URLSearchParams(href.split('?')[1] ?? '').get('line') ?? 'x'
  await target.screenshot({ path: `${OUT}/newtab-${scope}-${line}.png` })
  await target.close()
  return { root, failureMarkers, fatalApiErrors, sample: text.slice(0, 200) }
}

/** ⑤ 空态：拦真实快照响应，只把 `lines` / `projectUphSummary` 置空（其余字段保持真实）。 */
async function runEmptyStateCheck(viewport) {
  await interceptControlCenter((root) => {
    root.lines = []
    root.projectUphSummary = []
  })
  const ready = await openBoardUntilMainContent(BOARDS.centralAssembly, 'centralAssembly')
  const tables = await page.evaluate(TABLE_PROBE)
  const grid = tables.centralProjectTable
  const panel = await page.evaluate(() => {
    const section = document.querySelector('.project-param-panel')
    return {
      text: section ? section.innerText.replace(/\s+/g, ' ').slice(0, 200) : '',
      hasTable: !!section?.querySelector('table'),
      hasThead: !!section?.querySelector('thead tr'),
      emptyHintNodes: section ? section.querySelectorAll('.empty-state, .table-empty, .no-data, [class*="empty"]').length : -1,
    }
  })
  await page.screenshot({ path: `${OUT}/empty-state-${viewport}.png` })
  await page.unroute(OVERRIDE_PATTERN)
  check('⑤空态', 'grid 仍在且铺满容器', ready && !!grid && grid.rowCount === 5 && grid.bottomGap <= 2 && grid.tableHeight >= grid.shellClientHeight - 2, {
    ready,
    grid: grid ?? null,
    panel,
  })
  check('⑤空态', '行列分隔线完整（5 行 × 3 列，1px 边框）', ready && !!grid && grid.cellCounts.join() === '3' && grid.borderWidths.every((item) => item.startsWith('1px/1px')), grid ?? null)
  check('⑤空态', '空态不退化成提示文本', ready && !!panel.hasTable && !!panel.hasThead && !/暂无数据|无数据/.test(panel.text), panel)
}

/**
 * ③ 超 5 行分支：拦真实快照，把 `projectUphSummary` 扩到 7 条（其余字段保持真实），
 * 验证「固定 5 行可视 + 超出上下滑动 + 表头固定」。
 */
async function runScrollableProjectTableCheck(viewport) {
  await interceptControlCenter((root) => {
    root.projectUphSummary = Array.from({ length: 7 }, (_unused, index) => ({
      projectCode: `RX0${index + 1}`,
      sscodeQty: index + 1,
      uph: (index + 1) * 100,
    }))
  })
  const ready = await openBoardUntilMainContent(BOARDS.packaging, 'packaging')
  const tables = await page.evaluate(TABLE_PROBE)
  const table = tables.hmiProjectTable
  await page.screenshot({ path: `${OUT}/hmi-project-table-scroll-${viewport}.png` })
  await page.unroute(OVERRIDE_PATTERN)
  check('③超5行', '7 条数据行、容器内可上下滚动', ready && !!table && table.bodyRowCount === 7 && table.canScroll === true, { ready, table: table ?? null })
  check('③超5行', '只显示完整 5 行（无半行）', ready && !!table && table.fullyVisibleRows === 5, { ready, table: table ?? null })
  check('③超5行', '滚动后表头仍固定', ready && isStickyFixed(table), { ready, table: table ?? null })
  // R60：注入 7 行（可滚动分支）时同样要求第 5 行底边框完整落在容器内。
  check(
    '③超5行',
    '第 5 行含底边框完整可见（R60）',
    ready && !!table && table.fifthRowBorderInset !== null && table.fifthRowBorderInset <= 0.01,
    table && { inset: table.fifthRowBorderInset, client: table.shellClientHeight, scroll: table.shellScrollHeight },
  )
  check(
    '③超5行',
    '注释位于表格下方、不压第 5 行（R60）',
    ready && !!table && table.noteTop !== null && table.noteTop >= table.shellBottom - 0.01,
    table && { noteTop: table.noteTop, noteBottom: table.noteBottom, shellBottom: table.shellBottom },
  )
}

for (const viewport of viewports) {
  await page.setViewportSize({ width: viewport.width, height: viewport.height })
  const scope = viewport.name

  for (const [id, spec] of Object.entries(BOARDS)) {
    await openBoard(spec)
    const charts = await page.evaluate(CHART_PROBE)
    const tables = await page.evaluate(TABLE_PROBE)
    await page.screenshot({ path: `${OUT}/${id}-${scope}.png` })
    const record = { id, viewport: scope, charts, tables }
    results.push(record)

    if (id === 'packaging') {
      const summary = charts[0]?.series?.find((item) => item.name === '当前车间汇总')
      const lineCharts = charts.slice(1)
      /*
       * ⚠️ R68（用户 2026-09-29 第二轮清单 #1 / #4）**作废了这两条的取值**：
       *   值标签从「柱内 + 深灰 #3a3f45 + 19/20px」改成「柱外上方 + 亮白 #ffffff + 21px
       *   （= 项目参数信息同字号）」，并且**独立成 `值标签` 图层**（`z` 高于累计目标）——
       *   所以线体图的标签不再挂在 bar 系列上。汇总柱仍是柱内标签，但颜色/字号也统一到亮白 21。
       */
      check(scope, '②汇总柱数值 亮白 #ffffff / 21px（R68 已改）', summary?.label?.color === '#ffffff' && summary?.label?.fontSize === 21, summary?.label)
      check(
        scope,
        '②线体柱值标签层（scatter `值标签`）亮白 #ffffff / 21px / position top',
        lineCharts.length > 0 &&
          lineCharts.every((chart) => {
            const labelSeries = chart.series.find((item) => item.name === '值标签')
            return labelSeries?.label?.show === true && labelSeries?.label?.color === '#ffffff' && labelSeries?.label?.fontSize === 21
          }),
        lineCharts.map((chart) => chart.series.find((item) => item.name === '值标签')?.label),
      )
      check(
        scope,
        /* R61 已按用户裁定把高度 12 → 6（「累计目标杠太粗了」），这里同步更新旧期望值。 */
        '②「累计目标」表示线 [柱宽, 6]',
        lineCharts.length > 0 &&
          lineCharts.every((chart) => {
            const marker = chart.series.find((item) => item.type === 'scatter')
            const bar = chart.series.find((item) => item.type === 'bar')
            return marker && bar && Array.isArray(marker.symbolSize) && marker.symbolSize[1] === 6 && marker.symbolSize[0] === bar.barWidth
          }),
        lineCharts.map((chart) => ({ marker: chart.series.find((item) => item.type === 'scatter')?.symbolSize, barWidth: chart.series.find((item) => item.type === 'bar')?.barWidth })),
      )
      const table = tables.hmiProjectTable
      check(
        scope,
        '③项目参数表：thehad 与 tbody 行高一致',
        !!table && table.theadCellHeights.length === 1 && table.bodyRowHeights.length === 1 && table.theadCellHeights[0] === table.bodyRowHeights[0],
        table && { thead: table.theadCellHeights, body: table.bodyRowHeights },
      )
      check(scope, '③固定 5 行且完整可见', !!table && table.bodyRowCount === 5 && table.fullyVisibleRows === 5, table && { rows: table.bodyRowCount, visible: table.fullyVisibleRows, texts: table.rowTexts })
      check(scope, '③表头固定（sticky，滚动前后表头顶部不变）', isStickyFixed(table), table && { sticky: table.theadSticky, before: table.theadTopBeforeScroll, after: table.theadTopAfterScroll })
      check(scope, '③不足 5 行不出现假滚动条', !!table && !table.canScroll, table && { client: table.shellClientHeight, scroll: table.shellScrollHeight })
      // R60：容器高度必须容下「2 行表头 + 5 行正文 + 1px 折叠边框」= 547px，否则第 5 行底边线被裁。
      check(
        scope,
        '③第 5 行含底边框完整可见（R60）',
        !!table && table.fifthRowBorderInset !== null && table.fifthRowBorderInset <= 0.01,
        table && { inset: table.fifthRowBorderInset, client: table.shellClientHeight, scroll: table.shellScrollHeight, shellBottom: table.shellBottom },
      )
      // R60：注释在表格之后（流内），不得压住第 5 行。
      check(
        scope,
        '③注释位于表格下方、不压第 5 行（R60）',
        !!table && table.noteTop !== null && table.noteTop >= table.shellBottom - 0.01,
        table && { noteTop: table.noteTop, noteBottom: table.noteBottom, shellBottom: table.shellBottom },
      )
    }

    if (id === 'centralAssembly') {
      // R59：通用-中控「各线体实时累计达成情况」的「累计目标」标识线宽度必须与柱体一致
      // （HMI-中控同口径，见上面 ② 分支），且目标为 0 的未生产线体不能画基线白线。
      checkTargetMarkerParity(scope, charts)
      const detail = tables.centralDetailTable
      if (!detail) {
        skip(scope, '④明细固定 8 行（数据行 + 补空行 = 8）', { reason: '本次打开无数据/预热，未渲染明细表' })
        skip(scope, '④空白行逐列 13 个 <td>（列线完整）', { reason: '同上' })
        skip(scope, '④行高一致 + 表头 sticky', { reason: '同上' })
      } else {
        // R58-④ 的不变量是「固定 8 行」；数据行数是**活数据**（0927 为 3 行，0928 实测为 2 行），
        // 硬写成 3 会让门禁随后端数据漂移而假失败。这里校验不变量本身：总数 8 + 补空行数 = 8 − 数据行数。
        const detailDataRows = detail.dataRowCount
        check(
          scope,
          '④明细固定 8 行（数据行 + 补空行 = 8）',
          detail.rowCount === 8 && detailDataRows >= 0 && detail.padRowCount === 8 - detailDataRows,
          { rows: detail.rowCount, data: detailDataRows, pad: detail.padRowCount },
        )
        check(scope, '④空白行逐列 13 个 <td>（列线完整）', detail.padRowCellCounts.join() === '13' && detail.dataRowCellCounts.join() === '13', { pad: detail.padRowCellCounts, data: detail.dataRowCellCounts })
        check(scope, '④行高一致 + 表头 sticky', detail.rowHeights.length === 1 && detail.theadSticky.join() === 'sticky', { heights: detail.rowHeights, sticky: detail.theadSticky })
      }
      const grid = tables.centralProjectTable
      check(
        scope,
        '⑤项目参数网格铺满容器（行线+列线，5 行）',
        !!grid && grid.rowCount === 5 && grid.bottomGap <= 2 && grid.cellCounts.join() === '3' && grid.borderWidths.every((item) => item.startsWith('1px/1px')),
        grid,
      )
    }

    if (id === 'centralBoardTest') {
      // R59：第二条通用-中控路由同样校验（该屏线体数不同 → barWidth 走另一档参数）。
      checkTargetMarkerParity(scope, charts)
      const detail = tables.centralDetailTable
      if (!detail) {
        skip(scope, '④明细固定 8 行（总数 8，超过时容器内滚动）', { reason: '本次打开无数据/预热，未渲染明细表' })
        skip(scope, '④滚动时表头仍固定（前后顶部一致）', { reason: '同上' })
      } else {
        // 同 ④：>8 行才滚动；活数据行数会变，故从实测行数推导期望，而不是硬写「9 行可滚」。
        const boardTestRows = detail.rowCount
        check(
          scope,
          /* R69：契约是「**至少** 8 行完整可见、超过则容器内滚动」，真实数据行数会变（实测 9 行）。 */
          '④明细完整可见 8 行（≥8 行时容器内滚动）',
          boardTestRows >= 8 &&
            detail.shellClientHeight === 370 &&
            detail.fullyVisibleRows === Math.min(8, boardTestRows) &&
            detail.canScroll === boardTestRows > 8,
          { client: detail.shellClientHeight, scroll: detail.shellScrollHeight, visible: detail.fullyVisibleRows, rows: boardTestRows, canScroll: detail.canScroll },
        )
        check(scope, '④滚动时表头仍固定（前后顶部一致）', isStickyFixed(detail), { sticky: detail.theadSticky, before: detail.theadTopBeforeScroll, after: detail.theadTopAfterScroll })
      }
    }

    // ① / ⑥ 跳转：同一屏点两根不同的柱，两个新标签页都必须真的出数据
    if (id === 'packaging' || id === 'centralAssembly') {
      const opened = []
      for (let round = 0; round < 2; round += 1) {
        await openBoard(spec, 13000)
        const hit = await clickBar({ excludeLines: opened.map((item) => item.line) })
        if (!hit.href) {
          opened.push({ line: '', result: { root: false, failureMarkers: ['未捕获跳转 URL'], fatalApiErrors: [] } })
          continue
        }
        opened.push({ line: hit.line, href: hit.href, result: await openNewTab(hit.href, scope) })
      }
      record.jumps = opened
      const label = id === 'packaging' ? '①' : '⑥'
      // 0927 二轮：跳转工段必须与当前中控车间一致（HMI 原先写死 SMT，组装车间被跳到贴片看板）。
      const expectedSection = '组装'
      check(
        scope + label,
        `跳转工段与车间一致（期望「${expectedSection}」）`,
        opened.every((item) => {
          if (!item.href) return false
          return new URLSearchParams(item.href.split('?')[1] ?? '').get('processSection') === expectedSection
        }),
        opened.map((item) => item.href && new URLSearchParams(item.href.split('?')[1] ?? '').get('processSection')),
      )
      check(scope + label, '新标签页两个不同线体都出数据', opened.length === 2 && new Set(opened.map((item) => item.line)).size === 2 && opened.every((item) => item.result.root && item.result.failureMarkers.length === 0 && item.result.fatalApiErrors.length === 0), opened.map((item) => ({ line: item.line, root: item.result.root, failureMarkers: item.result.failureMarkers, fatalApiErrors: item.result.fatalApiErrors })))
      check(
        scope + label,
        '跳转 query 并入来源看板组织维度（base + 账套统称）',
        opened.every((item) => {
          if (!item.href) return false
          const params = new URLSearchParams(item.href.split('?')[1] ?? '')
          return !!params.get('base') && (params.get('department') ?? '').includes('惠州')
        }),
        opened.map((item) => item.href && Object.fromEntries(new URLSearchParams(item.href.split('?')[1] ?? '').entries())),
      )
    }
  }

  if (scope === '2k') {
    await runEmptyStateCheck(scope)
    await runScrollableProjectTableCheck(scope)
  }
}

writeReport(OUT, 'report.json', {
  generatedAt: new Date().toISOString(),
  base: BASE,
  viewports: viewports.map((item) => item.name),
  failures,
  results,
})
console.log('\n=== 结论 ===')
const skippedCount = results.filter((item) => item.skipped).length
console.log(
  failures.length > 0
    ? `FAIL ${failures.length} 条：\n - ${failures.join('\n - ')}`
    : skippedCount > 0
      ? `PASS（其中 ${skippedCount} 条因无数据/预热 skipped）`
      : 'PASS 全部断言通过',
)
console.log(`报告：${OUT}/report.json`)
await browser.close()
if (failures.length > 0) process.exitCode = 1
