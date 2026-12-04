#!/usr/bin/env node
/**
 * R77 验收：SMT 维修工单看板（KBN-17，**已过审看板**）两张表的「铺满容器 + 字号」。
 *
 * 客户原文（2026-09-30）：
 *   「SMT维修工单看板 看板也出现了同样的问题，表格没有铺满容器，字体偏小。
 *     按照我们刚才的要求将这个也修复。这个也是用户确认过的看板，我们在最近的修改为什么会影响到这个看板呢」
 *
 * ── 先说「为什么」：**这个看板不是被我们这几轮改动弄坏的** ─────────────────
 * 实测对照（`artifacts/r77-kbn17-visual` 与 `.pi` 探针，同一份注入数据）：
 *   ① 初始提交 `eeddf1b`（2026-09-24）的压缩构建：明细表 容器 1224 / 表格 900.5 / **下方留白 324** /
 *      行高 36 / 字号 18；SMT工单 行高 28 / 字号 20。
 *   ② 当前构建（含 09-27 起全部改动）：上面这些数**逐项相同**。
 * 也就是说「没铺满 + 字体小」自初次导入就存在；`git diff eeddf1b HEAD` 对本看板文件、
 * `useDetailTableRowSnap.ts` 都是**空的**（本文件自 09-24 未改）。
 * 唯一确实受近期改动影响的是**明细表单元格的左右 padding**（设计 6px → 压缩构建里被全局表格规则顶成 10px，
 * 见 `dashboard-refresh.css` 的 `table:not(...):not(...) :is(th,td)`；09-27 `a0a014d` 把它的特异性
 * 从 (0,1,3) 抬到 (0,3,3)，压缩产物里实测生效 (0,4,3)）—— 后果是 SN 列 222→208px、溢出 13→31px。
 * 本轮的 padding 规则就是把这条**恢复**成设计值。
 *
 * ── 本门禁断言什么 ───────────────────────────────────────────────────────
 *   A 工单明细（右栏）：行高由容器均分（≥36 下限）、字号 24/26、padding 6px、
 *     **铺满**（表格高 ≈ 容器高、下方留白 ≤ 1.5px）、不溢出/不截断/不折行。
 *   B SMT工单（左下）：行高 = shell ÷ (12+2)、字号 26/25、**铺满**（表格总高 ≈ shell 高）、不溢出。
 *   C 零位移：看板骨架（左右栏 / 上中下三块 / 两张表的容器）与改动前逐像素一致。
 *   D 四档视口一致 + 无 console / page error。
 *
 * ⚠️ 必须先注入「客户形态数据」再触发一次**真实 resize**：两张表的列宽与行高都由脚本在
 *    mount / resize / 数据变化时按**内容实测**重算（`applyDetailColumnWidths()` / `updateSmtMoTableLayout()`），
 *    只注入 DOM 不触发重算的话量到的是「按空表头算出来的列宽」——会得到「SN 溢出 126px」的假象。
 *
 * 用法：
 *   node scripts/acceptance/r77-kbn17-repair-workorder-tables.mjs [--server=dev|dist] \
 *     [--out=artifacts/r77-kbn17] [--viewports=2k,fhd,wxga,hd] [--port=5273]
 */

