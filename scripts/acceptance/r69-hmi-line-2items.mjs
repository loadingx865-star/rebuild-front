#!/usr/bin/env node
/**
 * R69 验收：线体看板-HMI 两项
 *
 * 用户原文（2026-09-29）：
 *   1)「每小时产出 组合图中：投入和产出两个柱子要靠近，要比和下一个时间的柱子近，
 *      两个时间的距离应该是投入和产出的距离 2 倍」
 *   2)「下方的 主要工站产能达成及良率达成 这里边的 表格 水平平铺到父容器，不要右边留空白」
 *   （同一轮列出的第 3 项「标题居中」用户已明确**暂不做**，故本门禁不覆盖。）
 *
 * 做法：自己起一个 **Mock 模式** dev server（`VITE_DATA_SOURCE=mock`，不需要后端与口令），
 * 打开 `/line-body`（示例客户 SMT / 24S04），用 ECharts display list + DOM 量真实几何。
 *
 * ⚠️ 为什么柱间距要按「比值」而不是写死 px：
 *   · 柱宽/间距都是**相对格宽**的（`barWidth: '20%'`），可视小时数变化时格宽会变，
 *     写死 px 会让比值漂移；门禁因此断言 `组间距 / 组内间距 ≈ 2`（用户原话就是倍数关系），
 *     并额外用「同一张图里塞 15 个类目」的**页内模拟**验证比值与小时数无关。
 * ⚠️ ECharts 柱体矩形的 `shape.height` 是**负数**（`y` 在基线、向上生长）——
 *   取绝对值才能过滤出柱子（本轮踩过，全被过滤掉导致「bars: 0」）。
 *
 * 用法：
 *   node scripts/acceptance/r69-hmi-line-2items.mjs [--out=artifacts/r69-hmi-line] \
 *     [--viewports=2k,fhd,wxga,hd] [--port=5252]
 */

