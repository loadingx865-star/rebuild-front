#!/usr/bin/env node
/**
 * R65 验收门禁：零缺陷看板（3 条）+ 在制工单查询看板（1 条）。
 *
 * 覆盖需求（用户 0930 清单）：
 *   零缺陷看板
 *     ① 节拍/标准人力/UPH/标准工时 四张概览卡：左侧色块加宽后文字被盖 → 文字右移出色块
 *     ② 上方 KPI 格（除那四张）统一补 icon
 *     ③ 下方三张明细表：正方形格后左侧一大块空白 → 多显示时段列填掉，且不留半格
 *   在制工单查询看板
 *     ① 左上环形图留白太多、环太小 → 调大、留合适空白
 *
 * ── 为什么自带一套 fixture（而不是跑 Mock）─────────────────────────────────
 * 这两块看板在 Mock 模式里**没有快照数据**（`src/api/mock/handlers/dashboards.ts` 故意 404/501），
 * 于是「先量后改」没有实物可测。本脚本自己起 `r65-visual-fixture.mjs`（脱敏合成数据）
 * 并拉起一个**非 Mock** 的 Vite dev server（`/api` 反代到 fixture），
 * 全过程只依赖本机 Node + Playwright，不需要后端与口令。
 *
 * ⚠️ 合成数据只用于几何/视觉验收，截图上的数字不是真实产线数据。
 *
 * 用法：
 *   node scripts/acceptance/r65-zero-defect-workorder.mjs \
 *     --out=artifacts/r65-acceptance [--viewports=2k,fhd,wxga,hd] [--vite-port=5231] [--fixture-port=8099]
 */

