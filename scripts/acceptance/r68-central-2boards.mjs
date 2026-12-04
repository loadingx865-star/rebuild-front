#!/usr/bin/env node
/**
 * R68「通用-中控 / 中控看板-HMI」0929 第二轮清单（共 8 条）的验收门禁。
 *
 * 覆盖需求：
 *   通用-中控
 *     ① 值标签与累计目标重叠时，值标签在上、且抬到目标线之上
 *     ② 右上角图例颜色 = 柱体颜色（实际≥100% 蓝 / 90%~100% 绿 / 实际≤90% 红）
 *     ③ 累计目标 = 0 → 属于「实际大于目标」→ 用 ≥100% 那种颜色
 *     ④ 项目参数信息自动缓慢向下滚动，悬浮暂停
 *   中控看板-HMI
 *     ① 值标签与累计目标重叠时，值标签在上、且抬到目标线之上
 *     ② 累计目标 = 0 → 用「实际≥100%」那种颜色
 *     ③ 项目参数信息自动缓慢向下滚动 + 悬浮暂停 + **滚动时表头也透明**
 *     ④ 当前年间汇总情况 / 各线体累计实时达成情况的字体与项目参数信息一致（21px）
 *
 * 与 `r67-central-ui.mjs` 的分工：那个脚本守的是上一轮的不变量（标题 / 字号 21 / 轴线宽 /
 * 注释与横轴同线 / 双击跳转 / 空柱位可点），本脚本只验证本轮新增的 8 条 —— 两个都跑才算完整。
 *
 * 用法：
 *   node scripts/acceptance/r68-central-2boards.mjs --base=http://127.0.0.1:5210 --out=artifacts/r68-acceptance
 */

import { mkdirSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { isIgnorableApiError, login, resolveChromium, resolvePlaywright } from './lib.mjs'

const arg = (name, fallback = null) => {
  const hit = process.argv.find((v) => v.startsWith(`--${name}=`))
  return hit ? hit.slice(name.length + 3) : fallback
}
const BASE = arg('base', process.env.ACC_BASE ?? 'http://127.0.0.1:5210').replace(/\/$/, '')
const OUT = resolve(process.cwd(), arg('out', 'artifacts/r68-acceptance'))
const TAG = arg('tag', 'run')
mkdirSync(OUT, { recursive: true })

const VIEWPORTS = {
  '2k': { width: 2560, height: 1440 },
  fhd: { width: 1920, height: 1080 },
  wxga: { width: 1366, height: 768 },
  hd: { width: 1280, height: 720 },
}
const SCOPES = (arg('viewports', '2k,fhd,wxga,hd') || '').split(',').filter(Boolean)

/** 本轮契约真值。 */
const EXPECT = {
  bodyFontSize: '21px',
  chartFontSize: 21,
  /** 通用三档（原型 JPEG 逐像素采样值，见 CentralControlDashboard 的 `CENTRAL_BAR_BAND_COLORS`）。 */
  generalBands: { success: '#02d7e9', warning: '#75deb3', danger: '#ff4236' },
  /** HMI 三档（R55 用户过审值，本轮不变）。 */
  hmiBands: { success: '#6fd3ad', warning: '#f1cf51', danger: '#fa8689' },
  /** 自动滚动速度 12px/s；容差给宽一点（rAF 帧率与后台节流）。 */
  autoScrollMinDeltaPx: 10,
  autoScrollMaxDeltaPx: 60,
  labelSeriesName: '值标签',
}

const Q = (obj) => new URLSearchParams(obj).toString()

/** 真实后端用 `--general-query=` / `--hmi-query=` 覆盖（真实 routeId 带 segcode 后缀，与 mock 不同）。 */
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
  customer: '示例客户',
  base: '惠州',
  accountSet: '惠州-制造-制造三部【二期】',
  workshop: 'SMT2(贴片)',
  routeId: 'kbn03-hz-smt-demoCustomer~SMT2',
})
const HMI = queryFromArg('hmi-query', { ...GENERAL })

