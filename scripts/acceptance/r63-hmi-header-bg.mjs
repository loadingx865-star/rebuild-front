#!/usr/bin/env node
/**
 * R63「中控看板-HMI」R63 三条改动的验收门禁。
 *
 * 覆盖需求（用户 0929 会话追加清单，看板：`packaging_production` / 中控看板-HMI）：
 *   ① 顶部标题栏高度与「中控看板（通用）」一致
 *   ② 取消整块背景填充色，换成与「中控看板（通用）」一致的背景图
 *   ③ 主体区域容器（四个 `.reference-panel`）的空白区域透明
 *
 * 口径与既有验收一致（`scripts/acceptance/r61-central-ui.mjs`）：
 *   · 看板是 **2560×1440 固定设计画布**（`production-2k`，`scaleMode: fill`），
 *     四档视口下**布局像素值必须完全一致**，所以断言值直接写设计像素；
 *   · 尺寸一律用 `offsetHeight` / `offsetWidth`（`getBoundingClientRect()` 会被 `transform: scale` 缩放）；
 *   · 默认跑 Mock 模式（`npm run dev:mock -- --port 5210`），不需要后端与口令；
 *     真实链路：`ACC_USER=admin ACC_PASS=*** node scripts/acceptance/r63-hmi-header-bg.mjs --base=http://127.0.0.1:4180`。
 *
 * 「注释与横轴同线」不靠 ECharts API 断言（`getRect()` 返回的是含类目文字的**外框**，实测比轴线低 40.6px，
 * 早期脚本在这里踩过坑），改为**直接扫画布像素**找那条 1px 的轴线亮行 —— 与人工看截图同一口径。
 *
 * 用法：
 *   node scripts/acceptance/r63-hmi-header-bg.mjs --base=http://127.0.0.1:5210 --out=artifacts/r63-acceptance
 */

import { mkdirSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { isIgnorableApiError, login, resolveChromium, resolvePlaywright } from './lib.mjs'

const arg = (name, fallback = null) => {
  const hit = process.argv.find((v) => v.startsWith(`--${name}=`))
  return hit ? hit.slice(name.length + 3) : fallback
}

const BASE = arg('base', process.env.ACC_BASE ?? 'http://127.0.0.1:5210').replace(/\/$/, '')
const OUT = resolve(process.cwd(), arg('out', 'artifacts/r63-acceptance'))
const TAG = arg('tag', 'run')
mkdirSync(OUT, { recursive: true })

const VIEWPORTS = {
  '2k': { width: 2560, height: 1440 },
  fhd: { width: 1920, height: 1080 },
  wxga: { width: 1366, height: 768 },
  hd: { width: 1280, height: 720 },
}
const SCOPES = (arg('viewports', '2k,fhd,wxga,hd') || '').split(',').filter(Boolean)

/** 期望值集中在此：后续改数值时一眼能看到全部契约。 */
const EXPECT = {
  /** ① 看板头高度：与「中控看板（通用）」`TechHeader height="112px"` 同值。 */
  headerHeight: 112,
  /** ② 与通用侧同图（`.tech-dashboard.central-control-facade` 用的是同一张）。 */
  boardBackgroundImage: 'dashboard-bg.png',
  /** ② 兜底底色：通用侧同值（`CentralControlDashboard.vue`）。 */
  boardBackgroundColor: 'rgb(1, 9, 19)',
  /**
   * 通用侧背景图的**实际**铺法（不是要复制的目标，只作参考看板的回归基线）：
   * 源码写的是 `cover/center/no-repeat`，但被全局简写 `!important` 重置成初始值。
   * HMI 有意不复制这个意外值（见上）。这条**必须和通用侧实际值一致**才说明前提没变。
   */
  centralBackgroundSize: 'auto',
  centralBackgroundPosition: '0% 0%',
  centralBackgroundRepeat: 'repeat',
  /** 看板头背景图（R61 已过审：与通用侧 `TechHeader` 同图）。 */
  headerBackgroundImage: 'header-bg.png',
  /**
   * ③ 面板底色必须是全透明。
   * ⚠️ 只对「中控看板-HMI」断言 —— 它用 `.reference-panel`；
   *    通用侧用 `.dashboard-surface`（`--facade-panel: transparent`），两边选择器不同。
   */
  panelBackgroundColor: 'rgba(0, 0, 0, 0)',
  /**
   * ② 背景图铺法。
   * ⚠️ 只对 HMI 断言：通用侧源码写的是同一套 `cover / center / no-repeat`，但被
   *    `dashboard-refresh.css` 的 `html [data-ui-version='industrial-v2'] { background: … !important }`
   *   简写重置成初始值，实测计算值为 `auto / 0% 0% / repeat`（放大 1.5 倍、取左上角裁切）。
   *   本看板不复制那个**意外值**：整图等比铺满（16:9 → 无缝无裁）在数据可读性上明显更好，
   *   且与通用侧源码意图一致。两者差异证据见 `docs/central-hmi-header-bg-20260929.md`。
   */
  hmiBackgroundSize: 'cover',
  hmiBackgroundPosition: '50% 50%',
  hmiBackgroundRepeat: 'no-repeat',
  /** 项目参数表：R58-③ 过审契约，本轮不得被头部改高挤坏。 */
  projectRowHeight: 78,
  projectShellHeight: 547,
  projectVisibleBodyRows: 5,
  /** R53-② 注释与横轴同线：本轮实测 3px（改前 1px）。容差 6px。 */
  noteAxisMaxDelta: 6,
}

const Q = (obj) => new URLSearchParams(obj).toString()
const HMI = {
  customer: '示例客户',
  base: '惠州',
  accountSet: '惠州-制造-制造三部【二期】',
  workshop: 'SMT2(贴片)',
  routeId: 'kbn03-hz-smt-demoCustomer~SMT2',
}
/** 「中控看板（通用）」：本轮的基准看板，用于对比头部高度与背景口径。 */
const GENERAL = {
  customer: '通用',
  base: '惠州',
  accountSet: '惠州-制造-制造一部【二期4楼】',
  workshop: 'FA6(组装)',
  routeId: 'kbn03-hz-md1-longcheer',
}

/**
 * 第二个「中控看板-HMI」组织维度（三部·2 号楼三楼组装，示例客户参数组）—— 覆盖「换账套/换车间」这一维：
 * 背景图、头部高度、面板透明都与主用例无关，换个车间也必须逐条成立。
 * ⚠️ Mock 里这条 routeId 没有快照数据（真实后端才有），所以只跑**框架级**断言（`detailed: false`），
 *    项目参数表/轴线那几条只在有数据的主用例上断言。
 */
const HMI_ALT = {
  customer: '示例客户',
  base: '惠州',
  accountSet: '惠州制造三部库',
  department: '惠州-制造-制造一部【二期2&3楼】',
  workshop: '2号楼三楼生产达成看板（组装）',
  routeId: 'kbn03-hz-md3-demoCustomer~b4e3c197-ba4c-4d5f-9260-2a91c32a0f1d',
}

const BOARDS = [
  {
    id: 'hmi',
    label: '中控看板-HMI',
    path: '/packaging-production',
    query: HMI,
    root: '[data-dashboard-visual="packaging-production-fixed"]',
    isHmi: true,
    detailed: true,
  },
  {
    id: 'hmiAssembly',
    label: '中控看板-HMI（组装车间）',
    path: '/packaging-production',
    query: HMI_ALT,
    root: '[data-dashboard-visual="packaging-production-fixed"]',
    isHmi: true,
    detailed: false,
  },
  {
    id: 'centralGeneral',
    label: '中控看板（通用）',
    path: '/central-control',
    query: GENERAL,
    root: '[data-dashboard="central-control"]',
    isHmi: false,
  },
]

const PROBE = async () => {
  const css = (el, prop) => (el ? getComputedStyle(el)[prop] : null)
  const num = (value) => {
    const parsed = Number.parseFloat(value)
    return Number.isFinite(parsed) ? parsed : null
  }
  const root = document.querySelector('.tech-dashboard')
  const rootRect = root.getBoundingClientRect()
  const scaleX = root.offsetWidth > 0 ? rootRect.width / root.offsetWidth : 1
  const scaleY = root.offsetHeight > 0 ? rootRect.height / root.offsetHeight : 1
  const layoutTop = (el) => (el ? (el.getBoundingClientRect().top - rootRect.top) / scaleY : null)

  const header = document.querySelector('.tech-header-wrapper') || document.querySelector('.reference-header')
  const panels = [...document.querySelectorAll('.reference-panel')]
  const table = document.querySelector('.project-table')
  const shell = document.querySelector('.project-table-shell, .project-param-table-shell')
  const note = document.querySelector('.project-note')
  const lowerChartCanvas = document.querySelector('.line-panel--bottom canvas')

  /*
   * 轴线 y：直接扫画布像素。柱图的下横轴是一条贯穿绘图区的亮线（其余行只有零星文字/网格），
   * 取「亮度 > 110 的像素数最多」的那一行。设备像素与 CSS 像素的比值由 canvas.width / clientWidth 给出。
   */
  const axisScan = async () => {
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
    if (bestRow < 0) return null
    const deviceRatio = width / lowerChartCanvas.clientWidth
    return {
      row: bestRow,
      brightCount: bestCount,
      layoutY: layoutTop(lowerChartCanvas) + bestRow / deviceRatio,
      sampled: Math.floor(width / 2),
    }
  }

  const boxCenter = (el) => {
    if (!el) return null
    const rect = el.getBoundingClientRect()
    return (rect.top + rect.bottom) / 2
  }

  const noteRect = note ? note.getBoundingClientRect() : null
  const axis = await axisScan()
  /*
   * ⚠️ 两个量必须用**同一套坐标**（设计像素）：
   *   · `layoutTop()` 已经把 `getBoundingClientRect()` 的缩放除掉；
   *   · 画布行号 `bestRow` 本身就是设计像素 —— ECharts 的画布缓冲按**布局**尺寸建
   *     （实测四档都是 `canvas.width === clientWidth === offsetWidth === 1690`，dpr = 1，
   *      `transform: scale` 不参与 `offsetWidth/clientWidth`），所以不需要再按 ratio 换算。
   *   早期版本漏除了注释中心的缩放 → 2k 档（scale=1）全绿、其他三档假红。
   */
  const noteCenterLayout = noteRect
    ? ((noteRect.top + noteRect.bottom) / 2 - rootRect.top) / scaleY
    : null
  const axisLayout = axis ? axis.layoutY : null

  return {
    scale: { x: scaleX, y: scaleY },
    header: {
      height: header ? header.offsetHeight : null,
      layoutTop: layoutTop(header),
      backgroundImage: css(header, 'backgroundImage'),
    },
    board: {
      backgroundColor: css(root, 'backgroundColor'),
      backgroundImage: css(root, 'backgroundImage'),
      backgroundSize: css(root, 'backgroundSize'),
      backgroundPosition: css(root, 'backgroundPosition'),
      backgroundRepeat: css(root, 'backgroundRepeat'),
    },
    panels: panels.map((panel) => ({
      className: panel.className,
      backgroundColor: css(panel, 'backgroundColor'),
      top: layoutTop(panel),
      bottom: (panel.getBoundingClientRect().bottom - rootRect.top) / scaleY,
      height: panel.offsetHeight,
    })),
    projectTable: table
      ? {
          headRowHeights: [...table.querySelectorAll('thead tr')].map((row) => row.offsetHeight),
          bodyRowHeights: [...table.querySelectorAll('tbody tr')].map((row) => row.offsetHeight),
          bodyRowCount: table.querySelectorAll('tbody tr').length,
          shellHeight: shell ? shell.clientHeight : null,
          shellScrollHeight: shell ? shell.scrollHeight : null,
          headBackground: css(table.querySelector('thead th'), 'backgroundColor'),
          sticky: css(table.querySelector('thead th'), 'position'),
        }
      : null,
    note: note
      ? { top: layoutTop(note), height: note.offsetHeight, centerLayout: noteCenterLayout }
      : null,
    axis: axis ? { ...axis, layoutY: axisLayout } : null,
    noteAxisDelta: noteCenterLayout !== null && axisLayout !== null ? axisLayout - noteCenterLayout : null,
    chartCanvasCount: document.querySelectorAll('.base-chart canvas').length,
    measureHelpers: { boxCenter: typeof boxCenter, num: typeof num },
  }
}

const report = { tag: TAG, base: BASE, expect: EXPECT, startedAt: new Date().toISOString(), checks: [], scopes: {} }
let failures = 0

function check(scope, name, ok, detail) {
  report.checks.push({ scope, name, ok: Boolean(ok), detail })
  if (!ok) failures += 1
  console.log(`${ok ? 'PASS' : 'FAIL'} ${scope} :: ${name}${ok ? '' : `  → ${JSON.stringify(detail)}`}`)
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
      await page.goto(target, { waitUntil: 'domcontentloaded' })
      try {
        await page.waitForSelector(board.root, { timeout: 25000 })
        await page.waitForTimeout(4000)
      } catch {
        check(scope, `${board.id} 渲染出主体`, false, { target })
        continue
      }
      const m = await page.evaluate(PROBE)
      delete m.measureHelpers
      report.scopes[scope][board.id] = m
      await page.screenshot({ path: `${OUT}/${TAG}-${scope}-${board.id}.png` })

      check(scope, `${board.id} 看板头高 = ${EXPECT.headerHeight}`, m.header.height === EXPECT.headerHeight, m.header)
      check(
        scope,
        `${board.id} 看板头有顶部背景图（${EXPECT.headerBackgroundImage}）`,
        typeof m.header.backgroundImage === 'string' && m.header.backgroundImage.includes(EXPECT.headerBackgroundImage),
        m.header.backgroundImage,
      )
      check(
        scope,
        `${board.id} 看板底色 = ${EXPECT.boardBackgroundColor}`,
        m.board.backgroundColor === EXPECT.boardBackgroundColor,
        m.board.backgroundColor,
      )
      check(
        scope,
        `${board.id} 看板背景图 = ${EXPECT.boardBackgroundImage}`,
        typeof m.board.backgroundImage === 'string' && m.board.backgroundImage.includes(EXPECT.boardBackgroundImage),
        m.board.backgroundImage,
      )
      if (!board.isHmi) {
        check(
          scope,
          `${board.id} 背景图铺法仍为参考基线（${EXPECT.centralBackgroundSize} / ${EXPECT.centralBackgroundPosition} / ${EXPECT.centralBackgroundRepeat}）`,
          m.board.backgroundSize === EXPECT.centralBackgroundSize &&
            m.board.backgroundPosition === EXPECT.centralBackgroundPosition &&
            m.board.backgroundRepeat === EXPECT.centralBackgroundRepeat,
          { size: m.board.backgroundSize, position: m.board.backgroundPosition, repeat: m.board.backgroundRepeat },
        )
      }
      if (board.isHmi) {
        check(
          scope,
          `${board.id} 背景图铺法 = ${EXPECT.hmiBackgroundSize} / center / ${EXPECT.hmiBackgroundRepeat}`,
          m.board.backgroundSize === EXPECT.hmiBackgroundSize &&
            m.board.backgroundPosition === EXPECT.hmiBackgroundPosition &&
            m.board.backgroundRepeat === EXPECT.hmiBackgroundRepeat,
          { size: m.board.backgroundSize, position: m.board.backgroundPosition, repeat: m.board.backgroundRepeat },
        )
        check(
          scope,
          `${board.id} 主体面板空白区域透明（${m.panels.length} 个容器）`,
          m.panels.length === 4 && m.panels.every((panel) => panel.backgroundColor === EXPECT.panelBackgroundColor),
          m.panels.map((panel) => ({ className: panel.className, backgroundColor: panel.backgroundColor })),
        )
      }

      if (board.isHmi && board.detailed) {
        const t = m.projectTable
        check(
          scope,
          `${board.id} 项目参数表行高仍为 ${EXPECT.projectRowHeight}px 且表头/正文一致`,
          Boolean(t) &&
            t.headRowHeights.length === 2 &&
            t.headRowHeights.every((value) => value === EXPECT.projectRowHeight) &&
            t.bodyRowHeights.slice(0, EXPECT.projectVisibleBodyRows).every((value) => value === EXPECT.projectRowHeight),
          t,
        )
        check(
          scope,
          `${board.id} 项目参数表容器高仍为 ${EXPECT.projectShellHeight}px（可见 ${EXPECT.projectVisibleBodyRows} 行）`,
          Boolean(t) && Math.abs(t.shellHeight - EXPECT.projectShellHeight) <= 1,
          t ? { shellHeight: t.shellHeight, bodyRowCount: t.bodyRowCount } : null,
        )
        check(
          scope,
          `${board.id} 表头仍粘住（position: sticky）`,
          Boolean(t) && t.sticky === 'sticky',
          t ? t.sticky : null,
        )
        check(
          scope,
          `${board.id} 注释与右下柱图横轴同线（|Δ| ≤ ${EXPECT.noteAxisMaxDelta}px，实测轴 y=${m.axis ? m.axis.layoutY.toFixed(1) : '—'}）`,
          m.noteAxisDelta !== null && Math.abs(m.noteAxisDelta) <= EXPECT.noteAxisMaxDelta,
          { noteAxisDelta: m.noteAxisDelta, note: m.note, axis: m.axis },
        )
        check(scope, `${board.id} 三张图都渲染出画布`, m.chartCanvasCount === 3, m.chartCanvasCount)
      }
    }

    /*
     * 快照状态浮层：`DashboardSnapshotStatusBanner` 自带 `top: 70px`（为旧头部 71.19px 校准）。
     * 头部改 112px 后必须跟着下移，否则它的半透明底色会盖住看板头下沿 42px。
     * 直连不带筛选参数即进「加载失败」态（Mock 不认这套 routeId），正好用它量浮层位置。
     */
    await page.goto(`${BASE}/packaging-production`, { waitUntil: 'domcontentloaded' })
    try {
      await page.waitForSelector('.snapshot-loading-overlay', { timeout: 20000 })
      await page.waitForTimeout(1200)
      const overlay = await page.evaluate(() => {
        const el = document.querySelector('.snapshot-loading-overlay')
        const header = document.querySelector('.reference-header')
        return {
          top: el ? getComputedStyle(el).top : null,
          offsetTop: el ? el.offsetTop : null,
          headerHeight: header ? header.offsetHeight : null,
          tone: el ? el.className : null,
        }
      })
      report.scopes[scope].overlay = overlay
      check(
        scope,
        `快照浮层从看板头下沿开始（top = 头部高 = ${EXPECT.headerHeight}）`,
        overlay.top === `${EXPECT.headerHeight}px` && overlay.offsetTop === overlay.headerHeight,
        overlay,
      )
      await page.screenshot({ path: `${OUT}/${TAG}-${scope}-hmi-overlay.png` })
    } catch (error) {
      check(scope, '快照浮层可复现（Mock 加载失败态）', false, String(error.message).slice(0, 200))
    }

    /*
     * `hmiAssembly`（三部·2 号楼三楼组装）这条 routeId 在 **Mock** 里没有快照 → 404 + 一条 console error。
     * 它是 **Mock 数据缺口**不是前端缺陷：① 同一看板换回主用例 routeId 时 0 报错（见下）；
     * ② `scripts/acceptance/hmi-central-3items.mjs` 已用**真实后端**在这条 routeId 上跑通并出数。
     * 所以这里把它单列成 `mockGapConsole`（存档、不判失败），其余 console/page error 仍必须为 0。
     */
    const mockGapConsole = consoleErrors.filter((text) => text.includes(HMI_ALT.routeId))
    const fatalConsole = consoleErrors.filter((text) => !text.includes(HMI_ALT.routeId))

    const fatalApi = apiErrors.filter(
      (item) =>
        item.status !== 503 &&
        item.status !== 429 &&
        !isIgnorableApiError(item) &&
        !item.url.includes(encodeURIComponent(HMI_ALT.routeId)),
    )
    report.scopes[scope].mockGapConsole = mockGapConsole
    check(scope, `${scope} 无 console error / page error`, fatalConsole.length === 0 && pageErrors.length === 0, {
      consoleErrors: fatalConsole.slice(0, 3),
      pageErrors: pageErrors.slice(0, 3),
      mockGapConsole: mockGapConsole.slice(0, 1),
    })
    check(scope, `${scope} 无致命 API 错误`, fatalApi.length === 0, fatalApi.slice(0, 3))
    await context.close()
  }
} catch (error) {
  console.error('验收中断：', error)
  failures += 1
}