import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { mkdirSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { resolveChromium, resolvePlaywright } from './lib.mjs'
import { startR65FixtureServer } from './r65-visual-fixture.mjs'

const arg = (name, fallback = null) => {
  const hit = process.argv.find((v) => v.startsWith(`--${name}=`))
  return hit ? hit.slice(name.length + 3) : fallback
}

const OUT = resolve(process.cwd(), arg('out', 'artifacts/r65-acceptance'))
const VITE_PORT = Number(arg('vite-port', '5231'))
const FIXTURE_PORT = Number(arg('fixture-port', '8099'))
const VIEWPORTS = {
  '2k': { width: 2560, height: 1440 },
  fhd: { width: 1920, height: 1080 },
  wxga: { width: 1366, height: 768 },
  hd: { width: 1280, height: 720 },
}
const SCOPES = (arg('viewports', '2k,fhd,wxga,hd') || '').split(',').filter(Boolean)
mkdirSync(OUT, { recursive: true })

/** 期望值集中在此：后续调数值时一眼看到全部契约。 */
const EXPECT = {
  /** ① 概览卡左侧色块宽（0929：3px × 3）。 */
  barWidth: 9,
  /** ① 色块与文字的最小净间距（本次修复的核心：改前文字左边距只有 4–5px，落在色块里）。 */
  barLabelGap: 8,
  /** ② 需要补 icon 的 KPI 格数（累计投入/产出各 4 项）。 */
  statCellCount: 8,
  /** ③ 「不足一格的余量」上限：≤1px 即「没有半格」。 */
  maxRemainderPx: 1,
  /**
   * ③ 「工序名称」列的 144px 基准宽（0929 G3 的 DETAIL_FROZEN_COL_MIN[0]）。
   * ⚠️ 不再断言写死的让宽结果（如 120px）：它 = 144 −(格宽 − 余量)，会随行高（= 格宽）变化
   *    （R66-2 把行高 44→46 后就变成 116）。改断言**规则**：首列必须 < 基准、且整行恰好铺满。
   */
  frozenCol1Base: 144,
  /** ③ 超长工序名时首列必须 ≥ 实测内容宽（不许截断），实测 208。 */
  longNameCol1MinWidth: 190,
  /** 在制工单：环外径（2K；= 80% × min(宿主宽,宿主高)）必须明显大于改前的 158.4。 */
  minRingOuterDiameter: 280,
  /** 在制工单：环到卡片边缘的留白（不能贴边）。 */
  minRingMargin: 20,
  /** 在制工单：环半径百分比是 0929 已过审值，本轮不动。 */
  radiusOption: ['58%', '80%'],
}

const AUTH_SNAPSHOT = JSON.stringify({
  token: 'r65-fixture-token',
  tokenExpiresAt: new Date(Date.now() + 86_400_000).toISOString(),
  scopeSelected: true,
  activeScope: {},
  userProfile: {
    account: 'fixture',
    displayName: 'R65 Fixture',
    allowedScopes: { factories: [], workshops: [], lines: [], shifts: [] },
  },
})

/* ------------------------------------------------------------------ 页面探针 */

const ZD_PROBE = () => {
  const root = document.querySelector('.tech-dashboard')
  const rt = root.getBoundingClientRect()
  // 看板是 2560×1440 固定画布 + transform: scale —— 所有 rect 都要除掉缩放再比较，
  // 否则「设计像素」断言会在 fhd/wxga/hd 上假红（本项目踩过多次）。
  const scale = root.offsetWidth > 0 ? rt.width / root.offsetWidth : 1
  const rel = (el) => {
    if (!el) return null
    const r = el.getBoundingClientRect()
    return {
      l: +((r.left - rt.left) / scale).toFixed(1),
      t: +((r.top - rt.top) / scale).toFixed(1),
      w: +(r.width / scale).toFixed(1),
      h: +(r.height / scale).toFixed(1),
    }
  }
  const css = (el, prop) => (el ? getComputedStyle(el)[prop] : null)
  const textW = (el) => {
    if (!el) return null
    const range = document.createRange()
    range.selectNodeContents(el)
    return +range.getBoundingClientRect().width.toFixed(1)
  }
  const ellipsized = (el) => (el ? el.scrollWidth > el.clientWidth + 1 : false)
  const rootCs = getComputedStyle(root)

  const cards = [...document.querySelectorAll('.overview-metric-card')].map((card) => {
    const label = card.querySelector('.overview-metric-card__label')
    return {
      label: label ? label.textContent.trim() : null,
      paddingLeft: css(card, 'paddingLeft'),
      barWidth: getComputedStyle(card, '::before').width,
      labelLeftGap: label
        ? +((label.getBoundingClientRect().left - card.getBoundingClientRect().left) / scale).toFixed(1)
        : null,
      labelTextWidth: label ? +(textW(label) / scale).toFixed(1) : null,
      labelBoxWidth: label ? +(label.getBoundingClientRect().width / scale).toFixed(1) : null,
      labelEllipsized: ellipsized(label),
    }
  })

  const statCells = [...document.querySelectorAll('.kpi-grid .dashboard-metric-cell')].map((cell) => ({
    label: (cell.querySelector('.dashboard-metric-cell__label') || {}).textContent || '',
    hasLeading: Boolean(cell.querySelector('.dashboard-metric-cell__leading')),
    leadingSize: (() => {
      const lead = cell.querySelector('.dashboard-metric-cell__leading')
      return lead
        ? { w: +(lead.getBoundingClientRect().width / scale).toFixed(1), h: +(lead.getBoundingClientRect().height / scale).toFixed(1) }
        : null
    })(),
    contentEllipsized: ellipsized(cell.querySelector('.dashboard-metric-cell__content')),
  }))

  const tables = [...document.querySelectorAll('.table-wrapper')].map((wrapper) => {
    const table = wrapper.querySelector('table.tech-table')
    const ths = [...table.querySelectorAll('thead tr:last-child th')]
    const col1 = ths[0]
    const frozenOthers = ths.slice(1, 5).filter((th) => !/^\d{1,2}:\d{2}$/.test(th.textContent.trim()))
    const frozenOtherWidth = frozenOthers.reduce((sum, th) => sum + th.offsetWidth, 0)
    const timeHeaderCount = ths.filter((th) => /^\d{1,2}:\d{2}$/.test(th.textContent.trim())).length
    const bodyFirstCells = [...table.querySelectorAll('tbody tr:not(.detail-table-pad-row) td:first-child')]
    const cellSize = (table.querySelector('tbody td:first-child') || {}).offsetHeight
    const visibleTimeCells = cellSize > 0
      ? Math.floor((wrapper.clientWidth - col1.offsetWidth - frozenOtherWidth) / cellSize)
      : 0
    return {
      wrapperClientWidth: wrapper.clientWidth,
      cellSize,
      col1Width: col1.offsetWidth,
      col1TextWidth: +(textW(col1) / scale).toFixed(1),
      col1BodyMaxTextWidth: bodyFirstCells.length ? +(Math.max(...bodyFirstCells.map((td) => textW(td))) / scale).toFixed(1) : null,
      col1PaddingLeft: css(col1, 'paddingLeft'),
      col1Ellipsized: ellipsized(col1) || bodyFirstCells.some((td) => ellipsized(td)),
      frozenOthersWidth: frozenOtherWidth,
      timeHeaderCount,
      visibleTimeCells,
      remainder: +(wrapper.clientWidth - col1.offsetWidth - frozenOtherWidth - visibleTimeCells * cellSize).toFixed(1),
      frozenCol1Var: rootCs.getPropertyValue('--detail-frozen-col-1-width').trim(),
      rowCount: table.querySelectorAll('tbody tr:not(.detail-table-pad-row)').length,
      padRowCount: table.querySelectorAll('tbody tr.detail-table-pad-row').length,
      /* 可见正文行 = 数据行 + 补空行：用户本轮明确要求「3 个表都至少保留 4 个数据行」。 */
      visibleBodyRows:
        table.querySelectorAll('tbody tr:not(.detail-table-pad-row)').length +
        table.querySelectorAll('tbody tr.detail-table-pad-row').length,
    }
  })

  return { cards, statCells, tables }
}

const WO_PROBE = () => {
  const root = document.querySelector('.tech-dashboard')
  const rt = root.getBoundingClientRect()
  const scale = root.offsetWidth > 0 ? rt.width / root.offsetWidth : 1
  const rel = (el) => {
    if (!el) return null
    const r = el.getBoundingClientRect()
    return {
      l: +((r.left - rt.left) / scale).toFixed(1),
      t: +((r.top - rt.top) / scale).toFixed(1),
      w: +(r.width / scale).toFixed(1),
      h: +(r.height / scale).toFixed(1),
    }
  }
  const card = document.querySelector('.pie-chart-card')
  const host = document.querySelector('.pie-chart-host')
  const app = document.querySelector('#app').__vue_app__
  let chart = null
  const seen = new Set()
  const visit = (instance) => {
    if (!instance || seen.has(instance) || chart) return
    seen.add(instance)
    const el = instance.vnode && instance.vnode.el
    if (instance.exposed && typeof instance.exposed.getInstance === 'function' && el && host && host.contains(el)) {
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

  const option = chart ? chart.getOption() : null
  const series = option && option.series ? option.series[0] : null
  const ring = (() => {
    if (!chart) return null
    const sectors = chart
      .getZr()
      .storage.getDisplayList()
      .filter((el) => el.shape && typeof el.shape.cx === 'number' && typeof el.shape.r === 'number' && el.shape.r > 0)
    if (sectors.length === 0) return null
    const r = Math.max(...sectors.map((el) => el.shape.r))
    const r0 = Math.min(...sectors.map((el) => el.shape.r0 ?? 0))
    return { cx: +sectors[0].shape.cx.toFixed(1), cy: +sectors[0].shape.cy.toFixed(1), r: +r.toFixed(1), r0: +r0.toFixed(1) }
  })()
  const hostRect = host ? host.getBoundingClientRect() : null
  const ringAbs = ring && hostRect
    ? {
        centerX: (hostRect.left - rt.left) / scale + ring.cx,
        centerY: (hostRect.top - rt.top) / scale + ring.cy,
        left: (hostRect.left - rt.left) / scale + ring.cx - ring.r,
        right: (hostRect.left - rt.left) / scale + ring.cx + ring.r,
        top: (hostRect.top - rt.top) / scale + ring.cy - ring.r,
        bottom: (hostRect.top - rt.top) / scale + ring.cy + ring.r,
        outerDiameter: +(ring.r * 2).toFixed(1),
        thickness: +(ring.r - ring.r0).toFixed(1),
      }
    : null
  const padding = card ? Number.parseFloat(getComputedStyle(card).paddingLeft) || 0 : 0
  // 卡片有 1px 边框；「宿主吃满卡片」比的是**内容盒**（去掉 padding 与 border）
  const border = card
    ? (Number.parseFloat(getComputedStyle(card).borderLeftWidth) || 0) +
      (Number.parseFloat(getComputedStyle(card).borderRightWidth) || 0)
    : 0
  return {
    card: rel(card),
    cardPadding: padding,
    host: rel(host),
    radiusOption: series ? series.radius : null,
    seriesData: series && series.data ? series.data.map((item) => ({ name: item.name, value: item.value })) : null,
    ring: ringAbs,
    contentBox: card
      ? {
          l: rel(card).l + padding + border / 2,
          t: rel(card).t + padding + border / 2,
          w: rel(card).w - padding * 2 - border,
          h: rel(card).h - padding * 2 - border,
        }
      : null,
  }
}

/* ------------------------------------------------------------------ 断言框架 */

const report = {
  startedAt: new Date().toISOString(),
  expect: EXPECT,
  fixturePort: FIXTURE_PORT,
  vitePort: VITE_PORT,
  checks: [],
  scopes: {},
}
let failures = 0
const check = (scope, name, ok, detail) => {
  report.checks.push({ scope, name, ok: Boolean(ok), detail })
  if (!ok) failures += 1
  console.log(`${ok ? 'PASS' : 'FAIL'} ${scope} :: ${name}${ok ? '' : `  → ${JSON.stringify(detail)}`}`)
}

/* ------------------------------------------------------------------ 起服务 */

const fixture = await startR65FixtureServer(FIXTURE_PORT)
console.log(`[r65] fixture: ${fixture.url}`)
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

      /* ---------------- 零缺陷：常规工序名 ---------------- */
      await page.goto(`${BASE}/zero-defect?routeId=FIXTURE_ZD_SHORT`, { waitUntil: 'domcontentloaded' })
      await page.waitForSelector('.overview-metric-card', { timeout: 30_000 })
      await page.waitForTimeout(4000)
      const zd = await page.evaluate(ZD_PROBE)
      report.scopes[scope].zeroDefect = zd
      await page.screenshot({ path: `${OUT}/${scope}-zero-defect.png` })

      const barPx = Number.parseFloat(EXPECT.barWidth)
      check(scope, `零缺陷① 四张概览卡色块仍 ${EXPECT.barWidth}px`, zd.cards.length === 4 && zd.cards.every((c) => c.barWidth === `${EXPECT.barWidth}px`), zd.cards.map((c) => c.barWidth))
      check(
        scope,
        `零缺陷① 标签文字完全避开色块（左边距 ≥ 色块 ${EXPECT.barWidth}px + 间距 ${EXPECT.barLabelGap}px）`,
        zd.cards.every((c) => c.labelLeftGap !== null && c.labelLeftGap >= barPx + EXPECT.barLabelGap - 1),
        zd.cards.map((c) => ({ label: c.label, labelLeftGap: c.labelLeftGap, paddingLeft: c.paddingLeft })),
      )
      check(
        scope,
        '零缺陷① 标签未被压缩截断（文字宽 ≤ 盒宽）',
        zd.cards.every((c) => c.labelEllipsized === false && c.labelTextWidth <= c.labelBoxWidth),
        zd.cards.map((c) => ({ label: c.label, text: c.labelTextWidth, box: c.labelBoxWidth, ellipsized: c.labelEllipsized })),
      )
      check(
        scope,
        `零缺陷② 上方 ${EXPECT.statCellCount} 个 KPI 格都有 icon`,
        zd.statCells.length === EXPECT.statCellCount && zd.statCells.every((c) => c.hasLeading && c.leadingSize.w > 0 && c.leadingSize.h > 0),
        zd.statCells.map((c) => ({ label: c.label, hasLeading: c.hasLeading, size: c.leadingSize })),
      )
      check(scope, '零缺陷② KPI 格内容未因加 icon 而截断', zd.statCells.every((c) => c.contentEllipsized === false), zd.statCells.filter((c) => c.contentEllipsized))
      check(
        scope,
        `零缺陷③ 三张表都没有半格（余量 ≤ ${EXPECT.maxRemainderPx}px）`,
        zd.tables.length === 3 && zd.tables.every((t) => Math.abs(t.remainder) <= EXPECT.maxRemainderPx),
        zd.tables.map((t) => ({ remainder: t.remainder, visibleTimeCells: t.visibleTimeCells, cellSize: t.cellSize })),
      )
      check(
        scope,
        `零缺陷③ 工序名列让宽（< ${EXPECT.frozenCol1Base}px 基准，不再把空白堆在左边）`,
        zd.tables.every((t) => t.col1Width < EXPECT.frozenCol1Base),
        zd.tables.map((t) => ({ col1Width: t.col1Width, base: EXPECT.frozenCol1Base })),
      )
      check(
        scope,
        '零缺陷③ 让宽后整行恰好铺满（首列 + 其余冻结列 + 可见格 × 格宽 = 可视宽）',
        zd.tables.every(
          (t) =>
            Math.abs(t.col1Width + t.frozenOthersWidth + t.visibleTimeCells * t.cellSize - t.wrapperClientWidth) <= 1,
        ),
        zd.tables.map((t) => ({
          col1Width: t.col1Width,
          frozenOthers: t.frozenOthersWidth,
          visible: t.visibleTimeCells,
          cellSize: t.cellSize,
          wrapper: t.wrapperClientWidth,
        })),
      )
      check(
        scope,
        '零缺陷③ 三张表各保留 ≥4 个数据行（数据行 + 补空行）',
        zd.tables.length === 3 && zd.tables.every((t) => t.visibleBodyRows >= 4),
        zd.tables.map((t) => ({ dataRows: t.rowCount, padRows: t.padRowCount, visible: t.visibleBodyRows })),
      )
      check(
        scope,
        '零缺陷③ 让宽后工序名/表头仍不截断',
        zd.tables.every((t) => t.col1Ellipsized === false),
        zd.tables.map((t) => ({ ellipsized: t.col1Ellipsized, textWidth: t.col1TextWidth, body: t.col1BodyMaxTextWidth, col1Width: t.col1Width })),
      )

      /* ---------------- 零缺陷：超长工序名（护栏） ---------------- */
      await page.goto(`${BASE}/zero-defect?routeId=FIXTURE_ZD_LONG`, { waitUntil: 'domcontentloaded' })
      await page.waitForSelector('.overview-metric-card', { timeout: 30_000 })
      await page.waitForTimeout(4000)
      const zdLong = await page.evaluate(ZD_PROBE)
      report.scopes[scope].zeroDefectLong = zdLong
      await page.screenshot({ path: `${OUT}/${scope}-zero-defect-long.png` })
      check(
        scope,
        `零缺陷③ 超长工序名时**不许**让宽（首列 ≥ ${EXPECT.longNameCol1MinWidth}px，不截断）`,
        zdLong.tables.every((t) => t.col1Width >= EXPECT.longNameCol1MinWidth && t.col1Ellipsized === false),
        zdLong.tables.map((t) => ({ col1Width: t.col1Width, ellipsized: t.col1Ellipsized, body: t.col1BodyMaxTextWidth })),
      )

      /* ---------------- 在制工单：环形图 ---------------- */
      await page.goto(`${BASE}/work-order-query?routeId=FIXTURE_WO_1`, { waitUntil: 'domcontentloaded' })
      await page.waitForSelector('.pie-chart-card', { timeout: 30_000 })
      await page.waitForTimeout(4000)
      const wo = await page.evaluate(WO_PROBE)
      report.scopes[scope].workOrder = wo
      await page.screenshot({ path: `${OUT}/${scope}-work-order-query.png` })

      check(
        scope,
        '在制工单① 环形图宿主吃满卡片内容盒（不再固定在 198×198）',
        Boolean(wo.host && wo.contentBox) &&
          Math.abs(wo.host.w - wo.contentBox.w) <= 1 &&
          Math.abs(wo.host.h - wo.contentBox.h) <= 1,
        { host: wo.host, contentBox: wo.contentBox },
      )
      check(
        scope,
        `在制工单① 环外径明显调大（≥ ${EXPECT.minRingOuterDiameter}px，改前 158.4px）`,
        Boolean(wo.ring) && wo.ring.outerDiameter >= EXPECT.minRingOuterDiameter,
        wo.ring,
      )
      check(
        scope,
        `在制工单① 环四周留白合适（左/右/上/下 ≥ ${EXPECT.minRingMargin}px 且居中）`,
        Boolean(wo.ring && wo.contentBox) &&
          wo.ring.left - wo.contentBox.l >= EXPECT.minRingMargin &&
          wo.contentBox.l + wo.contentBox.w - wo.ring.right >= EXPECT.minRingMargin &&
          wo.ring.top - wo.contentBox.t >= EXPECT.minRingMargin &&
          wo.contentBox.t + wo.contentBox.h - wo.ring.bottom >= EXPECT.minRingMargin &&
          Math.abs(wo.ring.centerX - (wo.contentBox.l + wo.contentBox.w / 2)) <= 1.5 &&
          Math.abs(wo.ring.centerY - (wo.contentBox.t + wo.contentBox.h / 2)) <= 1.5,
        { ring: wo.ring, contentBox: wo.contentBox },
      )
      check(
        scope,
        `在制工单① 半径百分比保持 0929 已过审值 ${EXPECT.radiusOption.join(' / ')}`,
        Boolean(wo.radiusOption) && wo.radiusOption[0] === EXPECT.radiusOption[0] && wo.radiusOption[1] === EXPECT.radiusOption[1],
        wo.radiusOption,
      )
      check(
        scope,
        '在制工单① 环形图有可用数据（验收现场不是空图）',
        Boolean(wo.seriesData) && wo.seriesData.length >= 2 && wo.seriesData.some((item) => item.value > 0),
        wo.seriesData,
      )

      check(scope, `${scope} 无 console error / page error`, consoleErrors.length === 0 && pageErrors.length === 0, {
        consoleErrors: consoleErrors.slice(0, 3),
        pageErrors: pageErrors.slice(0, 3),
      })
      await context.close()
    }

    /* 跨档一致性：四档只是同一张 2560×1440 画布的等比缩放，**设计像素必须逐档相同**。 */
    const fields = [
      ['零缺陷 首列宽', (s) => s.zeroDefect.tables.map((t) => t.col1Width).join(',')],
      ['零缺陷 可见时段格数', (s) => s.zeroDefect.tables.map((t) => t.visibleTimeCells).join(',')],
      ['零缺陷 余量', (s) => s.zeroDefect.tables.map((t) => t.remainder).join(',')],
      ['在制工单 环外径', (s) => (s.workOrder.ring ? s.workOrder.ring.outerDiameter : null)],
    ]
    for (const [label, pick] of fields) {
      const values = SCOPES.map((scope) => (report.scopes[scope] ? pick(report.scopes[scope]) : null))
      check('crossViewport', `四档视口「${label}」一致`, new Set(values.map(String)).size === 1 && values.every((v) => v !== null), { values })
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
console.log(`\n=== R65 验收：${failures === 0 ? 'ALL PASS' : `${failures} FAILED`}（${OUT}/report.json）===`)
process.exit(failures === 0 ? 0 : 1)
