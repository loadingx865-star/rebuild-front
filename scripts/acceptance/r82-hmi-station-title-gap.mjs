#!/usr/bin/env node
/**
 * R82 验收：线体看板-HMI —「主要工站产能达成及良率达成」标题下移（不再贴 a8 面板上边框）
 *
 * 用户原文（2026-10-08）：
 *   「线体看板-HMI：中间下方的图形中 主要工站产能达成及良率达成 这个标题太靠近边缘，
 *     应该向下方移动一些，让整体看起来更协调」
 * 即：a8 面板（`.hmi-station-panel`）内，标题 `.hmi-station-chart h2` 的**上净空**太小。
 *
 * 口径（都用**画布设计 px**；本仓画布固定 2560×1440，再 `transform: scale()` 适配四档分辨率，
 * 所以设计像素在四档必须**逐档相同**，`getBoundingClientRect()` 要先除 scale）：
 *   净空 = `h2` 墨迹顶端（`Range.getBoundingClientRect()`，比 40.5px 行盒顶再低 1px）
 *          − `.hmi-station-chart` 内容顶。
 *   改前 4.75px（首行 48px，行盒居中 → (48−40.5)/2 + 1）；
 *   原型 `看板原型/18.HMI-线体看板/HMI线体看板1.jpg` 换算（jpg × 0.7747 = 画布 px）：
 *         a8 上边框 jpg 969（1 画布 px 边框 ≈1.29 jpg px）→ 内容顶 ≈ jpg 970.3；标题墨迹顶 jpg 984
 *         → 净空 13.7 jpg px = **10.6 画布 px**；
 *   改后 10.75px（首行 48→60px），上下留白 10.75 / 11.25px 基本对称。
 *
 * 做法：自起 **Mock 模式** dev server（`VITE_DATA_SOURCE=mock`，不需要后端与口令），
 * 打开 `/line-body`（示例客户 SMT / 24S04），四档视口各量一遍几何 + 结构不变量 + 截图。
 *
 * ⚠️ 本门禁**必须能证伪**：把 `ProductionDashboardRenderer.vue` 里
 * `.hmi-station-chart` 的 `grid-template-rows` 首行改回 `48px`，本脚本必须报红（净空 4.75px）。
 *
 * 用法：
 *   node scripts/acceptance/r82-hmi-station-title-gap.mjs [--out=artifacts/r82-hmi-station-title]
 *     [--viewports=2k,fhd,wxga,hd] [--port=5254]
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

const OUT = resolve(process.cwd(), arg('out', 'artifacts/r82-hmi-station-title'))
const PORT = Number(arg('port', '5254'))
const VIEWPORTS = {
  '2k': { width: 2560, height: 1440 },
  fhd: { width: 1920, height: 1080 },
  wxga: { width: 1366, height: 768 },
  hd: { width: 1280, height: 720 },
}
const SCOPES = (arg('viewports', '2k,fhd,wxga,hd') || '').split(',').filter(Boolean)
mkdirSync(OUT, { recursive: true })

/** 期望值集中在此（改设计只看这一段）。 */
const EXPECT = {
  /** 目标上净空：原型换算 10.6px（改后实测 10.75）。 */
  prototypeClearanceAbove: 10.6,
  /** 上净空容差（px）。 */
  clearanceTolerance: 2.5,
  /** 改前的错误值：上净空**必须**明显大于它（否则说明改动没生效）。 */
  legacyClearanceAbove: 4.75,
  legacyGuardMargin: 2,
  /** 改动后 `.hmi-station-chart` 首行（标题带）目标高（px）。 */
  titleRowHeight: 60,
  /** 标题上下留白的对称性容差（px，原型与设计意图都要求基本居中）。 */
  symmetryTolerance: 2.5,
  /** 标题水平居中于**图表列**（不是整个 a8 面板 —— 右侧还有 360px 寄语块）的容差（px）。 */
  horizontalCenterTolerance: 1,
  /** ECharts `grid` 固定 inset（`hmiStationOption`：top 66 / bottom 46，无 dataZoom 时）——用于折算绘图区。 */
  chartGridInsetTop: 66,
  chartGridInsetBottom: 46,
  /** 绘图区最小高度（改前 231px，改后 219px；低于 200 说明标题吃掉了太多图表高度）。 */
  minPlotHeight: 200,
  /**
   * 设计 px 容差。
   * ⚠️ 四档分辨率是 `transform: scale()`（wxga = 1366/2560 = 0.5336，非整数倍），
   *   浏览器 `getBoundingClientRect()` 返回的屏幕 px 有 1/64px 级量化，除回设计像素后
   *   会出现 0.6px 级残差（本轮实测 wxga 的明细表顶 1225.4 vs 2k 的 1226）。
   *   所以「跨档一致 / 容器不变量」必须用容差比对（按字符串全等比是**假门禁**）。
   */
  designPxTolerance: 1,
}

