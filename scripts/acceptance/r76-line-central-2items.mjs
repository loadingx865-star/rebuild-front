#!/usr/bin/env node
/**
 * R76（2026-09-30 用户两项）验收门禁。
 *
 * 覆盖需求：
 *   ① 线体看板-HMI：右侧「不良现象」名超长被截断后，鼠标悬浮要能看到**完整名称**，
 *      且浮层样式与本页其它 tooltip（两张 ECharts 图的 tooltip：底色 #29324e / 边框 #77819a / 白字）统一。
 *   ② 中控看板-HMI：右侧上/下两张线体图的 **Y 轴 x 对齐**；左侧下方「项目参数信息」表的**边框
 *      与图内 Y 轴、X 轴同一样式**（1px 实线 #ffffff）。
 *
 * ⚠️ 「两图 Y 轴对齐」的实现是**渲染后实测标签块宽再补 `grid.left`**（不是估标签文字宽）——
 *    估宽在真实数据上踩过两次：小数刻度（22.32px）与 `0` 比 `1` 宽（4.18px）。所以本脚本除了断言
 *    「两图 gridRect.x 差 ≤ 0.5px」，还各带一条**反证**：把两图都按旧基值 56 重算，必须真的错开。
 *
 * 与既有门禁的分工：`r67-central-ui.mjs` 守的是 R67 那轮的「x/y 轴线宽统一 / 注释与横轴同线 / 字号」，
 * 本轮把轴线宽从 1.2 改到 1（CSS 边框只能整数像素，见表侧断言），那边的 EXPECT 已同步。
 *
 * 用法：
 *   # Mock dev（默认，无需口令）：先 npm run dev:mock -- --port 5321
 *   node scripts/acceptance/r76-line-central-2items.mjs --base=http://127.0.0.1:5321 --out=artifacts/r76
 *   # 压缩产物（客户真实形态）：先 VITE_DATA_SOURCE=mock npx vite build --outDir dist-mock
 *   node scripts/acceptance/r76-line-central-2items.mjs --server=dist --out=artifacts/r76-dist
 *   # 真实链路（最强）：ACC_USER=admin ACC_PASS=*** node ... --base=http://127.0.0.1:4180
 *
 * ⚠️ 「两图 Y 轴对齐」真正的主场是**真实数据**：mock 两图的纵轴最大值都是 5 位（`20,000` / `50,000`，
 *    标签同宽）→ 不触发补偿，单跑 mock 会「碰巧也齐」。所以脚本在 dev 下额外注入一组量级差数据
 *    （1,000 vs 50,000）并做旧逻辑反证；压缩产物（`--server=dist`）不暴露 `setupState`，那一条记 SKIP。
 */

import { existsSync, mkdirSync, writeFileSync } from 'node:fs'
import { spawn } from 'node:child_process'
import { resolve } from 'node:path'
import { isIgnorableApiError, login, resolveChromium, resolvePlaywright, VIEWPORTS } from './lib.mjs'

const arg = (name, fallback = null) => {
  const hit = process.argv.find((v) => v.startsWith(`--${name}=`))
  return hit ? hit.slice(name.length + 3) : fallback
}
/**
 * 两种跑法（与 `r75-kbn09-periodic-table.mjs` 同口径）：
 *   · `--base=http://...`   ：跑已在跑的服务（dev server 或 `node server.cjs`），默认。
 *   · `--server=dist`       ：本脚本自己起 `node server.cjs` 服 **dist-mock**（压缩产物 = 客户真实形态）。
 *     ⚠️ 需要先 `VITE_DATA_SOURCE=mock npx vite build --outDir dist-mock`。
 */
const SERVER_MODE = arg('server', '')
const PORT = Number(arg('port', '5331'))
const BASE = SERVER_MODE
  ? `http://127.0.0.1:${PORT}`
  : (arg('base', process.env.ACC_BASE ?? 'http://127.0.0.1:5321')).replace(/\/$/, '')
const OUT = resolve(process.cwd(), arg('out', 'artifacts/r76-acceptance'))
const TAG = arg('tag', 'run')
const SCOPES = (arg('viewports', '2k,fhd,wxga,hd') || '').split(',').map((v) => v.trim()).filter(Boolean)
mkdirSync(OUT, { recursive: true })

