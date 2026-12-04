#!/usr/bin/env node
/**
 * 人员资质看板（KBN-07 / personnel_qualification）原型对齐验收。
 *
 * 背景
 * ----
 * 客户反馈「人员资质看板与蓝图差距很大，留白多、内容不饱满」（0926 台账 #55）。
 * 根因不是配色，而是**几何换算缺失**：蓝图工程跑在 1652×840 的设计画布上，
 * 由 ScreenLayout 按 (2560/1652, 1440/840) 双轴缩放；而本仓库统一到 2K 画布
 * （2560×1440）原生渲染后，历史实现把蓝图里的 240px / 150px / 68×100 等
 * **设计像素直接当 2K 像素用**，于是
 *   · 顶部两区只占屏高 16.7% / 10.4%（原型 28.6% / 17.9%）
 *   · 卡片带、字号只有原型的一半，底部被迫拉长 → 大面积留白
 * 另外历史实现把「关键人员信息详情」拆成两个带标题的分区，原型是**单区卡片带**。
 *
 * 本脚本做什么
 * -----------
 * 1) 在 2560×1440 下量测结构元素的 getBoundingClientRect，与**蓝图工程在本机实测的
 *    同一批数值**（见 PROTOTYPE_BASELINE）比对，容差 ±6px。
 * 2) 断言「与原型一致的结构决定」：单区 11 列卡片带、无分组标题、多岗位卡片无头像。
 * 3) 断言字号换算、无文档级溢出。
 * 4) 在 2K / FHD / WXGA / HD 四个分辨率截图（人眼复核），产物落 artifacts/pq-parity/。
 *
 * 用法
 * ----
 *   node scripts/acceptance/personnel-qualification-parity.mjs [--base=http://127.0.0.1:5199]
 * 默认 base 是 mock 开发服务器（`npm run dev:mock -- --port 5199`），因为本脚本不需要真实后端。
 */

import { mkdirSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { resolve } from 'node:path'

const require = createRequire(import.meta.url)
const { chromium } = require('/Users/developer/Documents/ppt/work/node_modules/playwright')
const EXECUTABLE =
  '/Users/developer/Library/Caches/ms-playwright/chromium_headless_shell-1217/chrome-headless-shell-mac-arm64/chrome-headless-shell'

const arg = (name, fallback) => {
  const hit = process.argv.find((value) => value.startsWith(`--${name}=`))
  return hit ? hit.slice(name.length + 3) : fallback
}

const BASE = arg('base', process.env.ACC_BASE ?? 'http://127.0.0.1:5199').replace(/\/$/, '')
const ROUTE = '/personnel-qualification?routeId=KBN07_HZ_SMT_23S03'
const OUT_DIR = resolve(process.cwd(), 'artifacts/pq-parity')

/** 蓝图工程（realtime-dashboard(蓝图)）在本机 2560×1440 下实测的 viewport 像素。 */
const PROTOTYPE_BASELINE = {
  kpiCard: { w: 622.2, h: 411.4 },
  personnelCards: { w: 575.7, h: 387.4 },
  personCard: { w: 286.3, h: 192 },
  personPhoto: { w: 105.4, h: 171.4 },
  sectionTitle: { h: 58.3 },
  metrics: { h: 56.9 },
  gauge: { h: 268.8 },
  detailCards: { w: 1538.8 },
  detailCard: { w: 137.1, h: 229.7 },
  detailAvatar: { w: 137.1, h: 137.1 },
  detailInfo: { w: 137.1, h: 92.6 },
  matrix: { w: 866.2 },
  matrixCell: { w: 278.9 },
  matrixPerson: { h: 116.1 },
  matrixPos: { h: 165.8 },
  noticeBox: { h: 174.9 },
}
/** 固定行高（与页头无关），必须严格对齐。 */
const FIXED_ROWS = { topRow: 411.4, notice: 257.1 }
/**
 * 容差：`max(3px, 基线 × 1%)`。
 *
 * —— 为什么不是定值 6px：6px 在 sectionTitle(58.3) / metrics(56.9) 上等于 10%，
 *    足以掩盖「行高被改回去一个档位」这类回归。
 * —— 为什么不是定值 3px：宽元素（detailCards 1538.8）本来就有千分位的舍入与
 *    scrollbar 占位差异。
 * 实测本轮各项残差：追踪项均 ≤ 1.9px（除页头高度差导致的底部区高度，那些**不计入基线**）。
 */
const TOLERANCE_PX = 3
const TOLERANCE_RATIO = 0.01
const toleranceFor = (baselineValue) => Math.max(TOLERANCE_PX, baselineValue * TOLERANCE_RATIO)

/** 原型换算后的字号（设计值 × 1440/840 = 1.7143）。 */
const FONT_EXPECTATIONS = {
  sectionTitle: 24,
  personName: 31,
  personRole: 21,
  personPhone: 19,
  metricLabel: 19,
  metricValue: 31,
  noticeBox: 26,
  detailName: 19,
  detailPosition: 17,
  detailDays: 17,
  matrixStrong: 22,
  matrixPos: 19,
  detailLegend: 17,
}

const VIEWPORTS = [
  { name: '2k', width: 2560, height: 1440 },
  { name: 'fhd', width: 1920, height: 1080 },
  { name: 'wxga', width: 1366, height: 768 },
  { name: 'hd', width: 1280, height: 720 },
]

const MEASURE = () => {
  const selectors = {
    kpiCard: '.card-container.tech-card',
    personnelCards: '.personnel-cards',
    personCard: '.person-card',
    personPhoto: '.person-photo',
    sectionTitle: '.section-title',
    metrics: '.attendance-metrics',
    gauge: '.gauge-container',
    detailPanel: '.detail-panel',
    detailCards: '.detail-cards',
    detailCard: '.detail-card',
    detailAvatar: '.detail-avatar',
    detailInfo: '.detail-info',
    matrix: '.detail-matrix',
    matrixCell: '.detail-matrix-cell',
    matrixPerson: '.detail-matrix-person',
    matrixPos: '.detail-matrix-position',
    noticeBox: '.notice-text-box',
    topRow: '.top-section',
    notice: '.middle-section',
  }
  const rects = {}
  for (const [key, selector] of Object.entries(selectors)) {
    const element = document.querySelector(selector)
    if (!element) {
      rects[key] = null
      continue
    }
    const box = element.getBoundingClientRect()
    rects[key] = {
      x: Number(box.left.toFixed(1)),
      y: Number(box.top.toFixed(1)),
      w: Number(box.width.toFixed(1)),
      h: Number(box.height.toFixed(1)),
    }
  }
  const fontOf = (selector) => {
    const element = document.querySelector(selector)
    return element ? Number.parseFloat(getComputedStyle(element).fontSize) : null
  }
  const gridColumnsOf = (selector) => {
    const element = document.querySelector(selector)
    return element ? getComputedStyle(element).gridTemplateColumns.trim().split(/\s+/).length : null
  }
  return {
    rects,
    fonts: {
      sectionTitle: fontOf('.section-title'),
      personName: fontOf('.person-name'),
      personRole: fontOf('.person-role'),
      personPhone: fontOf('.person-phone'),
      metricLabel: fontOf('.attendance-metric__label'),
      metricValue: fontOf('.attendance-metric__value'),
      noticeBox: fontOf('.notice-text-box'),
      detailName: fontOf('.detail-name'),
      detailPosition: fontOf('.detail-position'),
      detailDays: fontOf('.detail-days'),
      matrixStrong: fontOf('.detail-matrix-person strong'),
      matrixPos: fontOf('.detail-matrix-position'),
      detailLegend: fontOf('.detail-legend'),
    },
    structure: {
      detailCardsColumns: gridColumnsOf('.detail-cards'),
      detailCardCount: document.querySelectorAll('.detail-card').length,
      legacyGroupTitles: document.querySelectorAll('.detail-personnel-group__title').length,
      legacyGroups: document.querySelectorAll('.detail-personnel-groups').length,
      matrixPhotos: document.querySelectorAll('.detail-matrix-photo').length,
      matrixPhotoImages: document.querySelectorAll('.detail-matrix-cell img').length,
      personCards: document.querySelectorAll('.person-card').length,
      noticeLines: document.querySelectorAll('.notice-text-line').length,
      placeholderLeaderNames: [...document.querySelectorAll('.person-name')].filter((node) => node.textContent.trim() === '—').length,
    },
    overflow: {
      docW: document.documentElement.scrollWidth,
      docH: document.documentElement.scrollHeight,
      winW: window.innerWidth,
      winH: window.innerHeight,
      scrollablePanels: [...document.querySelectorAll('.tech-card, .main-content')]
        .filter((node) => node.scrollHeight > node.clientHeight + 2 || node.scrollWidth > node.clientWidth + 2)
        .map((node) => node.className),
    },
  }
}

/** dev 模式下可读到 ECharts 真实 option，用来断言放大后的表盘字号确实落到画布上。 */
const READ_GAUGE_OPTION = async () => {
  // 探测用的动态 import 只在 Vite dev server 上可用；build 产物访问该路径会 404，
  // 那条 404 不是业务缺陷，所以先判断是否跑在 dev server 上，build 下直接跳过。
  const devServer = [...document.scripts].some((script) => script.src.includes('/@vite/client'))
  if (!devServer) return { available: false, reason: 'build artifact (no vite dev client)' }
  try {
    const mod = await import('/src/plugins/echarts.ts')
    const host = document.querySelector('.gauge-container .base-chart, .gauge-container > div')
    if (!host) return { available: false, reason: 'gauge host missing' }
    const instance = mod.echarts.getInstanceByDom(host)
    if (!instance) return { available: false, reason: 'echarts instance missing' }
    const option = instance.getOption()
    const series = Array.isArray(option.series) ? option.series[0] : null
    return {
      available: true,
      detailFontSize: series?.detail?.fontSize ?? null,
      axisLabelFontSize: series?.axisLabel?.fontSize ?? null,
      axisLineWidth: series?.axisLine?.lineStyle?.width ?? null,
    }
  } catch (error) {
    return { available: false, reason: String(error) }
  }
}

const failures = []
const notes = []
const check = (ok, message) => {
  if (!ok) failures.push(message)
}

mkdirSync(OUT_DIR, { recursive: true })
const REPORT_PATH = resolve(OUT_DIR, 'report.json')
/**
 * 先写一份「未完成」占位报告。
 * 否则中途超时/崩溃（例如 waitForSelector 超时）时，磁盘上会留着上一轮的 `pass: true`，
 * 后来人看到的就是一个假的绿灯。
 */
writeFileSync(
  REPORT_PATH,
  `${JSON.stringify({ generatedAt: new Date().toISOString(), status: 'running', base: BASE, route: ROUTE, pass: false }, null, 2)}\n`,
)
const browser = await chromium.launch({ executablePath: EXECUTABLE })
const page = await browser.newPage({ viewport: { width: 2560, height: 1440 } })
const consoleErrors = []
page.on('console', (message) => {
  if (message.type() === 'error') consoleErrors.push(message.text())
})
page.on('pageerror', (error) => consoleErrors.push(String(error)))

await page.goto(`${BASE}/login`, { waitUntil: 'domcontentloaded' })
await page.evaluate(() =>
  localStorage.setItem(
    'mioc-auth-snapshot',
    JSON.stringify({ token: 'mock', scopeSelected: true, activeScope: {}, userProfile: { displayName: 'Mock', permissions: [] } }),
  ),
)
await page.goto(`${BASE}${ROUTE}`, { waitUntil: 'domcontentloaded' })
await page.waitForSelector('.detail-cards .detail-card', { timeout: 15000 })
await page.waitForTimeout(1800)

const measured = await page.evaluate(MEASURE)
const gauge = await page.evaluate(READ_GAUGE_OPTION)

// 1) 结构：与原型一致
check(measured.structure.legacyGroups === 0, '关键人员信息详情仍是分组结构（存在 .detail-personnel-groups）')
check(measured.structure.legacyGroupTitles === 0, '关键人员信息详情仍有分组标题（存在 .detail-personnel-group__title）')
check(measured.structure.detailCardsColumns === 11, `卡片带列数应为 11（原型），实际 ${measured.structure.detailCardsColumns}`)
check(measured.structure.matrixPhotos === 0, '多岗位卡片仍带头像元素（原型没有）')
check(measured.structure.matrixPhotoImages === 0, '多岗位卡片仍渲染 <img>（原型没有）')
check(measured.structure.personCards === 4, `班组角色卡应为 4 张，实际 ${measured.structure.personCards}`)
check(measured.structure.placeholderLeaderNames === 0, '班组角色卡仍有「—」占位（身份识别未命中）')
check(measured.structure.noticeLines >= 1, '关键人员信息提示为空')

// 2) 结构几何：与蓝图实测值对齐（容差 max(3px, 基线×1%)）
for (const [key, baseline] of Object.entries(PROTOTYPE_BASELINE)) {
  const actual = measured.rects[key]
  check(Boolean(actual), `${key} 未渲染`)
  if (!actual) continue
  if (baseline.w !== undefined) {
    const tolerance = toleranceFor(baseline.w)
    check(
      Math.abs(actual.w - baseline.w) <= tolerance,
      `${key} 宽 ${actual.w} 偏离原型 ${baseline.w}（容差 ${tolerance.toFixed(1)}）`,
    )
  }
  if (baseline.h !== undefined) {
    const tolerance = toleranceFor(baseline.h)
    check(
      Math.abs(actual.h - baseline.h) <= tolerance,
      `${key} 高 ${actual.h} 偏离原型 ${baseline.h}（容差 ${tolerance.toFixed(1)}）`,
    )
  }
}
for (const [key, expectedHeight] of Object.entries(FIXED_ROWS)) {
  const actual = measured.rects[key]
  check(Boolean(actual), `${key} 未渲染`)
  if (!actual) continue
  const tolerance = toleranceFor(expectedHeight)
  check(
    Math.abs(actual.h - expectedHeight) <= tolerance,
    `${key} 高 ${actual.h} 偏离原型固定行高 ${expectedHeight}（容差 ${tolerance.toFixed(1)}）`,
  )
}

// 3) 字号
for (const [key, expected] of Object.entries(FONT_EXPECTATIONS)) {
  const actual = measured.fonts[key]
  check(actual === expected, `字号 ${key}=${actual}，期望 ${expected}（原型设计值 × 1.7143）`)
}

// 4) 表盘字号确实放大（dev 模式必须读到；build 产物该探测不可用，属预期）
if (gauge.available) {
  check(gauge.detailFontSize === 38, `表盘中心数值字号 ${gauge.detailFontSize}，期望 38`)
  check(gauge.axisLabelFontSize === 15, `表盘刻度字号 ${gauge.axisLabelFontSize}，期望 15`)
  check(gauge.axisLineWidth === 12, `表盘弧宽 ${gauge.axisLineWidth}，期望 12`)
} else if (gauge.reason?.startsWith('build artifact')) {
  notes.push(`表盘 option 未读到（${gauge.reason}）——build 产物下属预期，dev 下必须复核`)
} else {
  check(false, `dev 环境下表盘 option 探测失败：${gauge.reason}（该探测负责守住「表盘字号不得被压回主题原值」）`)
}

// 5) 无文档级溢出 / 无面板内滚动条
check(measured.overflow.docW <= measured.overflow.winW, `出现横向滚动：docW=${measured.overflow.docW} winW=${measured.overflow.winW}`)
check(measured.overflow.docH <= measured.overflow.winH, `出现纵向滚动：docH=${measured.overflow.docH} winH=${measured.overflow.winH}`)
check(measured.overflow.scrollablePanels.length === 0, `面板内容溢出：${measured.overflow.scrollablePanels.join(' | ')}`)
check(consoleErrors.length === 0, `控制台报错：${consoleErrors.slice(0, 3).join(' | ')}`)

// 6) 四分辨率截图（人眼复核 + 溢出复核）
const shots = []
for (const viewport of VIEWPORTS) {
  await page.setViewportSize({ width: viewport.width, height: viewport.height })
  await page.waitForTimeout(900)
  const info = await page.evaluate(() => ({
    docW: document.documentElement.scrollWidth,
    docH: document.documentElement.scrollHeight,
    winW: window.innerWidth,
    winH: window.innerHeight,
  }))
  check(info.docW <= info.winW && info.docH <= info.winH, `${viewport.name} 出现文档级滚动 ${JSON.stringify(info)}`)
  const file = resolve(OUT_DIR, `personnel-qualification-${viewport.name}.png`)
  await page.screenshot({ path: file })
  shots.push({ viewport: viewport.name, file, ...info })
}

const report = {
  generatedAt: new Date().toISOString(),
  status: failures.length === 0 ? 'passed' : 'failed',
  base: BASE,
  route: ROUTE,
  prototypeBaseline: PROTOTYPE_BASELINE,
  fixedRows: FIXED_ROWS,
  tolerance: { px: TOLERANCE_PX, ratio: TOLERANCE_RATIO },
  measured,
  gaugeOption: gauge,
  screenshots: shots,
  consoleErrors,
  notes,
  failures,
  pass: failures.length === 0,
}
writeFileSync(REPORT_PATH, `${JSON.stringify(report, null, 2)}\n`)

await browser.close()

for (const note of notes) console.warn(`[pq-parity] 说明：${note}`)
if (failures.length > 0) {
  for (const failure of failures) console.error(`[pq-parity] ✗ ${failure}`)
  console.error(`[pq-parity] 失败 ${failures.length} 项；报告 ${REPORT_PATH}`)
  process.exit(1)
}
console.log(`[pq-parity] 通过：结构/几何/字号/溢出/控制台 全部符合原型基线`)
console.log(`[pq-parity] 报告 ${REPORT_PATH}；截图 ${shots.length} 张`)