/*
 * 跨档一致性：四档只是同一个 2560×1440 画布的等比缩放（`scaleMode: fill`），
 * **布局像素必须逐档相同**。抽四个最容易随视口漂移的量对拍。
 */
{
  const fields = [
    ['看板头高', (m) => m.header.height],
    ['项目表表头行高', (m) => (m.projectTable ? m.projectTable.headRowHeights.join(',') : null)],
    ['项目表容器高', (m) => (m.projectTable ? m.projectTable.shellHeight : null)],
    ['注释-轴线差值', (m) => (m.noteAxisDelta === null ? null : Math.round(m.noteAxisDelta * 100) / 100)],
  ]
  for (const [label, pick] of fields) {
    const values = SCOPES.map((scope) => {
      const hmi = report.scopes[scope] && report.scopes[scope].hmi
      return hmi ? pick(hmi) : null
    })
    const unique = [...new Set(values.map(String))]
    check('crossViewport', `四档视口「${label}」一致`, unique.length === 1 && values.every((v) => v !== null), {
      values,
    })
  }
}

/*
 * R63 第 1 条的**原始命题**：HMI 看板头高度 == 中控看板（通用）看板头高度。
 * 逐档直接对拍两个看板的实测值（不是分别断言常量），这样两个看板谁先改都能被拦住。
 * 同时把通用侧背景图的**实际铺法**存档 —— 它源码写的是 `cover/center/no-repeat`，
 * 但被全局 `background: … !important` 简写重置成初始值；HMI 有意不复制那个意外值。
 */