const EXPECT = {
  /** ① 浮层必须与本页图内 tooltip 同族（取值从页面里读真值，下面只锁「同色」这条关系）。 */
  tooltipStyleTolerance: '浮层 backgroundColor/borderColor/textColor 必须与 chart.getOption().tooltip 完全同值',
  /** ② 表的边框 = 图内 Y 轴 = 图内 X 轴 = 1px 实线 #ffffff（CSS 边框只能整数像素）。 */
  axisLineWidth: 1,
  axisLineColor: 'rgb(255, 255, 255)',
  /** ② 两图 Y 轴 x 最大允许差（px，布局像素）。 */
  axisXDeltaTolerance: 0.5,
  /** ② R58-③/R60 项目参数表几何（本轮不得回退）。 */
  projectRowHeight: 78,
  projectShellHeight: 548,
  projectVisibleRows: 5,
}

const Q = (obj) => new URLSearchParams(obj).toString()

/** dist-mock 是压缩产物 + 浏览器内 mock adapter：登录态直接注入（mock 不校验 token）。 */
const MOCK_AUTH_SNAPSHOT = JSON.stringify({
  token: 'r76-mock-token',
  tokenExpiresAt: new Date(Date.now() + 86_400_000).toISOString(),
  scopeSelected: true,
  activeScope: {},
  userProfile: {
    account: 'r76-mock',
    displayName: 'R76 Mock',
    allowedScopes: { factories: [], workshops: [], lines: [], shifts: [] },
  },
})

/** 示例客户定制（中控看板-HMI）筛选；真实后端路由 id 带 segcode，可用 `--query=` 覆盖。 */
const queryFromArg = (name, fallback) => {
  const raw = arg(name, '')
  if (!raw) return fallback
  const parsed = {}
  new URLSearchParams(raw).forEach((value, key) => {
    parsed[key] = value
  })
  return parsed
}
const CENTRAL_QUERY = queryFromArg('query', {
  customer: '示例客户',
  base: '惠州',
  accountSet: '惠州-制造-制造三部【二期】',
  workshop: 'SMT2(贴片)',
  routeId: 'kbn03-hz-smt-demoCustomer~SMT2',
})
const LINE_QUERY = queryFromArg('line-query', {
  customer: '示例客户',
  processSection: 'SMT',
  line: '24S04',
  date: '2026-09-26',
})
/** 通用线体看板（`/smt-production`）同一组制程段/线体 —— 客户不写示例客户，走通用母版。 */
const LINE_GENERAL_QUERY = queryFromArg('line-general-query', {
  processSection: 'SMT',
  line: '24S04',
  date: '2026-09-26',
})

/**
 * 两块线体看板的右侧 TOP3（「不良现象」）—— 浮层是同一套实现，所以走同一个循环。
 *   · `truncation`：HMI 是「单行 + 省略号」，通用是「两行 `-webkit-line-clamp`」（两条路都得保住）。
 *   · `matchChartTooltip`：只有 HMI 侧能拿本页图内 tooltip 当期望；通用侧两张图的 tooltip 自己就不统一，
 *     改与 HMI 侧已过审的那一套比（用户 2026-09-30 裁定「同款浮层」）。
 */
const LINE_BOARDS = [
  {
    id: 'lineBodyHmi',
    path: '/line-body',
    query: LINE_QUERY,
    spanSelector: '.hmi-top3-row span',
    truncation: 'ellipsis',
    matchChartTooltip: true,
  },
  {
    id: 'lineBodyGeneral',
    path: '/smt-production',
    query: LINE_GENERAL_QUERY,
    spanSelector: '.top-row span',
    truncation: 'lineClamp',
    matchChartTooltip: false,
  },
]

/**
 * 页面内取 ECharts 实例（与 `r67-central-ui.mjs` 同一套走法：Vue 应用实例 → 组件树 → `exposed.getInstance()`）。
 * 用字符串注入而不是函数传参：Playwright 只能序列化函数源码，闭包会丢。
 */
const CHART_WALK = `
  const collectCharts = () => {
    const app = document.querySelector('#app').__vue_app__
    if (!app) return []
    const out = []
    const seen = new Set()
    const visit = (instance) => {
      if (!instance || seen.has(instance)) return
      seen.add(instance)
      if (instance.exposed && typeof instance.exposed.getInstance === 'function') {
        try {
          const chart = instance.exposed.getInstance()
          if (chart) out.push(chart)
        } catch (error) {
          void error
        }
        return
      }
      const walk = (vnode) => {
        if (!vnode) return
        if (Array.isArray(vnode)) return vnode.forEach(walk)
        if (vnode.component) visit(vnode.component)
        if (vnode.suspense) { walk(vnode.suspense.activeBranch); walk(vnode.suspense.ssContent) }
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
  };
`

