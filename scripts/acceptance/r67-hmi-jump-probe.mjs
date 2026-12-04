#!/usr/bin/env node
/**
 * R67 需求 6 的**真实后端**端到端探针：在「中控看板-HMI」上双击柱子，捕获新标签页的 URL 与渲染结果。
 *
 * 复刻 `.scratch/r62/jump-real.mjs`（那是「通用-中控」的版本），差别只有两点：
 *   · 目标页 = `/packaging-production`（中控看板-HMI）；
 *   · 查询参数从命令行给，便于「贴片 vs 板测」逐条比对。
 *
 * 用法：
 *   ACC_USER=admin ACC_PASS=*** node scripts/acceptance/r67-hmi-jump-probe.mjs \
 *     --label=三期板测 --line=34T01 \
 *     --query='customer=示例客户&base=惠州&accountSet=惠州-制造-制造三部【三期】&workshop=3号楼四楼生产达成看板（板测）&routeId=kbn03-hz-3hsmt-demoCustomer~c5734d31-39dc-4e36-a27e-1d322e920dd2'
 */

import { mkdirSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { resolveChromium, resolvePlaywright } from './lib.mjs'

const arg = (name, fallback = '') => {
  const hit = process.argv.find((v) => v.startsWith(`--${name}=`))
  return hit ? hit.slice(name.length + 3) : fallback
}
const BASE = arg('base', process.env.ACC_BASE ?? 'http://127.0.0.1:4180').replace(/\/$/, '')
const LABEL = arg('label', 'run')
const LINE = arg('line', '')
const QUERY = arg('query', '')
const BOARD = arg('board', '/packaging-production')
const ROOT = arg('root', '[data-dashboard-visual="packaging-production-fixed"]')
const WAIT_MS = Number(arg('wait', '14000'))
const OUT = resolve(process.cwd(), 'artifacts/r67-jump')
mkdirSync(OUT, { recursive: true })

/** 取每张线体图的类目、第一根柱的画布像素与画布视口矩形（供真实鼠标点击）。 */
const BAND = () => {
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
  return charts.map((chart) => {
    const option = chart.getOption()
    const categories = (option.xAxis && option.xAxis[0] && option.xAxis[0].data) || []
    const bars = (option.series || []).filter((s) => s.type === 'bar')
    const bar = bars[bars.length - 1]
    const raw = bar && bar.data && bar.data[0]
    const barValue = raw && typeof raw === 'object' ? raw.value : raw
    let x = null
    let y = null
    try {
      x = chart.convertToPixel({ xAxisIndex: 0 }, 0)
      if (barValue !== null && barValue !== undefined) {
        y = chart.convertToPixel({ yAxisIndex: 0 }, Number(barValue))
      }
    } catch {
      /* ignore */
    }
    const dom = chart.getDom()
    const canvas = dom.querySelector('canvas') || dom
    const cr = canvas.getBoundingClientRect()
    return {
      categories,
      x,
      y,
      barValue,
      canvasRect: { x: cr.x, y: cr.y, width: cr.width, height: cr.height },
      chartSize: { w: chart.getWidth(), h: chart.getHeight() },
    }
  })
}

const { chromium } = resolvePlaywright()
const browser = await chromium.launch({ executablePath: resolveChromium() })
const context = await browser.newContext({ viewport: { width: 2560, height: 1440 } })
const page = await context.newPage()
/**
 * ⚠️ 必须用 `context.on('page')`：本看板用 `window.open(href,'_blank','noopener')`，
 * 没有 opener，Playwright 不会把它归因为该页的 popup。
 */
const newPages = []
context.on('page', (p) => {
  if (p !== page) newPages.push(p)
})
const warnings = []
page.on('console', (m) => {
  if (m.type() === 'warning' || m.type() === 'error') warnings.push(`[${m.type()}] ${m.text().slice(0, 300)}`)
})

await page.goto(`${BASE}/login`, { waitUntil: 'domcontentloaded' })
await page.fill('input[type="text"]', process.env.ACC_USER || 'admin')
await page.fill('input[type="password"]', process.env.ACC_PASS || '')
await page.click('button')
await page.waitForTimeout(3500)

await page.goto(`${BASE}${BOARD}?${QUERY}`, { waitUntil: 'domcontentloaded' })
await page.waitForSelector(ROOT, { timeout: 25000 })
await page.waitForTimeout(WAIT_MS)

const bands = await page.evaluate(BAND)
console.log(`[${LABEL}] 线体图数量: ${bands.length}`)
for (const [i, b] of bands.entries()) {
  console.log(`  chart${i}: ${b.categories.length} 类目 ${JSON.stringify(b.categories)} x=${b.x} y=${b.y} bar0=${b.barValue}`)
}
const target = LINE
  ? bands.find((b) => (b.categories || []).some((c) => String(c).includes(LINE)))
  : bands.find((b) => (b.categories || []).length > 0)
const report = { label: LABEL, url: `${BASE}${BOARD}?${QUERY}`, warnings, bands: bands.length }
if (!target) {
  report.result = 'no-chart'
  console.log('⚠️ 没找到可点的线体图（数据可能还在 503/429）')
} else {
  const index = target.categories.findIndex((c) => (LINE ? String(c).includes(LINE) : true))
  const catIndex = index >= 0 ? index : 0
  const pixelX = await page.evaluate(
    ({ catIndex: i }) => {
      const app = document.querySelector('#app').__vue_app__
      let found = null
      const seen = new Set()
      const visit = (instance) => {
        if (!instance || seen.has(instance) || found) return
        seen.add(instance)
        if (instance.exposed && typeof instance.exposed.getInstance === 'function') {
          const chart = instance.exposed.getInstance()
          if (chart) {
            try {
              found = chart.convertToPixel({ xAxisIndex: 0 }, i)
            } catch {
              /* ignore */
            }
          }
          return
        }
        const walk = (vnode) => {
          if (!vnode || found) return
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
        if (!vnode || found) return
        if (Array.isArray(vnode)) return vnode.forEach(walkRoot)
        if (vnode.component) visit(vnode.component)
        walkRoot(vnode.children)
      }
      walkRoot(app && app._container && app._container._vnode)
      return found
    },
    { catIndex },
  )
  const scaleX = target.canvasRect.width / target.chartSize.w
  const scaleY = target.canvasRect.height / target.chartSize.h
  const clickX = target.canvasRect.x + (pixelX !== null ? pixelX : target.x) * scaleX
  const barY = target.y !== null ? target.y : target.canvasRect.height * 0.5
  const clickY = target.canvasRect.y + barY * scaleY + 8
  console.log(`  点击坐标 x=${clickX} y=${clickY}（类别 ${JSON.stringify(target.categories[catIndex])}）`)
  await page.mouse.dblclick(clickX, clickY)
  await page.waitForTimeout(9000)
  const popup = newPages[newPages.length - 1] || null
  if (!popup) {
    report.result = 'no-popup'
    console.log('⚠️ 没有捕获到新标签页')
  } else {
    const popupUrl = popup.url()
    report.popupUrl = popupUrl
    const popupWarnings = []
    popup.on('console', (m) => {
      if (m.type() === 'warning' || m.type() === 'error') popupWarnings.push(m.text().slice(0, 200))
    })
    await popup.waitForLoadState('domcontentloaded').catch(() => {})
    await popup.waitForTimeout(WAIT_MS)
    const state = await popup.evaluate(() => {
      const text = (document.body.innerText || '').replace(/\s+/g, ' ')
      return {
        hasRoot: Boolean(document.querySelector('#app') && document.querySelector('#app').children.length),
        title: (document.querySelector('h1') || {}).textContent || '',
        text: text.slice(0, 400),
        hasRouteError: /ROUTE_NOT_FOUND|加载失败|未找到唯一授权|请补充基地/.test(text),
      }
    })
    report.popupState = { ...state, warnings: popupWarnings.slice(0, 6) }
    report.result = state.hasRouteError ? 'route-error' : 'ok'
    await popup.screenshot({ path: `${OUT}/${LABEL}-popup.png` }).catch(() => {})
    console.log(`\n[${LABEL}] 新标签页 URL:\n  ${popupUrl}`)
    console.log(`[${LABEL}] 结果: ${report.result} hasRouteError=${state.hasRouteError}`)
    console.log(`[${LABEL}] 标题: ${state.title} | 文本前 200: ${state.text.slice(0, 200)}`)
  }
}
await page.screenshot({ path: `${OUT}/${LABEL}-board.png` }).catch(() => {})
writeFileSync(`${OUT}/report-${LABEL}.json`, JSON.stringify(report, null, 2))
console.log(`\n[${LABEL}] 控制台告警:`, warnings.length ? warnings.slice(0, 6) : '（无）')
await browser.close()
process.exit(report.result === 'ok' ? 0 : 1)