import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { mkdirSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { resolveChromium, resolvePlaywright } from './lib.mjs'

const arg = (name, fallback = null) => {
  const hit = process.argv.find((v) => v.startsWith(`--${name}=`))
  return hit ? hit.slice(name.length + 3) : fallback
}

const OUT = resolve(process.cwd(), arg('out', 'artifacts/r69-hmi-line'))
const PORT = Number(arg('port', '5252'))
const VIEWPORTS = {
  '2k': { width: 2560, height: 1440 },
  fhd: { width: 1920, height: 1080 },
  wxga: { width: 1366, height: 768 },
  hd: { width: 1280, height: 720 },
}
const SCOPES = (arg('viewports', '2k,fhd,wxga,hd') || '').split(',').filter(Boolean)
mkdirSync(OUT, { recursive: true })

/** 期望值集中在此（改数值只看这一段）。 */
const EXPECT = {
  /** #1：组间距 / 组内间距 的目标倍数（用户原话「两个时间的距离应该是投入和产出的距离 2 倍」）。 */
  gapRatio: 2,
  /** 比值容差（量到 1.9–2.1 即通过）。 */
  gapRatioTolerance: 0.1,
  /** 柱宽不应因本次改动明显变窄/变胖（改前 18px、改后实测 18.6px @12 个时点）。 */
  barWidthRange: [16, 21],
  /** 页内模拟 15 个时点时的比值容差。 */
  simulatedRatioTolerance: 0.12,
  /** #2：表格右侧留白（相对父容器内容盒）上限，单位 px。 */
  maxRightBlankPx: 1,
  /** #2：表格与父容器内容盒的填充率下限。 */
  minFillRatio: 0.99,
  /** #2：一列的最小可读宽（与 `HMI_YIELD_COLUMN_WIDTH` 同口径）。 */
  minColumnWidth: 128,
  /** #2：等分铺满时各列宽度差的上限。 */
  maxColumnSpreadPx: 1.5,
  /** #2：模拟「工站多到排不下」（12 列）时表格应展宽并可横向滚动。 */
  overflowColumns: 12,
  overflowColumnWidth: 130,
}

/** 示例客户 SMT 线体 24S04 的 Mock 路由（`KBN01_LCT_MESSMT_SMT_24S04`，见 `mock/data/kbn01.ts`）。 */
const LINE_PATH =
  '/line-body?processSection=SMT&line=24S04&date=2026-09-29&routeId=' +
  encodeURIComponent('KBN01_LCT_MESSMT_SMT_24S04')

const AUTH_SNAPSHOT = JSON.stringify({
  token: 'r69-mock-token',
  tokenExpiresAt: new Date(Date.now() + 86_400_000).toISOString(),
  scopeSelected: true,
  activeScope: {},
  userProfile: {
    account: 'r69-mock',
    displayName: 'R69 Mock',
    allowedScopes: { factories: [], workshops: [], lines: [], shifts: [] },
  },
})

/* ------------------------------------------------------------------ 页面探针 */

const PROBE = () => {
  const round = (v) => (typeof v === 'number' ? Math.round(v * 100) / 100 : v)
  /*
   * 🔴 画布是 **2560×1440 固定布局 + `transform: scale()`**：`getBoundingClientRect()` 拿到的是**屏幕像素**，
   *    而 `getComputedStyle` 的 padding/border、`offsetWidth`/`scrollWidth`/`clientWidth` 以及 ECharts 内部几何
   *    都是**布局像素 = 设计像素**。混用两者会在非 2k 档产生**假红**：
   *    实测（本门禁第一版）fhd/wxga/hd 上「列宽 97.24 / 69.18 / 64.83」「右留白 −4.75 / −8.87 / −9.5」，
   *    其实全部是「屏幕 px 减未缩放的 padding」造成的（fhd scale 0.75：18px padding 的差 = 4.5px）。
   *    本仓多个验收脚本都踩过这一条（r65 文档专门写过），这里统一把 rect 除回设计像素。
   */
  const root = document.querySelector('.production-dashboard')
  const rootRect = root ? root.getBoundingClientRect() : null
  const scale = root && root.offsetWidth > 0 && rootRect ? rootRect.width / root.offsetWidth : 1
  const design = (value) => round(value / scale)

  /** 走 Vue 组件树拿 ECharts 实例（与 r65/r66 探针同款做法）。 */
  const findChartIn = (hostSelector) => {
    const host = document.querySelector(hostSelector)
    if (!host) return null
    const app = document.querySelector('#app').__vue_app__
    let chart = null
    const seen = new Set()
    const visit = (instance) => {
      if (!instance || seen.has(instance) || chart) return
      seen.add(instance)
      const el = instance.vnode && instance.vnode.el
      if (instance.exposed && typeof instance.exposed.getInstance === 'function' && el && host.contains(el)) {
        const candidate = instance.exposed.getInstance()
        if (candidate && typeof candidate.getWidth === 'function') chart = candidate
      }
      if (chart) return
      const walk = (vnode) => {
        if (!vnode || chart) return
        if (Array.isArray(vnode)) return vnode.forEach(walk)
        if (vnode.component) visit(vnode.component)
        if (vnode.suspense) {
          walk(vnode.suspense.activeBranch)
          walk(vnode.suspense.ssContent)
        }
        walk(vnode.children)
      }
      walk(instance.subTree)
    }
    const walkRoot = (vnode) => {
      if (!vnode) return
      if (Array.isArray(vnode)) return vnode.forEach(walkRoot)
      if (vnode.component) visit(vnode.component)
      walkRoot(vnode.children)
    }
    walkRoot(app._instance ? app._instance.subTree : null)
    return chart
  }

  /** 柱体矩形（排除图例小方块）。⚠️ ECharts 的柱高是负数。 */
  const barRects = (chart) => {
    const height = chart.getHeight()
    return chart
      .getZr()
      .storage.getDisplayList()
      .filter((el) => {
        const shape = el.shape
        if (!(el.type === 'rect' && !el.ignore && shape)) return false
        const h = Math.abs(shape.height)
        const top = Math.min(shape.y, shape.y + shape.height)
        return shape.width >= 6 && shape.width <= 40 && h > 20 && top < height - 45
      })
      .map((el) => ({ x: el.shape.x, w: el.shape.width }))
      .sort((a, b) => a.x - b.x)
  }

  /** 柱体按「每类目 2 根」配对 → 组内间距 / 组间距。 */
  const barGaps = (chart) => {
    const bars = barRects(chart)
    if (bars.length < 4) return { bars: bars.length, intraAvg: null, interAvg: null, ratio: null }
    const intra = []
    const inter = []
    for (let i = 0; i + 1 < bars.length; i += 2) intra.push(round(bars[i + 1].x - (bars[i].x + bars[i].w)))
    for (let i = 0; i + 3 < bars.length; i += 2) inter.push(round(bars[i + 2].x - (bars[i + 1].x + bars[i + 1].w)))
    const avg = (list) => (list.length ? round(list.reduce((s, v) => s + v, 0) / list.length) : null)
    const intraAvg = avg(intra)
    const interAvg = avg(inter)
    return {
      bars: bars.length,
      categoryCount: bars.length / 2,
      barWidth: round(bars[0].w),
      intraAvg,
      interAvg,
      ratio: intraAvg && interAvg ? round(interAvg / intraAvg) : null,
      intraGaps: intra,
      interGaps: inter,
    }
  }

  /**
   * 柱顶数值标签两两是否重叠（柱子靠近后最容易出的问题）。
   * ⚠️ 本图的渲染器是 **canvas**：DOM 里没有 `tspan`（第一版就这幺写成 `querySelectorAll('tspan')`，
   *    量到 0 个 → 断言假绿）。正确做法是从 zrender display list 取文本元素，
   *    用 `getBoundingRect()` + `transformCoordToGlobal()` 算回图表坐标。
   */
  const labelOverlaps = (chart) => {
    const list = chart.getZr().storage.getDisplayList().filter((el) => el.type === 'tspan' || (el.style && typeof el.style.text === 'string'))
    const boxes = list
      .map((el) => {
        const rect = typeof el.getBoundingRect === 'function' ? el.getBoundingRect() : null
        if (!rect || typeof el.transformCoordToGlobal !== 'function') return null
        const a = el.transformCoordToGlobal(rect.x, rect.y)
        const b = el.transformCoordToGlobal(rect.x + rect.width, rect.y + rect.height)
        const box = {
          text: (el.style && el.style.text) || '',
          x: Math.min(a[0], b[0]),
          y: Math.min(a[1], b[1]),
          w: Math.abs(b[0] - a[0]),
          h: Math.abs(b[1] - a[1]),
        }
        /* 只看绘图区内的文字（排除 y 轴刻度、图例、横轴） */
        return box.y > 70 && box.y + box.h < 470 ? box : null
      })
      .filter(Boolean)
    const pairs = []
    for (let i = 0; i < boxes.length; i += 1) {
      for (let j = i + 1; j < boxes.length; j += 1) {
        const a = boxes[i]
        const b = boxes[j]
        const overlapX = Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x)
        const overlapY = Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y)
        if (overlapX > 0.5 && overlapY > 0.5) {
          pairs.push({ a: a.text, b: b.text, overlapX: round(overlapX), overlapY: round(overlapY) })
        }
      }
    }
    return { labelCount: boxes.length, overlaps: pairs.slice(0, 6), overlapCount: pairs.length }
  }

  const hourlyChart = findChartIn('.hmi-hourly-panel')
  const hourlyOption = hourlyChart ? hourlyChart.getOption() : null
  const barSeries = hourlyOption
    ? hourlyOption.series.filter((s) => s.type === 'bar').map((s) => ({
        name: s.name,
        barWidth: s.barWidth,
        barGap: s.barGap,
      }))
    : null

  /* ---------------- #2 表格 vs 父容器 ---------------- */
  const panel = document.querySelector('.hmi-station-panel')
  const table = document.querySelector('.hmi-station-table')
  const panelStyle = panel ? getComputedStyle(panel) : null
  /* padding/border 来自 getComputedStyle → 已是布局（设计）像素，**不能**再除 scale。 */
  const panelContent = panel
    ? (() => {
        const r = panel.getBoundingClientRect()
        const pl = Number.parseFloat(panelStyle.paddingLeft) || 0
        const pr = Number.parseFloat(panelStyle.paddingRight) || 0
        const bl = Number.parseFloat(panelStyle.borderLeftWidth) || 0
        const br = Number.parseFloat(panelStyle.borderRightWidth) || 0
        return {
          /* ⚠️ padding/border 是**布局像素**，必须**先**把 rect 除回设计像素、**再**加减它们；
             写成 `design(r.left + pl)` 会把 padding 也除一次（fhd 上就会差 4.5px → 假红的「右留白 −6.33」）。 */
          l: round(design(r.left) + bl + pl),
          r: round(design(r.right) - br - pr),
          w: round(design(r.width) - bl - br - pl - pr),
        }
      })()
    : null
  const tableRect = table ? table.getBoundingClientRect() : null
  const columnWidths = table
    ? [...table.querySelectorAll('thead th')].map((th) => design(th.getBoundingClientRect().width))
    : []
  const tableBox = table
    ? {
        cssWidth: getComputedStyle(table).width,
        offsetWidth: table.offsetWidth,
        clientWidth: table.clientWidth,
        scrollWidth: table.scrollWidth,
        scrollable: table.scrollWidth > table.clientWidth + 1,
        columnCount: columnWidths.length,
        columnWidths,
        columnSpread: columnWidths.length ? round(Math.max(...columnWidths) - Math.min(...columnWidths)) : null,
        minColumnWidth: columnWidths.length ? round(Math.min(...columnWidths)) : null,
        tableWidth: table.querySelector('table') ? design(table.querySelector('table').getBoundingClientRect().width) : null,
      }
    : null

  return {
    hourly: {
      hasChart: Boolean(hourlyChart),
      chartWidth: hourlyChart ? hourlyChart.getWidth() : null,
      series: barSeries,
      gaps: hourlyChart ? barGaps(hourlyChart) : null,
      labels: hourlyChart ? labelOverlaps(hourlyChart) : null,
    },
    table: {
      scale: round(scale),
      panelContent,
      tableRect: tableRect
        ? { l: design(tableRect.left), r: design(tableRect.right), w: design(tableRect.width) }
        : null,
      box: tableBox,
      rightBlankPx: tableRect && panelContent ? round(panelContent.r - design(tableRect.right)) : null,
      leftGapPx: tableRect && panelContent ? round(design(tableRect.left) - panelContent.l) : null,
      fillRatio: tableRect && panelContent
        ? round(design(tableRect.width) / panelContent.w)
        : null,
    },
    /* #3 标题居中用户已撤下 —— 只记录现状，不做断言（改动前 = 居中于图表列，偏移 -187px）。 */
    titleInfo: (() => {
      const title = document.querySelector('.hmi-station-chart h2')
      if (!title || !panelContent) return null
      const r = title.getBoundingClientRect()
      const titleCenter = design(r.left + r.width / 2)
      const panelCenter = panelContent.l + panelContent.w / 2
      return {
        text: title.textContent.trim(),
        centerX: round(titleCenter),
        panelContentCenterX: round(panelCenter),
        offsetVsPanelCenter: round(titleCenter - panelCenter),
      }
    })(),
  }
}

