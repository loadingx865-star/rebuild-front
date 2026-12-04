#!/usr/bin/env node
/**
 * R74 验收：钢网状态看板「状态分布」——删掉重复图例行 + 色条本色与指标卡逐位一致 + 百分比可读。
 *
 * 客户原文（2026-09-30）：
 *   「删除这列，然后 百分比状态分布颜色 调整与下面指标卡相同，而且颜色可以做调整，
 *     增强对比和可读性 —— 钢网状态看板」
 *   用户抓到的元素：`div.status-legend-grid`（aria-label「状态图例」，611x9，内容
 *   「待检测 待清洗 使用中 出库 入库 退回」），位于 `.overview-layout__status` 列的
 *   色条与 `.status-mini-grid` 之间。
 *
 * ── 三条口径各自对应哪条断言 ───────────────────────────────────────────────
 *  ①「删除这列」        → A：`.status-legend-grid` / `.status-legend-cell` 全部为 0；
 *                          同时断言 6 个状态名 + 数量在 `.status-mini-card` 上**一个不少**
 *                          （删的是重复的圆点色标，不是信息）。
 *  ②「颜色与指标卡相同」 → B：色条每段的本色 === 同名指标卡左边框色（逐段逐位相等），
 *                          且色条段上**没有渐变叠加**（原实现叠了 180deg 受光渐变，
 *                          底色的计算值虽然相同、渲染出来的色块却不是同一个色）。
 *  ③「增强对比和可读性」 → C：段内百分比墨迹对本色的 WCAG 对比度 ≥ 4.5（AA）。
 *                          改动前实测只有 1.21 / 1.96 / 1.54 / 2.41 / 2.10 / 2.95。
 *  ④ 附带（不许有副作用） → D：面板 / 状态列 / 明细表锚点与改动前逐像素一致；
 *                          图例让出的高度只归指标卡（卡片 81.98 → 94.38 设计像素）。
 *
 * ── 同日追加（客户第二句：「指标卡和上方的条形占比图之间给一点间距；条形占比图给点圆角」）──
 *  E：色条与指标卡之间的间距 = 14px（原 6px），且**面板/明细表仍然零位移** ——
 *     这 8px 只能从指标卡身上出（状态列高度由 grid 行高决定）：卡片 94.38 → 90.38。
 *  F：色条两端的圆角必须落在**看得见的色块**上。客户现场数据是「使用中 1，其余全 0」，
 *     零值段是 0 宽（`min-width: 0`），而圆角原本挂在 `:first-child` / `:last-child` 上 →
 *     唯一有色块的段四角全是 0px，屏上就是一根**方头绿条**（见 F 的两条断言）。
 *     门禁用 `?status=使用中` 复现客户的数据形态，独立验一次。
 *
 * ── 为什么断言要这么写（可证伪性）─────────────────────────────────────────
 *  B 用「计算色相等 + background-image: none」而不是「看起来差不多」：
 *    没有 `none` 这条，把受光渐变加回去（色值不变）也能过 B —— 那正是客户看到的「不一样」。
 *  C 用 WCAG 对比度公式独立算，不读源码里的常量：把墨迹色改回 `--overview-text`
 *    （即改前的固定白字）会当场降到 1.2~2.9 并 FAIL。
 *    ⚠️ C 的判据是「本色 vs 墨迹」：只有在 B（无渐变叠加）也成立时，它才等于屏上真实对比度 ——
 *    两条必须成对读，这也是把「禁止渐变」单独列成一条断言的原因。
 *  D 用改动前实测值（`.pi/tasks/shot-stencil-overview.mjs --out=artifacts/kbn12-status-before`
 *    的 report.json）：删图例最容易顺手把整列高度/明细表位置带跑。
 *
 * 用 Mock 数据源（不需要后端与口令）：脚本自己起 `dev:mock`。
 *
 * 用法：
 *   node scripts/acceptance/r74-kbn12-status-rail.mjs [--out=artifacts/r74-kbn12-status-rail] \
 *     [--viewports=2k,fhd,wxga,hd] [--port=5264]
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

const OUT = resolve(process.cwd(), arg('out', 'artifacts/r74-kbn12-status-rail'))
const PORT = Number(arg('port', '5264'))
const VIEWPORTS = {
  '2k': { width: 2560, height: 1440 },
  fhd: { width: 1920, height: 1080 },
  wxga: { width: 1366, height: 768 },
  hd: { width: 1280, height: 720 },
}
const SCOPES = (arg('viewports', '2k,fhd,wxga,hd') || '').split(',').filter(Boolean)
mkdirSync(OUT, { recursive: true })

/** `base` / `accountSet` 是直连看板的必需 query（`src/router/index.ts` 的 API_REQUIRED_QUERY）；
 *  值写 `1` 会被 `getQueryValue()` 归一成空 = 该维度不参与过滤，所以拿到的是 mock 全量行。 */
