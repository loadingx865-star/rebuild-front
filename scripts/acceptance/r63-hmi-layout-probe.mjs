#!/usr/bin/env node
/**
 * R63 探针（临时工具，仅用于改前/改后几何对比）：
 * 「中控看板-HMI 顶部标题栏高度 / 背景图 / 面板透明」。
 *
 * 用法：node scripts/acceptance/r63-hmi-layout-probe.mjs [--base=http://127.0.0.1:5210] [--tag=before]
 */
import { mkdirSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { resolveChromium, resolvePlaywright } from './lib.mjs'

const arg = (name, fallback = null) => {
  const hit = process.argv.find((v) => v.startsWith(`--${name}=`))
  return hit ? hit.slice(name.length + 3) : fallback
}
const BASE = arg('base', 'http://127.0.0.1:5210').replace(/\/$/, '')
const TAG = arg('tag', 'probe')
const OUT = resolve(process.cwd(), 'artifacts/r63-probe')

const Q = (obj) => new URLSearchParams(obj).toString()
const HMI = {
  customer: '示例客户',
  base: '惠州',
  accountSet: '惠州-制造-制造三部【二期】',
  workshop: 'SMT2(贴片)',
  routeId: 'kbn03-hz-smt-demoCustomer~SMT2',
}
const GENERAL = {
  customer: '通用',
  base: '惠州',
  accountSet: '惠州-制造-制造一部【二期4楼】',
  workshop: 'FA6(组装)',
  routeId: 'kbn03-hz-md1-longcheer',
}

const PROBE = () => {
  const css = (el, prop) => (el ? getComputedStyle(el)[prop] : null)
  const h = (el) => (el ? el.offsetHeight : null)
  const w = (el) => (el ? el.offsetWidth : null)
  const root = document.querySelector('[data-dashboard-visual="packaging-production-fixed"]')
  const rootRect = root ? root.getBoundingClientRect() : null
  const scale = rootRect ? rootRect.width / Number(root.dataset.designWidth || 2560) : 1
  const layoutY = (el) => {
    if (!el || !rootRect) return null
    return Math.round(((el.getBoundingClientRect().top - rootRect.top) / scale) * 100) / 100
  }
  const layoutBottom = (el) => {
    if (!el || !rootRect) return null
    return Math.round(((el.getBoundingClientRect().bottom - rootRect.top) / scale) * 100) / 100
  }

  const header = document.querySelector('.reference-header, .tech-header-wrapper')
  const panels = [...document.querySelectorAll('.reference-panel')]
  const note = document.querySelector('.project-note')
  const shell = document.querySelector('.project-table-shell')
  const table = document.querySelector('.project-table')
  const lowerChart = document.querySelector('.line-panel--bottom .base-chart')
  const upperChart = document.querySelector('.line-panel--top .base-chart')

  // ECharts 取轴线 y（画布局部坐标）→ 换算到看板布局坐标
  const chartAxis = (container) => {
    if (!container || !rootRect) return null
    const app = document.querySelector('#app').__vue_app__
    let found = null
    const seen = new Set()
    const visit = (instance) => {
      if (!instance || seen.has(instance) || found) return
      seen.add(instance)
      const el = instance.vnode && instance.vnode.el
      if (instance.exposed && typeof instance.exposed.getInstance === 'function' && el === container) {
        found = instance.exposed.getInstance()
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
    walkRoot(app._instance ? app._instance.subTree : null)
    if (!found) return null
    let axisPx
    try {
      axisPx = found.convertToPixel({ xAxisIndex: 0 }, 0)
    } catch {
      return null
    }
    const chartRect = container.getBoundingClientRect()
    const y = (chartRect.top - rootRect.top) / scale + axisPx[1]
    return {
      axisY: Math.round(y * 100) / 100,
      gridBottom: found.getOption().grid && found.getOption().grid[0] ? found.getOption().grid[0].bottom : null,
    }
  }

  const rowsOf = (t, sel) => (t ? [...t.querySelectorAll(sel)].map((r) => r.offsetHeight) : [])

  return {
    header: {
      height: h(header),
      layoutTop: layoutY(header),
      layoutBottom: layoutBottom(header),
      backgroundImage: css(header, 'backgroundImage'),
      backgroundSize: css(header, 'backgroundSize'),
      borderBottom: css(header, 'borderBottom'),
    },
    board: {
      background: css(root, 'backgroundColor'),
      backgroundImage: css(root, 'backgroundImage'),
      backgroundSize: css(root, 'backgroundSize'),
      backgroundPosition: css(root, 'backgroundPosition'),
      backgroundRepeat: css(root, 'backgroundRepeat'),
      layoutWidth: w(root),
      scale,
    },
    panels: panels.map((p) => ({
      className: p.className,
      backgroundColor: css(p, 'backgroundColor'),
      backgroundImage: css(p, 'backgroundImage'),
      border: css(p, 'borderTopColor'),
      layoutTop: layoutY(p),
      layoutBottom: layoutBottom(p),
      height: h(p),
    })),
    main: (() => {
      const m = document.querySelector('.reference-main')
      return m
        ? { layoutTop: layoutY(m), layoutBottom: layoutBottom(m), paddingTop: css(m, 'paddingTop'), height: h(m) }
        : null
    })(),
    project: {
      shellHeight: h(shell),
      shellClientHeight: shell ? shell.clientHeight : null,
      shellScrollHeight: shell ? shell.scrollHeight : null,
      headRowHeights: rowsOf(table, 'thead tr'),
      bodyRowHeights: rowsOf(table, 'tbody tr'),
      theadBackground: css(table ? table.querySelector('thead th') : null, 'backgroundColor'),
      tbodyBackground: css(table ? table.querySelector('tbody td') : null, 'backgroundColor'),
      tableTop: layoutY(table),
      tableBottom: layoutBottom(table),
      noteTop: layoutY(note),
      noteBottom: layoutBottom(note),
      panelPaddingTop: css(document.querySelector('.project-panel'), 'paddingTop'),
      noteGap: css(note, 'marginTop'),
    },
    upperChart: chartAxis(upperChart),
    lowerChart: chartAxis(lowerChart),
    lowerPanel: (() => {
      const p = document.querySelector('.line-panel--bottom')
      return p ? { layoutTop: layoutY(p), layoutBottom: layoutBottom(p), height: h(p) } : null
    })(),
  }
}

const { chromium } = resolvePlaywright()
const browser = await chromium.launch({ executablePath: resolveChromium() })
const viewport = { width: 2560, height: 1440 }
const context = await browser.newContext({ viewport, deviceScaleFactor: 1 })
const page = await context.newPage()
const consoleErrors = []
page.on('console', (m) => {
  if (m.type() === 'error') consoleErrors.push(m.text().slice(0, 300))
})
page.on('pageerror', (e) => consoleErrors.push(String(e.message).slice(0, 300)))

await page.goto(`${BASE}/login`, { waitUntil: 'domcontentloaded' })
await page.fill('input[type="text"]', 'admin')
await page.fill('input[type="password"]', 'mock-password')
await page.click('button')
await page.waitForTimeout(2500)

const out = { tag: TAG, base: BASE, hmi: null, central: null, consoleErrors }
for (const [key, board] of [
  ['hmi', { path: '/packaging-production', query: HMI, root: '[data-dashboard-visual="packaging-production-fixed"]' }],
  ['central', { path: '/central-control', query: GENERAL, root: '[data-dashboard="central-control"]' }],
]) {
  await page.goto(`${BASE}${board.path}?${Q(board.query)}`, { waitUntil: 'domcontentloaded' })
  await page.waitForSelector(board.root, { timeout: 25000 })
  await page.waitForTimeout(4000)
  if (key === 'hmi') {
    out.hmi = await page.evaluate(PROBE)
    mkdirSync(OUT, { recursive: true })
    await page.screenshot({ path: `${OUT}/${TAG}-hmi-2k.png` })
  } else {
    out.central = await page.evaluate(() => {
      const header = document.querySelector('.tech-header-wrapper')
      return { headerHeight: header ? header.offsetHeight : null }
    })
    mkdirSync(OUT, { recursive: true })
    await page.screenshot({ path: `${OUT}/${TAG}-central-2k.png` })
  }
}

mkdirSync(OUT, { recursive: true })
writeFileSync(`${OUT}/${TAG}.json`, JSON.stringify(out, null, 2))
console.log(JSON.stringify(out, null, 2))
await browser.close()