/** 页内模拟：把类目数换成 15（白天/夜班数据都可能是不同小时数）后再量一次比值。 */
const SIMULATE_15 = (chartSelector) =>
  (async () => {
    const host = document.querySelector(chartSelector)
    const app = document.querySelector('#app').__vue_app__
    let chart = null
    const seen = new Set()
    const visit = (instance) => {
      if (!instance || seen.has(instance) || chart) return
      seen.add(instance)
      const el = instance.vnode && instance.vnode.el
      if (instance.exposed && typeof instance.exposed.getInstance === 'function' && el && host.contains(el)) {
        const candidate = instance.exposed.getInstance()
        if (candidate && typeof candidate.getWidth === 'function') chart = candidate
      }
      if (chart) return
      const walk = (vnode) => {
        if (!vnode || chart) return
        if (Array.isArray(vnode)) return vnode.forEach(walk)
        if (vnode.component) visit(vnode.component)
        if (vnode.suspense) {
          walk(vnode.suspense.activeBranch)
          walk(vnode.suspense.ssContent)
        }
        walk(vnode.children)
      }
      walk(instance.subTree)
    }
    const walkRoot = (vnode) => {
      if (!vnode) return
      if (Array.isArray(vnode)) return vnode.forEach(walkRoot)
      if (vnode.component) visit(vnode.component)
      walkRoot(vnode.children)
    }
    walkRoot(app._instance ? app._instance.subTree : null)
    if (!chart) return null
    const option = chart.getOption()
    const sourceBars = option.series.filter((s) => s.type === 'bar')
    const barData = sourceBars.map((s) => s.data)
    const lineSeries = option.series.filter((s) => s.type === 'line')
    const lineData = lineSeries.length ? lineSeries[0].data : null
    const hours = Array.from({ length: 15 }, (_, i) => `${String(8 + i).padStart(2, '0')}:00`)
    const series = option.series.map((s) => {
      if (s.type === 'bar') {
        const base = barData[option.series.filter((x) => x.type === 'bar').indexOf(s)] || []
        return { ...s, data: hours.map((_, i) => base[i % base.length]) }
      }
      if (s.type === 'line' && lineData) return { ...s, data: hours.map((_, i) => lineData[i % lineData.length]) }
      return s
    })
    chart.setOption({ xAxis: [{ data: hours }], series })
    await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)))
    const bars = chart
      .getZr()
      .storage.getDisplayList()
      .filter((el) => {
        const shape = el.shape
        if (!(el.type === 'rect' && !el.ignore && shape)) return false
        const h = Math.abs(shape.height)
        const top = Math.min(shape.y, shape.y + shape.height)
        return shape.width >= 6 && shape.width <= 40 && h > 20 && top < chart.getHeight() - 45
      })
      .map((el) => ({ x: el.shape.x, w: el.shape.width }))
      .sort((a, b) => a.x - b.x)
    const intra = []
    const inter = []
    for (let i = 0; i + 1 < bars.length; i += 2) intra.push(bars[i + 1].x - (bars[i].x + bars[i].w))
    for (let i = 0; i + 3 < bars.length; i += 2) inter.push(bars[i + 2].x - (bars[i + 1].x + bars[i + 1].w))
    const avg = (l) => (l.length ? l.reduce((s, v) => s + v, 0) / l.length : null)
    const intraAvg = avg(intra)
    const interAvg = avg(inter)
    return {
      categoryCount: bars.length / 2,
      barWidth: bars.length ? Math.round(bars[0].w * 100) / 100 : null,
      intraAvg: intraAvg === null ? null : Math.round(intraAvg * 100) / 100,
      interAvg: interAvg === null ? null : Math.round(interAvg * 100) / 100,
      ratio: intraAvg && interAvg ? Math.round((interAvg / intraAvg) * 100) / 100 : null,
    }
  })()

