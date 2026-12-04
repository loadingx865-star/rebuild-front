#!/usr/bin/env node
/**
 * KBN-02「在制工单查询看板」2026-09-30 五项清单验收门禁。
 *
 * 覆盖（用户 0930 原话见 docs/kbn02-five-items-20260930.md）：
 *   ① 看板主体「筛选项」必须与进入看板的筛选面板逐项一致；没筛的显示空（模板 '-'），
 *      不再拿快照首行/首个车间的值冒充。
 *   ② 制程段/线体/组长/项目 容器让宽给 制造部/料号/工单；值截断时靠 title 悬浮显示完整值。
 *   ③ 「在制工单数」卡 = 当前筛选下全部工单数，该卡「投入」= 全部工单投入合计；
 *      预警/超期卡仍是环形图对应分段的子集 —— 用单工单（52h / 标准 60h）锁死。
 *   ④ 右上柱状图柱宽随宿主宽度与类目数自适应（改前是死值 12px 且被 business-dark 预设
 *      的 barMaxWidth 18 兜底砍到 18px）。
 *   ⑤ 明细表轮播**按行跳**：进页面停在第一行整行、容器高是整行倍、任何时刻不出现半行。
 *
 * ── 为什么自带 fixture（而不是复用 r65-visual-fixture）─────────────────────
 *   · 该看板在 Mock 模式里没有快照数据；
 *   · r65 的 fixture 只有 12 行，2K 下**整表一屏放得下** → 轮播（#5）与「柱子很多」（#4）
 *     这两个场景根本复现不出来；
 *   · 不去改 r65 的 fixture，避免动到零缺陷看板已过审的门禁。
 *   本脚本自己起一个只答 `/routes`、`/routes/{id}/snapshot` 的 HTTP 服务（脱敏合成数据），
 *   外加一个非 Mock 的 Vite dev server（`/api` 反代过去），只依赖本机 Node + Playwright。
 *
 * ⚠️ 合成数据只用于行为/几何验收，截图上的数字不是真实产线数据；
 *    但筛选值刻意用用户报障时的那一组（惠州-制造-制造三部【二期】/ 24S08 / 郭联新 …）。
 *
 * 用法：
 *   node scripts/acceptance/r68-work-order-query-5items.mjs \
 *     --out=artifacts/kbn02-0930 [--viewports=2k,fhd] [--vite-port=5232] [--fixture-port=8098]
 */