const ROUTE = '/stencil-status?base=1&accountSet=1'
/** 客户现场的数据形态：只有一个状态非 0（其余 5 个是 0 → 色条里 0 宽不可见）。 */
const SINGLE_STATUS = '使用中'
const SINGLE_ROUTE = `${ROUTE}&status=${encodeURIComponent(SINGLE_STATUS)}`

const EXPECT = {
  /** 状态名与指标卡一一对应（顺序 = 色条段顺序）。 */
  statusLabels: ['待检测', '待清洗', '使用中', '出库', '入库', '退回'],
  /** ① 必须彻底消失的元素。 */
  forbiddenSelectors: ['.status-legend-grid', '.status-legend-cell', '.status-legend-cell__dot'],
  /** ③ WCAG AA 正文阈值。 */
  minInkContrast: 4.5,
  /** ④ 改动前实测（设计像素）——本轮的唯一目标就是「除了图例那 13px，一个像素都不动」。 */
  frozen: {
    overviewPanel: { t: 120, h: 335.14 },
    statusColumn: { t: 131, h: 313.14 },
    railTrack: { t: 197.39, h: 34 },
    sectionCard: { t: 465.14, h: 954.86 },
    tableWrapper: { t: 536.14, h: 870.86 },
    /** 图例 9px + 4px 间隔让给指标卡：81.98 → 94.38 → （再加间距后）90.38。 */
    miniCardHeight: 90.38,
  },
  /** ⑤ 色条底边到指标卡顶边的可见间距（原 6px，由 `.status-breakdown { margin-top: 8px }` 提供）。 */
  railToCardsGap: 14,
  /**
   * ⑥ 色条两端圆角（`--overview-status-rail-radius`）。
   * 客户口径：先要「给点圆角」，看到 999px 药丸后改口「太过分了，给一点点就好了」→ 4px。
   * `max` 是防回退的上界：条高 34px，超过 8px 就明显不是「一点点」了。
   */
  railRadius: { value: 4, max: 8 },
  positionTolerance: 1,
}

/** Mock 登录态（跳过登录页，直接落地看板）。 */
const AUTH_SNAPSHOT = JSON.stringify({
  token: 'r74-mock-token',
  tokenExpiresAt: new Date(Date.now() + 86_400_000).toISOString(),
  scopeSelected: true,
  activeScope: {},
  userProfile: {
    account: 'r74-mock',
    displayName: 'R74 Mock',
    allowedScopes: { factories: [], workshops: [], lines: [], shifts: [] },
  },
})

/* ------------------------------------------------------------------ 页面探针 */