report.reference = {}
for (const scope of SCOPES) {
  const hmi = report.scopes[scope] && report.scopes[scope].hmi
  const central = report.scopes[scope] && report.scopes[scope].centralGeneral
  if (!hmi || !central) continue
  report.reference[scope] = {
    hmiHeaderHeight: hmi.header.height,
    centralHeaderHeight: central.header.height,
    centralBackgroundFraming: {
      size: central.board.backgroundSize,
      position: central.board.backgroundPosition,
      repeat: central.board.backgroundRepeat,
    },
    expectedCentralBackgroundFraming: {
      size: EXPECT.centralBackgroundSize,
      position: EXPECT.centralBackgroundPosition,
      repeat: EXPECT.centralBackgroundRepeat,
    },
  }
  check(
    scope,
    `两个看板看板头等高（HMI ${hmi.header.height}px == 通用 ${central.header.height}px）`,
    hmi.header.height === central.header.height,
    { hmi: hmi.header.height, central: central.header.height },
  )
}

report.finishedAt = new Date().toISOString()
report.failures = failures
writeFileSync(`${OUT}/${TAG}-report.json`, JSON.stringify(report, null, 2))
console.log(`\n=== R63 验收：${failures === 0 ? 'ALL PASS' : `${failures} FAILED`}（详情 ${OUT}/${TAG}-report.json）===`)
await browser.close()
process.exit(failures === 0 ? 0 : 1)