import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { existsSync, mkdirSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { resolveChromium, resolvePlaywright } from './lib.mjs'

const arg = (name, fallback = null) => {
  const hit = process.argv.find((v) => v.startsWith(`--${name}=`))
  return hit ? hit.slice(name.length + 3) : fallback
}

const SERVER_MODE = arg('server', 'dev') // dev | dist
const OUT = resolve(process.cwd(), arg('out', `artifacts/r77-kbn17-repair-workorder-${SERVER_MODE}`))
const PORT = Number(arg('port', '5273'))
const VIEWPORTS = {
  '2k': { width: 2560, height: 1440 },
  fhd: { width: 1920, height: 1080 },
  wxga: { width: 1366, height: 768 },
  hd: { width: 1280, height: 720 },
}
const SCOPES = (arg('viewports', '2k,fhd,wxga,hd') || '').split(',').filter(Boolean)
mkdirSync(OUT, { recursive: true })

const ROUTE = '/smt-repair-workorder'

const EXPECT = {
  /** 明细表（右栏）：行高下限、字号、内边距。 */
  detail: {
    /** 可视行数（原型约 17 行）：步距由「可用高 ÷ (17+1)」反解。 */
    visibleBodyRows: 17,
    /** 步距下限（脚本里的 minRowHeight）。 */
    minRowHeight: 36,
    /** 原型行距 ~67 画布像素 —— 允许范围（容器高会随面板略变）。 */
    rowPitchRange: [58, 78],
    font: '24px',
    headFont: '26px',
    padding: '0px 6px',
    rows: 24,
    /** 「铺满」判定：表格高必须 ≥ 容器高（可视区被整行铺满）。 */
    fillTolerance: 2,
    /** 滚轮一次（px）后允许的吸附误差（设计像素）。 */
    snapTolerance: 1,
  },
  /** SMT工单（左下）：可视正文行数 12（原型约 9~10 行）+ shell ÷ (12+2) 的行高。 */
  mo: {
    visibleBodyRows: 12,
    font: '26px',
    headFont: '25px',
    fillTolerance: 2.5,
  },
  /**
   * 零位移基线（dev / dist 实测同值，2026-09-30）。
   * 只锚**骨架**：两张表自己的高度按设计就应该变（明细表容器不变、表格内部分配变化）。
   */
  frozen: {
    header: { t: 8, h: 70 },
    mainContent: { t: 86, h: 1346 },
    leftPanel: { t: 86, h: 1346 },
    rightPanel: { t: 86, h: 1346 },
    topInner: { t: 86, h: 669 },
    bottomInner: { t: 763, h: 669 },
    moShell: { t: 798, h: 621 },
    /*
     * ⚠️ 不锚 `.single-work-order-table`（明细表 wrapper）的**高度**：它由 row-snap 脚本
     * 「按整数行」重新吸附（`headerHeight + visibleRows × stride`），行高一变它就跟着变
     * （实测无数据 1224 → 24 行/48.97px 时 1212）。它是**结果**不是**骨架**，
     * 其「铺满」由 A 组的填充率断言负责（容器 `.right-panel > .section-card` 才是骨架）。
     */
  },
  positionTolerance: 1,
}

const AUTH_SNAPSHOT = JSON.stringify({
  token: 'r76-mock-token',
  tokenExpiresAt: new Date(Date.now() + 86_400_000).toISOString(),
  scopeSelected: true,
  activeScope: {},
  userProfile: {
    account: 'r76-mock',
    displayName: 'R77 Mock',
    allowedScopes: { factories: [], workshops: [], lines: [], shifts: [] },
  },
})

/* ------------------------------------------------------------------ 数据注入（必须在 resize 之前跑） */

/**
 * 注入「客户形态」的行（明细表 24 行 + SMT工单 8 行，形状与原型一致）。
 *
 * 🔴 为什么必须和量测**分成两步**：两张表的列宽/行高都由脚本在 mount / resize / 数据变化时
 *    按**内容实测**重算（`applySmtMoColumnWidths()` 量每列 `scrollWidth`、
 *    `updateSmtMoTableLayout()` 量 shell 高度）。先量后注 → 量到的列宽是「按空表头算的」，
 *    会得到「SN 溢出 126px / 工单号溢出 100px」这类**假报**。
 */
const INJECT = () => {
  const scopedOf = (el) => (el ? [...el.attributes].filter((a) => a.name.startsWith('data-v-')) : [])
  const injectRows = (table, scoped, rows) => {
    if (!table) return 0
    const tbody = table.tBodies[0] ?? table.appendChild(document.createElement('tbody'))
    for (const values of rows) {
      const tr = document.createElement('tr')
      scoped.forEach((a) => tr.setAttribute(a.name, a.value))
      for (const text of values) {
        const cell = document.createElement('td')
        cell.textContent = text
        scoped.forEach((a) => cell.setAttribute(a.name, a.value))
        tr.appendChild(cell)
      }
      tbody.appendChild(tr)
    }
    return tbody.rows.length
  }
  const detailTable = document.querySelector('.single-work-order-table table')
  const moBody = document.querySelector('.smt-mo-table-body')
  const detailRows = []
  for (let index = 0; index < 24; index += 1) {
    detailRows.push([`200100084603916270350${index % 10}`, '2025-09-29 20:00:00', '赵文杰', '2025-09-29 19:00:15'])
  }
  const moRows = []
  for (let index = 0; index < 8; index += 1) {
    moRows.push([`B757${index}`, `10HZW72LJ3A5072${index}`, '11', '5', '3', '2', '1', '0'])
  }
  return {
    detailCount: injectRows(detailTable, scopedOf(detailTable?.querySelector('thead th')), detailRows),
    moCount: injectRows(moBody, scopedOf(document.querySelector('.smt-mo-table-head thead th')), moRows),
  }
}

/* ------------------------------------------------------------------ 页面探针 */

const PROBE = () => {
  const round = (v) => Math.round(v * 100) / 100
  const root = document.querySelector('.tech-dashboard')
  const scale = root ? root.getBoundingClientRect().width / root.offsetWidth : 1
  const d = (v) => round(v / scale)
  const rectOf = (selector) => {
    const el = document.querySelector(selector)
    if (!el) return null
    const r = el.getBoundingClientRect()
    return { t: d(r.top), l: d(r.left), w: d(r.width), h: d(r.height), b: d(r.bottom) }
  }
  const detailTable = document.querySelector('.single-work-order-table table')
  const moBody = document.querySelector('.smt-mo-table-body')
  const detailCount = detailTable ? detailTable.tBodies[0].rows.length : 0
  const moCount = moBody ? moBody.tBodies[0].rows.length : 0

  /** 逐单元格扫「不溢出 / 不截断 / 不折行」（只扫自己直接渲染文字的元素）。 */
  const scanText = (table) => {
    const overflow = []
    const clipped = []
    const wrapped = []
    if (!table) return { overflow, clipped, wrapped }
    for (const cell of table.querySelectorAll('th, td')) {
      const ownText = [...cell.childNodes].filter((n) => n.nodeType === 3).map((n) => n.textContent).join('').trim()
      if (ownText === '') continue
      const cs = getComputedStyle(cell)
      const overX = cell.scrollWidth - cell.clientWidth
      if (overX > 0) overflow.push({ text: ownText.slice(0, 12), overX, clientW: cell.clientWidth })
      if (cs.overflow === 'hidden' || cs.textOverflow === 'ellipsis') clipped.push({ text: ownText.slice(0, 12), overflow: cs.overflow, textOverflow: cs.textOverflow })
      /*
       * 折行判定用 **Range 的行盒数**，不要用 `clientHeight / lineHeight`：
       * 行高放大后单元格动辄 60~70px，那个比值会把「单行 + 大内边距」误判成 2~3 行（实测误报表头）。
       */
      const range = document.createRange()
      range.selectNodeContents(cell)
      const lineBoxes = range.getClientRects().length
      if (lineBoxes > 1) wrapped.push({ text: ownText.slice(0, 12), lines: lineBoxes })

    }
    return { overflow, clipped, wrapped }
  }

  const detailWrap = document.querySelector('.single-work-order-table')
  const dRows = detailTable ? [...detailTable.tBodies[0].rows] : []
  const detail = detailTable ? {
    count: detailCount,
    containerHeight: d(detailWrap.getBoundingClientRect().height),
    tableHeight: d(detailTable.getBoundingClientRect().height),
    wrapperClientHeight: detailWrap.clientHeight,
    wrapperScrollHeight: detailWrap.scrollHeight,
    scrollable: detailWrap.scrollHeight - detailWrap.clientHeight,
    rowPitch: dRows.length > 1 ? d(dRows[1].getBoundingClientRect().top - dRows[0].getBoundingClientRect().top) : null,
    scrollTop: detailWrap.scrollTop,
    rowHeight: dRows.length > 0 ? d(dRows[0].getBoundingClientRect().height) : null,
    lastRowGap: dRows.length > 0 ? d(detailWrap.getBoundingClientRect().bottom - dRows[dRows.length - 1].getBoundingClientRect().bottom) : null,
    font: dRows.length > 0 ? getComputedStyle(dRows[0].cells[0]).fontSize : null,
    headFont: getComputedStyle(detailTable.querySelector('thead th')).fontSize,
    padding: dRows.length > 0 ? getComputedStyle(dRows[0].cells[0]).padding : null,
    columns: dRows.length > 0 ? [...dRows[0].cells].map((c) => c.clientWidth) : [],
    ...scanText(detailTable),
  } : null

  const moShell = document.querySelector('.smt-mo-table-shell')
  const mRows = moBody ? [...moBody.tBodies[0].rows] : []
  const moHeadTable = document.querySelector('.smt-mo-table-head')
  const mo = moBody ? {
    count: moCount,
    shellHeight: moShell ? moShell.clientHeight : null,
    tableHeight: d((document.querySelector('.smt-mo-table-hscroll')?.getBoundingClientRect().height) ?? 0),
    rowHeight: mRows.length > 0 ? d(mRows[0].getBoundingClientRect().height) : null,
    font: mRows.length > 0 ? getComputedStyle(mRows[0].cells[0]).fontSize : null,
    headFont: moHeadTable ? getComputedStyle(moHeadTable.querySelector('thead th')).fontSize : null,
    rowHeightVar: moShell ? getComputedStyle(moShell).getPropertyValue('--smt-mo-row-height').trim() : null,
    headTableHeight: d((moHeadTable?.getBoundingClientRect().height) ?? 0),
    ...scanText(moBody),
  } : null

  return {
    scale: round(scale),
    detail,
    mo,
    anchors: {
      header: rectOf('.tech-header-wrapper'),
      mainContent: rectOf('.main-content'),
      leftPanel: rectOf('.left-panel'),
      rightPanel: rectOf('.right-panel'),
      topInner: rectOf('.top-inner'),
      bottomInner: rectOf('.bottom-inner'),
      moShell: rectOf('.smt-mo-table-shell'),
      detailWrap: rectOf('.single-work-order-table'),
    },
    docScroll: {
      x: document.documentElement.scrollWidth - document.documentElement.clientWidth,
      y: document.documentElement.scrollHeight - document.documentElement.clientHeight,
    },
  }
}

/* ------------------------------------------------------------------ 断言框架 */

const report = { startedAt: new Date().toISOString(), serverMode: SERVER_MODE, route: ROUTE, expect: EXPECT, checks: [], scopes: {} }
let failures = 0
const check = (scope, name, ok, detail) => {
  report.checks.push({ scope, name, ok: Boolean(ok), detail })
  if (!ok) failures += 1
  console.log(`${ok ? 'PASS' : 'FAIL'} ${scope} :: ${name}${ok ? '' : `  → ${JSON.stringify(detail)}`}`)
}
const near = (a, b, tolerance) => typeof a === 'number' && typeof b === 'number' && Math.abs(a - b) <= tolerance

const CROSS_VIEWPORT_TOLERANCE = 1.5
const numbersOf = (value) => {
  if (typeof value === 'number') return [value]
  const matched = String(value).match(/-?\d+(?:\.\d+)?/g)
  return matched ? matched.map(Number) : []
}
const allClose = (values, tolerance = CROSS_VIEWPORT_TOLERANCE) => {
  const lists = values.map(numbersOf)
  const first = lists[0]
  if (!first || first.length === 0) return false
  return lists.every((list) => list.length === first.length && list.every((v, i) => Math.abs(v - first[i]) <= tolerance))
}

/* ------------------------------------------------------------------ 起服务器 */

if (SERVER_MODE === 'dist' && !existsSync(resolve(process.cwd(), 'dist-mock/index.html'))) {
  throw new Error('缺少 dist-mock/index.html —— 先跑 `VITE_DATA_SOURCE=mock npx vite build --outDir dist-mock`')
}

const server = SERVER_MODE === 'dist'
  ? spawn('node', ['server.cjs'], {
      cwd: process.cwd(),
      env: { ...process.env, PORT: String(PORT), DIST_DIR: 'dist-mock', BACKEND_URL: 'http://127.0.0.1:9' },
      stdio: 'ignore',
    })
  : spawn('npx', ['vite', '--port', String(PORT), '--strictPort', '--host', '127.0.0.1'], {
      cwd: process.cwd(),
      env: { ...process.env, VITE_DATA_SOURCE: 'mock', VITE_DEV_PROXY_TARGET: '' },
      stdio: 'ignore',
    })
const BASE = `http://127.0.0.1:${PORT}`
console.log(`[r76] server: ${SERVER_MODE} @ ${BASE}`)

try {
  const deadline = Date.now() + 60_000
  let ready = false
  while (Date.now() < deadline) {
    if (server.exitCode !== null) throw new Error(`${SERVER_MODE} server 提前退出（code ${server.exitCode}）`)
    try {
      const response = await fetch(`${BASE}${SERVER_MODE === 'dist' ? '/' : '/login'}`)
      if (response.ok) {
        ready = true
        break
      }
    } catch {
      /* 还在启动 */
    }
    await new Promise((r) => setTimeout(r, 250))
  }
  if (!ready) throw new Error(`server 未在 ${BASE} 就绪`)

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

      await page.goto(`${BASE}${ROUTE}`, { waitUntil: 'domcontentloaded' })
      await page.waitForSelector('.single-work-order-table table, .smt-mo-table-shell', { timeout: 40_000 })
      await page.waitForTimeout(3500)
      /* ① 先注入客户形态数据，② 再触发一次真实 resize 让脚本按「有数据」重算列宽与行高，③ 最后量测。 */
      const injected = await page.evaluate(INJECT)
      await page.setViewportSize({ width: viewport.width - 40, height: viewport.height - 40 })
      await page.waitForTimeout(400)
      await page.setViewportSize(viewport)
      await page.waitForTimeout(900)
      const measured = await page.evaluate(PROBE)
      measured.injected = injected
      /*
       * 「滚动效果」探针：滚轮滚一次，落点必须落在**整行**上（row-snap 的吸附）。
       * 客户 2026-09-30 追加反馈「工单明细 有滚动效果，你这次修改导致滚动效果出现bug了」——
       * 根因是第一版「撑满」把行距从 36px 摊成 49px（行距 ≠ row-snap 步距），本条就是那个回归的哨兵。
       */
      const detailBox = await page.$('.single-work-order-table')
      if (detailBox) {
        const bb = await detailBox.boundingBox()
        await page.mouse.move(bb.x + bb.width / 2, bb.y + bb.height / 2)
        await page.mouse.wheel(0, 120)
        await page.waitForTimeout(500)
        measured.scrollProbe = await page.evaluate(() => {
          const wrap = document.querySelector('.single-work-order-table')
          const rows = [...wrap.querySelectorAll('table tbody tr')]
          const pitch = rows.length > 1 ? rows[1].getBoundingClientRect().top - rows[0].getBoundingClientRect().top : 0
          return {
            scrollTop: Math.round(wrap.scrollTop * 100) / 100,
            pitch: Math.round(pitch * 100) / 100,
            scrollable: wrap.scrollHeight - wrap.clientHeight,
          }
        })
        await page.evaluate(() => { const wrap = document.querySelector('.single-work-order-table'); if (wrap) wrap.scrollTop = 0 })
      }
      measured.consoleErrors = consoleErrors.slice(0, 3)
      measured.pageErrors = pageErrors.slice(0, 3)
      report.scopes[scope] = measured
      await page.screenshot({ path: `${OUT}/${scope}-repair-workorder.png` })
      const detail = await page.$('.right-panel > .section-card')
      if (detail) await detail.screenshot({ path: `${OUT}/${scope}-detail-table.png` })
      const mo = await page.$('.bottom-inner .section-card')
      if (mo) await mo.screenshot({ path: `${OUT}/${scope}-mo-table.png` })
      await context.close()
    }

    const reference = report.scopes[SCOPES[0]]
    const detail = reference.detail
    const mo = reference.mo

    /* A. 工单明细表：铺满 + 字号 + 不溢出 */
    const [pitchMin, pitchMax] = EXPECT.detail.rowPitchRange
    check(
      SCOPES[0],
      `R77-A 明细表行距由容器反解（≈ 可用高 ÷ (${EXPECT.detail.visibleBodyRows}+1)）：实测 ${detail?.rowPitch}px，须落在原型区间 [${pitchMin}, ${pitchMax}]`,
      Boolean(detail) && detail.rowPitch >= pitchMin && detail.rowPitch <= pitchMax && detail.rowPitch >= EXPECT.detail.minRowHeight,
      { rowPitch: detail?.rowPitch, rowHeight: detail?.rowHeight, wrapperClientHeight: detail?.wrapperClientHeight },
    )
    check(
      SCOPES[0],
      `R77-A 明细表铺满可视区（表格高 ${detail?.tableHeight} ≥ 容器高 ${detail?.containerHeight} → 可视区被整行铺满，不留 324px 那种空白）`,
      Boolean(detail) && detail.tableHeight >= detail.containerHeight - EXPECT.detail.fillTolerance,
      { tableHeight: detail?.tableHeight, containerHeight: detail?.containerHeight, gapBelowTable: detail?.lastRowGap },
    )
    check(
      SCOPES[0],
      `R77-A 「滚动效果」：${EXPECT.detail.rows} 行数据 > ${EXPECT.detail.visibleBodyRows} 行可视 → 必须可滚动，且滚轮落点是整行（吸附不半行）`,
      Boolean(reference.scrollProbe) &&
        reference.scrollProbe.scrollable > 0 &&
        reference.scrollProbe.pitch > 0 &&
        Math.abs(reference.scrollProbe.scrollTop / reference.scrollProbe.pitch - Math.round(reference.scrollProbe.scrollTop / reference.scrollProbe.pitch)) <=
          EXPECT.detail.snapTolerance / reference.scrollProbe.pitch,
      reference.scrollProbe,
    )
    check(
      SCOPES[0],
      `R77-A 明细表字号 = ${EXPECT.detail.font} / 表头 ${EXPECT.detail.headFont}（改动前 18/20）`,
      detail?.font === EXPECT.detail.font && detail?.headFont === EXPECT.detail.headFont,
      { font: detail?.font, headFont: detail?.headFont },
    )
    check(
      SCOPES[0],
      `R77-A 明细表单元格 padding = ${EXPECT.detail.padding}（恢复设计值；压缩构建里曾被全局规则顶成 0 10px）`,
      detail?.padding === EXPECT.detail.padding,
      { padding: detail?.padding },
    )
    check(
      SCOPES[0],
      'R77-A 明细表不溢出 / 不截断 / 不折行',
      Boolean(detail) && detail.overflow.length === 0 && detail.clipped.length === 0 && detail.wrapped.length === 0,
      { overflow: detail?.overflow.slice(0, 3), clipped: detail?.clipped.slice(0, 3), wrapped: detail?.wrapped.slice(0, 3), columns: detail?.columns },
    )

    /* B. SMT工单表：铺满 + 字号 + 不溢出 */
    check(
      SCOPES[0],
      `R77-B SMT工单行高 = shell ÷ (${EXPECT.mo.visibleBodyRows}+2)（实测 ${mo?.rowHeight}px / 变量 ${mo?.rowHeightVar}）`,
      Boolean(mo) && near(mo.rowHeight, mo.shellHeight / (EXPECT.mo.visibleBodyRows + 2), 2),
      { rowHeight: mo?.rowHeight, shellHeight: mo?.shellHeight, rowHeightVar: mo?.rowHeightVar },
    )
    check(
      SCOPES[0],
      `R77-B SMT工单铺满 shell（表头 ${mo?.headTableHeight} + 正文视口 ≈ shell ${mo?.shellHeight}）`,
      Boolean(mo) && Math.abs(mo.tableHeight - mo.shellHeight) <= EXPECT.mo.fillTolerance,
      { tableHeight: mo?.tableHeight, shellHeight: mo?.shellHeight },
    )
    check(
      SCOPES[0],
      `R77-B SMT工单字号 = ${EXPECT.mo.font} / 表头 ${EXPECT.mo.headFont}（改动前 20/19 —— 字号上限 12+8 把行高红利吃掉了）`,
      mo?.font === EXPECT.mo.font && mo?.headFont === EXPECT.mo.headFont,
      { font: mo?.font, headFont: mo?.headFont },
    )
    check(
      SCOPES[0],
      'R77-B SMT工单不溢出 / 不截断 / 不折行',
      Boolean(mo) && mo.overflow.length === 0 && mo.clipped.length === 0 && mo.wrapped.length === 0,
      { overflow: mo?.overflow.slice(0, 3), clipped: mo?.clipped.slice(0, 3), wrapped: mo?.wrapped.slice(0, 3) },
    )

    /* C. 零位移 */
    for (const [name, expected] of Object.entries(EXPECT.frozen)) {
      const actual = reference.anchors?.[name]
      check(
        SCOPES[0],
        `R77-C 看板骨架「${name}」与改动前逐像素一致（t=${expected.t}, h=${expected.h}）`,
        Boolean(actual) && near(actual.t, expected.t, EXPECT.positionTolerance) && near(actual.h, expected.h, EXPECT.positionTolerance),
        actual,
      )
    }
    check(
      SCOPES[0],
      'R77-C 整页无横向 / 纵向滚动条',
      reference.docScroll.x === 0 && reference.docScroll.y === 0,
      reference.docScroll,
    )

    /* D. 四档一致 + 无报错 */
    const fields = [
      ['明细表行距', (s) => s.detail?.rowPitch],
      ['明细表可滚动量', (s) => s.detail?.scrollable],
      ['滚轮吸附落点', (s) => s.scrollProbe?.scrollTop],
      ['明细表字号', (s) => s.detail?.font],
      ['明细表列宽', (s) => (s.detail?.columns ?? []).join(',')],
      ['SMT工单行高', (s) => s.mo?.rowHeight],
      ['SMT工单字号', (s) => s.mo?.font],
      ['右栏 rect', (s) => `${s.anchors?.rightPanel.t}|${s.anchors?.rightPanel.h}`],
      ['SMT工单 shell rect', (s) => `${s.anchors?.moShell.t}|${s.anchors?.moShell.h}`],
    ]
    for (const [label, pick] of fields) {
      const values = SCOPES.map((scope) => (report.scopes[scope] ? pick(report.scopes[scope]) : null))
      check(
        'crossViewport',
        `四档视口「${label}」一致（设计像素允差 ±${CROSS_VIEWPORT_TOLERANCE}px）`,
        values.every((v) => v !== null && v !== undefined) && allClose(values),
        { values },
      )
    }
    for (const scope of SCOPES) {
      const measured = report.scopes[scope]
      check(
        scope,
        `${scope} 无 console error / page error`,
        measured.consoleErrors.length === 0 && measured.pageErrors.length === 0,
        { consoleErrors: measured.consoleErrors, pageErrors: measured.pageErrors },
      )
      check(
        scope,
        `${scope} 两张表都渲染出行（明细 24 行 / SMT工单 8 行注入）`,
        measured.detail?.count === EXPECT.detail.rows && measured.mo?.count === 8,
        { detailRows: measured.detail?.count, moRows: measured.mo?.count },
      )
    }
  } finally {
    await browser.close()
  }
} catch (error) {
  console.error('验收中断：', error)
  failures += 1
} finally {
  server.kill('SIGTERM')
  await once(server, 'exit').catch(() => {})
}

report.finishedAt = new Date().toISOString()
report.failures = failures
writeFileSync(`${OUT}/report.json`, JSON.stringify(report, null, 1))
console.log(`\n=== R77 SMT维修工单看板两张表（${SERVER_MODE}）：${failures === 0 ? 'ALL PASS' : `${failures} FAILED`}（${OUT}/report.json）===`)
process.exit(failures === 0 ? 0 : 1)