const BOARDS = [
  { id: 'general', path: '/central-control', query: GENERAL, root: '[data-dashboard="central-control"]', kind: 'general', shell: '.project-param-table-shell' },
  { id: 'hmi', path: '/packaging-production', query: HMI, root: '[data-dashboard-visual="packaging-production-fixed"]', kind: 'hmi', shell: '.project-table-shell' },
]

/** 读 ECharts 生效 option + 表格滚动状态（与 r67 脚本同口径：一律布局像素）。 */
const PROBE = () => {
  const charts = (() => {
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
            out.push(chart.getOption())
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
  const toArray = (value) => (Array.isArray(value) ? value : value ? [value] : [])
  const gradientTop = (value) => {
    if (!value || typeof value !== 'object') return typeof value === 'string' ? value : null
    const stops = value.colorStops || value.color || null
    if (!stops) return null
    if (typeof stops === 'string') return stops
    const first = Array.isArray(stops) ? stops[0] : null
    return first && first.color ? first.color : null
  }
  /**
   * 把色值归一成 `#rrggbb`：
   *   · 柱体颜色会被共享预设（`business-dark`）改写成 `rgba(2, 215, 233, 0.95)` 这种带透明度的写法，
   *     而图例色块是十六进制 —— 两者**色相相同**就是本轮要求的「颜色一致」。
   *   · 保留透明度校验：低于 0.9 就不算一致。
   */
  const normalizeColor = (value) => {
    const text = String(value ?? '').trim().toLowerCase()
    if (!text) return null
    const rgba = text.match(/^rgba?\(([^)]+)\)$/)
    if (rgba) {
      const parts = rgba[1].split(',').map((v) => Number(v.trim()))
      const alpha = parts.length > 3 ? parts[3] : 1
      if (!(alpha >= 0.9)) return `alpha<0.9:${text}`
      return `#${parts.slice(0, 3).map((v) => Math.round(v).toString(16).padStart(2, '0')).join('')}`
    }
    return text.startsWith('#') && text.length === 7 ? text : text
  }
  const charts2 = charts
    .filter((option) => option && !option.error)
    .map((option) => {
      const xAxis = toArray(option.xAxis)[0] || {}
      const yAxis = toArray(option.yAxis)[0] || {}
      const series = toArray(option.series)
      const bar = series.find((s) => s.type === 'bar')
      const marker = series.find((s) => s.name === '累计目标')
      const label = series.find((s) => s.name === '值标签')
      /* 整份 option 里出现过的所有 fontSize（R71：断言「三张图内不存在小于 21 的字」）。 */
      const fontSizes = (() => {
        const sizes = new Set()
        const walk = (node, depth) => {
          if (!node || depth > 8) return
          if (Array.isArray(node)) return node.forEach((n) => walk(n, depth + 1))
          if (typeof node !== 'object') return
          for (const [key, value] of Object.entries(node)) {
            if (key === 'fontSize' && typeof value === 'number') sizes.add(value)
            walk(value, depth + 1)
          }
        }
        walk(option, 0)
        return [...sizes].sort((a, b) => a - b)
      })()
      return {
        fontSizes,
        categories: (xAxis.data || []).map(String),
        xFontSize: xAxis.axisLabel ? xAxis.axisLabel.fontSize : null,
        yFontSize: yAxis.axisLabel ? yAxis.axisLabel.fontSize : null,
        tooltipFontSize: (() => {
          const tip = toArray(option.tooltip)[0]
          return tip && tip.textStyle ? tip.textStyle.fontSize : null
        })(),
        legendData: (() => {
          const legend = toArray(option.legend)[0]
          return legend && Array.isArray(legend.data) ? legend.data : []
        })(),
        legendFontSize: (() => {
          const legend = toArray(option.legend)[0]
          return legend && legend.textStyle ? legend.textStyle.fontSize : null
        })(),
        seriesNames: series.map((s) => s.name),
        seriesZ: Object.fromEntries(series.map((s) => [String(s.name), s.z ?? null])),
        labelPosition: label && label.label ? label.label.position : null,
        labelFontSize: label && label.label ? label.label.fontSize : null,
        labelColor: label && label.label ? label.label.color : null,
        labelAnchors: label && Array.isArray(label.data)
          ? label.data.map((item) => (item && typeof item === 'object' && Array.isArray(item.value) ? Number(item.value[1]) : null))
          : null,
        labelTexts: label && Array.isArray(label.data)
          ? label.data.map((item) => (item && typeof item === 'object' ? item.labelValue ?? null : null))
          : null,
        barValues: bar && Array.isArray(bar.data) ? bar.data.map((item) => (item && typeof item === 'object' ? item.value : item)) : null,
        barColors: bar && Array.isArray(bar.data)
          ? bar.data.map((item) => (item && typeof item === 'object' && item.itemStyle ? normalizeColor(gradientTop(item.itemStyle.color)) : null))
          : null,
        markerValues: marker && Array.isArray(marker.data)
          ? marker.data.map((item) => (item && typeof item === 'object' && Array.isArray(item.value) ? Number(item.value[1]) : null))
          : null,
      }
    })

  const shell = document.querySelector('.project-param-table-shell, .project-table-shell')
  /*
   * R68：表格已拆成「表头表 + 正文视口」，**滚动发生在 viewport 上**（表头固定不动）；
   * 表头背景读表头表的 th，正文字号读正文表的 td。
   */
  const viewport = shell ? shell.querySelector('.project-param-table-viewport, .project-table-viewport') : null
  const headerTable = shell ? shell.querySelector('.project-table--head') : null
  const bodyTable = shell ? shell.querySelector('.project-table--body') : null
  const headerCell = (headerTable || shell || {}).querySelector ? (headerTable || shell).querySelector('thead th') : null
  /*
   * R70：「行列间隔线与表头对齐」+「滚动条隐藏」。
   * 列边界用**本表内的相对偏移**（都除以不除都行，两张表在同一张缩放画布里，比较是同尺度的）。
   */
  const columnEdges = (table, rowSelector) => {
    const row = table ? table.querySelector(rowSelector) : null
    if (!row) return null
    const left = table.getBoundingClientRect().left
    return [...row.children].map((cell) => {
      const rect = cell.getBoundingClientRect()
      return {
        left: Math.round((rect.left - left) * 100) / 100,
        right: Math.round((rect.right - left) * 100) / 100,
      }
    })
  }
  const headerEdges = columnEdges(headerTable, 'thead tr:last-child')
  const bodyEdges = columnEdges(bodyTable, 'tbody tr')
  const columnDelta =
    headerEdges && bodyEdges && headerEdges.length === bodyEdges.length
      ? headerEdges.map((edge, index) => ({
          col: index + 1,
          dLeft: Math.round((bodyEdges[index].left - edge.left) * 100) / 100,
          dRight: Math.round((bodyEdges[index].right - edge.right) * 100) / 100,
        }))
      : null
  /** 样式表里针对该视口的 `::-webkit-scrollbar` 规则（R70 断言「已隐藏」用）。 */
  const scrollbarRules = (() => {
    if (!viewport) return []
    const className = viewport.className.split(' ').filter(Boolean).map((c) => `.${c}`).join('')
    const out = []
    for (const sheet of document.styleSheets) {
      let rules = []
      try {
        rules = sheet.cssRules || []
      } catch {
        continue
      }
      for (const rule of rules) {
        const selector = rule.selectorText || ''
        if (!selector.includes('::-webkit-scrollbar') || !selector.includes(className)) continue
        out.push({ selector, display: rule.style ? rule.style.getPropertyValue('display') : null, width: rule.style ? rule.style.getPropertyValue('width') : null })
      }
    }
    return out
  })()
  /*
   * R71：三块「块标题」的字号必须一致（用户：「当前年间汇总情况 / 各线体累计实时达成情况
   * 字体大小与项目参数信息字体大小一致」）。
   * ⚠️ 两块看板的「项目参数信息」标题位置不同：通用是面板 h2，HMI 是表内第一行 th —— 所以按**文本**取，
   *    不按标签/选择器取。
   */
  const BLOCK_TITLE_TEXTS = [
    '当前年间汇总情况',
    '当前车间汇总情况',
    '各线体累计实时达成情况',
    '各线体实时累计达成情况',
    '项目参数信息',
  ]
  const blockTitles = [...document.querySelectorAll('h1, h2, th')]
    .filter((el) => BLOCK_TITLE_TEXTS.includes((el.textContent || '').trim()))
    .map((el) => ({ text: (el.textContent || '').trim(), tag: el.tagName, fontSize: getComputedStyle(el).fontSize }))
  /** 项目参数表 + 三张图里的**所有**字号（用于断言「不存在小于 21 的字」）。 */
  const panelFontSizes = (() => {
    /* ⚠️ 不用 Set：列头与正文常常同值，去重后长度会变 1，断言「两项都是 21」就无从谈起。 */
    const sizes = []
    const head = document.querySelector('.project-table--head thead tr:last-child th')
    const td = document.querySelector('.project-table--body tbody td')
    if (head) sizes.push(getComputedStyle(head).fontSize)
    if (td) sizes.push(getComputedStyle(td).fontSize)
    return sizes
  })()
  const htmlLegend = document.querySelector('.reference-legend')
  /*
   * R69（用户：「最下方表格只完整展示 8 行数据，超出滚动，解决第九行展示一半」）：
   * 明细表的三条真值 + 「第 9 行是否露出」。容器高必须 = 表头 + 8 × 行高，
   * 否则会多出一点空间把第 9 行露出半行（真实缺陷：全局样式把表头压成 30px）。
   */
  const detailContainer = document.querySelector('.production-table-container')
  const detailTable = document.querySelector('.production-table')
  const detail = detailContainer && detailTable
    ? (() => {
        const layoutTop = (el) => el.offsetTop + (el.offsetParent ? 0 : 0)
        void layoutTop
        const rows = [...detailTable.querySelectorAll('tbody tr')]
        const head = detailTable.querySelector('thead tr')
        const containerRect = detailContainer.getBoundingClientRect()
        const rowBottom = (el) => el.getBoundingClientRect().bottom
        const rowTop = (el) => el.getBoundingClientRect().top
        const fullRows = rows.filter((tr) => rowBottom(tr) <= containerRect.bottom + 0.5).length
        const firstOverflowing = rows.find((tr) => rowBottom(tr) > containerRect.bottom + 0.5)
        return {
          clientHeight: detailContainer.clientHeight,
          scrollHeight: detailContainer.scrollHeight,
          overflowY: getComputedStyle(detailContainer).overflowY,
          headRowHeight: head ? head.offsetHeight : null,
          headCellHeight: head && head.children[0] ? head.children[0].offsetHeight : null,
          rowHeights: rows.map((tr) => tr.offsetHeight),
          rowCount: rows.length,
          fullRows,
          /** 第一行「只露出一部分」的行露出多少 px（> 0 就是用户报的「半行」）。 */
          partialRowVisible: firstOverflowing
            ? Math.round((containerRect.bottom - rowTop(firstOverflowing)) * 100) / 100
            : 0,
          canScroll: detailContainer.scrollHeight > detailContainer.clientHeight + 1,
        }
      })()
    : null
  const scroller = viewport || shell
  return {
    hasMainContent: Boolean(document.querySelector('.main-content, .reference-main')),
    charts: charts2,
    blockTitles,
    panelFontSizes,
    detail,
    htmlLegendFontSize: htmlLegend ? getComputedStyle(htmlLegend).fontSize : null,
    table: scroller
      ? {
          scrollTop: scroller.scrollTop,
          clientHeight: scroller.clientHeight,
          scrollHeight: scroller.scrollHeight,
          scrollable: scroller.scrollHeight > scroller.clientHeight + 1,
          shellClientHeight: shell ? shell.clientHeight : null,
          headerTableHeight: headerTable ? headerTable.clientHeight : null,
          /*
           * 表头表底 与 正文视口顶 的间距（**与滚动位置无关**，这才是「分离」的结构不变量；
           * 逐行间距会随 scrollTop 变成负数，不能拿来断言）。
           */
          headerViewportGap:
            headerTable && viewport
              ? Math.round((viewport.getBoundingClientRect().top - headerTable.getBoundingClientRect().bottom) * 100) / 100
              : null,
          viewportOverflowY: viewport ? getComputedStyle(viewport).overflowY : null,
          headerBackground: headerCell ? getComputedStyle(headerCell).backgroundColor : null,
          headerEdges,
          bodyEdges,
          columnDelta,
          scrollbarWidthInLayout: viewport ? viewport.offsetWidth - viewport.clientWidth : null,
          scrollbarRules,
          bodyFontSize: (() => {
            const td = (bodyTable || scroller).querySelector('tbody td')
            return td ? getComputedStyle(td).fontSize : null
          })(),
        }
      : null,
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
    const apiErrors = []
    page.on('console', (m) => {
      if (m.type() === 'error') consoleErrors.push(m.text().slice(0, 300))
    })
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
      await page.goto(target, { waitUntil: 'domcontentloaded' })
      try {
        await page.waitForSelector(board.root, { timeout: 25000 })
        await page.waitForTimeout(4000)
      } catch {
        check(scope, `${board.id} 渲染出主体`, false, { target })
        continue
      }
      const m = await page.evaluate(PROBE)
      report.scopes[scope][board.id] = m
      await page.screenshot({ path: `${OUT}/${TAG}-${scope}-${board.id}.png` })

      if (!m.hasMainContent) {
        skip(scope, `${board.id} R68 内容类断言`, { reason: '主内容未挂载（快照 503/429 预热）' })
        continue
      }

      /*
       * 「线体图」= **带 `值标签` 层的那两张图**（汇总图只有 2 个类目、没有值标签层）。
       * 不要用「类目数 > 2」筛：真实后端有些路由只有 2~4 条线体 → 每张图 1~2 个类目，
       * 那会把线体图整个筛掉、断言直接假失败（实测三部二期·贴片真实数据只有 4 条线体）。
       */
      const lineCharts = m.charts.filter((c) => c.seriesNames.includes(EXPECT.labelSeriesName) && c.barValues)
      const bands = board.kind === 'general' ? EXPECT.generalBands : EXPECT.hmiBands

      // ① 值标签：独立图层、z 高于累计目标、锚点 = max(实际, 目标)、文字 = 实际值
      const labelChecks = lineCharts.map((c, index) => {
        const markerZ = c.seriesZ['累计目标']
        const labelZ = c.seriesZ[EXPECT.labelSeriesName]
        const ok =
          labelZ !== null
          && markerZ !== null
          && labelZ > markerZ
          && c.labelPosition === 'top'
          && c.labelAnchors
          && c.labelAnchors.every((anchor, i) =>
            Math.abs(Number(anchor) - Math.max(Number(c.barValues[i]) || 0, Number(c.markerValues[i]) || 0)) < 0.001,
          )
          && c.labelTexts
          && c.labelTexts.every((text, i) => Number(text) === (Number(c.barValues[i]) || 0))
        return { index, labelZ, markerZ, position: c.labelPosition, ok }
      })
      check(
        scope,
        `${board.id} 值标签层 z > 累计目标层、位置 top、锚点 = max(实际, 目标)、文字 = 实际值`,
        lineCharts.length > 0 && labelChecks.every((item) => item.ok),
        labelChecks,
      )

      // ② 图例颜色 = 柱体颜色（逐柱按 实际/目标 复算分档）
      const legendColors = Object.fromEntries(
        (m.charts.find((c) => c.legendData && c.legendData.length > 0)?.legendData || [])
          .filter((item) => item && item.itemStyle && item.itemStyle.color)
          .map((item) => [String(item.name), String(item.itemStyle.color).toLowerCase()]),
      )
      const bandMismatch = []
      for (const chart of lineCharts) {
        chart.barValues.forEach((actual, index) => {
          const target = Number(chart.markerValues[index]) || 0
          const rate = target > 0 ? (Number(actual) / target) * 100 : Infinity
          const band = target <= 0 || rate >= 100 ? 'success' : rate > 90 ? 'warning' : 'danger'
          const expected = bands[band]
          const got = String(chart.barColors[index] || '').toLowerCase()
          if (got !== expected) bandMismatch.push({ index, actual, target, band, expected, got })
        })
      }
      check(scope, `${board.id} 柱体颜色 = 分档表（${JSON.stringify(bands)}）`, lineCharts.length > 0 && bandMismatch.length === 0, bandMismatch.slice(0, 5))
      if (board.kind === 'general') {
        const legendMismatch = Object.entries({ '实际≥100%': bands.success, '90%~100%': bands.warning, '实际≤90%': bands.danger })
          .filter(([name, color]) => legendColors[name] !== color)
          .map(([name, color]) => ({ name, expected: color, got: legendColors[name] }))
        check(scope, 'general 图例色块 = 柱体分档色（三档逐一相等）', legendMismatch.length === 0, { legendMismatch, legendColors })
      } else {
        /* HMI 的图例是 HTML 的，色值在 CSS 里（R55 过审值），断言其与柱体分档一一对应。 */
        const legendHtml = await page.evaluate(() =>
          [...document.querySelectorAll('.reference-legend span')].map((span) => {
            const dot = span.querySelector('i')
            return { text: (span.textContent || '').trim(), color: dot ? getComputedStyle(dot).backgroundColor : null }
          }),
        )
        const toRgb = (hex) => {
          const value = hex.replace('#', '')
          return `rgb(${parseInt(value.slice(0, 2), 16)}, ${parseInt(value.slice(2, 4), 16)}, ${parseInt(value.slice(4, 6), 16)})`
        }
        const htmlMismatch = [
          { text: '实际≥100%', expected: toRgb(bands.success) },
          { text: '90%~100%', expected: toRgb(bands.warning) },
          { text: '实际≤90%', expected: toRgb(bands.danger) },
        ].filter((item) => {
          const hit = legendHtml.find((entry) => entry.text.includes(item.text))
          return !hit || hit.color !== item.expected
        })
        check(scope, 'hmi 图例色块 = 柱体分档色（三档逐一相等）', htmlMismatch.length === 0, { htmlMismatch, legendHtml })
      }

      // ④ HMI：三张图字体 = 项目参数信息字号（21），图例也是 21
      if (board.kind === 'hmi') {
        const fontBad = m.charts.filter(
          (c) => c.xFontSize !== EXPECT.chartFontSize || c.yFontSize !== EXPECT.chartFontSize || c.tooltipFontSize !== EXPECT.chartFontSize,
        )
        check(
          scope,
          `hmi 三张图 x/y 轴与 tooltip 字号 = ${EXPECT.chartFontSize}`,
          m.charts.length === 3 && fontBad.length === 0,
          fontBad.map((c) => ({ x: c.xFontSize, y: c.yFontSize, tip: c.tooltipFontSize })),
        )
        const labelFontBad = lineCharts.filter((c) => c.labelFontSize !== EXPECT.chartFontSize || String(c.labelColor).toLowerCase() !== '#ffffff')
        check(scope, `hmi 值标签字号 = ${EXPECT.chartFontSize}、颜色 = 项目参数信息同色（#ffffff）`, labelFontBad.length === 0, labelFontBad.map((c) => ({ fontSize: c.labelFontSize, color: c.labelColor })))
        check(scope, `hmi HTML 图例字号 = ${EXPECT.bodyFontSize}`, m.htmlLegendFontSize === EXPECT.bodyFontSize, m.htmlLegendFontSize)
      }

      /* R71：三块块标题同字号 + 「两块图 + 项目参数表」内不存在小于 21px 的字体 */
      check(
        scope,
        `${board.id} 三块块标题（当前年间汇总情况 / 项目参数信息 / 各线体实时累计达成情况）同字号`,
        m.blockTitles.length === 3 && new Set(m.blockTitles.map((t) => t.fontSize)).size === 1,
        m.blockTitles,
      )
      check(
        scope,
        `${board.id} 三张图内所有字号 = 21（项目参数信息同档，无 12/14 等小字）`,
        m.charts.length === 3 &&
          m.charts.every((c) => c.fontSizes.length === 1 && c.fontSizes[0] === EXPECT.chartFontSize),
        m.charts.map((c) => c.fontSizes),
      )
      check(
        scope,
        `${board.id} 项目参数表列头/正文字号 = 21（与图内一致）`,
        m.panelFontSizes.length === 2 && m.panelFontSizes.every((size) => size === EXPECT.bodyFontSize) && m.table?.bodyFontSize === EXPECT.bodyFontSize,
        { panelFontSizes: m.panelFontSizes, bodyFontSize: m.table?.bodyFontSize },
      )

      /* R70：行列间隔线与表头对齐 + 滚动条隐藏（两块看板） */
      if (m.table) {
        check(
          scope,
          `${board.id} 表头与正文的**列分隔线逐列对齐**（|Δ| ≤ 1px）`,
          Boolean(m.table.columnDelta) &&
            m.table.columnDelta.length === 3 &&
            m.table.columnDelta.every((d) => Math.abs(d.dLeft) <= 1 && Math.abs(d.dRight) <= 1),
          { columnDelta: m.table.columnDelta, headerEdges: m.table.headerEdges, bodyEdges: m.table.bodyEdges },
        )
        check(
          scope,
          `${board.id} 项目参数表滚动条已隐藏（不占布局宽 + ::-webkit-scrollbar display:none）`,
          m.table.scrollbarWidthInLayout === 0 &&
            m.table.scrollbarRules.some((rule) => rule.display === 'none' || rule.width === '0px'),
          { scrollbarWidthInLayout: m.table.scrollbarWidthInLayout, scrollbarRules: m.table.scrollbarRules },
        )
      }

      /* R69：最下方明细表 —— 完整 8 行、第 9 行不得露出（通用-中控） */
      if (board.kind === 'general') {
        const d = m.detail
        const EXPECT_HEAD = 50
        const EXPECT_ROW = 40
        const EXPECT_ROWS = 8
        check(
          scope,
          `${board.id} 明细表：表头 ${EXPECT_HEAD}px / 行高 ${EXPECT_ROW}px（压过全局 30px）`,
          Boolean(d) &&
            d.headRowHeight === EXPECT_HEAD &&
            d.headCellHeight === EXPECT_HEAD &&
            d.rowHeights.length > 0 &&
            d.rowHeights.every((h) => h === EXPECT_ROW),
          d ? { head: d.headRowHeight, headCell: d.headCellHeight, rows: d.rowHeights } : null,
        )
        check(
          scope,
          `${board.id} 明细表容器高 = 表头 + 8 × 行高 = 370px`,
          Boolean(d) && d.clientHeight === EXPECT_HEAD + EXPECT_ROW * EXPECT_ROWS,
          d ? { clientHeight: d.clientHeight } : null,
        )
        check(
          scope,
          `${board.id} 明细表只完整展示 ${EXPECT_ROWS} 行、第 ${EXPECT_ROWS + 1} 行不露出半行`,
          Boolean(d) && d.fullRows === Math.min(EXPECT_ROWS, d.rowCount) && d.partialRowVisible === 0,
          d ? { fullRows: d.fullRows, rowCount: d.rowCount, partialRowVisible: d.partialRowVisible } : null,
        )
        check(
          scope,
          `${board.id} 明细表超出 8 行时可滚动 / 等于 8 行时不出假滚动条`,
          Boolean(d) && d.overflowY === 'auto' && d.canScroll === d.rowCount > EXPECT_ROWS,
          d ? { canScroll: d.canScroll, rowCount: d.rowCount, scrollHeight: d.scrollHeight } : null,
        )
      }

      // ③④ 表格：自动滚动 + 悬浮暂停（+ HMI 滚动时表头透明）
      if (scope === '2k') {
        /* ① 表头固定不动且不与正文重叠（R68 拆表后的核心不变量） */
        check(
          scope,
          `${board.id} 表头表与正文视口分离（视口裁剪，结构上不可能重叠）`,
          Boolean(m.table) &&
            m.table.shellClientHeight !== null &&
            m.table.headerTableHeight !== null &&
            m.table.viewportOverflowY === 'auto' &&
            Math.abs(m.table.headerViewportGap ?? 99) <= 1,
          { table: m.table },
        )
        if (!m.table) {
          skip(scope, `${board.id} 项目参数表自动滚动`, { reason: '未找到表格容器' })
        } else if (!m.table.scrollable) {
          skip(scope, `${board.id} 项目参数表自动滚动`, { reason: '表格不可滚（数据 ≤5 条）', table: m.table })
        } else {
          const readScrollTop = () => page.evaluate((sel) => {
            const shell = document.querySelector(sel)
            const viewport = shell.querySelector('.project-param-table-viewport, .project-table-viewport')
            return (viewport || shell).scrollTop
          }, board.shell)
          await page.mouse.move(20, 20)
          /*
           * ⚠️ 不能只比较首尾两点：滚动是**循环**的（到底停 1.6s 再跳回顶部），
           * 真实数据滚动区间小时（实测 43px ≈ 3.6s + 1.6s 一个周期），2.5s 窗口里可能正好撞上「回到顶部」
           * → 首尾差是负数（实测 `{t0:43, t1:1, delta:-42}`），那不是缺陷而是采样方式错。
           * 改成多点采样：看「位置变化幅度」与「回跳次数」。
           */
          const samples = []
          for (let i = 0; i < 9; i += 1) {
            samples.push(await readScrollTop())
            await page.waitForTimeout(300)
          }
          const span = Math.max(...samples) - Math.min(...samples)
          const backwardSteps = samples.slice(1).filter((v, i) => v < samples[i] - 0.5).length
          check(
            scope,
            `${board.id} 表格自动向下滚动（2.4s 内位置变化 ≥ ${EXPECT.autoScrollMinDeltaPx}px，最多 1 次循环回跳）`,
            span >= EXPECT.autoScrollMinDeltaPx && span <= EXPECT.autoScrollMaxDeltaPx * 3 && backwardSteps <= 1,
            { samples, span, backwardSteps },
          )
          const box = await page.locator(board.shell).boundingBox()
          await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2)
          await page.waitForTimeout(600)
          const h0 = await readScrollTop()
          await page.waitForTimeout(2500)
          const h1 = await readScrollTop()
          check(scope, `${board.id} 鼠标悬浮表格暂停滚动`, h1 - h0 === 0, { h0, h1 })
          if (board.kind === 'hmi') {
            const scrolled = await page.evaluate((sel) => {
              const shell = document.querySelector(sel)
              const viewport = shell.querySelector('.project-param-table-viewport, .project-table-viewport')
              const headerTable = shell.querySelector('.project-table--head')
              return {
                scrollTop: (viewport || shell).scrollTop,
                headerBackground: getComputedStyle(headerTable.querySelector('thead th')).backgroundColor,
              }
            }, board.shell)
            check(
              scope,
              'hmi 滚动中表头仍透明（rgba(0, 0, 0, 0)）',
              scrolled.scrollTop > 0 && scrolled.headerBackground === 'rgba(0, 0, 0, 0)',
              scrolled,
            )
          }
          await page.mouse.move(20, 20)
        }
      }
    }

    const fatalApi = apiErrors.filter((item) => item.status !== 503 && item.status !== 429 && !isIgnorableApiError(item))
    const realConsoleErrors = consoleErrors.filter(
      (text) => !/Failed to load resource/.test(text) || !/\b(503|429)\b/.test(text),
    )
    check(scope, `${scope} 无 console error`, realConsoleErrors.length === 0, realConsoleErrors.slice(0, 3))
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
console.log(`\n== R68 验收（${TAG} @ ${BASE}）：${report.checks.length} 条断言 / ${failures} 条失败 / ${skipped} 条跳过 ==`)
process.exit(failures > 0 ? 1 : 0)