/** 中控看板-HMI 的探针：三张图的轴线/网格、项目参数表边框与几何。 */
const CENTRAL_PROBE = `(() => {
  ${CHART_WALK}
  const g = (v) => (Array.isArray(v) ? v[0] : v)
  const charts = collectCharts().map((chart) => {
    const option = chart.getOption()
    const rect = chart.getModel().getComponent('grid').coordinateSystem.getRect()
    const xAxis = g(option.xAxis)
    const yAxis = g(option.yAxis)
    /*
     * 从图上真实刻度里量出「最宽的那个刻度文字」——
     * 补偿公式的前提是「最宽刻度 ∈ {最大刻度, 0}」，这条断言拿真实数据守住它。
     */
    const tickLabels = (() => {
      try {
        const axis = chart.getModel().getComponent('yAxis').axis
        return axis.scale.getTicks().map((tick) => String(axis.scale.getLabel(tick)))
      } catch (error) {
        return [String(error)]
      }
    })()
    const yAxisLabel = yAxis.axisLabel || {}
    const ctx = document.createElement('canvas').getContext('2d')
    ctx.font = String(yAxisLabel.fontSize || 21) + 'px ' + String(yAxisLabel.fontFamily || 'sans-serif')
    const widestTickLabel = tickLabels.reduce(
      (best, label) => (ctx.measureText(label).width > ctx.measureText(best).width ? label : best),
      tickLabels[0],
    )
    return {
      gridX: Math.round(rect.x * 100) / 100,
      yMax: yAxis.max,
      minInterval: yAxis.minInterval,
      tickLabels,
      widestTickLabel,
      maxTickLabel: tickLabels[tickLabels.length - 1],
      xLine: { width: xAxis.axisLine.lineStyle.width, color: xAxis.axisLine.lineStyle.color },
      yLine: { width: yAxis.axisLine.lineStyle.width, color: yAxis.axisLine.lineStyle.color },
      tooltip: (() => {
        const t = Array.isArray(option.tooltip) ? option.tooltip[0] : option.tooltip
        return t ? { bg: t.backgroundColor, border: t.borderColor } : null
      })(),
    }
  })

  const th = document.querySelector('.project-table--head thead tr:nth-child(2) th')
  /* 正文首行的上边框是有意去掉的（与表头表合并成一条线），所以取第二行的 td。 */
  const td = document.querySelector('.project-table--body tbody tr:nth-child(2) td')
  const shell = document.querySelector('.project-table-shell')
  const viewport = document.querySelector('.project-table-viewport')
  const rows = [...document.querySelectorAll('.project-table--body tbody tr')]
  const cs = (el) => (el ? getComputedStyle(el) : null)
  const rgb = (value) => {
    const probe = document.createElement('span')
    probe.style.color = value
    document.body.appendChild(probe)
    const computed = getComputedStyle(probe).color
    probe.remove()
    return computed
  }
  let table = null
  if (th && shell) {
    const shellRect = shell.getBoundingClientRect()
    const visible = rows[EXPECT_VISIBLE_ROWS - 1]
    table = {
      borderWidth: cs(th).borderTopWidth,
      borderStyle: cs(th).borderTopStyle,
      borderColor: cs(th).borderTopColor,
      borderColorRgb: rgb(cs(th).borderTopColor),
      tdBorderWidth: td ? cs(td).borderTopWidth : null,
      tdBorderColor: td ? rgb(cs(td).borderTopColor) : null,
      shellHeight: shell.clientHeight,
      viewportHeight: viewport ? viewport.clientHeight : null,
      rowHeights: rows.map((tr) => tr.offsetHeight),
      visibleRowFullyInside: visible
        ? visible.getBoundingClientRect().bottom <= shellRect.bottom + 0.5
        : null,
    }
  }

  const root = document.querySelector('.fixed-hmi-board')
  return {
    hasMainContent: Boolean(document.querySelector('.reference-main')),
    charts,
    table,
    scale: root && root.offsetWidth ? root.getBoundingClientRect().width / root.offsetWidth : 1,
  }
})()`.replace('EXPECT_VISIBLE_ROWS', String(EXPECT.projectVisibleRows))