import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { mkdirSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { resolve } from 'node:path'
import { resolveChromium, resolvePlaywright } from './lib.mjs'

const arg = (name, fallback = null) => {
  const hit = process.argv.find((v) => v.startsWith(`--${name}=`))
  return hit ? hit.slice(name.length + 3) : fallback
}

const OUT = resolve(process.cwd(), arg('out', 'artifacts/kbn02-0930'))
const VITE_PORT = Number(arg('vite-port', '5232'))
const FIXTURE_PORT = Number(arg('fixture-port', '8098'))
const VIEWPORTS = {
  '2k': { width: 2560, height: 1440 },
  fhd: { width: 1920, height: 1080 },
  wxga: { width: 1366, height: 768 },
  hd: { width: 1280, height: 720 },
}
const SCOPES = (arg('viewports', '2k,fhd') || '').split(',').filter(Boolean)
mkdirSync(OUT, { recursive: true })

/* ------------------------------------------------------- 合成 fixture（自用） */

/** 用户报障时实际选的那一组值（制造部/车间只进看板头；其余参与行过滤）。 */
const DEPARTMENT = '惠州-制造-制造三部【二期】'
const WORKSHOP = '三部SMT贴片车间'
const PROCESS_SECTION = '贴片'
const LINE = '24S08'
const LEADER = '郭联新'
const PART_NUMBER = '6410AA006877'
const SINGLE_PROJECT = 'X949'
const SEG_CODE = 'SMT3'

const ROUTE_FEW_PROJECTS = 'FIXTURE_WO_FEW'
const ROUTE_MANY_PROJECTS = 'FIXTURE_WO_MANY'
/** 快照 segments 为空、车间只能靠行内 segName 认出来的场景（Portal 候选来自行）。 */
const ROUTE_ROW_ONLY = 'FIXTURE_WO_ROWONLY'
/** 行内 segName（与 segCode 不同）—— 只看 segCode 的行过滤会把整批行丢掉。 */
const ROW_ONLY_SEG_NAME = '1号楼四楼车间'
const ROW_ONLY_SEG_CODE = 'Q9'
const ROW_COUNT = 40

/** 40 行：12~60h / 标准 48|60|72h → 三档状态齐全，且含「既在制又预警」的行。 */
function buildFixtureRows(projectCount) {
  const projects = Array.from({ length: projectCount }, (_, index) => (index === 0 ? SINGLE_PROJECT : `X9${50 + index}`))
  return Array.from({ length: ROW_COUNT }, (_, index) => {
    const elapsedHours = 12 + (index % 13) * 4
    const standardTime = [48, 60, 72][index % 3]
    const moPlanQty = 1000 + (index % 7) * 150
    const moInputQty = moPlanQty - 80 - (index % 5) * 20
    // 单工单样本（index 10，已执行 52h / 标准 60h）刻意使用整数量，便于核对状态卡的完整投入值。
    const override = index === 10 ? { moPlanQty: 3000, moInputQty: 2400, mesCompleteQty: 2180, endQty: 2000 } : null
    return {
      mocode: `106EHZ3B269${String(index).padStart(2, '0')}A05ZS`,
      itemCode: PART_NUMBER,
      matModel: projects[index % projectCount],
      sscode: LINE,
      username: LEADER,
      segCode: SEG_CODE,
      segName: WORKSHOP,
      processSection: PROCESS_SECTION,
      workOrderType: 'normal',
      moStatus: '生产中',
      moPlanQty: override ? override.moPlanQty : moPlanQty,
      moInputQty: override ? override.moInputQty : moInputQty,
      moUninputQty: (override ? override.moPlanQty : moPlanQty) - (override ? override.moInputQty : moInputQty),
      outputQty: override ? override.mesCompleteQty : moInputQty - 120,
      endQty: override ? override.endQty : moInputQty - 150,
      wipQty: 120,
      mesCompleteQty: override ? override.mesCompleteQty : moInputQty - 120,
      executionTime: '0',
      standardTime,
      mdate: '20260928',
      mtime: '080000',
      isProductionOnSun: '1',
      productionType: 'NA',
      earlyWarningHours: 48,
      elapsedHours,
    }
  })
}

const FEW_ROWS = buildFixtureRows(5)
const MANY_ROWS = buildFixtureRows(20)
/** 单工单样本：elapsed 52 / standard 60 → 在制 + 预警同时为真。 */
const SINGLE_ROW = FEW_ROWS[10]
if (SINGLE_ROW.elapsedHours !== 52 || SINGLE_ROW.standardTime !== 60) {
  throw new Error(`单工单样本不符合预期：${SINGLE_ROW.elapsedHours}h / 标准 ${SINGLE_ROW.standardTime}h`)
}

/** segments 为空 + 行内 segCode/segName 两条别名（复刻真后端 rowOnly 情形）。 */
const rowOnlyRows = Array.from({ length: 6 }, (_, index) => ({
  mocode: `106EHZ3B270${String(index).padStart(2, '0')}A05ZS`,
  itemCode: PART_NUMBER,
  matModel: index % 2 === 0 ? SINGLE_PROJECT : 'X951',
  sscode: LINE,
  username: LEADER,
  segCode: ROW_ONLY_SEG_CODE,
  segName: ROW_ONLY_SEG_NAME,
  processSection: PROCESS_SECTION,
  workOrderType: 'normal',
  moStatus: '生产中',
  moPlanQty: 1000 + index * 100,
  moInputQty: 900 + index * 100,
  moUninputQty: 100,
  outputQty: 500,
  endQty: 480,
  wipQty: 400,
  mesCompleteQty: 500,
  executionTime: '0',
  standardTime: 72,
  mdate: '20260928',
  mtime: '080000',
  isProductionOnSun: '1',
  productionType: 'NA',
  earlyWarningHours: 48,
  elapsedHours: 30 + index * 2,
}))

const payloadFor = (rows) => ({
  components: {
    workOrderWip: {
      segments: [{ segCode: SEG_CODE, segName: WORKSHOP }],
      rows,
    },
  },
  sourceUpdatedAt: '2026-09-30T02:00:00Z',
})

const workOrderRoutes = [
  { routeId: ROUTE_ROW_ONLY, factoryCode: 'LCT_MESProd', department: DEPARTMENT, workshop: ROW_ONLY_SEG_NAME, process: PROCESS_SECTION, sscode: LINE, shiftCode: 'DAY' },
  { routeId: ROUTE_FEW_PROJECTS, factoryCode: 'LCT_MESProd', department: DEPARTMENT, workshop: WORKSHOP, process: PROCESS_SECTION, sscode: LINE, shiftCode: 'DAY' },
  { routeId: ROUTE_MANY_PROJECTS, factoryCode: 'LCT_MESProd', department: DEPARTMENT, workshop: WORKSHOP, process: PROCESS_SECTION, sscode: LINE, shiftCode: 'DAY' },
]

function startWorkOrderFixtureServer(port) {
  const server = createServer((request, response) => {
    const url = new URL(request.url ?? '/', `http://${request.headers.host ?? '127.0.0.1'}`)
    const json = (status, body) => {
      response.writeHead(status, { 'content-type': 'application/json; charset=utf-8' })
      response.end(JSON.stringify(body))
    }
    const snapshot = url.pathname.match(/\/api\/v1\/dashboards\/([^/]+)\/routes\/([^/]+)\/snapshot$/)
    if (request.method === 'GET' && snapshot) {
      const code = decodeURIComponent(snapshot[1])
      const routeId = decodeURIComponent(snapshot[2])
      if (code !== 'WORK_ORDER_WIP_GENERAL') return json(404, { code: 404, message: `fixture 没有 ${code}` })
      if (routeId === ROUTE_ROW_ONLY) return json(200, { components: { workOrderWip: { segments: [], rows: rowOnlyRows } }, sourceUpdatedAt: '2026-09-30T02:00:00Z' })
      if (routeId === ROUTE_MANY_PROJECTS) return json(200, payloadFor(MANY_ROWS))
      if (routeId === ROUTE_FEW_PROJECTS) return json(200, payloadFor(FEW_ROWS))
      return json(404, { code: 404, message: `fixture 没有路由 ${routeId}` })
    }
    if (request.method === 'GET' && /\/api\/v1\/dashboards\/[^/]+\/routes$/.test(url.pathname)) {
      const code = decodeURIComponent(url.pathname.split('/')[4] ?? '')
      return code === 'WORK_ORDER_WIP_GENERAL'
        ? json(200, workOrderRoutes)
        : json(404, { code: 404, message: `fixture 没有 ${code} 的 routes` })
    }
    return json(404, { code: 404, message: `fixture 未实现：${url.pathname}` })
  })
  return new Promise((resolvePromise, rejectPromise) => {
    server.once('error', rejectPromise)
    server.listen(port, '127.0.0.1', () => resolvePromise({ server, port, url: `http://127.0.0.1:${port}` }))
  })
}

/* ------------------------------------------------------------- 期望值 */

const QUERY_COMMON = `department=${encodeURIComponent(DEPARTMENT)}&workshop=${encodeURIComponent(WORKSHOP)}&processSection=${encodeURIComponent(PROCESS_SECTION)}&minExecutionHours=1&maxExecutionHours=1000`
/** A：只填到制程段 → 线体/组长/项目/料号/工单 必须显示 '-'；40 行 → 轮播生效。 */
const QUERY_A = `routeId=${ROUTE_FEW_PROJECTS}&${QUERY_COMMON}`
/** B：九个筛选项全填 + 单工单（52h/标准60h）。 */
const QUERY_B = `${QUERY_A}&line=${LINE}&leader=${encodeURIComponent(LEADER)}&project=${SINGLE_PROJECT}&partNumber=${PART_NUMBER}&workOrder=${SINGLE_ROW.mocode}`
/** D：20 个项目 → 柱子变细（同一份 40 行，只有项目维度不同）。 */
const QUERY_D = `routeId=${ROUTE_MANY_PROJECTS}&${QUERY_COMMON}`
/** E：快照 segments 为空，车间只能靠行内 segName 认（旧实现会 0 行）。 */
const QUERY_E = `routeId=${ROUTE_ROW_ONLY}&workshop=${encodeURIComponent(ROW_ONLY_SEG_NAME)}`

const EXPECT = {
  /** #2 加权后「制造部」列宽 / 「制程段」列宽（权重 1.9 / 0.85 ≈ 2.24）。 */
  minDepartmentOverProcessRatio: 1.8,
  /** #4 类目少（5 个）时柱宽吃满上限；改前固定 12px（还被预设砍到 18px）。 */
  minDrawnBarWidthFewCategories: 30,
  /** #4 类目多（20 个）时必须明显变细。 */
  maxDrawnBarWidthManyCategories: 35,
  /**
   * #5 允许误差（设计像素）：Chromium 的 clientHeight/scrollHeight/scrollTop 都是整数，
   * 而行高是小数（47.227）→ 用整数度量反算「整行倍」会残留 ≤2px 的量化噪声。
   */
  scrollTolerance: 2,
}

const AUTH_SNAPSHOT = JSON.stringify({
  token: 'r68-fixture-token',
  tokenExpiresAt: new Date(Date.now() + 86_400_000).toISOString(),
  scopeSelected: true,
  activeScope: {},
  userProfile: {
    account: 'fixture',
    displayName: 'R68 Fixture',
    allowedScopes: { factories: [], workshops: [], lines: [], shifts: [] },
  },
})

const report = {
  startedAt: new Date().toISOString(),
  expect: EXPECT,
  singleWorkOrder: SINGLE_ROW.mocode,
  queries: { a: QUERY_A, b: QUERY_B, d: QUERY_D },
  vitePort: VITE_PORT,
  fixturePort: FIXTURE_PORT,
  checks: [],
  scopes: {},
}
let failures = 0
const check = (scope, name, ok, detail) => {
  report.checks.push({ scope, name, ok: Boolean(ok), detail })
  if (!ok) failures += 1
  console.log(`${ok ? 'PASS' : 'FAIL'} ${scope} :: ${name}${ok ? '' : `  → ${JSON.stringify(detail)}`}`)
}

/* ------------------------------------------------------------- 页面探针 */

const WO_PROBE = () => {
  const text = (el) => (el ? (el.textContent || '').trim() : null)
  const numeric = (value) => {
    const raw = (value || '').replace(/[^\d.]/g, '')
    if (!raw) return null
    const number = Number(raw)
    if (!Number.isFinite(number)) return null
    if ((value || '').includes('万')) return Math.round(number * 10_000)
    if ((value || '').includes('k') || (value || '').includes('K')) return Math.round(number * 1000)
    return number
  }

  const root = document.querySelector('.tech-dashboard')
  const rt = root.getBoundingClientRect()
  const scale = root.offsetWidth > 0 ? rt.width / root.offsetWidth : 1
  const designWidth = (el) => Math.round(el.getBoundingClientRect().width / scale)

  // ① / ② 看板头筛选项
  const infoItems = Array.from(document.querySelectorAll('.info-section .info-item')).map((item) => {
    const valueEl = item.querySelector('.info-value')
    return {
      label: text(item.querySelector('.info-label')),
      value: text(valueEl),
      title: valueEl ? valueEl.getAttribute('title') : null,
      ellipsized: valueEl ? valueEl.scrollWidth > valueEl.clientWidth + 1 : false,
      width: designWidth(item),
    }
  })

  // ③ 环形图口径（宿主上的验收钩子）+ 三张卡片
  const pieHost = document.querySelector('.pie-chart-host')
  const pie = pieHost
    ? {
        normalCount: Number(pieHost.getAttribute('data-pie-normal-count')),
        warningCount: Number(pieHost.getAttribute('data-pie-warning-count')),
        overdueCount: Number(pieHost.getAttribute('data-pie-overdue-count')),
        total: Number(pieHost.getAttribute('data-pie-total-count')),
      }
    : null
  const matrix = Array.from(document.querySelectorAll('.status-matrix-group')).map((group) => ({
    label: text(group.querySelector('.status-matrix-summary strong')),
    count: numeric(text(group.querySelector('.status-matrix-summary span'))),
    metrics: Array.from(group.querySelectorAll('.status-matrix-metric')).map((metric) => ({
      label: text(metric.querySelector('span')),
      value: numeric(text(metric.querySelector('strong'))),
    })),
    title: group.getAttribute('title'),
  }))

  // ④ 柱状图：多扫描线取「出现最多的柱宽」（文字/网格线不会在每条扫描线上等宽重复）
  const barHost = document.querySelector('.bar-chart-card .chart-container')
  const canvas = barHost ? barHost.querySelector('canvas') : null
  let bar = barHost ? { hostWidth: barHost.clientWidth } : null
  if (bar && canvas && canvas.width > 0 && canvas.height > 0) {
    const ctx = canvas.getContext('2d')
    const widths = []
    const scans = []
    for (const ratio of [0.4, 0.55, 0.7, 0.8]) {
      const y = Math.max(1, Math.floor(canvas.height * ratio))
      const line = ctx.getImageData(0, y, canvas.width, 1).data
      const runs = []
      let start = -1
      for (let x = 60; x < canvas.width; x += 1) {
        const r = line[x * 4]
        const g = line[x * 4 + 1]
        const b = line[x * 4 + 2]
        const isBar = b > 110 && b > r + 40 && g > 70
        if (isBar && start < 0) start = x
        if ((!isBar || x === canvas.width - 1) && start >= 0) {
          runs.push(x - start)
          start = -1
        }
      }
      scans.push({ ratio, runs: runs.filter((w) => w >= 6) })
      widths.push(...runs.filter((w) => w >= 6))
    }
    const tally = new Map()
    widths.forEach((w) => tally.set(w, (tally.get(w) || 0) + 1))
    let drawnBarWidth = 0
    let best = 0
    tally.forEach((count, width) => {
      if (count > best || (count === best && width > drawnBarWidth)) {
        best = count
        drawnBarWidth = width
      }
    })
    bar = { ...bar, canvasWidth: canvas.width, drawnBarWidth, scans }
  }

  // ⑤ 明细表：滚动位置 / 整行倍 / 半行检测
  const container = document.querySelector('.table-container--carousel')
  const tableRows = Array.from(container.querySelectorAll('tbody tr'))
  const header = container.querySelector('thead')
  const headerHeight = header ? header.getBoundingClientRect().height / scale : 0
  const rowHeight = tableRows[1]
    ? (tableRows[1].getBoundingClientRect().top - tableRows[0].getBoundingClientRect().top) / scale
    : (tableRows[0] ? tableRows[0].getBoundingClientRect().height / scale : 0)
  const cTop = container.getBoundingClientRect().top
  const rowState = tableRows.map((row, index) => {
    const rect = row.getBoundingClientRect()
    const top = (rect.top - cTop) / scale
    const bottom = (rect.bottom - cTop) / scale
    const visible = bottom > headerHeight + 0.5 && top < container.clientHeight - 0.5
    return {
      index,
      top: Math.round(top * 100) / 100,
      bottom: Math.round(bottom * 100) / 100,
      visible,
      // Chromium 的 clientHeight/scrollHeight 是整数、scrollTop 也是整数，
      // 行高却是小数（47.227）→ 任何一档都可能残留 ≤1px 的亚像素缺口；肉眼不可见，按 ≤1px 收。
      fullyVisible: visible && top >= headerHeight - 1 && bottom <= container.clientHeight + 1,
    }
  })
  const card = container.parentElement
  const cardStyle = card ? getComputedStyle(card) : null
  const cardContentHeight = card
    ? card.clientHeight - (Number.parseFloat(cardStyle.paddingTop) || 0) - (Number.parseFloat(cardStyle.paddingBottom) || 0)
    : null
  const maxScrollTop = container.scrollHeight - container.clientHeight
  const table = {
    cardContentHeight: cardContentHeight === null ? null : Math.round(cardContentHeight * 100) / 100,
    rowHeightVar: container.style.getPropertyValue('--woq-carousel-row-height') || null,
    clientHeight: container.clientHeight,
    scrollHeight: container.scrollHeight,
    inlineStyle: container.getAttribute('style') || '',
    computedScrollSnapType: getComputedStyle(container).scrollSnapType,
    computedScrollPaddingTop: getComputedStyle(container).scrollPaddingTop,
    computedHeight: getComputedStyle(container).height,
    computedFlex: `${getComputedStyle(container).flexGrow}/${getComputedStyle(container).flexShrink}/${getComputedStyle(container).flexBasis}`,
    scrollTop: Math.round(container.scrollTop * 100) / 100,
    rowHeight: Math.round(rowHeight * 1000) / 1000,
    offsetRowHeight: tableRows[0] ? tableRows[0].offsetHeight : 0,
    headerHeight: Math.round(headerHeight * 100) / 100,
    totalRows: tableRows.length,
    bodySlots: rowHeight > 0 ? Math.round(((container.clientHeight - headerHeight) / rowHeight) * 1000) / 1000 : 0,
    stepMultiple: rowHeight > 0 ? Math.round((container.scrollTop / rowHeight) * 1000) / 1000 : 0,
    maxScrollTop: Math.round(maxScrollTop * 100) / 100,
    maxScrollMultiple: rowHeight > 0 ? Math.round((maxScrollTop / rowHeight) * 1000) / 1000 : 0,
    partiallyVisible: rowState.filter((row) => row.visible && !row.fullyVisible).length,
    partialRows: rowState.filter((row) => row.visible && !row.fullyVisible),
    firstVisibleTop: (rowState.find((row) => row.visible) || {}).top ?? null,
    inputCells: tableRows.map((row) => numeric(text(row.children[8]))),
    // 逐行徽标 + 数量列，用于「卡片 = 明细表」的逐档对账（#3）
    rowCells: tableRows.map((row) => ({
      status: text(row.children[6]),
      plan: numeric(text(row.children[7])),
      input: numeric(text(row.children[8])),
      notInput: numeric(text(row.children[9])),
      wip: numeric(text(row.children[12])),
    })),
  }

  const layout = {
    boardDesignHeight: root.offsetHeight,
    boardRectHeight: Math.round(rt.height),
    scale: Math.round(scale * 10000) / 10000,
    container: Math.round((document.querySelector('.dashboard-container') || root).getBoundingClientRect().height / scale),
    main: Math.round((document.querySelector('.main-content') || root).getBoundingClientRect().height / scale),
    top: Math.round((document.querySelector('.top-section') || root).getBoundingClientRect().height / scale),
    bottom: Math.round((document.querySelector('.bottom-section') || root).getBoundingClientRect().height / scale),
    tableCard: Math.round((document.querySelector('.table-card') || root).getBoundingClientRect().height / scale),
    info: Math.round((document.querySelector('.info-section') || root).getBoundingClientRect().height / scale),
  }

  return { infoItems, pie, matrix, bar, table, layout }
}

/** 看板上的「万/k」是按 1 位小数显示的，比对时按其显示精度给容差。 */
const metricTolerance = (value) => {
  const abs = Math.abs(value)
  if (abs >= 10000) return 500
  if (abs >= 1000) return 50
  return 0
}
const badgeSums = (rowCells, badge) => rowCells
  .filter((row) => row.status === badge)
  .reduce((acc, row) => ({
    count: acc.count + 1,
    plan: acc.plan + (row.plan ?? 0),
    input: acc.input + (row.input ?? 0),
    notInput: acc.notInput + (row.notInput ?? 0),
    wip: acc.wip + (row.wip ?? 0),
  }), { count: 0, plan: 0, input: 0, notInput: 0, wip: 0 })

const infoValue = (probe, label) => (probe.infoItems.find((item) => item.label === label) || {}).value ?? null
const matrixGroup = (probe, label) => probe.matrix.find((group) => group.label === label) || null
const metricValue = (group, label) => {
  if (!group) return null
  const hit = group.metrics.find((metric) => metric.label === label)
  return hit ? hit.value : null
}

/* ------------------------------------------------------------- 起服务 */

const fixture = await startWorkOrderFixtureServer(FIXTURE_PORT)
console.log(`[r68] fixture: ${fixture.url}`)
const vite = spawn(
  'npx',
  ['vite', '--port', String(VITE_PORT), '--strictPort', '--host', '127.0.0.1'],
  { cwd: process.cwd(), env: { ...process.env, VITE_DEV_PROXY_TARGET: fixture.url }, stdio: 'ignore' },
)
const BASE = `http://127.0.0.1:${VITE_PORT}`

try {
  const deadline = Date.now() + 60_000
  let ready = false
  while (Date.now() < deadline) {
    if (vite.exitCode !== null) throw new Error(`vite 提前退出（code ${vite.exitCode}）`)
    try {
      const response = await fetch(`${BASE}/login`)
      if (response.ok) {
        ready = true
        break
      }
    } catch {
      /* 还在启动 */
    }
    await new Promise((resolvePromise) => setTimeout(resolvePromise, 250))
  }
  if (!ready) throw new Error(`vite 未在 ${BASE} 就绪`)

  const { chromium } = resolvePlaywright()
  const browser = await chromium.launch({ executablePath: resolveChromium() })

  try {
    for (const scope of SCOPES) {
      const viewport = VIEWPORTS[scope]
      if (!viewport) throw new Error(`未知视口档：${scope}`)
      const context = await browser.newContext({ viewport, deviceScaleFactor: 1 })
      await context.addInitScript(
        ([key, value]) => {
          try {
            window.localStorage.setItem(key, value)
          } catch {
            /* ignore */
          }
        },
        ['mioc-auth-snapshot', AUTH_SNAPSHOT],
      )
      const page = await context.newPage()
      const consoleErrors = []
      const pageErrors = []
      page.on('console', (m) => {
        if (m.type() === 'error') consoleErrors.push(m.text().slice(0, 240))
      })
      page.on('pageerror', (e) => pageErrors.push(String(e.message).slice(0, 240)))
      report.scopes[scope] = {}

      /* ============ A：40 行明细（#1 混合空态 / #2 让宽 / #4 柱宽 / #5 按行轮播）============ */
      await page.goto(`${BASE}/work-order-query?${QUERY_A}`, { waitUntil: 'domcontentloaded' })
      await page.waitForSelector('.work-order-table tbody tr', { timeout: 30_000 })
      await page.waitForSelector('.pie-chart-card canvas', { timeout: 30_000 })
      // 进页面立刻采样：轮播必须还没动过（用户 #5「不要默认向下滚动一点」）。
      await page.waitForTimeout(1200)
      const early = await page.evaluate(WO_PROBE)
      report.scopes[scope].early = early
      await page.screenshot({ path: `${OUT}/${scope}-a-40rows.png` })

      check(
        scope,
        '#1 已筛项 = 筛选面板值（制造部/车间/制程段/执行时长）',
        infoValue(early, '制造部:') === DEPARTMENT &&
          infoValue(early, '车间:') === WORKSHOP &&
          infoValue(early, '制程段:') === PROCESS_SECTION &&
          infoValue(early, '执行时长(h):') === '1 - 1000',
        early.infoItems,
      )
      check(
        scope,
        '#1 未筛项一律显示空态（线体/组长/项目/料号/工单）',
        ['线体:', '组长:', '项目:', '料号:', '工单:'].every((label) => infoValue(early, label) === '-'),
        early.infoItems,
      )
      const widthOf = (label) => (early.infoItems.find((item) => item.label === label) || {}).width || 0
      const departmentRatio = widthOf('制造部:') / Math.max(1, widthOf('制程段:'))
      check(
        scope,
        `#2 制造部/料号/工单 让宽到位（制造部/制程段 宽比 ≥ ${EXPECT.minDepartmentOverProcessRatio}）`,
        departmentRatio >= EXPECT.minDepartmentOverProcessRatio &&
          widthOf('工单:') > widthOf('组长:') &&
          widthOf('料号:') > widthOf('项目:'),
        {
          department: widthOf('制造部:'),
          workshop: widthOf('车间:'),
          processSection: widthOf('制程段:'),
          line: widthOf('线体:'),
          leader: widthOf('组长:'),
          project: widthOf('项目:'),
          partNumber: widthOf('料号:'),
          workOrder: widthOf('工单:'),
          timeRange: widthOf('执行时长(h):'),
        },
      )
      check(
        scope,
        '#2 每个筛选项都带完整值 title（截断可悬浮查看）',
        early.infoItems.every((item) => typeof item.title === 'string' && item.title.includes(item.value || '')),
        early.infoItems.map((item) => ({ label: item.label, value: item.value, width: item.width, ellipsized: item.ellipsized })),
      )
      check(
        scope,
        `#4 类目少时柱宽自适应（实测绘制 ≥ ${EXPECT.minDrawnBarWidthFewCategories}px；改前固定 12px / 预设 18px）`,
        early.bar.drawnBarWidth >= EXPECT.minDrawnBarWidthFewCategories,
        { hostWidth: early.bar.hostWidth, drawnBarWidth: early.bar.drawnBarWidth, scans: early.bar.scans },
      )

      /* ---- #3 一致性：在制卡 = 全部工单；预警/超期 = 环形图对应分段 ---- */
      const earlyNormal = matrixGroup(early, '在制工单数')
      const earlyWarning = matrixGroup(early, '预警工单数')
      const earlyOverdue = matrixGroup(early, '超期工单数')
      const rowCount = early.table.rowCells.length
      check(
        scope,
        '#3 在制工单数卡 = 全部工单数 = 明细行数 = 环形图合计',
        (earlyNormal?.count ?? -1) === rowCount && early.pie?.total === rowCount && rowCount > 0,
        { rowCount, pie: early.pie, counts: [earlyNormal?.count, earlyWarning?.count, earlyOverdue?.count] },
      )

      const sumsNormal = badgeSums(early.table.rowCells, '生产中')
      const sumsWarning = badgeSums(early.table.rowCells, '预警')
      const sumsOverdue = badgeSums(early.table.rowCells, '超期')
      const allRows = early.table.rowCells
      const allInput = allRows.reduce((sum, row) => sum + (row.input ?? 0), 0)
      const closeTo = (displayed, expected) => typeof displayed === 'number' && Math.abs(displayed - expected) <= metricTolerance(expected)
      check(
        scope,
        '#3 在制卡 = 全部工单投入合计；预警/超期卡 = 明细表对应徽标行逐行求和',
        Boolean(earlyNormal && earlyWarning && earlyOverdue) &&
          closeTo(metricValue(earlyNormal, '投入'), allInput) &&
          earlyWarning.count === sumsWarning.count &&
          earlyOverdue.count === sumsOverdue.count &&
          closeTo(metricValue(earlyWarning, '计划'), sumsWarning.plan) &&
          closeTo(metricValue(earlyWarning, '投入'), sumsWarning.input) &&
          closeTo(metricValue(earlyWarning, 'WIP'), sumsWarning.wip) &&
          closeTo(metricValue(earlyWarning, '未投入'), sumsWarning.notInput) &&
          closeTo(metricValue(earlyOverdue, '计划'), sumsOverdue.plan) &&
          closeTo(metricValue(earlyOverdue, '投入'), sumsOverdue.input) &&
          closeTo(metricValue(earlyOverdue, 'WIP'), sumsOverdue.wip) &&
          closeTo(metricValue(earlyOverdue, '未投入'), sumsOverdue.notInput),
        {
          badgeRows: { 生产中: sumsNormal.count, 预警: sumsWarning.count, 超期: sumsOverdue.count },
          cards: {
            normal: { count: earlyNormal?.count, input: metricValue(earlyNormal, '投入') },
            warning: { count: earlyWarning?.count, plan: metricValue(earlyWarning, '计划'), input: metricValue(earlyWarning, '投入'), wip: metricValue(earlyWarning, 'WIP'), notInput: metricValue(earlyWarning, '未投入') },
            overdue: { count: earlyOverdue?.count, plan: metricValue(earlyOverdue, '计划'), input: metricValue(earlyOverdue, '投入'), wip: metricValue(earlyOverdue, 'WIP'), notInput: metricValue(earlyOverdue, '未投入') },
          },
          table: { normal: sumsNormal, warning: sumsWarning, overdue: sumsOverdue, allInput },
        },
      )
      check(
        scope,
        '#3 环形图「正常/预警/超期」= 三张卡片计数',
        Boolean(earlyNormal && earlyWarning && earlyOverdue && early.pie) &&
          early.pie.normalCount === earlyNormal.count &&
          early.pie.warningCount === earlyWarning.count &&
          early.pie.overdueCount === earlyOverdue.count,
        { pie: early.pie, cards: [earlyNormal?.count, earlyWarning?.count, earlyOverdue?.count] },
      )

      const fillGap = early.table.cardContentHeight === null
        ? null
        : Math.abs(early.table.cardContentHeight - early.table.clientHeight)
      check(
        scope,
        '#5 表格吃满卡片内容盒（行高按可用高度均分，不再露出「第二个容器」）',
        fillGap !== null && fillGap <= 1 && Boolean(early.table.rowHeightVar),
        {
          cardContentHeight: early.table.cardContentHeight,
          containerClientHeight: early.table.clientHeight,
          gap: fillGap,
          rowHeightVar: early.table.rowHeightVar,
          rowHeight: early.table.rowHeight,
        },
      )

      check(
        scope,
        '#5 进页面停在第一行整行（轮播未先滑动）',
        early.table.scrollTop === 0 && early.table.partiallyVisible === 0,
        { scrollTop: early.table.scrollTop, partiallyVisible: early.table.partiallyVisible },
      )
      const bodyPx = early.table.clientHeight - early.table.headerHeight
      const bodyRows = Math.round(early.table.bodySlots)
      const bodyRemainderPx = Math.abs(bodyPx - bodyRows * early.table.rowHeight)
      const maxRows = Math.round(early.table.maxScrollMultiple)
      const maxRemainderPx = Math.abs(early.table.maxScrollTop - maxRows * early.table.rowHeight)
      check(
        scope,
        '#5 容器高 = 表头 + 整行倍（不会切出半行）',
        bodyRemainderPx <= EXPECT.scrollTolerance &&
          maxRemainderPx <= EXPECT.scrollTolerance &&
          early.table.totalRows > early.table.bodySlots,
        {
          bodySlots: early.table.bodySlots,
          bodyRemainderPx: Math.round(bodyRemainderPx * 1000) / 1000,
          maxScrollMultiple: early.table.maxScrollMultiple,
          maxRemainderPx: Math.round(maxRemainderPx * 1000) / 1000,
          rowHeight: early.table.rowHeight,
          totalRows: early.table.totalRows,
        },
      )

      // 等第一次「按行跳」落地：滚动量必须是整行倍，且首行贴表头、无半行。
      let stepped = null
      for (let attempt = 0; attempt < 40; attempt += 1) {
        const sample = await page.evaluate(WO_PROBE)
        if (sample.table.scrollTop > 0) {
          // 等这一次按行跳的补间（260ms）停稳再采样，避免量到动画中间值。
          await page.waitForTimeout(500)
          stepped = await page.evaluate(WO_PROBE)
          break
        }
        await page.waitForTimeout(500)
      }
      report.scopes[scope].stepped = stepped
      // 浏览器会把 scrollTop 量化到整数像素（实测 47.25 → 47），所以按「最近整行」比对像素，不比倍数。
      const stepIndex = stepped ? Math.round(stepped.table.stepMultiple) : 0
      const stepAligned = Boolean(stepped) &&
        stepIndex >= 1 &&
        Math.abs(stepped.table.scrollTop - stepIndex * stepped.table.rowHeight) <= 1.5
      check(
        scope,
        '#5 轮播按行跳（滚动量 = 整数行 × 行高，不出现半行）',
        stepAligned &&
          stepped.table.partiallyVisible === 0 &&
          Math.abs(stepped.table.firstVisibleTop - stepped.table.headerHeight) <= 2,
        stepped && {
          stepIndex,
          stepAligned,
          scrollTop: stepped.table.scrollTop,
          rowHeight: stepped.table.rowHeight,
          stepMultiple: stepped.table.stepMultiple,
          partiallyVisible: stepped.table.partiallyVisible,
          firstVisibleTop: stepped.table.firstVisibleTop,
          headerHeight: stepped.table.headerHeight,
        },
      )

      if (scope === '2k') {
        // 用户 0930 报「数据多的时候没有滚动效果」：真因是 10s 后首次快照刷新把轮播重置回第一行。
        // 这里跨过一次刷新采样 16s，要求滚动量**单调不减**且至少前进 3 行。
        const series = []
        for (let sample = 0; sample < 24; sample += 1) {
          const value = await page.evaluate(() => {
            const el = document.querySelector('.table-container--carousel')
            return Math.round(el.scrollTop * 100) / 100
          })
          series.push(value)
          await page.waitForTimeout(700)
        }
        const monotonic = series.every((value, index) => index === 0 || value >= series[index - 1] - 0.5)
        const distinct = [...new Set(series)].filter((value) => value > 0)
        report.scopes[scope].series = series
        check(
          scope,
          '#5 跨过快照刷新仍在推进（滚动量单调不减，不被踢回第一行）',
          monotonic && distinct.length >= 3,
          { monotonic, distinctSteps: distinct, series },
        )
      }

      /* ============ B：单工单 52h/标准60h（#3 环形图 ↔ 在制卡 ↔ 投入）============ */
      await page.goto(`${BASE}/work-order-query?${QUERY_B}`, { waitUntil: 'domcontentloaded' })
      await page.waitForSelector('.work-order-table tbody tr', { timeout: 30_000 })
      await page.waitForSelector('.pie-chart-card canvas', { timeout: 30_000 })
      await page.waitForTimeout(2500)
      const single = await page.evaluate(WO_PROBE)
      report.scopes[scope].single = single
      await page.screenshot({ path: `${OUT}/${scope}-b-single-workorder.png` })

      const normalGroup = matrixGroup(single, '在制工单数')
      const warningGroup = matrixGroup(single, '预警工单数')
      const overdueGroup = matrixGroup(single, '超期工单数')
      check(
        scope,
        '#3 单工单（52h/标准60h）：预警 1；在制卡显示全部 1 单',
        Boolean(single.pie && warningGroup && normalGroup) &&
          single.pie.warningCount === 1 &&
          warningGroup.count === 1 &&
          normalGroup.count === 1 &&
          (overdueGroup?.count ?? -1) === 0,
        { pie: single.pie, normal: normalGroup && normalGroup.count, warning: warningGroup && warningGroup.count },
      )
      check(
        scope,
        '#3 预警 投入 = 该工单明细行投入数；在制卡投入 = 全部工单投入',
        single.table.inputCells.length === 1 &&
          metricValue(warningGroup, '投入') === single.table.inputCells[0] &&
          metricValue(normalGroup, '投入') === single.table.inputCells[0],
        { tableInputQty: single.table.inputCells, warningInput: metricValue(warningGroup, '投入'), normalInput: metricValue(normalGroup, '投入') },
      )
      check(
        scope,
        '#3 三张卡片都带口径悬浮说明（避免「同时算在制又算预警」被当成 bug）',
        single.matrix.length === 3 && single.matrix.every((group) => (group.title || '').includes(group.label)),
        single.matrix.map((group) => group.title),
      )
      check(
        scope,
        '#5 数据不足一屏时不轮播、停在顶部',
        single.table.scrollTop === 0 && single.table.partiallyVisible === 0,
        { scrollTop: single.table.scrollTop, totalRows: single.table.totalRows, bodySlots: single.table.bodySlots },
      )

      /* ============ D：20 个项目（#4 柱子很多时变细）============ */
      await page.goto(`${BASE}/work-order-query?${QUERY_D}`, { waitUntil: 'domcontentloaded' })
      await page.waitForSelector('.bar-chart-card canvas', { timeout: 30_000 })
      await page.waitForTimeout(2500)
      const many = await page.evaluate(WO_PROBE)
      report.scopes[scope].many = many
      await page.screenshot({ path: `${OUT}/${scope}-d-many-bars.png` })

      check(
        scope,
        `#4 类目多（20 个）时柱宽变细（实测 ≤ ${EXPECT.maxDrawnBarWidthManyCategories}px 且 < 类目少时的宽度）`,
        many.bar.drawnBarWidth > 0 &&
          many.bar.drawnBarWidth <= EXPECT.maxDrawnBarWidthManyCategories &&
          many.bar.drawnBarWidth < early.bar.drawnBarWidth,
        {
          manyBarWidth: many.bar.drawnBarWidth,
          fewBarWidth: early.bar.drawnBarWidth,
          hostWidth: many.bar.hostWidth,
          scans: many.bar.scans,
        },
      )

      /* ============ E：segments 为空（车间只靠行内 segName）============ */
      await page.goto(`${BASE}/work-order-query?${QUERY_E}`, { waitUntil: 'domcontentloaded' })
      await page.waitForSelector('.work-order-table tbody tr', { timeout: 30_000 })
      await page.waitForSelector('.pie-chart-card canvas', { timeout: 30_000 })
      await page.waitForTimeout(1500)
      const rowOnly = await page.evaluate(WO_PROBE)
      report.scopes[scope].rowOnly = rowOnly
      const rowOnlyNormal = matrixGroup(rowOnly, '在制工单数')
      const rowOnlyWarning = matrixGroup(rowOnly, '预警工单数')
      const rowOnlyOverdue = matrixGroup(rowOnly, '超期工单数')
      const rowOnlyRows = rowOnly.table.rowCells.length
      check(
        scope,
        '#3 快照 segments 为空时车间仍能命中（行内 segName 别名，旧实现会只剩 0 行）',
        rowOnlyRows === 6 &&
          rowOnlyNormal?.count === rowOnlyRows &&
          rowOnly.pie?.total === rowOnlyRows,
        { rows: rowOnlyRows, pie: rowOnly.pie, cards: [rowOnlyNormal?.count, rowOnlyWarning?.count, rowOnlyOverdue?.count], info: rowOnly.infoItems },
      )
      check(
        scope,
        '#1 只筛车间时其余筛选项显示空态',
        rowOnly.infoItems.length === 9 &&
          (rowOnly.infoItems.find((item) => item.label === '车间:') || {}).value === ROW_ONLY_SEG_NAME &&
          ['制造部:', '制程段:', '线体:', '组长:', '项目:', '料号:', '工单:', '执行时长(h):'].every(
            (label) => (rowOnly.infoItems.find((item) => item.label === label) || {}).value === '-',
          ),
        rowOnly.infoItems,
      )

      check(scope, `${scope} 无 console error / page error`, consoleErrors.length === 0 && pageErrors.length === 0, {
        consoleErrors: consoleErrors.slice(0, 3),
        pageErrors: pageErrors.slice(0, 3),
      })
      await context.close()
    }

    /* 跨档一致性：四档只是同一张 2560×1440 画布的等比缩放，设计像素必须逐档相同。 */
    // 设计像素本该逐档相同；但行高是从「缩放后的 rect」反算的，缩放下会有 ~0.05% 的量化误差，
    // 故数值类给一个 0.05 的容差（像素/行），宽度类仍要求严格相等。
    const fields = [
      ['在制工单 制造部列宽', (s) => (s.early.infoItems.find((i) => i.label === '制造部:') || {}).width ?? null, 0],
      ['在制工单 柱宽（5 项目）', (s) => s.early.bar.drawnBarWidth, 0],
      ['在制工单 柱宽（20 项目）', (s) => s.many.bar.drawnBarWidth, 0],
      ['在制工单 表格行高', (s) => s.early.table.rowHeight, 0.05],
      ['在制工单 整屏行数', (s) => s.early.table.bodySlots, 0.05],
    ]
    for (const [label, pick, tolerance] of fields) {
      const values = SCOPES.map((scope) => (report.scopes[scope] ? pick(report.scopes[scope]) : null))
      const present = values.every((value) => typeof value === 'number' && Number.isFinite(value))
      const consistent = present && Math.max(...values) - Math.min(...values) <= tolerance
      check('crossViewport', `四档视口「${label}」一致`, consistent, { values, tolerance })
    }
  } finally {
    await browser.close()
  }
} catch (error) {
  console.error('验收中断：', error)
  failures += 1
} finally {
  vite.kill('SIGTERM')
  await once(vite, 'exit').catch(() => {})
  await new Promise((resolvePromise) => fixture.server.close(resolvePromise))
}

report.finishedAt = new Date().toISOString()
report.failures = failures
writeFileSync(`${OUT}/report.json`, JSON.stringify(report, null, 1))
console.log(`\n=== KBN-02 五项清单验收：${failures === 0 ? 'ALL PASS' : `${failures} FAILED`}（${OUT}/report.json）===`)
process.exit(failures === 0 ? 0 : 1)
