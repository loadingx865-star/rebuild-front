#!/usr/bin/env node
/**
 * R73 验收：人员资质看板页头「右上角多出来的线体」已删除（且没有连带副作用）。
 *
 * 用户原文（2026-09-29）：「人员资质看板 右上角多了一个线体，删除它」
 * （用户抓到的元素：`span.header-line`，文本「线体：23S06」，位于
 *  `.tech-header-wrapper > .header-right > .tech-header-right-slot > .header-meta`）。
 *
 * ── 为什么它是个真缺陷，而不只是「多余」─────────────────────────────────
 * 该 span 由本看板传入 `TechHeader` 的 **`#left` 插槽**渲染，而 `TechHeader.leftSlotPosition`
 * 默认是 `'right'` → 名为「left」的内容实际落在**右上角**；并且它与右侧「日期 / 星期 /
 * 数据加载时间」那块**纵向重叠**（实测 线体块 t=56.05–74.94，日期块 t=31.61–64），
 * 截图上是「线体：2…」被日期压住。所以断言里除了「它没了」，还加了「页头各项互不重叠」。
 *
 * ── 这个门禁断言什么 ───────────────────────────────────────────────────
 *   A. 页头**不再**出现 `.header-line` / `.header-meta` / `.tech-header-right-slot`；
 *   B. 页头右侧原有 4 项（日期 / 星期 / 数据加载时间 / 时间）**一个不少**；
 *   C. 页头内文本项两两**不重叠**（同类缺陷不会以别的形式回来）；
 *   D. 页头高度仍 88px、主内容区关键元素 rect 与「删除前」**逐像素一致**（证明零位移）。
 *   E. 四档视口一致 + 无 console / page error。
 *
 * 用 Mock 数据源（不需要后端与口令）：脚本自己起 `dev:mock`。
 *
 * 用法：
 *   node scripts/acceptance/r73-pq-header.mjs [--out=artifacts/r73-pq-header] \
 *     [--viewports=2k,fhd,wxga,hd] [--port=5263]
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

const OUT = resolve(process.cwd(), arg('out', 'artifacts/r73-pq-header'))
const PORT = Number(arg('port', '5263'))
const VIEWPORTS = {
  '2k': { width: 2560, height: 1440 },
  fhd: { width: 1920, height: 1080 },
  wxga: { width: 1366, height: 768 },
  hd: { width: 1280, height: 720 },
}
const SCOPES = (arg('viewports', '2k,fhd,wxga,hd') || '').split(',').filter(Boolean)
mkdirSync(OUT, { recursive: true })

/** 路由与 `personnel-qualification-parity.mjs` 保持一致（同一个 mock 路由）。 */
const ROUTE = '/personnel-qualification?routeId=KBN07_HZ_SMT_23S03'

/**
 * 期望值 —— 全部是**设计像素**（画布 2560×1440；四档只是等比缩放，设计像素必须逐档相同）。
 *
 * ⚠️ `headerHeight` / `content` 这些值取自 **R73 改动前**的实测（`.scratch/probe-pq-header.mjs --tag=before`）：
 *    本轮的验收目标就是「删掉线体、别的一个像素都不动」。
 */
const EXPECT = {
  headerHeight: 88,
  headerRightWidth: 340,
  /** 页头右侧必须保留的 4 项（日期 / 星期 / 「数据加载时间」标签 / 时间值）。
   *  ⚠️ 日期与时间用**正则**而不是写死值：它们随当前时间变化，写死会让门禁第二天就假红。 */
  requiredRightPatterns: [/^\d{4}\/\d{2}\/\d{2}$/, /^星期[一二三四五六日]$/, '数据加载时间', /^\d{2}:\d{2}:\d{2}$/],
  /** 页头右侧文本项数。 */
  rightTextCount: 4,
  /** 删除目标：这三样都必须彻底消失。 */
  forbidden: {
    selectorCounts: [
      ['.header-line', 0],
      ['.header-meta', 0],
      ['.tech-header-right-slot', 0],
    ],
    texts: ['线体'],
  },
  /** 主内容区锚点（删除前后必须逐像素一致）。 */
  content: {
    kpiCard: { l: 22, t: 120, w: 621.5, h: 411 },
    personnelCards: { l: 45, t: 121, w: 575.5, h: 388 },
    firstPersonCard: { l: 45, t: 121, w: 286.25, h: 192.5 },
    mainContent: { l: 22, t: 120, w: 2516, h: 1298 },
  },
  /** rect 比对容差（px，设计像素）。 */
  positionTolerance: 1,
}