/**
 * 机制护栏（独立一次导航后跑，会临时改 DOM）：把良率表**真的**加到 12 列，
 * 并按「列数 × 130px」写 CSS 变量 —— 此时应展宽到 1560px、每列 ≈130px、且可以横向滚动。
 * mock 只有 8 个工站（9 列），跑不到这条分支，所以用克隆单元格的方式验证一次。
 */
const OVERFLOW_PROBE = () => {
  const round = (v) => Math.round(v * 100) / 100
  const root = document.querySelector('.production-dashboard')
  const rootRect = root ? root.getBoundingClientRect() : null
  const scale = root && root.offsetWidth > 0 && rootRect ? rootRect.width / root.offsetWidth : 1
  const design = (value) => round(value / scale)
  const container = document.querySelector('.hmi-station-table')
  const table = container ? container.querySelector('table') : null
  if (!container || !table) return null
  const headerRow = table.querySelector('thead tr')
  const bodyRows = [...table.querySelectorAll('tbody tr')]
  const target = 12
  const current = headerRow.children.length
  const added = []
  for (let i = current; i < target; i += 1) {
    const th = headerRow.lastElementChild.cloneNode(true)
    headerRow.appendChild(th)
    added.push([headerRow, th])
    bodyRows.forEach((tr) => {
      const td = tr.lastElementChild.cloneNode(true)
      tr.appendChild(td)
      added.push([tr, td])
    })
  }
  container.style.setProperty('--hmi-yield-columns', String(target))
  container.style.setProperty('--hmi-yield-table-width', `${target * 130}px`)
  const columns = [...headerRow.children].map((th) => design(th.getBoundingClientRect().width))
  const result = {
    columnCount: columns.length,
    tableWidth: design(table.getBoundingClientRect().width),
    scrollWidth: container.scrollWidth,
    clientWidth: container.clientWidth,
    scrollable: container.scrollWidth > container.clientWidth + 1,
    minColumn: round(Math.min(...columns)),
    maxColumn: round(Math.max(...columns)),
  }
  added.forEach(([parent, node]) => parent.removeChild(node))
  container.style.removeProperty('--hmi-yield-columns')
  container.style.removeProperty('--hmi-yield-table-width')
  return result
}