/** 示例客户 SMT 线体 24S04 的 Mock 路由（`KBN01_LCT_MESSMT_SMT_24S04`，见 `mock/data/kbn01.ts`）。 */
const LINE_PATH =
  '/line-body?processSection=SMT&line=24S04&date=2026-09-29&routeId=' +
  encodeURIComponent('KBN01_LCT_MESSMT_SMT_24S04')

const AUTH_SNAPSHOT = JSON.stringify({
  token: 'r82-mock-token',
  tokenExpiresAt: new Date(Date.now() + 86_400_000).toISOString(),
  scopeSelected: true,
  activeScope: {},
  userProfile: {
    account: 'r82-mock',
    displayName: 'R82 Mock',
    allowedScopes: { factories: [], workshops: [], lines: [], shifts: [] },
  },
})

/** a8 面板的结构不变量（改前 = 改后，用来证明「只动了 .hmi-station-chart 内部的行分配」）。 */
const CONTAINER = {
  panelHeight: 590,
  visualHeight: 391,
  chartContainerHeight: 391,
  tableTop: 1226,
  tableHeight: 185,
  noteTop: 835,
  noteHeight: 391,
  noteWidth: 360,
  panelPaddingBottom: 12,
  panelBorders: 2,
}

/* ------------------------------------------------------------------ 页面探针 */