/** 线体看板（HMI / 通用）的探针：不良现象名称格 + 浮层（浮层样式要与图内 tooltip 比）。 */
const lineProbe = (spanSelector) => `(() => {
  ${CHART_WALK}
  const span = document.querySelector(${JSON.stringify(spanSelector)})
  const cs = span ? getComputedStyle(span) : null
  /* 浮层要与图内 tooltip 比色：ECharts 的 option 里是写法（#29324e），computed style 是 rgb()，
     统一用浏览器的颜色解析把两边都归一成 rgb()。 */
  const rgb = (value) => {
    if (!value) return null
    const probe = document.createElement('span')
    probe.style.color = value
    document.body.appendChild(probe)
    const computed = getComputedStyle(probe).color
    probe.remove()
    return computed
  }
  const chartTooltips = collectCharts()
    .map((chart) => {
      const option = chart.getOption()
      const t = Array.isArray(option.tooltip) ? option.tooltip[0] : option.tooltip
      return t
        ? {
            bg: rgb(t.backgroundColor),
            border: rgb(t.borderColor),
            color: rgb(t.textStyle && t.textStyle.color),
          }
        : null
    })
    .filter(Boolean)
  const tip = document.querySelector('.defect-name-tooltip')
  return {
    hasRows: Boolean(span),
    span: span
      ? {
          text: span.textContent,
          overflow: cs.overflow,
          textOverflow: cs.textOverflow,
          whiteSpace: cs.whiteSpace,
          lineClamp: cs.webkitLineClamp,
          title: span.getAttribute('title'),
          layoutWidth: span.offsetWidth,
          scale: span.offsetWidth ? span.getBoundingClientRect().width / span.offsetWidth : 1,
          rect: (() => {
            const r = span.getBoundingClientRect()
            return { x: r.x, y: r.y, width: r.width, height: r.height }
          })(),
        }
      : null,
    chartTooltips,
    tooltip: tip
      ? (() => {
          const tcs = getComputedStyle(tip)
          const r = tip.getBoundingClientRect()
          return {
            text: tip.textContent.trim(),
            role: tip.getAttribute('role'),
            position: tcs.position,
            bg: tcs.backgroundColor,
            bgRgb: rgb(tcs.backgroundColor),
            borderWidth: tcs.borderTopWidth,
            borderColor: tcs.borderTopColor,
            color: tcs.color,
            fontSize: tcs.fontSize,
            scale: tip.offsetWidth ? r.width / tip.offsetWidth : null,
            rect: { x: r.x, y: r.y, width: r.width, height: r.height },
            insideViewport:
              r.left >= -0.5 && r.top >= -0.5 && r.right <= window.innerWidth + 0.5 && r.bottom <= window.innerHeight + 0.5,
            parentIsBody: tip.parentElement === document.body || tip.parentElement === document.fullscreenElement,
          }
        })()
      : null,
    viewport: { width: window.innerWidth, height: window.innerHeight },
  }
})()`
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

/* `--server=dist`：自己起压缩产物服务器（先做前置检查，缺产物直接报错而不是跑出一堆假红）。 */
if (SERVER_MODE === 'dist' && !existsSync(resolve(process.cwd(), 'dist-mock/index.html'))) {
  throw new Error('缺少 dist-mock/index.html —— 先跑 `VITE_DATA_SOURCE=mock npx vite build --outDir dist-mock`')
}
const server = SERVER_MODE === 'dist'
  ? spawn('node', ['server.cjs'], {
      cwd: process.cwd(),
      env: { ...process.env, PORT: String(PORT), DIST_DIR: 'dist-mock', BACKEND_URL: 'http://127.0.0.1:9' },
      stdio: 'ignore',
    })
  : null
if (server) console.log(`[r76] server: dist-mock @ ${BASE}`)

const browser = await chromium.launch({ executablePath: resolveChromium() })