const PROBE = () => {
  const round = (v) => Math.round(v * 100) / 100
  const root = document.querySelector('.tech-dashboard')
  const rootRect = root ? root.getBoundingClientRect() : null
  const scale = root && root.offsetWidth > 0 && rootRect ? rootRect.width / root.offsetWidth : 1
  const design = (v) => round(v / scale)
  const rectOf = (selector) => {
    const el = document.querySelector(selector)
    if (!el) return null
    const r = el.getBoundingClientRect()
    return { l: design(r.left), t: design(r.top), w: design(r.width), h: design(r.height) }
  }
  const parseRgb = (value) => {
    const hex = /^#([0-9a-f]{6})$/i.exec(String(value).trim())
    if (hex) {
      const n = Number.parseInt(hex[1], 16)
      return `rgb(${(n >> 16) & 255}, ${(n >> 8) & 255}, ${n & 255})`
    }
    const match = /rgba?\(([^)]+)\)/.exec(String(value))
    if (!match) return null
    const [r, g, b] = match[1].split(',').map((v) => Number(v.trim()))
    return `rgb(${r}, ${g}, ${b})`
  }
  const relativeLuminance = (rgb) => {
    const parts = rgb.match(/\d+/g).map(Number)
    const linear = parts.slice(0, 3).map((channel) => {
      const ratio = channel / 255
      return ratio <= 0.03928 ? ratio / 12.92 : ((ratio + 0.055) / 1.055) ** 2.4
    })
    return 0.2126 * linear[0] + 0.7152 * linear[1] + 0.0722 * linear[2]
  }
  const contrast = (a, b) => {
    const la = relativeLuminance(a)
    const lb = relativeLuminance(b)
    return round((Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05))
  }

  /** 生产侧的两支候选墨（`StencilStatusDashboard.vue` 的 STATUS_SEGMENT_INK_DARK / _LIGHT）。 */
  const INK_CANDIDATES = ['rgb(6, 18, 31)', 'rgb(238, 247, 255)']

  /** 色条每段：位置顺序 = statusSegments 顺序。 */
  const railSegments = [...document.querySelectorAll('.stencil-status-rail .dashboard-status-rail__segment')].map((el) => {
    const style = getComputedStyle(el)
    const label = el.querySelector('.dashboard-status-rail__segment-label')
    const labelStyle = label ? getComputedStyle(label) : null
    const fillColor = parseRgb(style.backgroundColor)
    const inkColor = labelStyle ? parseRgb(labelStyle.color) : null
    /** 两支候选墨里对比度更高的那支（门禁自己算，不读源码常量）。 */
    const ranked = INK_CANDIDATES.map((ink) => ({ ink, ratio: contrast(ink, fillColor) })).sort((a, b) => b.ratio - a.ratio)
    return {
      label: el.getAttribute('aria-label') || '',
      percent: label ? label.textContent.trim() : null,
      /** 本色：段元素自身填的色（改动前是「渐变 + 本色」，底色相同但渲染不同）。 */
      fillColor,
      backgroundImage: style.backgroundImage,
      /** 四角圆角（可见色块的两端必须是药丸圆角；零宽段上的圆角等于没画）。 */
      radius: {
        tl: style.borderTopLeftRadius,
        tr: style.borderTopRightRadius,
        bl: style.borderBottomLeftRadius,
        br: style.borderBottomRightRadius,
      },
      width: el.clientWidth,
      visible: el.clientWidth > 0,
      inkColor,
      inkContrast: labelStyle ? contrast(parseRgb(labelStyle.color), fillColor) : null,
      inkTextShadow: labelStyle ? labelStyle.textShadow : null,
      expectedInk: ranked[0].ink,
      expectedInkContrast: ranked[0].ratio,
    }
  })

  /** 指标卡：`--status-accent` 就是色条那一段的 `segment.color`。 */
  const miniCards = [...document.querySelectorAll('.status-mini-card')].map((el) => {
    const style = getComputedStyle(el)
    const value = el.querySelector('.status-mini-card__value')
    return {
      key: [...el.classList].find((name) => name.startsWith('is-') && name !== 'is-active') ?? '',
      label: el.querySelector('.status-mini-card__label')?.textContent.trim() ?? '',
      count: value?.textContent.trim() ?? '',
      /** 指标卡的「本色」= 左侧 12px 竖条的边框色，也是客户说的「下面指标卡的颜色」。 */
      accentColor: parseRgb(style.borderLeftColor),
      accentVar: parseRgb(style.getPropertyValue('--status-accent')),
      borderLeftWidth: style.borderLeftWidth,
      height: design(el.getBoundingClientRect().height),
    }
  })

  const forbidden = {}
  for (const selector of ['.status-legend-grid', '.status-legend-cell', '.status-legend-cell__dot']) {
    forbidden[selector] = document.querySelectorAll(selector).length
  }

  /** 轨道（凹槽）自身的圆角：必须与色块两端一致。 */
  const trackRadius = (() => {
    const track = document.querySelector('.stencil-status-rail .dashboard-status-rail__track')
    if (!track) return null
    const style = getComputedStyle(track)
    return { tl: style.borderTopLeftRadius, tr: style.borderTopRightRadius, bl: style.borderBottomLeftRadius, br: style.borderBottomRightRadius }
  })()

  return {
    scale: round(scale),
    trackRadius,
    rects: {
      overviewPanel: rectOf('.overview-panel'),
      statusColumn: rectOf('.overview-layout__status'),
      railTrack: rectOf('.stencil-status-rail .dashboard-status-rail__track'),
      miniGrid: rectOf('.status-mini-grid'),
      sectionCard: rectOf('.section-card'),
      tableWrapper: rectOf('.table-wrapper'),
    },
    railSegments,
    miniCards,
    forbidden,
    docScroll: {
      x: document.documentElement.scrollWidth - document.documentElement.clientWidth,
      y: document.documentElement.scrollHeight - document.documentElement.clientHeight,
    },
  }
}

