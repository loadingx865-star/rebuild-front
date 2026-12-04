#!/usr/bin/env node
/**
 * KBN15 板测制程段测试状态监控看板：真实后端截图 + 布局度量（原型对齐用）。
 *
 * 用法：
 *   ACC_USER=admin ACC_PASS=*** node scripts/acceptance/kbn15-shot.mjs \
 *     --base=http://127.0.0.1:4180 --out=artifacts/kbn15-align \
 *     [--modes=明细版,简化版] [--viewports=2k,fhd,wxga,hd] [--route=KBN15_...]
 */

import { writeFileSync } from 'node:fs'
import { arg, baseUrl, ensureDir, launch, login, discoverRoutes, BOARD_SPECS, VIEWPORTS } from './lib.mjs'

const BASE = baseUrl()
const OUT = ensureDir(arg('out', 'artifacts/kbn15-align'))
const MODES = (arg('modes', '明细版,简化版') || '').split(',').map((value) => value.trim()).filter(Boolean)
const VIEW_NAMES = (arg('viewports', '2k,fhd') || '').split(',').map((value) => value.trim()).filter(Boolean)
const account = process.env.ACC_USER ?? 'admin'
const MOCK = arg('mock', '') === 'true'
const password = process.env.ACC_PASS
if (!MOCK && !password) throw new Error('ACC_PASS 未设置（口令只从环境变量读取）')

const spec = BOARD_SPECS.find((item) => item.id === 'board-test-status')

/** Mock 模式：axios adapter 在内存里应答，没有真实网络响应可等，直接写入登录快照。 */
async function mockLogin(page, base) {
  await page.goto(`${base}/login`, { waitUntil: 'domcontentloaded' })
  await page.evaluate(() => {
    window.localStorage.setItem(
      'mioc-auth-snapshot',
      JSON.stringify({
        token: 'mock-token',
        tokenExpiresAt: null,
        scopeSelected: true,
        activeScope: {},
        userProfile: { displayName: 'Mock Admin', permissions: ['dashboard:view:board-test-status'] },
      }),
    )
  })
}

const MEASURE = () => {
  const rect = (element) => {
    if (!element) return null
    const box = element.getBoundingClientRect()
    return { x: Math.round(box.x), y: Math.round(box.y), w: Math.round(box.width), h: Math.round(box.height) }
  }
  const css = (element, props) => {
    if (!element) return null
    const style = getComputedStyle(element)
    const out = {}
    for (const prop of props) out[prop] = style.getPropertyValue(prop)
    return out
  }
  const rows = [...document.querySelectorAll('.board-test-status-table tbody tr')]
  const headerCells = [...document.querySelectorAll('.board-test-status-table thead th')]
  const table = document.querySelector('.board-test-status-table')
  const wrapper = document.querySelector('.table-wrapper')
  const sidebar = document.querySelector('.detail-sidebar')
  const panels = [...document.querySelectorAll('.detail-panel')].map((panel) => ({
    cls: panel.className,
    rect: rect(panel),
  }))
  return {
    href: location.href,
    mode: document.querySelector('[data-display-mode]')?.getAttribute('data-display-mode'),
    root: rect(document.querySelector('.tech-dashboard')),
    main: rect(document.querySelector('.main-content')),
    sidebar: rect(sidebar),
    table: rect(table),
    wrapper: rect(wrapper),
    headerFont: css(headerCells[0], ['font-size', 'font-weight', 'height', 'padding-left', 'padding-right']),
    headerTitles: headerCells.map((cell) => cell.innerText.trim()),
    headerRects: headerCells.map((cell) => rect(cell)),
    rowCount: rows.length,
    rowHeights: rows.slice(0, 4).map((row) => rect(row).h),
    firstCellFont: css(rows[0]?.querySelector('td'), ['font-size']),
    firstCellPadding: css(rows[0]?.querySelector('td'), ['padding-left', 'padding-right']),
    cellTexts: rows.slice(0, 3).map((row) => [...row.querySelectorAll('td')].map((cell) => cell.innerText.trim())),
    squaresPerRow: [...(rows[0]?.querySelectorAll('.history-squares .square') ?? [])].length,
    squareRect: rect(rows[0]?.querySelector('.history-squares .square')),
    gaugeCanvas: [...document.querySelectorAll('.yield-gauge-card canvas')].map((canvas) => rect(canvas)),
    staffCards: [...document.querySelectorAll('.detail-staff-card')].map((card) => ({
      rect: rect(card),
      photo: rect(card.querySelector('img')),
      name: card.querySelector('span')?.innerText ?? null,
    })),
    panels,
    docOverflowX: document.documentElement.scrollWidth - document.documentElement.clientWidth,
    overflow: [...document.querySelectorAll('*')]
      .filter((element) => element.scrollWidth - element.clientWidth > 4 && element.clientWidth > 60)
      .slice(0, 10)
      .map((element) => ({
        tag: element.tagName.toLowerCase(),
        cls: String(element.className || '').slice(0, 70),
        overflow: element.scrollWidth - element.clientWidth,
      })),
  }
}

const { browser, page, state } = await launch({ viewport: VIEWPORTS['2k'] })
try {
  let token = null
  let snapshot = null
  if (arg('mock', '') === 'true') {
    await mockLogin(page, BASE)
  } else {
    const result = await login(page, BASE, account, password)
    snapshot = result.snapshot
    token = result.token
  }
  const catalog = token ? await discoverRoutes(BASE, token, [spec]) : { [spec.code]: { status: 0, count: 0, picked: null } }
  const picked = catalog[spec.code]?.picked
  const explicit = arg('route', '')
  const routeId = explicit || picked?.routeId
  if (!routeId) throw new Error('未找到 KBN15 路由')
  const report = { base: BASE, routeId, catalog: catalog[spec.code], modes: {} }
  for (const mode of MODES) {
    report.modes[mode] = {}
    for (const name of VIEW_NAMES) {
      const viewport = VIEWPORTS[name]
      await page.setViewportSize({ width: viewport.width, height: viewport.height })
      await page.goto(`${BASE}/board-test-status?routeId=${encodeURIComponent(routeId)}&mode=${encodeURIComponent(mode)}`, {
        waitUntil: 'domcontentloaded',
        timeout: 60000,
      })
      await page
        .waitForFunction(() => !!document.querySelector('.tech-dashboard') || !!document.querySelector('.dashboard-error'), null, { timeout: 20000 })
        .catch(() => {})
      await page.waitForTimeout(Number(arg('settle', '2500')))
      const metrics = await page.evaluate(MEASURE)
      const shot = `${OUT}/kbn15-${mode}-${name}.png`
      await page.screenshot({ path: shot, fullPage: false }).catch(() => {})
      report.modes[mode][name] = { metrics, shot }
    }
  }
  report.consoleErrors = state.consoleErrors.slice(0, 20)
  report.apiErrors = state.apiErrors.slice(0, 20)
  report.authSnapshotLength = snapshot?.length ?? 0
  const file = `${OUT}/report.json`
  writeFileSync(file, JSON.stringify(report, null, 2))
  console.log(`report: ${file}`)
} finally {
  await browser.close().catch(() => {})
}
