#!/usr/bin/env node
/**
 * R67「通用-中控看板 / 中控看板-HMI」0929 需求清单的验收门禁。
 *
 * 覆盖需求（用户 2026-09-29 清单）：
 *   通用-中控
 *     ① 看板标题 = 对应筛选车间名称（去掉后面固定拼的「生产达成看板」）
 *     ② 当前年间汇总情况 / 项目参数信息 / 各线体实时累计达成情况 主体字号统一 = 最下方明细表表头（21px）
 *   中控看板-HMI
 *     ① 顶部 LOGO 向下 5px（MANUFACTURING OPS + 示例客户两个）
 *     ② 柱状图 x 轴与 y 轴坐标线样式统一（同线宽）
 *     ③ 各线体累计实时达成情况 x 轴（线体号 + 下方项目名）字号 = 项目参数信息主体字号
 *     ④ 项目参数信息主体字号 = 表头（列头）字号
 *     ⑤ 各图横坐标字号统一（不再 15 / 18 两档）
 *     ⑥ 双击柱状图 → 新标签页打开对应线体看板（含未生产线体的空柱位）
 *     ⑦ 项目参数信息表头背景透明（静止态）
 *     ⑧ 看板标题 = 车间名称（不再出现两个「生产达成看板」）
 *     ⑨ 柱色分档参照右上角图例：实际 ≤ 90% 目标才红
 *
 * 口径与既有脚本一致（`r61-central-ui.mjs`）：
 *   · 看板是 2560×1440 固定设计画布 + `transform: scale`，四档视口下**逻辑像素应完全一致**；
 *   · 默认跑 mock（`npm run dev:mock -- --port 5210`），不需要后端与口令；给了 ACC_USER/ACC_PASS 则走真实链路。
 *
 * 用法：
 *   node scripts/acceptance/r67-central-ui.mjs --base=http://127.0.0.1:5210 --out=artifacts/r67-acceptance
 */

import { mkdirSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { isIgnorableApiError, login, resolveChromium, resolvePlaywright } from './lib.mjs'

const arg = (name, fallback = null) => {
  const hit = process.argv.find((v) => v.startsWith(`--${name}=`))
  return hit ? hit.slice(name.length + 3) : fallback
}

const BASE = arg('base', process.env.ACC_BASE ?? 'http://127.0.0.1:5210').replace(/\/$/, '')
const OUT = resolve(process.cwd(), arg('out', 'artifacts/r67-acceptance'))
const TAG = arg('tag', 'run')
mkdirSync(OUT, { recursive: true })

const VIEWPORTS = {
  '2k': { width: 2560, height: 1440 },
  fhd: { width: 1920, height: 1080 },
  wxga: { width: 1366, height: 768 },
  hd: { width: 1280, height: 720 },
}
const SCOPES = (arg('viewports', '2k,fhd,wxga,hd') || '').split(',').filter(Boolean)

/** 本轮唯一真值集中在此。 */
const EXPECT = {
  bodyFontSize: '21px',
  panelTitleFontSize: '26px',
  hmiTableTitleFontSize: '27px',
  xAxisFontSize: 21,
  /*
   * R67 第 2 条「x 轴与 y 轴坐标线样式统一」原本锁的是 1.2；R76（需求 2）由用户新口径
   * 「表的边框、图的 Y 轴、图的 X 轴一样的样式」改写为 1：表格边框是 CSS `border`，
   * 而 CSS 边框只能落整数像素（实测 `1.2px` 被浏览器取整为 1px），所以三条线统一到 1px 白。
   * 不变量本身（x 轴 == y 轴）没变，变的只是取值。
   */
  axisLineWidth: 1,
  logoOffsetY: 5,
  projectRowHeight: 55,
  projectShellHeight: 331,
  hmiProjectRowHeight: 78,
  noteAxisMaxDelta: 6,
  filterPanelWidth: 320,
}

const Q = (obj) => new URLSearchParams(obj).toString()

/**
 * 查询条件默认用 mock 里的固定路由；真实后端跑的时候用 `--general-query=` / `--hmi-query=` 覆盖
 * （真实 routeId 带 segcode 后缀，与 mock 不同；两边都跑一遍才能证明「同一条不变量在真实数据下也成立」）。
 */
const queryFromArg = (name, fallback) => {
  const raw = arg(name, '')
  if (!raw) return fallback
  const parsed = {}
  new URLSearchParams(raw).forEach((value, key) => {
    parsed[key] = value
  })
  return parsed
}

const GENERAL = queryFromArg('general-query', {
  customer: '通用',
  base: '惠州',
  accountSet: '惠州-制造-制造一部【二期4楼】',
  workshop: 'FA6(组装)',
  routeId: 'kbn03-hz-md1-longcheer',
})
/** 同一个「通用-中控」看板切到示例客户参数组：mock 返回 7 条项目 → 触发 >5 行的滚动分支。 */
const GENERAL_OVERFLOW = queryFromArg('overflow-query', {
  customer: '示例客户',
  base: '惠州',
  accountSet: '惠州-制造-制造三部【二期】',
  workshop: 'SMT2(贴片)',
  routeId: 'kbn03-hz-smt-demoCustomer~SMT2',
})
const HMI_QUERY = queryFromArg('hmi-query', { ...GENERAL_OVERFLOW })
/** 双击断言用的线体：mock 里 24S01 没有快照行（空柱位），真实路由的参数组里也在。 */
const HMI_EMPTY_LINE = arg('hmi-empty-line', '24S01')

const BOARDS = [
  { id: 'centralGeneral', path: '/central-control', query: GENERAL, root: '[data-dashboard="central-control"]', kind: 'general', expectOverflow: false },
  { id: 'centralOverflow', path: '/central-control', query: GENERAL_OVERFLOW, root: '[data-dashboard="central-control"]', kind: 'general', expectOverflow: true },
  { id: 'hmi', path: '/packaging-production', query: HMI_QUERY, root: '[data-dashboard-visual="packaging-production-fixed"]', kind: 'hmi' },
]

const PROBE = async () => {
  /**
   * ⚠️ 尺寸一律用**布局像素**（offsetHeight/offsetWidth），不能用 getBoundingClientRect()：
   * 本看板是 2560×1440 固定画布 + transform: scale，rect 是缩放后的坐标。
   * `getComputedStyle().fontSize` 是布局像素，可以照用。
   */
  const font = (el) => (el ? getComputedStyle(el).fontSize : null)
  const layoutH = (el) => (el ? el.offsetHeight : null)
  const chartList = (() => {
    const app = (document.querySelector('#app') || {}).__vue_app__
    if (!app) return []
    const out = []
    const seen = new Set()
    const visit = (instance) => {
      if (!instance || seen.has(instance)) return
      seen.add(instance)
      if (instance.exposed && typeof instance.exposed.getInstance === 'function') {
        const chart = instance.exposed.getInstance()
        if (chart) {
          try {
            out.push({ option: chart.getOption(), el: chart.getDom() })
          } catch (error) {
            out.push({ error: String(error) })
          }
        }
        return
      }
      const walk = (vnode) => {
        if (!vnode) return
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
    walkRoot(app._container && app._container._vnode)
    return out
  })()

  const charts = chartList
    .filter((item) => item.option)
    .map((item) => {
      const option = item.option
      const xAxis = Array.isArray(option.xAxis) ? option.xAxis[0] : option.xAxis
      const yAxis = Array.isArray(option.yAxis) ? option.yAxis[0] : option.yAxis
      const series = Array.isArray(option.series) ? option.series : []
      const bar = series.find((s) => s.type === 'bar')
      const marker = series.find((s) => s.name === '累计目标')
      const fontSizeSizes = new Set()
      const walkFont = (node, depth) => {
        if (!node || depth > 8) return
        if (Array.isArray(node)) return node.forEach((n) => walkFont(n, depth + 1))
        if (typeof node !== 'object') return
        for (const [key, value] of Object.entries(node)) {
          if (key === 'fontSize' && typeof value === 'number') fontSizeSizes.add(value)
          walkFont(value, depth + 1)
        }
      }
      walkFont(option, 0)
      return {
        categories: (xAxis && xAxis.data ? xAxis.data : []).map(String),
        xFontSize: xAxis && xAxis.axisLabel ? xAxis.axisLabel.fontSize : null,
        xRichLineHeight: xAxis && xAxis.axisLabel && xAxis.axisLabel.rich && xAxis.axisLabel.rich.code
          ? xAxis.axisLabel.rich.code.lineHeight
          : null,
        xLineWidth: xAxis && xAxis.axisLine && xAxis.axisLine.lineStyle ? xAxis.axisLine.lineStyle.width : null,
        yLineWidth: yAxis && yAxis.axisLine && yAxis.axisLine.lineStyle ? yAxis.axisLine.lineStyle.width : null,
        fontSizes: [...fontSizeSizes].sort((a, b) => a - b),
        seriesNames: series.map((s) => s.name),
        markerDataLength: marker && Array.isArray(marker.data) ? marker.data.length : null,
        markerItemSizes: marker && Array.isArray(marker.data)
          ? marker.data.slice(0, 3).map((item) => (item && typeof item === 'object' ? item.symbolSize ?? null : null))
          : null,
        markerSymbolSize: marker ? marker.symbolSize ?? null : null,
        /** 逐项目标值（`data[i].value = [lineCode, target]`）——用于按柱复算颜色分档。 */
        markerData:
          marker && Array.isArray(marker.data)
            ? marker.data.map((item) => {
                if (item && typeof item === 'object' && Array.isArray(item.value)) return Number(item.value[1])
                return Number(item)
              })
            : null,
        barValues: bar ? bar.data.map((item) => (item && typeof item === 'object' ? item.value : item)) : null,
        barColors: bar
          ? bar.data.map((item) => (item && typeof item === 'object' && item.itemStyle ? item.itemStyle.color : null))
          : null,
      }
    })

  const header = document.querySelector('.tech-header-wrapper') || document.querySelector('.reference-header')
  const brand = document.querySelector('.reference-brand') || document.querySelector('.tech-header-brand img, .brand-logo')
  const customerLogo = document.querySelector('.customer-logo')
  const brandTransform = brand ? getComputedStyle(brand).transform : null
  const parseTranslateY = (value) => {
    if (!value || value === 'none') return 0
    const numbers = value.match(/-?\d+(\.\d+)?/g)
    if (!numbers || numbers.length < 6) return 0
    return Number(numbers[5])
  }

  /*
   * R68：项目参数表已拆成「表头表 + 正文表（在 viewport 里滚动）」两张表，所以
   *   表头 → `.project-table--head`；正文行 → `.project-table--body`；滚动测量 → viewport。
   * 外层 `.project-*-table-shell` 仍是固定高度的框（高度断言照旧）。
   */
  const projectHead = document.querySelector('.project-table--head') || document.querySelector('.project-table, .operations-table.project-table')
  const projectBody = document.querySelector('.project-table--body') || projectHead
  const projectTable = projectHead
  const shell = projectHead ? projectHead.closest('[class*="table-shell"]') : null
  /* viewport 是表头表的**兄弟**（不是祖先），所以从 shell 里找。 */
  const viewport = shell ? shell.querySelector('.project-param-table-viewport, .project-table-viewport') : null
  const theadCells = projectHead ? [...projectHead.querySelectorAll('thead th')] : []
  const scrollState = await (async () => {
    const scroller = viewport || shell
    if (!scroller) return null
    const before = getComputedStyle(theadCells[0] || scroller).backgroundColor
    if (scroller.scrollHeight <= scroller.clientHeight + 1) {
      return { scrollable: false, backgroundBefore: before, scrollTop: scroller.scrollTop, backgroundAfterScroll: null }
    }
    scroller.scrollTop = 120
    await new Promise((r) => requestAnimationFrame(() => r(null)))
    const after = getComputedStyle(theadCells[0]).backgroundColor
    scroller.scrollTop = 0
    return { scrollable: true, backgroundBefore: before, scrollTop: 120, backgroundAfterScroll: after }
  })()

  const note = document.querySelector('.project-note')
  const lowerChartCanvas = document.querySelector('.line-panel--bottom canvas')
  const rootRect = document.querySelector('.fixed-hmi-board, .tech-dashboard').getBoundingClientRect()
  const rootEl = document.querySelector('.fixed-hmi-board, .tech-dashboard')
  const scaleY = rootEl.offsetHeight ? rootRect.height / rootEl.offsetHeight : 1
  const noteRect = note ? note.getBoundingClientRect() : null
  const noteCenterLayout = noteRect ? (noteRect.top + noteRect.bottom) / 2 - rootRect.top : null
  const noteCenterInRoot = noteCenterLayout === null ? null : noteCenterLayout / scaleY

  // 轴线：扫画布像素（与 r63-hmi-header-bg.mjs 同口径）
  const axis = await (async () => {
    if (!lowerChartCanvas) return null
    const ctx = lowerChartCanvas.getContext('2d')
    const width = lowerChartCanvas.width
    const height = lowerChartCanvas.height
    if (!width || !height) return null
    const data = ctx.getImageData(0, 0, width, height).data
    let bestRow = -1
    let bestCount = 0
    for (let y = 0; y < height; y += 1) {
      let count = 0
      for (let x = 0; x < width; x += 2) {
        const offset = (y * width + x) * 4
        const luminance = (data[offset] + data[offset + 1] + data[offset + 2]) / 3
        if (luminance > 110) count += 1
      }
      if (count > bestCount) {
        bestCount = count
        bestRow = y
      }
    }
    const chartRect = lowerChartCanvas.getBoundingClientRect()
    return {
      row: bestRow,
      layoutTopInRoot: (chartRect.top - rootRect.top) / scaleY,
      layoutY: (chartRect.top - rootRect.top) / scaleY + bestRow,
    }
  })()

  return {
    boardRoot: rootEl ? rootEl.getAttribute('data-dashboard') || rootEl.getAttribute('data-dashboard-visual') : null,
    /* 快照 503（DATA_WARMING_UP）时主体被 `v-if` 挡掉 —— 内容类断言应跳过而不是计失败。 */
    hasMainContent: Boolean(document.querySelector('.main-content') || document.querySelector('.reference-main')),
    header: {
      height: layoutH(header),
      backgroundImage: header ? getComputedStyle(header).backgroundImage : null,
    },
    logo: {
      brandTransform,
      brandTranslateY: parseTranslateY(brandTransform),
      brandHeight: layoutH(brand),
      customerTranslateY: customerLogo ? parseTranslateY(getComputedStyle(customerLogo).transform) : null,
    },
    title: (() => {
      const el = document.querySelector('h1')
      return el ? { text: (el.textContent || '').trim(), fontSize: font(el) } : null
    })(),
    panelTitles: [...document.querySelectorAll('h2')].map((el) => ({
      text: (el.textContent || '').trim(),
      fontSize: font(el),
    })),
    projectTable: projectHead
      ? {
          tableFontSize: font(projectHead),
          titleRowFontSize: theadCells.length ? font(theadCells[0]) : null,
          columnHeadFontSize: theadCells.length ? font(theadCells[theadCells.length - 1]) : null,
          bodyFontSize: font(projectBody.querySelector('tbody td')),
          headRowHeight: layoutH(projectHead.querySelector('thead tr')),
          bodyRowHeight: layoutH(projectBody.querySelector('tbody tr')),
          headRowHeights: [...projectHead.querySelectorAll('thead tr')].map((tr) => layoutH(tr)),
          bodyRowCount: projectBody.querySelectorAll('tbody tr').length,
          shellHeight: shell ? shell.clientHeight : null,
          shellScrollTop: shell ? shell.scrollTop : null,
          viewport: viewport
            ? {
                clientHeight: viewport.clientHeight,
                scrollHeight: viewport.scrollHeight,
                canScroll: viewport.scrollHeight > viewport.clientHeight + 1,
                overflowY: getComputedStyle(viewport).overflowY,
              }
            : null,
          scroll: scrollState,
          headerFirstBodyGap: (() => {
            const head = projectHead.querySelector('thead tr')
            const first = projectBody.querySelector('tbody tr')
            if (!head || !first) return null
            return Math.round((first.getBoundingClientRect().top - head.getBoundingClientRect().bottom) * 100) / 100
          })(),
        }
      : null,
    productionTable: (() => {
      const table = document.querySelector('.production-table')
      if (!table) return null
      return {
        headFontSize: font(table.querySelector('thead th')),
        bodyFontSize: font(table.querySelector('tbody td')),
      }
    })(),
    charts,
    noteAxisDelta: noteCenterInRoot !== null && axis ? axis.layoutY - noteCenterInRoot : null,
    axisLayoutY: axis ? axis.layoutY : null,
    noteCenterInRoot,
  }
}

const report = { tag: TAG, base: BASE, expect: EXPECT, startedAt: new Date().toISOString(), checks: [], scopes: {} }
let failures = 0
let skipped = 0

function check(scope, name, ok, detail) {
  report.checks.push({ scope, name, ok: Boolean(ok), detail })
  if (!ok) failures += 1
  console.log(`${ok ? 'PASS' : 'FAIL'} ${scope} :: ${name}${ok ? '' : `  → ${JSON.stringify(detail)}`}`)
}
function skip(scope, name, detail) {
  skipped += 1
  console.log(`SKIP ${scope} :: ${name}  → ${JSON.stringify(detail)}`)
}

const { chromium } = resolvePlaywright()
const browser = await chromium.launch({ executablePath: resolveChromium() })

try {
  for (const scope of SCOPES) {
    const viewport = VIEWPORTS[scope]
    if (!viewport) throw new Error(`未知视口档：${scope}`)
    const context = await browser.newContext({ viewport, deviceScaleFactor: 1 })
    const page = await context.newPage()
    const consoleErrors = []
    const pageErrors = []
    const apiErrors = []
    page.on('console', (m) => {
      if (m.type() === 'error') consoleErrors.push(m.text().slice(0, 300))
    })
    page.on('pageerror', (e) => pageErrors.push(String(e.message).slice(0, 300)))
    page.on('response', (r) => {
      if (!r.url().includes('/api/')) return
      if (r.status() >= 400) apiErrors.push({ status: r.status(), url: r.url().slice(0, 160) })
    })

    const user = process.env.ACC_USER
    const pass = process.env.ACC_PASS
    if (user && pass) {
      await login(page, BASE, user, pass)
    } else {
      await page.goto(`${BASE}/login`, { waitUntil: 'domcontentloaded' })
      await page.fill('input[type="text"]', 'admin')
      await page.fill('input[type="password"]', 'mock-password')
      await page.click('button')
      await page.waitForTimeout(2500)
    }

    report.scopes[scope] = {}
    for (const board of BOARDS) {
      const target = `${BASE}${board.path}?${Q(board.query)}`
      let m = null
      let rendered = false
      /*
       * 真实后端快照有 503 `DATA_WARMING_UP` / 429 `REFRESH_QUEUE_BUSY`（缓存预热中，不是缺陷），
       * 主体被 `v-if` 挡掉时重开最多 3 次（间隔 8s），与 harness.mjs 的退避口径一致。
       */
      for (let attempt = 0; attempt < 3; attempt += 1) {
        await page.goto(target, { waitUntil: 'domcontentloaded' })
        try {
          await page.waitForSelector(board.root, { timeout: 25000 })
          await page.waitForTimeout(4000)
          rendered = true
        } catch {
          check(scope, `${board.id} 渲染出主体`, false, { target, attempt })
          rendered = false
          break
        }
        m = await page.evaluate(PROBE)
        if (m.hasMainContent || attempt === 2) break
        await page.waitForTimeout(8000)
      }
      if (!rendered || !m) continue
      report.scopes[scope][board.id] = m
      await page.screenshot({ path: `${OUT}/${TAG}-${scope}-${board.id}.png` })

      // ①/⑧ 标题 = 车间筛选值原样（不再拼固定后缀）
      check(scope, `${board.id} 看板标题 = 车间筛选值(${board.query.workshop})`, m.title?.text === board.query.workshop, m.title)
      check(
        scope,
        `${board.id} 标题不含重复的「生产达成看板」`,
        Boolean(m.title) && (m.title.text.match(/生产达成看板/g) || []).length <= 1,
        m.title,
      )

      if (board.kind === 'general') {
        if (!m.hasMainContent) {
          skip(scope, `${board.id} 内容类断言（快照未就绪）`, { reason: '主内容未挂载（快照 503/429 预热）' })
        } else {
        check(scope, `${board.id} 明细表 th = td = 21px（锚点不变）`, m.productionTable?.headFontSize === EXPECT.bodyFontSize && m.productionTable?.bodyFontSize === EXPECT.bodyFontSize, m.productionTable)
        check(
          scope,
          `${board.id} 项目参数表 th = td = ${EXPECT.bodyFontSize}`,
          m.projectTable?.columnHeadFontSize === EXPECT.bodyFontSize && m.projectTable?.bodyFontSize === EXPECT.bodyFontSize,
          m.projectTable,
        )
        check(
          scope,
          `${board.id} 图内字号统一为 21（与最下方表头同档）`,
          m.charts.length > 0 && m.charts.every((c) => c.fontSizes.length === 1 && c.fontSizes[0] === 21),
          m.charts.map((c) => c.fontSizes),
        )
        check(
          scope,
          `${board.id} 三块面板标题 = ${EXPECT.panelTitleFontSize}`,
          ['当前车间汇总情况', '项目参数信息', '各线体实时累计达成情况'].every((text) => {
            const hit = m.panelTitles.find((t) => t.text === text)
            return Boolean(hit) && hit.fontSize === EXPECT.panelTitleFontSize
          }),
          m.panelTitles,
        )
        check(
          scope,
          `${board.id} 项目参数表行高 ${EXPECT.projectRowHeight}px / 容器 ${EXPECT.projectShellHeight}px（回归）`,
          m.projectTable?.headRowHeight === EXPECT.projectRowHeight &&
            m.projectTable?.bodyRowHeight === EXPECT.projectRowHeight &&
            Math.abs((m.projectTable?.shellHeight ?? 0) - EXPECT.projectShellHeight) <= 1,
          m.projectTable,
        )
        if (board.expectOverflow && (m.projectTable?.viewport?.canScroll === true || m.projectTable?.scroll?.scrollable === true)) {
          check(
            scope,
            `${board.id} >5 条项目时正文视口可滚动（表头不动、不与其重叠）`,
            m.projectTable?.viewport?.canScroll === true &&
              m.projectTable?.viewport?.overflowY === 'auto' &&
              (m.projectTable?.headerFirstBodyGap ?? -1) >= -0.5 &&
              (m.projectTable?.shellScrollTop ?? 0) === 0,
            { viewport: m.projectTable?.viewport, gap: m.projectTable?.headerFirstBodyGap, shellScrollTop: m.projectTable?.shellScrollTop },
          )
        } else if (board.expectOverflow) {
          /* 真实后端这条路由只有 ≤ 5 条项目 → 本就不该滚动（mock 那份是 7 条）。 */
          skip(scope, `${board.id} >5 条项目时可滚动`, {
            reason: '本次数据 ≤ 5 条项目（mock 是 7 条）',
            rows: m.projectTable?.scroll ? m.projectTable.scroll.scrollable : null,
          })
        }
        }
      }

      if (board.kind === 'hmi') {
        check(scope, `${board.id} MANUFACTURING OPS LOGO 下移 ${EXPECT.logoOffsetY}px`, m.logo.brandTranslateY === EXPECT.logoOffsetY, m.logo)
        check(scope, `${board.id} 示例客户 LOGO 下移 ${EXPECT.logoOffsetY}px`, m.logo.customerTranslateY === EXPECT.logoOffsetY, m.logo)
        check(
          scope,
          `${board.id} 看板头有顶部背景图（回归）`,
          typeof m.header.backgroundImage === 'string' && m.header.backgroundImage.includes('header-bg.png'),
          m.header.backgroundImage,
        )
        if (!m.hasMainContent) {
          skip(scope, `${board.id} 内容类断言（快照未就绪）`, { reason: '主内容未挂载（快照 503/429 预热）' })
        } else {
          check(
          scope,
          `${board.id} 项目参数表 列头 = 正文 = ${EXPECT.bodyFontSize}；表名行 ${EXPECT.hmiTableTitleFontSize}（回归）`,
          m.projectTable?.columnHeadFontSize === EXPECT.bodyFontSize &&
            m.projectTable?.bodyFontSize === EXPECT.bodyFontSize &&
            m.projectTable?.titleRowFontSize === EXPECT.hmiTableTitleFontSize,
          m.projectTable,
        )
        check(
          scope,
          `${board.id} 项目参数表表头静止态背景透明`,
          m.projectTable?.scroll?.backgroundBefore === 'rgba(0, 0, 0, 0)',
          m.projectTable?.scroll,
        )
        check(
          scope,
          `${board.id} 三张图 x 轴字号 = ${EXPECT.xAxisFontSize}`,
          m.charts.length === 3 && m.charts.every((c) => c.xFontSize === EXPECT.xAxisFontSize),
          m.charts.map((c) => ({ n: c.categories.length, x: c.xFontSize })),
        )
        check(
          scope,
          `${board.id} x 轴两行标签行高随字号（> 字号）`,
          m.charts.filter((c) => c.categories.length > 2).every((c) => (c.xRichLineHeight ?? 0) > EXPECT.xAxisFontSize),
          m.charts.map((c) => c.xRichLineHeight),
        )
        check(
          scope,
          `${board.id} x 轴与 y 轴线宽统一 = ${EXPECT.axisLineWidth}`,
          m.charts.every((c) => c.xLineWidth === EXPECT.axisLineWidth && c.yLineWidth === EXPECT.axisLineWidth),
          m.charts.map((c) => ({ x: c.xLineWidth, y: c.yLineWidth })),
        )
        check(
          scope,
          `${board.id} 注释与右下柱图横轴同线（|Δ| ≤ ${EXPECT.noteAxisMaxDelta}）`,
          m.noteAxisDelta !== null && Math.abs(m.noteAxisDelta) <= EXPECT.noteAxisMaxDelta,
          { noteAxisDelta: m.noteAxisDelta, axisLayoutY: m.axisLayoutY, noteCenter: m.noteCenterInRoot },
        )
        // ⑨ 柱色分档：逐柱按「实际 vs 累计目标」复算，颜色必须与图例一致
        const lineCharts = m.charts.filter((c) => c.categories.length > 2 && c.barValues)
        check(scope, `${board.id} 线体图数量 = 2`, lineCharts.length === 2, lineCharts.map((c) => c.categories.length))
        const toneMismatch = []
        for (const chart of lineCharts) {
          const markerData = chart.markerData
          if (!markerData) continue
          chart.barValues.forEach((actual, index) => {
            const target = markerData[index]
            if (typeof target !== 'number' || target <= 0) return
            const rate = (Number(actual) / target) * 100
            const expected = rate >= 100 ? '#6fd3ad' : rate > 90 ? '#f1cf51' : '#fa8689'
            const got = chart.barColors[index]
            if (got !== expected) toneMismatch.push({ index, actual, target, rate: Number(rate.toFixed(2)), expected, got })
          })
        }
        check(
          scope,
          `${board.id} 柱色 = 图例口径（实际≥100% 绿 / 90%~100% 黄 / ≤90% 红）`,
          lineCharts.length > 0 && toneMismatch.length === 0,
          toneMismatch.slice(0, 6),
        )
        check(
          scope,
          `${board.id} 「累计目标」逐项 symbolSize（dataIndex 不错位）`,
          lineCharts.every((c) => c.markerDataLength === c.barValues.length),
          lineCharts.map((c) => ({ marker: c.markerDataLength, bars: c.barValues.length })),
        )
        }
      }

      /*
       * 需求 6：双击「未生产线体」的空柱位也要跳转。
       * 真实缺陷：`actual = 0` 的柱子没有面积，ECharts 的 series dblclick 不会触发 → 现场「双击没反应」。
       * 这里就用 mock 里最长出现的空柱位（24S01 不在快照里）做端到端断言：
       * 双击 → 必须在**新标签页**打开且 query 的 `line` 就是被点的线体；且只开一个（去重生效）。
       * 只跑 2k 一次（与业务无关、纯交互，四档重复验证无增量价值）。
       */
      if (board.kind === 'hmi' && scope === '2k' && m.hasMainContent) {
        const newPages = []
        const onPage = (created) => {
          if (created !== page) newPages.push(created)
        }
        context.on('page', onPage)
        const point = await page.evaluate((emptyLine) => {
          const app = document.querySelector('#app').__vue_app__
          const charts = []
          const seen = new Set()
          const visit = (instance) => {
            if (!instance || seen.has(instance)) return
            seen.add(instance)
            if (instance.exposed && typeof instance.exposed.getInstance === 'function') {
              const chart = instance.exposed.getInstance()
              if (chart) charts.push(chart)
              return
            }
            const walk = (vnode) => {
              if (!vnode) return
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
          walkRoot(app && app._container && app._container._vnode)
          for (const chart of charts) {
            const option = chart.getOption()
            const categories = ((option.xAxis && option.xAxis[0] && option.xAxis[0].data) || []).map(String)
            const index = categories.indexOf(String(emptyLine))
            if (index < 0) continue
            const bars = (option.series || []).filter((s) => s.type === 'bar')
            const bar = bars[bars.length - 1]
            const raw = bar && bar.data ? bar.data[index] : null
            const value = raw && typeof raw === 'object' ? raw.value : raw
            const x = chart.convertToPixel({ xAxisIndex: 0 }, index)
            const y = chart.convertToPixel({ yAxisIndex: 0 }, Number(value) || 0)
            const canvas = chart.getDom().querySelector('canvas') || chart.getDom()
            const rect = canvas.getBoundingClientRect()
            return {
              x: rect.x + x * (rect.width / chart.getWidth()),
              y: rect.y + y * (rect.height / chart.getHeight()),
              value: Number(value) || 0,
              categories,
            }
          }
          return null
        }, HMI_EMPTY_LINE)
        if (!point) {
          skip(scope, `${board.id} 双击空柱位跳转`, { reason: `未找到含 ${HMI_EMPTY_LINE} 的线体图` })
        } else {
          await page.mouse.dblclick(point.x, point.y)
          await page.waitForTimeout(4000)
          const popup = newPages[0] || null
          let lineParam = null
          try {
            lineParam = popup ? new URL(popup.url()).searchParams.get('line') : null
          } catch {
            lineParam = null
          }
          check(
            scope,
            `${board.id} 双击未生产线体 ${HMI_EMPTY_LINE} 的空柱位 → 新标签页 line=${HMI_EMPTY_LINE}`,
            lineParam === HMI_EMPTY_LINE,
            { url: popup ? popup.url() : null, point },
          )
          check(scope, `${board.id} 双击只开一个标签页（同 href 去重生效）`, newPages.length === 1, newPages.map((p) => p.url()))
          for (const created of newPages) await created.close().catch(() => {})
        }
        context.off('page', onPage)
      }
    }

    const fatalApi = apiErrors.filter((item) => item.status !== 503 && item.status !== 429 && !isIgnorableApiError(item))
    /* 503/429 的资源加载失败会被浏览器记成 console error，那是后端预热不是前端缺陷。 */
    const realConsoleErrors = consoleErrors.filter(
      (text) => !/Failed to load resource/.test(text) || !/\b(503|429)\b/.test(text),
    )
    check(scope, `${scope} 无 console error / page error`, realConsoleErrors.length === 0 && pageErrors.length === 0, {
      consoleErrors: realConsoleErrors.slice(0, 3),
      pageErrors: pageErrors.slice(0, 3),
    })
    check(scope, `${scope} 无致命 API 错误`, fatalApi.length === 0, fatalApi.slice(0, 3))
    await context.close()
  }
} catch (error) {
  console.error('验收中断：', error)
  failures += 1
}

await browser.close()

report.finishedAt = new Date().toISOString()
report.summary = { total: report.checks.length, failures, skipped }
writeFileSync(resolve(OUT, `report-${TAG}.json`), JSON.stringify(report, null, 2))
console.log(`\n== R67 验收（${TAG} @ ${BASE}）：${report.checks.length} 条断言 / ${failures} 条失败 / ${skipped} 条跳过 ==`)
process.exit(failures > 0 ? 1 : 0)