try {
  if (server) {
    const deadline = Date.now() + 60_000
    let ready = false
    while (Date.now() < deadline) {
      if (server.exitCode !== null) throw new Error(`server.cjs 提前退出（code ${server.exitCode}）`)
      try {
        const response = await fetch(`${BASE}/`)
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
  }
  for (const scope of SCOPES) {
    const viewport = VIEWPORTS[scope]
    if (!viewport) throw new Error(`未知视口档：${scope}`)
    const context = await browser.newContext({ viewport, deviceScaleFactor: 1 })
    if (SERVER_MODE === 'dist') {
      await context.addInitScript(
        ([key, value]) => {
          try {
            window.localStorage.setItem(key, value)
          } catch {
            /* ignore */
          }
        },
        ['mioc-auth-snapshot', MOCK_AUTH_SNAPSHOT],
      )
    }
    const page = await context.newPage()
    const consoleErrors = []
    const pageErrors = []
    const apiErrors = []
    page.on('console', (m) => {
      if (m.type() === 'error') consoleErrors.push(m.text().slice(0, 300))
    })
    page.on('pageerror', (e) => pageErrors.push(String(e.message ?? e).slice(0, 300)))
    page.on('response', (r) => {
      if (!r.url().includes('/api/')) return
      if (r.status() >= 400) apiErrors.push({ status: r.status(), url: r.url().slice(0, 160) })
    })

    const user = process.env.ACC_USER
    const pass = process.env.ACC_PASS
    if (SERVER_MODE === 'dist') {
      /* 压缩产物 + mock adapter：登录态已注入，直接进登录页占位跳转。 */
      await page.goto(`${BASE}/login`, { waitUntil: 'domcontentloaded' })
      await page.waitForTimeout(1200)
    } else if (user && pass) {
      await login(page, BASE, user, pass)
    } else {
      await page.goto(`${BASE}/login`, { waitUntil: 'domcontentloaded' })
      await page.fill('input[type="text"]', 'admin')
      await page.fill('input[type="password"]', 'mock-password')
      await page.click('button')
      await page.waitForTimeout(2500)
    }

    report.scopes[scope] = {}

    /* ───────────────── ① 线体看板（HMI / 通用）：不良现象浮层 ───────────────── */
    const lineTooltipStyles = []
    for (const board of LINE_BOARDS) {
      const probe = lineProbe(board.spanSelector)
      await page.goto(`${BASE}${board.path}?${Q(board.query)}`, { waitUntil: 'domcontentloaded' })
      let ready = true
      try {
        await page.waitForSelector(board.spanSelector, { timeout: 25000 })
        await page.waitForTimeout(2500)
      } catch {
        ready = false
        check(scope, `${board.id} 渲染出右侧 TOP3（不良现象）`, false, { url: page.url() })
      }
      if (!ready) continue
      const before = await page.evaluate(probe)
      report.scopes[scope][board.id] = { before }

      check(
        scope,
        `${board.id} 名称格保持原有的截断方式（HMI 单行省略号 / 通用两行 clamp，未退回换行撑高）`,
        board.truncation === 'ellipsis'
          ? before.span.overflow === 'hidden' && before.span.textOverflow === 'ellipsis' && before.span.whiteSpace === 'nowrap'
          : before.span.overflow === 'hidden' && before.span.lineClamp === '2',
        before.span,
      )
      check(scope, `${board.id} 名称格没有原生 title（浮层由看板自己出，避免两套浮层）`, before.span.title === null, before.span.title)
      check(scope, `${board.id} 静止态没有浮层节点`, before.tooltip === null)

      const center = {
        x: before.span.rect.x + before.span.rect.width / 2,
        y: before.span.rect.y + before.span.rect.height / 2,
      }
      await page.mouse.move(center.x, center.y)
      await page.waitForTimeout(400)
      /* 先把「浮层可见」这一瞬截图存证（后面移到空白处就没浮层了）。 */
      await page.screenshot({ path: `${OUT}/${TAG}-${scope}-${board.id}-hover.png` })
      const hovered = await page.evaluate(probe)
      report.scopes[scope][board.id].hovered = hovered
      const tip = hovered.tooltip

      check(scope, `${board.id} 悬浮出现浮层（role=tooltip）`, Boolean(tip) && tip.role === 'tooltip', tip)
      if (!tip) {
        check(scope, `${board.id} 浮层内容 = 名称格完整文本`, false, '浮层未出现')
      } else {
        check(scope, `${board.id} 浮层内容 = 名称格完整文本`, tip.text === before.span.text.trim(), {
          tooltip: tip.text,
          span: before.span.text,
        })
        /*
         * 样式期望：HMI 侧直接与本页图内 tooltip 逐项比色；通用侧本页两张图的 tooltip 自己就不统一
         * （`rgba(3,16,36,.96)/#0876be` 与 `#0f2a45/#1a5d8e`），所以与**HMI 侧已过审的那一套**比
         * （用户 2026-09-30 裁定「同款浮层」）。
         */
        const pageTooltip = hovered.chartTooltips[0]
        if (board.matchChartTooltip && pageTooltip) lineTooltipStyles.push(pageTooltip)
        const expected = board.matchChartTooltip ? pageTooltip : lineTooltipStyles[0]
        check(
          scope,
          `${board.id} 浮层底色/边框 = ${board.matchChartTooltip ? '本页图内 tooltip' : 'HMI 侧同款（两块线体看板一致）'}`,
          Boolean(expected) && tip.bg === expected.bg && tip.borderColor === expected.border,
          { tooltip: { bg: tip.bg, border: tip.borderColor }, expected },
        )
        check(scope, `${board.id} 浮层文字为白色（与图内 tooltip 同）`, tip.color === 'rgb(255, 255, 255)', tip.color)
        check(scope, `${board.id} 浮层四边都在视口内`, tip.insideViewport, { rect: tip.rect, viewport: hovered.viewport })
        check(scope, `${board.id} 浮层挂在 body（不被卡片 overflow 裁掉）`, tip.parentIsBody, {
          parentIsBody: tip.parentIsBody,
        })
        check(
          scope,
          `${board.id} 浮层跟随画布缩放（与名称同观感）`,
          Math.abs((tip.scale ?? 0) - (before.span.scale ?? 1)) < 0.02,
          { tooltipScale: tip.scale, boardScale: before.span.scale },
        )
      }
      await page.mouse.move(4, 4)
      await page.waitForTimeout(350)
      const after = await page.evaluate(probe)
      check(scope, `${board.id} 移开鼠标后浮层消失`, after.tooltip === null, after.tooltip)
      await page.screenshot({ path: `${OUT}/${TAG}-${scope}-${board.id}.png` })
    }

    /* ───────────────── ② 中控看板-HMI：Y 轴对齐 + 表边框 ───────────────── */
    await page.goto(`${BASE}/packaging-production?${Q(CENTRAL_QUERY)}`, { waitUntil: 'domcontentloaded' })
    let centralReady = true
    try {
      await page.waitForSelector('[data-dashboard-visual="packaging-production-fixed"] canvas', { timeout: 25000 })
      await page.waitForTimeout(3000)
    } catch {
      centralReady = false
      check(scope, 'centralHmi 渲染出主体（canvas）', false, { url: page.url() })
    }
    if (centralReady) {
      const measure = await page.evaluate(CENTRAL_PROBE)
      report.scopes[scope].central = { measure }
      const [summary, upper, lower] = measure.charts
      /* 先把「修复后」的静态版面截图存证（后面的量级差实验会改数据、反证会改 grid.left）。 */
      await page.screenshot({ path: `${OUT}/${TAG}-${scope}-central-hmi.png` })

      check(scope, 'centralHmi 三张图都渲染出来', measure.charts.length === 3, measure.charts.length)
      check(
        scope,
        `centralHmi x 轴与 y 轴线宽统一 = ${EXPECT.axisLineWidth}（R67 回归，本轮取值 1.2 → 1）`,
        measure.charts.every((c) => c.xLine.width === EXPECT.axisLineWidth && c.yLine.width === EXPECT.axisLineWidth),
        measure.charts.map((c) => ({ x: c.xLine.width, y: c.yLine.width })),
      )
      check(
        scope,
        'centralHmi x 轴 / y 轴 / 表边框同色 #ffffff',
        measure.charts.every((c) => c.xLine.color === '#ffffff' && c.yLine.color === '#ffffff') &&
          measure.table?.borderColorRgb === EXPECT.axisLineColor,
        {
          axisColors: measure.charts.map((c) => [c.xLine.color, c.yLine.color]),
          tableBorderColor: measure.table?.borderColorRgb,
        },
      )
      check(
        scope,
        'centralHmi 表边框 = 1px 实线（与坐标轴同宽，CSS 边框只能整数像素）',
        measure.table?.borderWidth === '1px' &&
          measure.table?.borderStyle === 'solid' &&
          measure.table?.tdBorderWidth === '1px' &&
          measure.table?.tdBorderColor === EXPECT.axisLineColor,
        measure.table,
      )

      if (!upper || !lower) {
        skip(scope, 'centralHmi 上下两张线体图 Y 轴 x 对齐', { reason: '未找到两张线体图', charts: measure.charts.length })
      } else {
        const delta = Math.round(Math.abs(upper.gridX - lower.gridX) * 100) / 100
        check(scope, 'centralHmi 上下两张线体图 Y 轴 x 对齐（mock 数据）', delta <= EXPECT.axisXDeltaTolerance, {
          summary: summary ? summary.gridX : null,
          upper: upper.gridX,
          lower: lower.gridX,
          delta,
          upperMax: upper.yMax,
          lowerMax: lower.yMax,
        })

        /*
         * 量级差场景：mock 两图的纵轴最大值都是 5 位（`20,000` / `50,000`，标签同宽），
         * 不触发补偿。这里把上半区的目标整体压小一个数量级，制造「5,000 vs 50,000」那种真实数据分布。
         *
         * ⚠️ 必须**整体换数组**：`snapshotLineRows` 只读 `row.lineCode`，深层字段不参与依赖收集。
         * ⚠️ 生产构建（`<script setup>` 内联模板）可能不暴露 `setupState`，此时跳过并记录原因。
         */
        const forced = await page.evaluate(`(() => {
          const app = document.querySelector('#app').__vue_app__
          let found = null
          const seen = new Set()
          const visit = (instance) => {
            if (!instance || seen.has(instance) || found) return
            seen.add(instance)
            const state = instance.setupState
            if (state && Array.isArray(state.lineAchievementData) && Array.isArray(state.lineStatusData)) {
              found = state
              return
            }
            const walk = (vnode) => {
              if (!vnode || found) return
              if (Array.isArray(vnode)) return vnode.forEach(walk)
              if (vnode.component) visit(vnode.component)
              if (vnode.suspense) { walk(vnode.suspense.activeBranch); walk(vnode.suspense.ssContent) }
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
          if (!found) return { ok: false }
          found.lineAchievementData = found.lineAchievementData.map((row, index) => ({
            ...row,
            target: 300 + index * 100,
            actual: 250 + index * 80,
          }))
          /* 上半图还含下半区表里的首条线体，一并压小，否则上图 max 仍落在 10,000（标签同宽）。 */
          found.lineStatusData = found.lineStatusData.map((row, index) =>
            index === 0 ? { ...row, target: 200, actual: 150 } : row,
          )
          return { ok: true }
        })()`)
        if (!forced.ok) {
          skip(scope, 'centralHmi 量级差（1,000 vs 50,000）时两图 Y 轴仍对齐', {
            reason: '未取到 setupState（生产构建的内联模板不暴露绑定）',
          })
        } else {
          await page.waitForTimeout(1500)
          const diverged = await page.evaluate(CENTRAL_PROBE)
          report.scopes[scope].central.diverged = diverged
          const du = diverged.charts[1]
          const dl = diverged.charts[2]
          const delta2 = Math.round(Math.abs(du.gridX - dl.gridX) * 100) / 100
          check(
            scope,
            'centralHmi 量级差（1,000 vs 50,000）时两图 Y 轴仍对齐',
            du.yMax !== dl.yMax && delta2 <= EXPECT.axisXDeltaTolerance,
            { upper: du.gridX, lower: dl.gridX, delta: delta2, upperMax: du.yMax, lowerMax: dl.yMax },
          )
          /*
           * 反证：把上图 grid.left 按 R76 之前的取值（恒 56）重算一次，量级差必须真的能把轴线推开 ——
           * 否则说明这个场景「碰巧也齐」，上一条断言就没有约束力。
           */
          const beforeFix = await page.evaluate(`(() => {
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
                if (vnode.suspense) { walk(vnode.suspense.activeBranch); walk(vnode.suspense.ssContent) }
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
            if (charts.length < 3) return null
            /* 旧逻辑 = 两图都恒 56：量出来的差就是两图标签块宽的自然差。 */
            charts[1].setOption({ grid: { left: 56 } })
            charts[2].setOption({ grid: { left: 56 } })
            const rect = (c) => Math.round(c.getModel().getComponent('grid').coordinateSystem.getRect().x * 100) / 100
            return { upper: rect(charts[1]), lower: rect(charts[2]) }
          })()`)
          if (beforeFix) {
            const deltaOld = Math.round(Math.abs(beforeFix.upper - beforeFix.lower) * 100) / 100
            check(
              scope,
              'centralHmi 反证：旧逻辑（两图 grid.left 都恒 56）在量级差下确实错开（> 2px）',
              deltaOld > 2,
              { ...beforeFix, delta: deltaOld },
            )
          } else {
            skip(scope, 'centralHmi 反证：旧逻辑错开量', { reason: '图表实例不足' })
          }
        }
      }

      /*
       * 退化整区（真实后端常见）：把下半区清空 → `resolveValueAxisMaximum([])` → `max = 1`。
       * 这正是用户 2026-09-30 报的那个 case（`3号楼四楼生产达成看板（贴片）` 半区全空）：
       *   · 只按「最大刻度」估宽 → 低估 `0`（12.6px）比 `1`（8.42px）宽 → 错开 4.18px；
       *   · 没有 `minInterval: 1` → 刻度退化成 `0.2/0.4/…`（最宽 30.7px）→ 错开 22.32px。
       * 所以这一条要独立跑一次（在**干净页面**上只做这一项注入，避免与上面那组量级差互相污染）。
       */
      await page.goto(`${BASE}/packaging-production?${Q(CENTRAL_QUERY)}`, { waitUntil: 'domcontentloaded' })
      try {
        await page.waitForSelector('[data-dashboard-visual="packaging-production-fixed"] canvas', { timeout: 25000 })
        await page.waitForTimeout(3000)
      } catch {
        check(scope, 'centralHmi 退化整区（下半区清空）时两图 Y 轴仍对齐', false, { reason: '页面未渲染出主体' })
        throw new Error('skip-degenerate')
      }
      const emptied = await page.evaluate(`(() => {
        const app = document.querySelector('#app').__vue_app__
        let found = null
        const seen = new Set()
        const visit = (instance) => {
          if (!instance || seen.has(instance) || found) return
          seen.add(instance)
          const state = instance.setupState
          if (state && Array.isArray(state.lineStatusData) && Array.isArray(state.lineAchievementData)) {
            found = state
            return
          }
          const walk = (vnode) => {
            if (!vnode || found) return
            if (Array.isArray(vnode)) return vnode.forEach(walk)
            if (vnode.component) visit(vnode.component)
            if (vnode.suspense) { walk(vnode.suspense.activeBranch); walk(vnode.suspense.ssContent) }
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
        if (!found) return { ok: false }
        found.lineStatusData = []
        return { ok: true }
      })()`)
      if (!emptied.ok) {
        skip(scope, 'centralHmi 退化整区（下半区清空）时两图 Y 轴仍对齐', {
          reason: '未取到 setupState（生产构建的内联模板不暴露绑定）',
        })
      } else {
        await page.waitForTimeout(1500)
        const degenerate = await page.evaluate(CENTRAL_PROBE)
        report.scopes[scope].central.degenerate = degenerate
        const du = degenerate.charts[1]
        const dl = degenerate.charts[2]
        const deltaDeg = Math.round(Math.abs(du.gridX - dl.gridX) * 100) / 100
        check(
          scope,
          'centralHmi 退化整区（下半区清空、max = 1）时两图 Y 轴仍对齐',
          du.yMax !== dl.yMax && deltaDeg <= EXPECT.axisXDeltaTolerance,
          { upper: du.gridX, lower: dl.gridX, delta: deltaDeg, upperMax: du.yMax, lowerMax: dl.yMax, lowerTicks: dl.tickLabels },
        )
        check(
          scope,
          'centralHmi 退化整区的刻度都是整数（不再出 0.2/0.4 这种小数刻度）',
          dl.yMax === 1 && dl.tickLabels.every((label) => !label.includes('.')),
          { yMax: dl.yMax, ticks: dl.tickLabels },
        )
        const beforeFixDeg = await page.evaluate(`(() => {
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
              if (vnode.suspense) { walk(vnode.suspense.activeBranch); walk(vnode.suspense.ssContent) }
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
          if (charts.length < 3) return null
          charts[1].setOption({ grid: { left: 56 } })
          charts[2].setOption({ grid: { left: 56 } })
          const rect = (c) => Math.round(c.getModel().getComponent('grid').coordinateSystem.getRect().x * 100) / 100
          return { upper: rect(charts[1]), lower: rect(charts[2]) }
        })()`)
        if (beforeFixDeg) {
          const deltaOldDeg = Math.round(Math.abs(beforeFixDeg.upper - beforeFixDeg.lower) * 100) / 100
          check(
            scope,
            'centralHmi 反证：退化整区下旧逻辑（两图都恒 56）确实错开（> 2px）',
            deltaOldDeg > 2,
            { ...beforeFixDeg, delta: deltaOldDeg },
          )
        } else {
          skip(scope, 'centralHmi 反证：退化整区下旧逻辑错开量', { reason: '图表实例不足' })
        }
      }

      check(
        scope,
        `centralHmi 项目参数表几何回归：行高 ${EXPECT.projectRowHeight} / 容器 ${EXPECT.projectShellHeight} / 第 ${EXPECT.projectVisibleRows} 行完整可见`,
        measure.table?.rowHeights.every((h) => h === EXPECT.projectRowHeight) &&
          measure.table?.shellHeight === EXPECT.projectShellHeight &&
          measure.table?.visibleRowFullyInside === true,
        measure.table,
      )
    }

    const fatalApi = apiErrors.filter((item) => item.status !== 503 && item.status !== 429 && !isIgnorableApiError(item))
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
if (server) server.kill()

report.finishedAt = new Date().toISOString()
report.summary = { total: report.checks.length, failures, skipped }
writeFileSync(resolve(OUT, `report-${TAG}.json`), JSON.stringify(report, null, 2))
console.log(`\n== R76 验收（${TAG} @ ${BASE}）：${report.checks.length} 条断言 / ${failures} 条失败 / ${skipped} 条跳过 ==`)
process.exit(failures > 0 ? 1 : 0)