/* ------------------------------------------------------------------ 断言框架 */

const report = { startedAt: new Date().toISOString(), expect: EXPECT, port: PORT, checks: [], scopes: {} }
let failures = 0
const check = (scope, name, ok, detail) => {
  report.checks.push({ scope, name, ok: Boolean(ok), detail })
  if (!ok) failures += 1
  console.log(`${ok ? 'PASS' : 'FAIL'} ${scope} :: ${name}${ok ? '' : `  → ${JSON.stringify(detail)}`}`)
}

/* ------------------------------------------------------------------ 起 Mock dev server */

const vite = spawn('npx', ['vite', '--port', String(PORT), '--strictPort', '--host', '127.0.0.1'], {
  cwd: process.cwd(),
  env: { ...process.env, VITE_DATA_SOURCE: 'mock', VITE_DEV_PROXY_TARGET: '' },
  stdio: 'ignore',
})
const BASE = `http://127.0.0.1:${PORT}`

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
    await new Promise((r) => setTimeout(r, 250))
  }
  if (!ready) throw new Error(`mock dev server 未在 ${BASE} 就绪`)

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

      await page.goto(`${BASE}${LINE_PATH}`, { waitUntil: 'domcontentloaded' })
      await page.waitForSelector('.hmi-station-table table', { timeout: 40_000 })
      await page.waitForSelector('.hmi-hourly-panel canvas', { timeout: 40_000 })
      await page.waitForTimeout(4000)

      const measured = await page.evaluate(PROBE)
      const simulated = await page.evaluate(SIMULATE_15, '.hmi-hourly-panel')
      const overflow = await page.evaluate(OVERFLOW_PROBE)
      report.scopes[scope] = { measured, simulated, overflow }
      await page.screenshot({ path: `${OUT}/${scope}-line-body-hmi.png` })

      /* ---------------- #1 柱间距 ---------------- */
      const gaps = measured.hourly.gaps
      check(
        scope,
        `R69-1 每小时产出：组间距 / 组内间距 ≈ ${EXPECT.gapRatio}（实测 ${gaps ? `${gaps.intraAvg} / ${gaps.interAvg} = ${gaps.ratio}` : '未量到'}）`,
        Boolean(gaps) &&
          gaps.ratio !== null &&
          Math.abs(gaps.ratio - EXPECT.gapRatio) <= EXPECT.gapRatioTolerance &&
          gaps.intraAvg < gaps.interAvg,
        gaps,
      )
      check(
        scope,
        `R69-1 柱宽仍在 ${EXPECT.barWidthRange[0]}–${EXPECT.barWidthRange[1]}px（与改动前 18px 同档，没有为了间距把柱子压细）`,
        Boolean(gaps) && gaps.barWidth >= EXPECT.barWidthRange[0] && gaps.barWidth <= EXPECT.barWidthRange[1],
        gaps ? { barWidth: gaps.barWidth } : null,
      )
      check(
        scope,
        `R69-1 口径与小时数无关（页内模拟 15 个时点后比值仍为 ${EXPECT.gapRatio}±${EXPECT.simulatedRatioTolerance}）`,
        Boolean(simulated) &&
          simulated.ratio !== null &&
          Math.abs(simulated.ratio - EXPECT.gapRatio) <= EXPECT.simulatedRatioTolerance,
        simulated,
      )
      check(
        scope,
        'R69-1 柱顶数值标签互不重叠（且确实量到了标签，不是空集）',
        Boolean(measured.hourly.labels) &&
          measured.hourly.labels.labelCount >= 12 &&
          measured.hourly.labels.overlapCount === 0,
        measured.hourly.labels,
      )

      /* ---------------- #2 表格平铺 ---------------- */
      const table = measured.table
      check(
        scope,
        `R69-2 表格水平铺满父容器（右侧留白 ≤ ${EXPECT.maxRightBlankPx}px，实测 ${table.rightBlankPx}px）`,
        table.rightBlankPx !== null && table.rightBlankPx <= EXPECT.maxRightBlankPx && table.leftGapPx <= EXPECT.maxRightBlankPx,
        { rightBlankPx: table.rightBlankPx, leftGapPx: table.leftGapPx, fillRatio: table.fillRatio },
      )
      check(
        scope,
        `R69-2 填充率 ≥ ${EXPECT.minFillRatio}（改前 0.67）`,
        table.fillRatio !== null && table.fillRatio >= EXPECT.minFillRatio,
        { fillRatio: table.fillRatio, panelContent: table.panelContent, table: table.tableRect },
      )
      check(
        scope,
        `R69-2 每列仍 ≥ ${EXPECT.minColumnWidth}px 且各列等宽（列宽差 ≤ ${EXPECT.maxColumnSpreadPx}px）`,
        Boolean(table.box) &&
          table.box.minColumnWidth >= EXPECT.minColumnWidth &&
          table.box.columnSpread <= EXPECT.maxColumnSpreadPx,
        table.box ? { min: table.box.minColumnWidth, spread: table.box.columnSpread, widths: table.box.columnWidths } : null,
      )
      check(
        scope,
        'R69-2 铺满后**不产生多余的横向滚动条**（9 列装得下时不应可滚动）',
        Boolean(table.box) && table.box.scrollable === false,
        table.box ? { scrollWidth: table.box.scrollWidth, clientWidth: table.box.clientWidth } : null,
      )
      check(
        scope,
        `R69-2 机制护栏：工站多到排不下（真加满 ${EXPECT.overflowColumns} 列）时表格展宽到 ${EXPECT.overflowColumns * EXPECT.overflowColumnWidth}px、每列 ≈${EXPECT.overflowColumnWidth}px 且仍可左右拖动`,
        Boolean(overflow) &&
          overflow.scrollable === true &&
          Math.abs(overflow.minColumn - EXPECT.overflowColumnWidth) <= 2 &&
          Math.abs(overflow.maxColumn - EXPECT.overflowColumnWidth) <= 2,
        overflow,
      )
      check(scope, `${scope} 无 console error / page error`, consoleErrors.length === 0 && pageErrors.length === 0, {
        consoleErrors: consoleErrors.slice(0, 3),
        pageErrors: pageErrors.slice(0, 3),
      })
      await context.close()
    }

    /* 跨档一致性：同一张 2560×1440 画布的等比缩放 → 设计像素必须逐档相同。 */
    const fields = [
      ['柱 组内/组间距', (s) => `${s.measured.hourly.gaps.intraAvg}/${s.measured.hourly.gaps.interAvg}`],
      ['柱 比值', (s) => s.measured.hourly.gaps.ratio],
      ['表格 列数', (s) => s.measured.table.box.columnCount],
      ['表格 列宽（最小）', (s) => s.measured.table.box.minColumnWidth],
      ['表格 右留白', (s) => s.measured.table.rightBlankPx],
      ['表格 填充率', (s) => s.measured.table.fillRatio],
      ['标题相对面板中心偏移（仅记录）', (s) => s.measured.titleInfo.offsetVsPanelCenter],
    ]
    for (const [label, pick] of fields) {
      const values = SCOPES.map((scope) => (report.scopes[scope] ? pick(report.scopes[scope]) : null))
      check('crossViewport', `四档视口「${label}」一致`, new Set(values.map(String)).size === 1 && values.every((v) => v !== null), {
        values,
      })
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
}

report.finishedAt = new Date().toISOString()
report.failures = failures
writeFileSync(`${OUT}/report.json`, JSON.stringify(report, null, 1))
console.log(`\n=== R69 线体看板-HMI 两项验收：${failures === 0 ? 'ALL PASS' : `${failures} FAILED`}（${OUT}/report.json）===`)
process.exit(failures === 0 ? 0 : 1)