const AUTH_SNAPSHOT = JSON.stringify({
  token: 'r73-mock-token',
  tokenExpiresAt: new Date(Date.now() + 86_400_000).toISOString(),
  scopeSelected: true,
  activeScope: {},
  userProfile: {
    account: 'r73-mock',
    displayName: 'R73 Mock',
    allowedScopes: { factories: [], workshops: [], lines: [], shifts: [] },
  },
})

/* ------------------------------------------------------------------ 页面探针 */

const PROBE = () => {
  const round = (v) => (typeof v === 'number' ? Math.round(v * 100) / 100 : v)
  /*
   * 画布是 2560×1440 固定布局 + transform: scale()：rect 是屏幕像素，
   * getComputedStyle 的 padding/border 与 offsetWidth 是设计像素 —— 必须把 rect 除回设计像素。
   */
  const root = document.querySelector('.tech-dashboard')
  const rootRect = root ? root.getBoundingClientRect() : null
  const scale = root && root.offsetWidth > 0 && rootRect ? rootRect.width / root.offsetWidth : 1
  const design = (v) => round(v / scale)
  const rectOf = (el) => {
    if (!el) return null
    const r = el.getBoundingClientRect()
    return { l: design(r.left), t: design(r.top), w: design(r.width), h: design(r.height), r: design(r.right), b: design(r.bottom) }
  }
  const headerWrapper = document.querySelector('.tech-header-wrapper')
  const headerRight = document.querySelector('.tech-header-wrapper .header-right')
  const headerCenter = document.querySelector('.tech-header-wrapper .header-center')
  /** 页头里所有「叶子文本元素」（用于重叠检测）。 */
  const textNodes = headerWrapper
    ? [...headerWrapper.querySelectorAll('*')].filter((el) => el.children.length === 0 && el.textContent.trim())
    : []
  const textItems = textNodes.map((el) => ({ cls: el.className, text: el.textContent.trim().slice(0, 40), rect: rectOf(el), fontSize: getComputedStyle(el).fontSize }))
  const overlaps = []
  for (let i = 0; i < textItems.length; i += 1) {
    for (let j = i + 1; j < textItems.length; j += 1) {
      const a = textItems[i].rect
      const b = textItems[j].rect
      const ox = Math.min(a.r, b.r) - Math.max(a.l, b.l)
      const oy = Math.min(a.b, b.b) - Math.max(a.t, b.t)
      if (ox > 0.5 && oy > 0.5) {
        overlaps.push({ a: textItems[i].text, b: textItems[j].text, overlapX: round(ox), overlapY: round(oy) })
      }
    }
  }
  return {
    scale: round(scale),
    header: {
      rect: rectOf(headerWrapper),
      right: rectOf(headerRight),
      center: rectOf(headerCenter),
      rightTexts: textItems.filter((item) => headerRight && item.rect && item.rect.l > rectOf(headerRight).l),
      allTexts: textItems,
      overlaps,
    },
    forbidden: {
      headerLine: document.querySelectorAll('.header-line').length,
      headerMeta: document.querySelectorAll('.header-meta').length,
      rightSlot: document.querySelectorAll('.tech-header-right-slot').length,
      texts: textNodes.filter((el) => el.textContent.includes('线体')).map((el) => el.textContent.trim()),
    },
    content: {
      kpiCard: rectOf(document.querySelector('.card-container.tech-card')),
      personnelCards: rectOf(document.querySelector('.personnel-cards')),
      firstPersonCard: rectOf(document.querySelector('.person-card')),
      mainContent: rectOf(document.querySelector('.main-content')),
    },
    docScroll: {
      x: document.documentElement.scrollWidth - document.documentElement.clientWidth,
      y: document.documentElement.scrollHeight - document.documentElement.clientHeight,
    },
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
const near = (a, b, tolerance) => typeof a === 'number' && typeof b === 'number' && Math.abs(a - b) <= tolerance

/**
 * 跨档一致性允差（设计像素）。
 *
 * 🔴 为什么不能要求「完全相等」：四档是同一张 2560×1440 画布 `transform: scale()`，
 *    rect 是**屏幕像素**且会被浏览器舍入，除回设计像素后会有亚像素残差 ——
 *    wxga（scale = 1366/2560 = 0.5336）实测：页头高 87.96、主区高 1297.37（差 0.63），
 *    这只是量化噪声，不是布局差异。1.5px 允差远小于真实回归的量级
 *    （例如页头少一行文字/字号改一档 = 10px 起）。
 */
const CROSS_VIEWPORT_TOLERANCE = 1.5
/** 把「621.5x411@22,120」这类字符串或纯数字统一抽成数字数组。 */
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
      await page.waitForSelector('.personnel-cards', { timeout: 40_000 })
      await page.waitForTimeout(4000)
      const measured = await page.evaluate(PROBE)
      report.scopes[scope] = measured
      await page.screenshot({ path: `${OUT}/${scope}-personnel-qualification.png` })

      /* A. 删除目标彻底消失 */
      check(
        scope,
        'R73-A 右上角「线体：xx」已删除（`.header-line` / `.header-meta` / 右槽容器 全部为 0，且页头内无「线体」文本）',
        measured.forbidden.headerLine === 0 &&
          measured.forbidden.headerMeta === 0 &&
          measured.forbidden.rightSlot === 0 &&
          measured.forbidden.texts.length === 0,
        measured.forbidden,
      )

      /* B. 原有右侧信息一项不少 */
      const rightTexts = measured.header.rightTexts
      const texts = rightTexts.map((item) => item.text)
      check(
        scope,
        `R73-B 页头右侧原有 ${EXPECT.rightTextCount} 项信息一个不少（日期 / 星期 / 数据加载时间 / 时间）`,
        rightTexts.length === EXPECT.rightTextCount &&
          EXPECT.requiredRightPatterns.every((pattern) =>
            texts.some((text) => (pattern instanceof RegExp ? pattern.test(text) : text.includes(pattern))),
          ),
        { count: rightTexts.length, texts },
      )

      /* C. 页头内不再有文字重叠（原缺陷就是「线体」压在日期上） */
      check(
        scope,
        'R73-C 页头内文本项两两不重叠',
        measured.header.overlaps.length === 0,
        measured.header.overlaps.slice(0, 4),
      )

      /* D. 页头尺寸 + 主内容锚点零位移 */
      check(
        scope,
        `R73-D 页头高度仍 ${EXPECT.headerHeight}px、右槽宽仍 ${EXPECT.headerRightWidth}px`,
        Boolean(measured.header.rect) &&
          near(measured.header.rect.h, EXPECT.headerHeight, 1) &&
          Boolean(measured.header.right) &&
          near(measured.header.right.w, EXPECT.headerRightWidth, 1),
        { header: measured.header.rect, right: measured.header.right },
      )
      const contentOk = Object.entries(EXPECT.content).every(([key, expected]) => {
        const actual = measured.content[key]
        return (
          actual &&
          ['l', 't', 'w', 'h'].every((dim) => near(actual[dim], expected[dim], EXPECT.positionTolerance))
        )
      })
      check(
        scope,
        'R73-D 主内容区锚点（KPI 卡 / 人员卡带 / 首张人员卡 / 主区）与改动前逐像素一致（零位移）',
        contentOk,
        { actual: measured.content, expected: EXPECT.content },
      )

      /* E. 无报错 */
      check(scope, `${scope} 无 console error / page error`, consoleErrors.length === 0 && pageErrors.length === 0, {
        consoleErrors: consoleErrors.slice(0, 3),
        pageErrors: pageErrors.slice(0, 3),
      })
      await context.close()
    }

    const fields = [
      ['页头高度', (s) => s.header.rect.h],
      ['页头右侧项数', (s) => s.header.rightTexts.length],
      ['KPI 卡 rect', (s) => `${s.content.kpiCard.w}x${s.content.kpiCard.h}@${s.content.kpiCard.l},${s.content.kpiCard.t}`],
      ['人员卡带 rect', (s) => `${s.content.personnelCards.w}x${s.content.personnelCards.h}@${s.content.personnelCards.l},${s.content.personnelCards.t}`],
      ['主区 rect', (s) => `${s.content.mainContent.w}x${s.content.mainContent.h}`],
    ]
    for (const [label, pick] of fields) {
      const values = SCOPES.map((scope) => (report.scopes[scope] ? pick(report.scopes[scope]) : null))
      check(
        'crossViewport',
        `四档视口「${label}」一致（设计像素允差 ±${CROSS_VIEWPORT_TOLERANCE}px，屏蔽缩放亚像素噪声）`,
        values.every((v) => v !== null && v !== undefined) && allClose(values),
        { values },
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
console.log(`\n=== R73 人员资质看板页头验收：${failures === 0 ? 'ALL PASS' : `${failures} FAILED`}（${OUT}/report.json）===`)
process.exit(failures === 0 ? 0 : 1)