/* ------------------------------------------------------------------ 断言框架 */

const report = { startedAt: new Date().toISOString(), route: ROUTE, expect: EXPECT, checks: [], scopes: {} }
let failures = 0
const check = (scope, name, ok, detail) => {
  report.checks.push({ scope, name, ok: Boolean(ok), detail })
  if (!ok) failures += 1
  console.log(`${ok ? 'PASS' : 'FAIL'} ${scope} :: ${name}${ok ? '' : `  → ${JSON.stringify(detail)}`}`)
}
const near = (a, b, tolerance) => typeof a === 'number' && typeof b === 'number' && Math.abs(a - b) <= tolerance

/** 跨档一致性允差（设计像素）：四档是同一张 2560×1440 画布 transform: scale()，rect 会被舍入。 */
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

      await page.goto(`${BASE}${ROUTE}`, { waitUntil: 'domcontentloaded' })
      await page.waitForSelector('.status-mini-card', { timeout: 40_000 })
      await page.waitForTimeout(4000)
      const measured = await page.evaluate(PROBE)
      measured.consoleErrors = consoleErrors.slice(0, 3)
      measured.pageErrors = pageErrors.slice(0, 3)
      report.scopes[scope] = measured
      await page.screenshot({ path: `${OUT}/${scope}-stencil-status.png` })
      const railShot = await page.$('.overview-layout__status')
      if (railShot) await railShot.screenshot({ path: `${OUT}/${scope}-status-distribution.png` })
      await context.close()
    }

    const reference = report.scopes[SCOPES[0]]
    const segments = reference.railSegments
    const cards = reference.miniCards

    /* A. 图例行已删除，信息没丢 */
    const forbiddenHit = Object.entries(reference.forbidden).filter(([, count]) => count !== 0)
    check(
      SCOPES[0],
      'R74-A 图例行已删除（`.status-legend-grid` / `__cell` / `__cell__dot` 全部为 0）',
      forbiddenHit.length === 0,
      { counts: reference.forbidden, hit: forbiddenHit },
    )
    check(
      SCOPES[0],
      `R74-A 状态名与数量一个不少（指标卡 ${EXPECT.statusLabels.length} 张，名称/数量齐备）`,
      cards.length === EXPECT.statusLabels.length &&
        EXPECT.statusLabels.every((label, index) => cards[index]?.label === label && cards[index]?.count !== ''),
      { cards: cards.map((c) => `${c.label}:${c.count}`) },
    )

    /* B. 色条本色 === 指标卡本色（逐段逐位） */
    const colorPairs = segments.map((segment, index) => ({
      segment: segment.fillColor,
      card: cards[index]?.accentColor,
      cardVar: cards[index]?.accentVar,
      sameAsVar: segment.fillColor === cards[index]?.accentVar,
    }))
    check(
      SCOPES[0],
      'R74-B 色条每段本色 === 同名指标卡左边框色 / `--status-accent`（6 段逐位相等）',
      colorPairs.length === EXPECT.statusLabels.length && colorPairs.every((pair) => pair.segment === pair.card && pair.sameAsVar),
      colorPairs,
    )
    check(
      SCOPES[0],
      'R74-B 色条段上没有渐变叠加（background-image 全为 none：与指标卡是同一个色，不是「同底色 + 受光洗白」）',
      segments.every((segment) => segment.backgroundImage === 'none'),
      segments.map((s) => `${s.percent ?? '-'} ${s.backgroundImage}`),
    )

    /* C. 百分比墨迹可读性 */
    const inked = segments.filter((segment) => segment.visible && segment.inkColor)
    check(
      SCOPES[0],
      `R74-C 色条段内百分比对比度 ≥ ${EXPECT.minInkContrast}（WCAG AA）—— 改动前实测 1.21~2.95`,
      inked.length > 0 && inked.every((segment) => segment.inkContrast >= EXPECT.minInkContrast),
      inked.map((s) => `#${s.fillColor} 墨 ${s.inkColor} = ${s.inkContrast}`),
    )
    check(
      SCOPES[0],
      'R74-C 墨迹取的正是深/浅两支候选墨中对比度更高的那支（不是「随便一支能过 4.5 的」）',
      inked.length > 0 && inked.every((segment) => segment.inkColor === segment.expectedInk),
      inked.map((s) => `${s.percent}: 实际 ${s.inkColor} / 应为 ${s.expectedInk}（券 ${s.expectedInkContrast}）`),
    )
    check(
      SCOPES[0],
      'R74-C 百分比不再靠固定白字 + 黑描边（段内标签必须带 `segment.ink` 派生的墨迹）',
      inked.every((segment) => segment.inkTextShadow === 'none'),
      inked.map((s) => s.inkTextShadow),
    )

    /* D. 零位移 + 让出的高度只归指标卡 */
    for (const [name, expected] of Object.entries(EXPECT.frozen)) {
      if (name === 'miniCardHeight') continue
      const actual = reference.rects[name]
      check(
        SCOPES[0],
        `R74-D ${name} 与改动前逐像素一致（t=${expected.t}, h=${expected.h}）`,
        Boolean(actual) && near(actual.t, expected.t, EXPECT.positionTolerance) && near(actual.h, expected.h, EXPECT.positionTolerance),
        actual,
      )
    }
    check(
      SCOPES[0],
      `R74-D 指标卡接住图例让出的高度 - 间距（${EXPECT.frozen.miniCardHeight} 设计像素，删图例前是 81.98）`,
      near(reference.rects.miniGrid?.h, EXPECT.frozen.miniCardHeight * 2 + 5.0, 1.5),
      { miniGrid: reference.rects.miniGrid, miniCardHeight: cards[0]?.height },
    )
    check(
      SCOPES[0],
      'R74-D 页面无横向 / 纵向滚动条（删图例没有撑破画布）',
      reference.docScroll.x === 0 && reference.docScroll.y === 0,
      reference.docScroll,
    )

    /* E. 色条 ↔ 指标卡的间距（同日追加：「给一点间距」） */
    const gapOf = (measured) => {
      const track = measured.rects.railTrack
      const grid = measured.rects.miniGrid
      if (!track || !grid) return null
      return Math.round((grid.t - (track.t + track.h)) * 100) / 100
    }
    const gap = gapOf(reference)
    check(
      SCOPES[0],
      `R74-E 色条底边到指标卡顶边的间距 = ${EXPECT.railToCardsGap}px（原 6px，两处相加）`,
      gap !== null && near(gap, EXPECT.railToCardsGap, EXPECT.positionTolerance),
      { gap, railTrack: reference.rects.railTrack, miniGrid: reference.rects.miniGrid },
    )
    check(
      SCOPES[0],
      'R74-E 这 8px 确实从指标卡身上出、没有把明细表往下推（面板 / 明细表 rect 仍与改动前一致）',
      near(reference.rects.overviewPanel.h, EXPECT.frozen.overviewPanel.h, EXPECT.positionTolerance) &&
        near(reference.rects.sectionCard.t, EXPECT.frozen.sectionCard.t, EXPECT.positionTolerance) &&
        near(reference.rects.tableWrapper.t, EXPECT.frozen.tableWrapper.t, EXPECT.positionTolerance),
      { miniCardHeight: cards[0]?.height, panel: reference.rects.overviewPanel, section: reference.rects.sectionCard },
    )

    /* F. 客户现场数据形态（只有一个状态非 0）：色条必须是圆角药丸 */
    const singleContext = await browser.newContext({ viewport: VIEWPORTS['2k'], deviceScaleFactor: 1 })
    await singleContext.addInitScript(
      ([key, value]) => {
        try {
          window.localStorage.setItem(key, value)
        } catch {
          /* ignore */
        }
      },
      ['mioc-auth-snapshot', AUTH_SNAPSHOT],
    )
    const singlePage = await singleContext.newPage()
    const singleErrors = []
    singlePage.on('pageerror', (e) => singleErrors.push(String(e.message).slice(0, 240)))
    await singlePage.goto(`${BASE}${SINGLE_ROUTE}`, { waitUntil: 'domcontentloaded' })
    await singlePage.waitForSelector('.status-mini-card', { timeout: 40_000 })
    await singlePage.waitForTimeout(4000)
    const single = await singlePage.evaluate(PROBE)
    report.singleStatus = single
    await singlePage.screenshot({ path: `${OUT}/2k-stencil-status-single-status.png` })
    const singleFigure = await singlePage.$('.stencil-status-rail')
    if (singleFigure) await singleFigure.screenshot({ path: `${OUT}/2k-rail-single-status.png` })
    await singleContext.close()

    const visible = single.railSegments.filter((segment) => segment.visible)
    const leftmost = visible[0]
    const rightmost = visible[visible.length - 1]
    const rounded = (radius) => radius !== '0px' && radius !== ''
    check(
      SCOPES[0],
      `R74-F 客户现场形态（只有 ${SINGLE_STATUS} 非 0）下，色条左端是圆角`,
      Boolean(leftmost) && rounded(leftmost.radius.tl) && rounded(leftmost.radius.bl),
      { leftmost: leftmost ?? null, segmentCounts: single.railSegments.map((s) => s.width) },
    )
    check(
      SCOPES[0],
      `R74-F 客户现场形态（只有 ${SINGLE_STATUS} 非 0）下，色条右端是圆角`,
      Boolean(rightmost) && rounded(rightmost.radius.tr) && rounded(rightmost.radius.br),
      { rightmost: rightmost ?? null },
    )
    check(
      SCOPES[0],
      'R74-F 色条 DOM 里没有 0 宽段（否则圆角会落在看不见的段上，就是方头色条的根因）',
      single.railSegments.length > 0 && single.railSegments.every((segment) => segment.width > 0),
      single.railSegments.map((s) => `${s.percent ?? '-'}:${s.width}`),
    )

    /* F2. 圆角「给一点点就好」：既不能是直角，也不能是药丸 */
    const px = (value) => Number.parseFloat(String(value)) || 0
    const endRadii = [leftmost?.radius.tl, leftmost?.radius.bl, rightmost?.radius.tr, rightmost?.radius.br].map(px)
    check(
      SCOPES[0],
      `R74-F2 两端圆角 = ${EXPECT.railRadius.value}px（不是直角，也不是药丸）`,
      endRadii.every((value) => value === EXPECT.railRadius.value),
      { endRadii, expected: EXPECT.railRadius.value, single: leftmost?.radius },
    )
    check(
      SCOPES[0],
      `R74-F2 圆角 ≤ ${EXPECT.railRadius.max}px（客户口径「一点点就好了」；999px 药丸算回归）`,
      endRadii.length > 0 && endRadii.every((value) => value > 0 && value <= EXPECT.railRadius.max),
      { endRadii, max: EXPECT.railRadius.max },
    )
    check(
      SCOPES[0],
      'R74-F2 六段全显时：首段左圆角 / 末段右圆角 = 4px，相邻内角保持直角（连续色条，不是一串胶囊）',
      px(segments[0]?.radius.tl) === EXPECT.railRadius.value &&
        px(segments[0]?.radius.bl) === EXPECT.railRadius.value &&
        px(segments[0]?.radius.tr) === 0 &&
        px(segments[0]?.radius.br) === 0 &&
        px(segments[segments.length - 1]?.radius.tr) === EXPECT.railRadius.value &&
        px(segments[segments.length - 1]?.radius.br) === EXPECT.railRadius.value &&
        px(segments[segments.length - 1]?.radius.tl) === 0 &&
        segments.slice(1, -1).every((segment) => px(segment.radius.tl) === 0 && px(segment.radius.tr) === 0),
      { first: segments[0]?.radius, last: segments[segments.length - 1]?.radius },
    )
    check(
      SCOPES[0],
      'R74-F2 轨道凹槽的圆角与色块两端一致（否则两端会露出一截月牙形暗底）',
      Boolean(single.trackRadius) &&
        px(single.trackRadius.tl) === EXPECT.railRadius.value &&
        px(single.trackRadius.tr) === EXPECT.railRadius.value &&
        px(single.railSegments[0]?.radius.tl) === px(single.trackRadius.tl) &&
        px(single.railSegments[single.railSegments.length - 1]?.radius.tr) === px(single.trackRadius.tr),
      { track: single.trackRadius, segment: leftmost?.radius },
    )
    check(
      SCOPES[0],
      `R74-F 只填一个状态不影响其它口径：指标卡仍 ${EXPECT.statusLabels.length} 张、单色段占 100%、间距仍 ${EXPECT.railToCardsGap}px`,
      single.miniCards.length === EXPECT.statusLabels.length &&
        visible.length === 1 &&
        visible[0]?.percent === '100%' &&
        near(gapOf(single), EXPECT.railToCardsGap, EXPECT.positionTolerance) &&
        singleErrors.length === 0,
      { cards: single.miniCards.length, visible: visible.map((s) => s.percent), gap: gapOf(single), singleErrors },
    )

    /* G. 四档一致 + 无报错 */
    const fields = [
      ['面板 rect', (s) => `${s.rects.overviewPanel.t}|${s.rects.overviewPanel.h}`],
      ['状态列 rect', (s) => `${s.rects.statusColumn.t}|${s.rects.statusColumn.h}`],
      ['明细表 section rect', (s) => `${s.rects.sectionCard.t}|${s.rects.sectionCard.h}`],
      ['表格视口 rect', (s) => `${s.rects.tableWrapper.t}|${s.rects.tableWrapper.h}`],
      ['指标卡高', (s) => s.miniCards[0]?.height],
      ['色条↔卡片间距', (s) => gapOf(s)],
      ['色条段数', (s) => s.railSegments.length],
      ['色条本色', (s) => s.railSegments.map((x) => x.fillColor).join(',')],
      ['图例残量', (s) => Object.values(s.forbidden).join(',')],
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
        `${scope} 状态分布已渲染（色条段 ≥ 1 且指标卡 = 6）`,
        measured.railSegments.length >= 1 && measured.miniCards.length === EXPECT.statusLabels.length,
        { segments: measured.railSegments.length, cards: measured.miniCards.length },
      )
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
console.log(`\n=== R74 钢网状态分布验收：${failures === 0 ? 'ALL PASS' : `${failures} FAILED`}（${OUT}/report.json）===`)
process.exit(failures === 0 ? 0 : 1)
