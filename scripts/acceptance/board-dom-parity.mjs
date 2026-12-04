#!/usr/bin/env node
/**
 * 全看板「渲染 DOM 指纹」前后对比 —— 用于证明一次改动没有影响**其它**看板。
 *
 * 与 `reviewed-chunk-parity.mjs` 的关系：
 *   - chunk-parity 走**构建产物**（更强：逐字节），但只覆盖 5 个已过审看板；
 *   - 本脚本走**真实浏览器渲染**，覆盖 Mock 能跑起来的所有看板（含已过审的 16 主板维修），
 *     对每个元素记录 tag/class/几何/文本 → 归一化后逐条比对，任何一处版面漂移都会被指出来。
 *
 * 归一化（避免假红）：日期时间类文本替换成 `<T>`、矩形四舍五入到 0.5px、忽略行内 style 的
 * 无用字段。刻意**不**忽略行内 style 的宽高，那正是版面证据。
 *
 * 用法：
 *   node scripts/acceptance/board-dom-parity.mjs \
 *     --before=http://127.0.0.1:5398 --after=http://127.0.0.1:5299 --viewports=2k
 */
import { mkdirSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { arg, launch, VIEWPORTS } from './lib.mjs'

const BEFORE = (arg('before', '') || '').replace(/\/$/, '')
const AFTER = (arg('after', '') || '').replace(/\/$/, '')
if (!BEFORE || !AFTER) throw new Error('必须同时给 --before=<url> 与 --after=<url>')
const VIEWPORT_NAMES = (arg('viewports', '2k') || '2k').split(',').map((value) => value.trim()).filter(Boolean)
const OUT = resolve(arg('out', 'artifacts/board-dom-parity'))

/** Mock 模式可直连的看板（URL 取自 docs/mock-mode.md；已过审看板标 reviewed）。 */
const ROUTES = [
  { id: '16-mainboard-repair', reviewed: true, path: '/motherboard-repair?routeId=KBN16_HZ_MD3_TS' },
  { id: '04-smt-material-deduction', path: '/smt-material-deduction?routeId=KBN04_HZ_SMT_23S03_A' },
  { id: '04-board-test-status', path: '/board-test-status?routeId=hz~23T05&base=%E6%83%A0%E5%B7%9E&department=%E6%83%A0%E5%B7%9E-%E9%BE%99%E6%97%97-%E5%88%B6%E9%80%A0%E4%B8%89%E9%83%A8%E3%80%90%E4%B8%89%E6%9C%9F%E3%80%91&majorLine=%E5%88%B6%E9%80%A0%E4%B8%89%E9%83%A8&workshop=%E6%9D%BF%E6%B5%8B%E8%BD%A6%E9%97%B4&line=23T05&mode=%E6%98%8E%E7%BB%86%E7%89%88' },
  { id: '03-stencil-status', path: '/stencil-status?accountSet=%E6%83%A0%E5%B7%9E-%E9%BE%99%E6%97%97-%E5%88%B6%E9%80%A0%E4%B8%89%E9%83%A8%E3%80%90%E4%BA%8C%E6%9C%9F%E3%80%91&base=%E6%83%A0%E5%B7%9E&line=24S04&workshop=SMT%E4%BA%8C%E8%BD%A6%E9%97%B4' },
  { id: '08-key-personnel-attendance', path: '/key-personnel-attendance?routeId=KBN08_HZ_SMT&base=%E6%83%A0%E5%B7%9E&accountSet=%E6%83%A0%E5%B7%9E-%E9%BE%99%E6%97%97-%E5%88%B6%E9%80%A0%E4%B8%89%E9%83%A8%E3%80%90%E4%BA%8C%E6%9C%9F%E3%80%91' },
  { id: '05-production-process-wip', path: '/production-process-wip?routeId=KBN05_LCT_MESSMT_SMT2_34S08' },
  { id: '07-personnel-qualification', path: '/personnel-qualification?routeId=KBN07_HZ_SMT_23S03' },
  { id: '09-equipment-maintenance', path: '/equipment-maintenance?routeId=KBN09_HZ_MD3-day' },
  { id: '03-central-control', path: '/central-control?routeId=kbn03-hz-md1-longcheer&customer=%E9%80%9A%E7%94%A8&base=hz&accountSet=%E6%83%A0%E5%B7%9E-%E9%BE%99%E6%97%97-%E5%88%B6%E9%80%A0%E4%B8%80%E9%83%A8%E3%80%90%E4%BA%8C%E6%9C%9F4%E6%A5%BC%E3%80%91&workshop=FA6(%E7%BB%84%E8%A3%85)' },
  { id: '03-packaging-production', path: '/packaging-production?routeId=kbn03-hz-smt-demoCustomer~SMT2&customer=%E5%B0%8F%E7%B1%B3&base=hz&accountSet=%E6%83%A0%E5%B7%9E-%E9%BE%99%E6%97%97-%E5%88%B6%E9%80%A0%E4%B8%89%E9%83%A8%E3%80%90%E4%BA%8C%E6%9C%9F%E3%80%91&department=%E6%83%A0%E5%B7%9E-%E9%BE%99%E6%97%97-%E5%88%B6%E9%80%A0%E4%B8%89%E9%83%A8%E3%80%90%E4%BA%8C%E6%9C%9F%E3%80%91&workshop=SMT2(%E8%B4%B4%E7%89%87)' },
  { id: '01-line-body-smt', path: '/line-body?processSection=SMT&line=24S04&date=2026-09-26&routeId=KBN01_LCT_MESSMT_SMT_24S04' },
  { id: '01-smt-patch', path: '/smt-patch?processSection=SMT&line=24S04&date=2026-09-26&routeId=KBN01_LCT_MESSMT_SMT_24S04' },
  { id: '13-assembly-work-order', path: '/assembly-work-order?routeId=KBN13_LCT_MES3HZB_ASSEMBLY&base=%E6%83%A0%E5%B7%9E&department=%E6%83%A0%E5%B7%9E-%E9%BE%99%E6%97%97-%E5%88%B6%E9%80%A0%E4%B8%80%E9%83%A8%E3%80%90%E4%B8%89%E6%9C%9F%E3%80%91&workshop=%E7%BB%84%E8%A3%85%E8%BD%A6%E9%97%B4&processSection=%E7%BB%84%E8%A3%85' },
]

const FINGERPRINT_FN = ({ dashboardOnly }) => {
  const round = (value) => Math.round(value * 2) / 2
  const TIME_RE = /(\d{4}[-/]\d{1,2}[-/]\d{1,2})|(\d{1,2}:\d{2}(:\d{2})?)|\d{2}:\d{2}:\d{2}/g
  /**
   * 归一化（避开假红）：
   *  1. 日期/时间文本 → `<T>`；
   *  2. 纯数字（含千分位/百分号/小数点）→ `<N>`：Mock 里部分值随时钟走，属数据噪声；
   *     这些单元格的**几何**仍在指纹里，所以版面漂移照样会被捉到；
   *  3. 时钟类元素（class 含 time/clock/date）的文字**与矩形**都打码 —— 它们的宽度本来就随
   *     `14:19:59 → 14:20:01` 的位数变化（实测 ±3px），不是布局回归。
   */
  const maskText = (value) => value
    .replace(TIME_RE, '<T>')
    .replace(/[\d][\d,.\s]*%?/g, '<N>')
    .replace(/\s+/g, ' ')
    .trim()
  const isLiveClock = (el) => /time|clock|date/i.test(el.className && typeof el.className === 'string' ? el.className : '')
  /**
   * 时钟元素**及其全部祖先**打码：祖先（如 `header-right-actions`）的宽度由内部时钟文本决定，
   * 实测随 `14:19:59 → 14:20:01` 抖 ±3px。只给时钟自己打码会把这些祖先误报成版面回归。
   * 代价：顶部 header 区域的几何不再入指纹（它是全仓共享 chrome，由其它契约测试守着）。
   */
  const liveNodes = new Set()
  const markLive = (el) => {
    let node = el
    while (node) {
      liveNodes.add(node)
      node = node.parentElement
    }
  }
  for (const el of document.querySelectorAll('time, [class*="time" i], [class*="clock" i], [class*="date" i]')) markLive(el)
  // 顶部 header chrome（含“数据加载时间”）整体打码：它随真实时钟抖动，不是看板正文版面。
  for (const el of document.querySelectorAll('.tech-header-wrapper, .tech-header, .dashboard-header')) markLive(el)
  const root = dashboardOnly
    ? (document.querySelector('[data-dashboard-kind]') || document.querySelector('#app') || document.body)
    : (document.querySelector('#app') || document.body)
  const out = []
  const walk = (el, depth) => {
    const style = getComputedStyle(el)
    const rect = el.getBoundingClientRect()
    const live = isLiveClock(el) || liveNodes.has(el)
    const own = [...el.childNodes]
      .filter((node) => node.nodeType === 3)
      .map((node) => maskText(node.textContent || ''))
      .filter(Boolean)
      .join(' ')
    out.push([
      depth,
      el.tagName.toLowerCase(),
      el.className && typeof el.className === 'string' ? el.className.trim() : '',
      live ? 0 : round(rect.x), live ? 0 : round(rect.y),
      live ? 0 : round(rect.width), live ? 0 : round(rect.height),
      style.display, style.textAlign, style.fontSize, style.overflow,
      live ? '' : own,
    ].join('|'))
    for (const child of el.children) walk(child, depth + 1)
  }
  walk(root, 0)
  return { url: location.href, dashboardKind: root.getAttribute?.('data-dashboard-kind') ?? null, nodeCount: out.length, nodes: out }
}

async function capture(browser, base, route, viewport) {
  const context = await browser.newContext({ viewport, deviceScaleFactor: 1 })
  const page = await context.newPage()
  const errors = []
  page.on('pageerror', (error) => errors.push(String(error.message ?? error).slice(0, 200)))
  await page.goto(`${base}/login`, { waitUntil: 'domcontentloaded' })
  await page.evaluate(() => window.localStorage.setItem('mioc-auth-snapshot', JSON.stringify({
    token: 'mock-token', scopeSelected: true, activeScope: {}, userProfile: { displayName: 'Mock', permissions: [] },
  })))
  await page.goto(`${base}${route.path}`, { waitUntil: 'domcontentloaded', timeout: 60000 })
  await page.waitForTimeout(4000)
  const fingerprint = await page.evaluate(FINGERPRINT_FN, { dashboardOnly: false })
  const bodyText = await page.evaluate(() => (document.querySelector('#app')?.textContent || '').replace(/\s+/g, ' ').trim().slice(0, 120))
  await context.close()
  return { fingerprint, errors, bodyText }
}

const failures = []
const report = { generatedAt: new Date().toISOString(), before: BEFORE, after: AFTER, viewports: {}, failures }

for (const viewportName of VIEWPORT_NAMES) {
  const viewport = VIEWPORTS[viewportName]
  if (!viewport) throw new Error(`未知视口 ${viewportName}`)
  const { browser } = await launch({ viewport })
  const entries = []
  for (const route of ROUTES) {
    const before = await capture(browser, BEFORE, route, viewport)
    const after = await capture(browser, AFTER, route, viewport)
    const b = before.fingerprint.nodes
    const a = after.fingerprint.nodes
    const diff = []
    const max = Math.max(b.length, a.length)
    for (let i = 0; i < max; i += 1) {
      if (b[i] !== a[i]) diff.push({ index: i, before: b[i] ?? null, after: a[i] ?? null })
      if (diff.length >= 12) break
    }
    const same = b.length === a.length && diff.length === 0
    const entry = {
      route: route.id,
      reviewed: Boolean(route.reviewed),
      expectedPath: route.path,
      beforeUrl: before.fingerprint.url,
      afterUrl: after.fingerprint.url,
      beforeNodes: b.length,
      afterNodes: a.length,
      identical: same,
      beforeSample: before.bodyText,
      afterSample: after.bodyText,
      diff,
    }
    entries.push(entry)
    const label = `${viewportName} ${route.id}${route.reviewed ? ' [已过审]' : ''}`
    if (same) {
      console.log(`[SAME] ${label} (${b.length} 节点)`)
    } else {
      console.log(`[DIFF] ${label}: 节点 ${b.length} → ${a.length}，首处差异 #${diff[0]?.index}`)
      console.log(`       before: ${diff[0]?.before}`)
      console.log(`       after : ${diff[0]?.after}`)
      failures.push(`${label} 渲染指纹不一致：${diff.length} 处`)
    }
  }
  report.viewports[viewportName] = entries
  await browser.close()
}

mkdirSync(OUT, { recursive: true })
const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19)
const file = resolve(OUT, `report-${stamp}.json`)
writeFileSync(file, `${JSON.stringify(report, null, 2)}\n`)
console.log(`\n[artifact] ${file}`)
if (failures.length) {
  console.log(`\n全看板 DOM 指纹对比：${failures.length} 个看板/视口不一致`)
  process.exitCode = 1
} else {
  console.log(`\n全看板 DOM 指纹对比：${ROUTES.length * VIEWPORT_NAMES.length} 组全部一致`)
}