const PROBE = () => {
  const round = (v) => (typeof v === 'number' ? Math.round(v * 100) / 100 : v)
  const root = document.querySelector('.production-dashboard')
  if (!root) return null
  const rootRect = root.getBoundingClientRect()
  const scale = root.offsetWidth > 0 && rootRect ? rootRect.width / root.offsetWidth : 1
  /** `getBoundingClientRect()` 是屏幕 px、布局常量是设计 px → 统一除回设计像素。 */
  const design = (value) => round(value / scale)

  const panel = document.querySelector('[data-region="a8"]')
  if (!panel) return null
  const visual = panel.querySelector('.hmi-station-visual')
  const chart = panel.querySelector('.hmi-station-chart')
  const h2 = panel.querySelector('.hmi-station-chart h2')
  const chartHost = panel.querySelector('.hmi-station-chart .base-chart')
  const note = panel.querySelector('.hmi-station-note')
  const table = panel.querySelector('.hmi-station-table')
  if (!visual || !chart || !h2 || !chartHost || !note || !table) return null

  const box = (el) => {
    const r = el.getBoundingClientRect()
    return { top: design(r.top), bottom: design(r.bottom), height: design(r.height), width: design(r.width) }
  }
  const h2Box = box(h2)
  /*
   * 墨迹盒：`h2` 是块级 + `text-align: center`，它的 rect 是**整列宽**，
   * 量「文字实际占的框」必须走 Range（否则水平居中永远成立 = 假绿）。
   */
  const range = document.createRange()
  range.selectNodeContents(h2)
  const inkRect = range.getBoundingClientRect()

  /* ⚠️ `getComputedStyle` 的 padding / grid-template-rows 是**布局像素 = 设计像素**，
     不能除 scale（`getBoundingClientRect` 才是屏幕 px）—— 两者混用只在非 2K 档出错（本轮踩过）。 */
  const chartRows = getComputedStyle(chart).gridTemplateRows.split(' ').map((v) => round(parseFloat(v)))
  const chartBox = box(chart)
  const chartHostBox = box(chartHost)

  return {
    scale: round(scale),
    title: h2.textContent.trim(),
    panel: box(panel),
    panelPaddingBottom: parseFloat(getComputedStyle(panel).paddingBottom),
    visual: box(visual),
    chart: chartBox,
    chartRows,
    h2: h2Box,
    chartHost: chartHostBox,
    note: box(note),
    table: box(table),
    ink: {
      top: design(inkRect.top),
      bottom: design(inkRect.bottom),
      height: design(inkRect.height),
      left: design(inkRect.left),
      right: design(inkRect.right),
      width: design(inkRect.width),
      centerX: design((inkRect.left + inkRect.right) / 2),
    },
    /** 上净空：标题墨迹顶 − `.hmi-station-chart` 内容顶。 */
    clearanceAbove: round(design(inkRect.top) - chartBox.top),
    /** 下净空：图表画布顶 − 标题墨迹底。 */
    clearanceBelow: round(chartHostBox.top - design(inkRect.bottom)),
    /** 标题墨迹中心相对**图表列**中心的偏移（>0 = 偏右）。 */
    inkOffsetVsChartColumn: round(
      design((inkRect.left + inkRect.right) / 2) - (design(chart.getBoundingClientRect().left) + design(chart.getBoundingClientRect().width) / 2),
    ),
    overflowX: h2.scrollWidth - h2.clientWidth,
    /** 屏幕 px 的面板外框（给 `page.screenshot({ clip })` 用，clip 吃的是 CSS/屏幕 px）。 */
    panelScreen: (() => {
      const r = panel.getBoundingClientRect()
      return { x: r.left, y: r.top, width: r.width, height: r.height }
    })(),
  }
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
      await page.waitForSelector('.hmi-station-chart .base-chart canvas', { timeout: 40_000 })
      await page.waitForSelector('.hmi-station-table table', { timeout: 40_000 })
      await page.waitForTimeout(3000)

      const m = await page.evaluate(PROBE)
      report.scopes[scope] = m
      await page.screenshot({ path: `${OUT}/${scope}-line-body-hmi.png` })
      if (m) {
        /* 只截 a8 面板（含标题带）——人眼复看用，不进断言。 */
        const pad = 6
        await page.screenshot({
          path: `${OUT}/${scope}-a8-panel.png`,
          clip: {
            x: Math.max(0, m.panelScreen.x - pad),
            y: Math.max(0, m.panelScreen.y - pad),
            width: Math.min(viewport.width, m.panelScreen.width + pad * 2),
            height: Math.min(viewport.height, m.panelScreen.height + pad * 2),
          },
        })
      }

      if (!m) {
        check(scope, '量到 a8 面板与标题（探针可用）', false, { probe: 'null' })
        await context.close()
        continue
      }

      /* ---------------- ① 用户诉求：标题上净空 ---------------- */
      const above = m.clearanceAbove
      check(
        scope,
        `R82 标题上净空 ${above}px ≈ 原型 ${EXPECT.prototypeClearanceAbove}px（容差 ±${EXPECT.clearanceTolerance}）`,
        above !== null && Math.abs(above - EXPECT.prototypeClearanceAbove) <= EXPECT.clearanceTolerance,
        { clearanceAbove: above, prototype: EXPECT.prototypeClearanceAbove },
      )
      check(
        scope,
        `R82 确实比改前更靠下（上净空 ${above}px > 改前 ${EXPECT.legacyClearanceAbove} + ${EXPECT.legacyGuardMargin}px）`,
        above !== null && above > EXPECT.legacyClearanceAbove + EXPECT.legacyGuardMargin,
        { clearanceAbove: above, legacy: EXPECT.legacyClearanceAbove },
      )
      check(
        scope,
        `R82 标题带（.hmi-station-chart 首行）为 ${EXPECT.titleRowHeight}px`,
        m.chartRows.length === 2 && Math.abs(m.chartRows[0] - EXPECT.titleRowHeight) <= 0.5,
        { chartRows: m.chartRows },
      )

      /* ---------------- ② 「更协调」：上下留白基本对称 ---------------- */
      const below = m.clearanceBelow
      check(
        scope,
        `R82 标题上下留白基本对称（上 ${above} / 下 ${below}，差 ≤ ${EXPECT.symmetryTolerance}px）`,
        above !== null && below !== null && Math.abs(above - below) <= EXPECT.symmetryTolerance,
        { above, below },
      )
      check(
        scope,
        'R82 标题不裁切、不与图表画布重叠（墨迹底 ≤ 画布顶）',
        m.ink.bottom <= m.chartHost.top + 0.01 && m.ink.top >= m.chart.top - 0.01 && m.h2.height >= 40,
        { inkTop: m.ink.top, inkBottom: m.ink.bottom, chartTop: m.chartHost.top, h2Height: m.h2.height },
      )
      check(
        scope,
        `R82 标题仍水平居中于图表列（墨迹中心偏移 ≤ ${EXPECT.horizontalCenterTolerance}px）`,
        Math.abs(m.inkOffsetVsChartColumn) <= EXPECT.horizontalCenterTolerance,
        { offset: m.inkOffsetVsChartColumn, ink: m.ink },
      )
      check(scope, 'R82 标题不因下移产生横向溢出（长工站名/窄档也不换行）', m.overflowX <= 1, { overflowX: m.overflowX })

      /* ---------------- ③ 代价与护栏：图表还在、绘图区够高 ---------------- */
      const plotHeight = m.chartHost.height - EXPECT.chartGridInsetTop - EXPECT.chartGridInsetBottom
      check(
        scope,
        `R82 柱状图绘图区仍 ≥ ${EXPECT.minPlotHeight}px（实测 ${plotHeight}px；改前 231px）`,
        plotHeight >= EXPECT.minPlotHeight,
        { plotHeight, chartHeight: m.chartHost.height },
      )
      check(
        scope,
        'R82 标题带 + 图表 = 整个可视区（说明只重分了这一列内部的行，没有挤走别的块）',
        Math.abs(m.chartRows[0] + m.chartHost.height - m.chart.height) <= 0.5,
        { rows: m.chartRows, chartHost: m.chartHost.height, chart: m.chart.height },
      )

      /* ---------------- ④ 结构不变量：a8 面板内其它块逐像素不动 ---------------- */
      const invariants = [
        ['a8 面板总高', m.panel.height, CONTAINER.panelHeight],
        ['可视区高', m.visual.height, CONTAINER.visualHeight],
        ['.hmi-station-chart 容器高', m.chart.height, CONTAINER.chartContainerHeight],
        ['FPY/PY 明细表顶', m.table.top, CONTAINER.tableTop],
        ['FPY/PY 明细表高', m.table.height, CONTAINER.tableHeight],
        ['寄语块顶', m.note.top, CONTAINER.noteTop],
        ['寄语块高', m.note.height, CONTAINER.noteHeight],
        ['寄语块宽', m.note.width, CONTAINER.noteWidth],
      ]
      for (const [label, actual, expected] of invariants) {
        check(
          scope,
          `R82 不变量：${label} = ${expected}px（实测 ${actual}）`,
          Math.abs(actual - expected) <= EXPECT.designPxTolerance,
          { actual, expected },
        )
      }
      check(
        scope,
        `R82 不变量：明细表顶 = 可视区底（${m.table.top}）且面板高 = 可视区 + 表 + 下内边距 + 边框`,
        Math.abs(m.table.top - m.visual.bottom) <= EXPECT.designPxTolerance &&
          Math.abs(m.panel.height - (m.visual.height + m.table.height + CONTAINER.panelPaddingBottom + CONTAINER.panelBorders)) <=
            EXPECT.designPxTolerance + 0.01,
        { tableTop: m.table.top, visualBottom: m.visual.bottom, panelHeight: m.panel.height },
      )

      check(scope, `${scope} 无 console error / page error`, consoleErrors.length === 0 && pageErrors.length === 0, {
        consoleErrors: consoleErrors.slice(0, 3),
        pageErrors: pageErrors.slice(0, 3),
      })
      await context.close()
    }

    /* 跨档一致性：同一张 2560×1440 画布等比缩放 → 设计像素必须逐档相同。 */
    const fields = [
      ['标题上净空', (m) => m.clearanceAbove],
      ['标题下净空', (m) => m.clearanceBelow],
      ['标题墨迹高', (m) => m.ink.height],
      ['标题相对图表列偏移', (m) => m.inkOffsetVsChartColumn],
      ['标题带行高', (m) => m.chartRows[0]],
      ['图表画布高', (m) => m.chartHost.height],
      ['明细表顶', (m) => m.table.top],
    ]
    for (const [label, pick] of fields) {
      const values = SCOPES.map((scope) => (report.scopes[scope] ? pick(report.scopes[scope]) : null))
      const finite = values.every((v) => typeof v === 'number' && Number.isFinite(v))
      /* 见 EXPECT.designPxTolerance：分档缩放有亚像素量化 → 只允许 ≤1px 偏差，不比字符串相等。 */
      const consistent = finite && values.every((v) => Math.abs(v - values[0]) <= EXPECT.designPxTolerance)
      check('crossViewport', `四档视口「${label}」一致（容差 ≤${EXPECT.designPxTolerance}px）`, consistent, { values })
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
console.log(`\n=== R82 线体看板-HMI 标题下移验收：${failures === 0 ? 'ALL PASS' : `${failures} FAILED`}（${OUT}/report.json）===`)
process.exit(failures === 0 ? 0 : 1)
