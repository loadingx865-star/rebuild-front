#!/usr/bin/env node
/**
 * 关键岗位人员看板（KBN-08 / key_personnel_attendance）0923 台账三条问题回归。
 *
 * 对应客户台账（`制造制造看板重构_问题_0926.xlsx`）「关键岗位人员看板」三行，
 * 内部编号 R31 / R32 / R33（见 `docs/issues-20260924.md` §13）：
 *
 *   R31 补齐 6 个汇总数字（图形展示 1 线体出勤数汇总 + 图形展示 2 人员出勤数汇总）
 *   R32 线体实时明细「状态列」只保留 满勤 / 缺勤 两类；去掉无用的「暂无数据」占位
 *   R33 人力堆叠分析线体 > 16 条时横轴不挤压：图下左右滑动按钮
 *       （2026-10-21 用户改口径：底部滚动条要像 CSS overflow:auto 那样把柱图「拖出来」，
 *        不是 dataZoom 范围滑块；Y 轴固定不动 —— 见 `test:kbn08-workforce-scroll`）
 *   R66 字号层级统一（0929 用户）：同一层级的区块标题同号（30px）；汇总块标题 22 / 图例 26·30 / 辅助字 ≥20；
 *       柱状图 canvas 文字与线体实时明细（表体 / 胶囊 / 出勤率）均以明细表头字号（22px）为基准
 *   R64 状态分布改为上下两张两分类环形图（满勤/缺勤 + 出勤/缺勤），柱宽随线体数自适应
 *       （旧版三级环形图 一般缺勤/严重缺勤 已按 0929 客户要求取消）
 *
 * 本脚本把这些结论固化成可重复执行的 DOM/option 断言，避免「口头已交付」。
 *
 * 用法：
 *   node scripts/acceptance/kbn08-issues.mjs [--base=http://127.0.0.1:5199]
 * 默认 base 是 mock 开发服务器（`npm run dev:mock -- --port 5199`）。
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
const ROUTE = '/key-personnel-attendance?routeId=KBN08_HZ_SMT'
const OUT_DIR = resolve(process.cwd(), 'artifacts/kbn08-issues')
const WORKFORCE_VISIBLE_LINE_COUNT = 16

const failures = []
const notes = []
const check = (ok, message) => {
  if (!ok) failures.push(message)
}

const COLLECT = () => {
  const text = (selector) => document.querySelector(selector)?.textContent?.replace(/\s+/g, ' ').trim() ?? null

  const summaryCards = [...document.querySelectorAll('.summary-card')].map((card) => ({
    label: card.querySelector('.summary-card__label')?.textContent?.trim() ?? '',
    value: card.querySelector('.summary-card__value')?.textContent?.replace(/\s+/g, '') ?? '',
    note: card.querySelector('.summary-card__note')?.textContent?.replace(/\s+/g, ' ').trim() ?? '',
  }))

  const readStatusBlock = (blockId) => {
    const block = document.querySelector(`[data-status-block="${blockId}"]`)
    if (!block) return null
    return {
      title: block.querySelector('.status-block__title')?.textContent?.trim() ?? '',
      centerValue: Number(block.querySelector('.status-chart-center strong')?.textContent?.trim() ?? 'NaN'),
      centerLabel: block.querySelector('.status-chart-center span')?.textContent?.trim() ?? '',
      items: [...block.querySelectorAll('.status-item')].map((item) => ({
        label: item.querySelector('span')?.textContent?.trim() ?? '',
        value: Number(item.querySelector('strong')?.textContent?.trim() ?? 'NaN'),
      })),
    }
  }
  const statusBlocks = {
    lines: readStatusBlock('lines'),
    personnel: readStatusBlock('personnel'),
  }

  const detailRows = [...document.querySelectorAll('.detail-table-wrap .detail-table tbody tr')].map((row) =>
    [...row.querySelectorAll('td')].map((cell) => cell.textContent.replace(/\s+/g, ' ').trim()),
  )
  const headerCells = [...document.querySelectorAll('.detail-table-header thead th')].map((cell) => cell.textContent.trim())
  const statusIndex = headerCells.indexOf('状态')
  const requiredIndex = headerCells.indexOf('需求')
  const actualIndex = headerCells.indexOf('实到')
  const detailAggregates = detailRows.reduce(
    (acc, cells) => {
      const required = Number(cells[requiredIndex])
      const actual = Number(cells[actualIndex])
      if (!Number.isFinite(required) || !Number.isFinite(actual)) return acc
      acc.required += required
      acc.actual += actual
      acc.shortage += Math.max(required - actual, 0)
      acc.surplus += Math.max(actual - required, 0)
      acc.rows += 1
      return acc
    },
    { required: 0, actual: 0, shortage: 0, surplus: 0, rows: 0 },
  )

  /** R66：字号层级（0929 用户「各层级字体样式大小需进行一个统一」）。 */
  const fontOf = (selector) => {
    const node = document.querySelector(selector)
    return node ? getComputedStyle(node).fontSize : null
  }
  const fontsOf = (selector) =>
    [...document.querySelectorAll(selector)].map((node) => getComputedStyle(node).fontSize)
  const fonts = {
    // ① 同一层级的 7 个区块标题：4 张 KPI 卡标签 + 3 个面板标题
    blockTitles: [...fontsOf('.summary-card__label'), ...fontsOf('.analysis-panel .panel-heading h2')],
    // ② 状态分布的两个汇总块标题
    summaryBlockTitles: fontsOf('.status-block__title'),
    // ③ 状态图例（满勤/缺勤 · 出勤/缺勤）标签与对应值
    statusLabels: fontsOf('.status-item > span'),
    statusValues: fontsOf('.status-item strong'),
    // ④ 表格基准字号：柱图图例 / 明细表头 / 表体 / 胶囊 / 出勤率
    chartLegend: fontsOf('.workforce-panel .chart-legend span'),
    tableHeader: fontsOf('.detail-table-header .detail-table th'),
    tableBody: fontsOf('.detail-table-wrap .detail-table td'),
    badge: fontsOf('.detail-table-wrap .status-badge'),
    rateValue: fontsOf('.detail-table-wrap .rate-value'),
    donutCenterLabel: fontsOf('.status-chart-center span'),
    // ⑤ 辅助字 / 控件（本看板字号下限）
    filterSwitch: fontsOf('.detail-panel .filter-switch button'),
  }

  return {
    title: text('.tech-title'),
    bodyText: document.body.innerText,
    summaryCards,
    statusBlocks,
    panelHeadings: [...document.querySelectorAll('.panel-heading h2')].map((node) => node.textContent.trim()),
    detailHeaderCells: headerCells,
    detailStatusValues: [...new Set(detailRows.map((cells) => cells[statusIndex]).filter(Boolean))],
    detailRowCount: detailRows.length,
    detailAggregates,
    fonts,
    workforcePager: {
      // 2026-10-21 用户要求删除这组页码按钮：只保留存在性，用来断言「确实没了」。
      exists: Boolean(document.querySelector('.workforce-pager')),
      position: text('.workforce-pager__position'),
      buttons: [...document.querySelectorAll('.workforce-pager__btn')].length,
    },
    workforceAxisLabels: (() => {
      // 柱图画布（不是左侧固定轴画布）：滚动视口里的那一张。
      const host = document.querySelector('.workforce-chart .horizontal-scrolling-chart__viewport .base-chart, .workforce-chart-wrap > div')
      return host ? host.getAttribute('data-axis-labels') : null
    })(),
    /**
     * R33′（用户 2026-10-21）：横向浏览改成原生滚动后，除了位置提示，还要守住结构：
     * Y 轴画布与滚动视口必须是兄弟节点（轴不在滚动容器里 → 滚动时轴留在原位），
     * 线体超过一屏时画布必须真的撑宽（scrollWidth > clientWidth）。
     */
    workforceScroll: (() => {
      const root = document.querySelector('.workforce-panel .workforce-chart')
      if (!root) return { exists: false }
      const viewport = root.querySelector('.horizontal-scrolling-chart__viewport')
      const axis = root.querySelector('.horizontal-scrolling-chart__axis')
      const canvas = root.querySelector('.horizontal-scrolling-chart__canvas')
      return {
        exists: true,
        hasViewport: Boolean(viewport),
        hasAxisColumn: Boolean(axis),
        axisInsideViewport: Boolean(viewport && viewport.querySelector('.horizontal-scrolling-chart__axis')),
        hasScrollbar: Boolean(root.querySelector('.horizontal-scrolling-chart__scrollbar')),
        scrollWidth: viewport ? viewport.scrollWidth : 0,
        clientWidth: viewport ? viewport.clientWidth : 0,
        canvasWidth: canvas ? Math.round(canvas.getBoundingClientRect().width) : 0,
        // 滚动条带：外套组件把带高写在这个 CSS 变量上（画布内容盒据此缩小）。
        scrollbarBand: Number.parseFloat(
          getComputedStyle(root).getPropertyValue('--horizontal-scrolling-chart-scrollbar-band'),
        ) || 0,
        // 滑块与面板底边的距离：太贴底部就是用户 2026-10-21 反馈的问题。
        scrollbarGap: (() => {
          const bar = root.querySelector('.horizontal-scrolling-chart__scrollbar')
          const panel = root.closest('.workforce-panel')
          if (!bar || !panel) return null
          const barRect = bar.getBoundingClientRect()
          const panelRect = panel.getBoundingClientRect()
          return Math.round(panelRect.bottom - barRect.bottom)
        })(),
        // 画布（含旋转标签）与滑块的距离：小于 0 说明滑块压住了标签。
        canvasToBarGap: (() => {
          const bar = root.querySelector('.horizontal-scrolling-chart__scrollbar')
          const canvas = root.querySelector('.horizontal-scrolling-chart__canvas')
          if (!bar || !canvas) return null
          return Math.round(bar.getBoundingClientRect().top - canvas.getBoundingClientRect().bottom)
        })(),
      }
    })(),
    legendLabels: [...document.querySelectorAll('.chart-legend span')].map((node) => node.textContent.trim()),
    overflow: {
      docW: document.documentElement.scrollWidth,
      docH: document.documentElement.scrollHeight,
      winW: window.innerWidth,
      winH: window.innerHeight,
    },
  }
}

/** 柱图画布的宿主选择器：滚动视口里那张（左侧固定轴画布是另一张 `base-chart`）。 */
const WORKFORCE_BARS_SELECTOR = '.workforce-chart .horizontal-scrolling-chart__viewport .base-chart'

/** dev 模式下读 ECharts 真实 option：是否还有 dataZoom / 横轴是否全量 / 空态 graphic。 */
const READ_OPTIONS = async () => {
  // 探测用的动态 import 只在 Vite dev server 上可用；build 产物会 404，先判断环境。
  const devServer = [...document.scripts].some((script) => script.src.includes('/@vite/client'))
  if (!devServer) return { available: false, reason: 'build artifact (no vite dev client)' }
  try {
    const mod = await import('/src/plugins/echarts.ts')
    const readOne = (selector) => {
      const host = document.querySelector(selector)
      if (!host) return { available: false, reason: `missing host ${selector}` }
      const instance = mod.echarts.getInstanceByDom(host)
      if (!instance) return { available: false, reason: `missing instance ${selector}` }
      const option = instance.getOption()
      const firstSeries = Array.isArray(option.series) ? option.series[0] : null
      const xAxis = Array.isArray(option.xAxis) ? option.xAxis[0] : option.xAxis
      return {
        available: true,
        hasDataZoom: Array.isArray(option.dataZoom) && option.dataZoom.length > 0,
        dataZoomStartValue: option.dataZoom?.[0]?.startValue ?? null,
        dataZoomEndValue: option.dataZoom?.[0]?.endValue ?? null,
        xAxisData: Array.isArray(xAxis?.data) ? xAxis.data : [],
        seriesDataLength: Array.isArray(firstSeries?.data) ? firstSeries.data.length : null,
        seriesBarWidth: firstSeries?.barWidth ?? null,
        seriesBarMaxWidth: firstSeries?.barMaxWidth ?? null,
        // R66：canvas 文字量不到 computed style，只能读 option。
        fonts: {
          xAxisLabel: xAxis?.axisLabel?.fontSize ?? null,
          yAxisLabel: (Array.isArray(option.yAxis) ? option.yAxis[0] : option.yAxis)?.axisLabel?.fontSize ?? null,
          yAxisName: (Array.isArray(option.yAxis) ? option.yAxis[0] : option.yAxis)?.nameTextStyle?.fontSize ?? null,
          seriesLabel: firstSeries?.label?.fontSize ?? firstSeries?.data?.[0]?.label?.fontSize ?? null,
          dataZoom: option.dataZoom?.[0]?.textStyle?.fontSize ?? null,
        },
        graphicTexts: (Array.isArray(option.graphic) ? option.graphic : option.graphic ? [option.graphic] : [])
          .map((item) => item?.elements?.[0]?.style?.text ?? item?.style?.text ?? null)
          .filter(Boolean),
      }
    }
    return {
      available: true,
      workforce: readOne(WORKFORCE_BARS_SELECTOR),
      statusLines: readOne('[data-status-block="lines"] .base-chart, [data-status-block="lines"] .status-chart'),
      statusPersonnel: readOne('[data-status-block="personnel"] .base-chart, [data-status-block="personnel"] .status-chart'),
    }
  } catch (error) {
    return { available: false, reason: String(error) }
  }
}

mkdirSync(OUT_DIR, { recursive: true })
const REPORT_PATH = resolve(OUT_DIR, 'report.json')
// 先写「未完成」占位：中途崩溃时不会留下上一轮的 pass:true 假绿灯。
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
await page.waitForSelector('.detail-table-wrap .detail-table tbody tr', { timeout: 15000 })
await page.waitForTimeout(2000)

const dom = await page.evaluate(COLLECT)
const options = await page.evaluate(READ_OPTIONS)

// ── R31：6 个汇总数字（线体 3 + 人员 3） ────────────────────────────────
const labelOf = (name) => dom.summaryCards.find((card) => card.label === name) ?? null
const statusOf = (block, name) => block?.items.find((item) => item.label === name) ?? null
const linesBlock = dom.statusBlocks.lines
const personnelBlock = dom.statusBlocks.personnel

const totalLines = labelOf('当前运营线体')
const requiredPeople = labelOf('标准人力需求')
const actualPeople = labelOf('实际到岗人员')
const overallRate = labelOf('综合出勤达成率')
const fullLines = statusOf(linesBlock, '满勤')
const absentLines = statusOf(linesBlock, '缺勤')
const presentPeople = statusOf(personnelBlock, '出勤')
const absentPeople = statusOf(personnelBlock, '缺勤')

check(Boolean(totalLines), 'R31 缺「总线体数」（当前运营线体卡片）')
check(Boolean(fullLines), 'R31/R64 缺「满勤线体数」（线体出勤数汇总环形图）')
check(Boolean(absentLines), 'R31/R64 缺「缺勤线体数」（线体出勤数汇总环形图）')
check(Boolean(linesBlock), 'R64 缺「线体出勤数汇总」环形图（data-status-block="lines"）')
check(Boolean(personnelBlock), 'R64 缺「人员出勤数汇总」环形图（data-status-block="personnel"）')
check(Boolean(requiredPeople), 'R31 缺「标准总人数」（标准人力需求卡片）')
check(Boolean(actualPeople), 'R31 缺「出勤总人数」（实际到岗人员卡片）')
check(/缺勤总人数/.test(overallRate?.note ?? ''), 'R31 缺「缺勤总人数」')

const asInt = (value) => {
  const matched = String(value ?? '').match(/-?\d+/)
  return matched ? Number(matched[0]) : null
}
const totalLineCount = asInt(totalLines?.value)
const fullLineCount = fullLines?.value ?? null
const absentLineCount = absentLines?.value ?? null
const requiredPeopleCount = asInt(requiredPeople?.value)
const actualPeopleCount = asInt(actualPeople?.value)
const absentPeopleCount = asInt((overallRate?.note ?? '').match(/缺勤总人数：(\d+)/)?.[1])

check(
  fullLineCount !== null && absentLineCount !== null && fullLineCount + absentLineCount === totalLineCount,
  `R31 线体口径不自洽：满勤 ${fullLineCount} + 缺勤 ${absentLineCount} ≠ 总 ${totalLineCount}`,
)

// ── R64：两张环形图都是「两分类」，且中心数字与两片自洽 ─────────────
const linesLabels = linesBlock?.items.map((item) => item.label) ?? []
const personnelLabels = personnelBlock?.items.map((item) => item.label) ?? []
check(
  linesLabels.length === 2 && linesLabels[0] === '满勤' && linesLabels[1] === '缺勤',
  `R64 线体出勤环形图应为「满勤/缺勤」两分类，实际 ${JSON.stringify(linesLabels)}`,
)
check(
  personnelLabels.length === 2 && personnelLabels[0] === '出勤' && personnelLabels[1] === '缺勤',
  `R64 人员出勤环形图应为「出勤/缺勤」两分类，实际 ${JSON.stringify(personnelLabels)}`,
)
check(linesBlock?.centerLabel === '线体总数', `R64 线体环中心标签应为「线体总数」，实际 ${linesBlock?.centerLabel}`)
check(linesBlock?.centerValue === totalLineCount, `R64 线体环中心 ${linesBlock?.centerValue} ≠ 总线体数 ${totalLineCount}`)
check(personnelBlock?.centerLabel === '标准总人数', `R64 人员环中心标签应为「标准总人数」，实际 ${personnelBlock?.centerLabel}`)
check(
  personnelBlock?.centerValue === requiredPeopleCount,
  `R64 人员环中心 ${personnelBlock?.centerValue} ≠ 标准总人数 ${requiredPeopleCount}`,
)
check(
  Boolean(presentPeople) && Boolean(absentPeople) && presentPeople.value + absentPeople.value === requiredPeopleCount,
  `R64 人员口径不自洽：出勤 ${presentPeople?.value} + 缺勤 ${absentPeople?.value} ≠ 标准 ${requiredPeopleCount}`,
)
check(
  !/一般缺勤|严重缺勤/.test(linesLabels.join(',')),
  'R64 状态分布环形图仍含「一般缺勤/严重缺勤」',
)

//
// 人员口径的恒等式是「标准 - 实际 = 缺勤 - 富余」，不是「实际 + 缺勤 = 标准」：
// 只要存在富余线体（例如 mock 的第 20 条线多到岗 1 人），后者就必然不成立。
// 因此改成拿**明细表逐行汇总**（UI 上的唯一事实源）去反推三个汇总数字。
//
const aggregates = dom.detailAggregates
check(aggregates.rows === totalLineCount, `R31 明细行数 ${aggregates.rows} 与总线体数 ${totalLineCount} 不一致`)
check(
  aggregates.required === requiredPeopleCount,
  `R31「标准总人数」${requiredPeopleCount} 与明细需求合计 ${aggregates.required} 不一致`,
)
check(
  aggregates.actual === actualPeopleCount,
  `R31「出勤总人数」${actualPeopleCount} 与明细实到合计 ${aggregates.actual} 不一致`,
)
check(
  aggregates.shortage === absentPeopleCount,
  `R31「缺勤总人数」${absentPeopleCount} 与明细缺口合计 ${aggregates.shortage} 不一致`,
)
check(
  requiredPeopleCount - actualPeopleCount === aggregates.shortage - aggregates.surplus,
  `R31 人员口径不自洽：标准-实际 ${requiredPeopleCount - actualPeopleCount} ≠ 缺勤-富余 ${aggregates.shortage - aggregates.surplus}`,
)

// ── R32：明细状态列只保留 满勤 / 缺勤；无「暂无数据」占位 ───────────────
const statusLabels = dom.detailStatusValues
check(statusLabels.length > 0, 'R32 明细状态列为空')
check(
  statusLabels.every((label) => label === '满勤' || label === '缺勤'),
  `R32 明细状态列出现非两分类取值：${statusLabels.join(' / ')}`,
)
check(!/一般缺勤|严重缺勤/.test(dom.detailStatusValues.join(',')), 'R32 明细状态列仍含「一般缺勤/严重缺勤」')
check(!dom.bodyText.includes('暂无数据'), 'R32 页面仍渲染「暂无数据」占位文本')

// ── R33：人力堆叠分析 > 16 条线体时横轴不挤压（原生横向滚动，无页码按钮） ──
const workforceLines = options.available ? options.workforce?.seriesDataLength ?? 0 : null
// 用户 2026-10-21：「图表底部的类似页码的控件需要去掉 滚动条下移 现在挡住 x 轴的 label 了」。
check(!dom.workforcePager.exists, 'R33 人力堆叠分析图下的页码控件未删除（用户要求去掉，导航只靠滚动条）')
check(
  !/\d+-\d+ \/ \d+/.test(dom.bodyText ?? ''),
  'R33 页面仍出现「起-止 / 总数」这类页码文案',
)
if (options.available && workforceLines !== null) {
  check(
    workforceLines > WORKFORCE_VISIBLE_LINE_COUNT,
    `R33 mock 线体数 ${workforceLines} 未超过 ${WORKFORCE_VISIBLE_LINE_COUNT}，无法验证横向滚动`,
  )
}

// R33′：用户 2026-10-21 改口径 —— 不要范围滑块，要「像 CSS overflow:auto 那样」把柱图拖出来，Y 轴留在原位。
check(!dom.workforceScroll.exists || dom.workforceScroll.hasViewport, 'R33 人力堆叠分析缺少横向滚动视口')
check(!dom.workforceScroll.exists || dom.workforceScroll.hasAxisColumn, 'R33 固定 Y 轴画布缺失')
check(
  !dom.workforceScroll.exists || !dom.workforceScroll.axisInsideViewport,
  'R33 Y 轴画布不得放进滚动视口（放进去滚动时轴会跟着走，违反「Y 轴始终保持在当前位置」）',
)
check(
  !dom.workforceScroll.exists || dom.workforceScroll.hasScrollbar,
  'R33 缺少底部自绘滚动条',
)
check(
  !dom.workforceScroll.exists || dom.workforceScroll.scrollbarBand >= 10,
  `R33 画布底部必须为自绘滚动条让出 ≥10px 的带（否则滑块会压住旋转的横轴标签）：实际 ${dom.workforceScroll.scrollbarBand}px`,
)
if (dom.workforceScroll.exists) {
  check(
    typeof dom.workforceScroll.canvasToBarGap !== 'number' || dom.workforceScroll.canvasToBarGap >= 0,
    `R33 滚动条压住了画布（含旋转的横轴标签）：canvas→bar 间距 ${dom.workforceScroll.canvasToBarGap}px`,
  )
  check(
    typeof dom.workforceScroll.scrollbarGap !== 'number' || dom.workforceScroll.scrollbarGap >= 6,
    `R33 滚动条太贴面板底边：距底 ${dom.workforceScroll.scrollbarGap}px（用户要求上移一点）`,
  )
}
if (dom.workforceScroll.exists && dom.workforceScroll.hasViewport) {
  check(
    dom.workforceScroll.scrollWidth > dom.workforceScroll.clientWidth + 1,
    `R33 线体超过一屏时画布必须撑宽供拖动：scrollWidth ${dom.workforceScroll.scrollWidth} ≤ clientWidth ${dom.workforceScroll.clientWidth}`,
  )
}

if (options.available) {
  check(
    !options.workforce.hasDataZoom,
    'R33 人力堆叠分析不得再用 dataZoom 范围滑块（用户 2026-10-21 改为原生横向滚动）',
  )
  check(
    options.workforce.xAxisData.length === workforceLines && workforceLines > WORKFORCE_VISIBLE_LINE_COUNT,
    `R33 横轴线体数 ${options.workforce.xAxisData.length} 与数据 ${workforceLines} 不一致`,
  )
} else if (options.reason?.startsWith('build artifact')) {
  notes.push(`ECharts option 未读到（${options.reason}）——build 产物下属预期，dev 下必须复核`)
} else {
  check(false, `dev 环境下 ECharts option 探测失败：${options.reason}（该探测负责守住横轴窗口与柱宽）`)
}

// ── 已知裁定（只记录，不作为失败） ────────────────────────────────────
notes.push(
  `状态分布两张环形图两分类取值：线体 ${linesBlock?.items.map((item) => `${item.label}=${item.value}`).join(' / ')}；`
  + `人员 ${personnelBlock?.items.map((item) => `${item.label}=${item.value}`).join(' / ')}`,
)
if (options.available) {
  notes.push(`人力堆叠柱宽（R64 自适应）：barWidth=${options.workforce.seriesBarWidth} barMaxWidth=${options.workforce.seriesBarMaxWidth}`)
  check(
    options.workforce.seriesBarMaxWidth !== null
      && Number(options.workforce.seriesBarMaxWidth) > 18,
    `R64 柱子宽度仍被预设的 barMaxWidth=18 压细：实际 ${options.workforce.seriesBarMaxWidth}`,
  )
}

// ── R66：字号层级统一（0929 用户：同层级同号 · 本轮再「尽可能调大」） ──
// 本块是本看板字号的**门禁**：用户两次报字号问题（不统一 / 太小），而字号靠肉眼看很容易又走散，
// 所以把四五个层级固化成可重复执行的断言。**改字号时只改下面这张表**（与组件里的层级表注释同步）。
const FONT_TIERS = {
  /** ① 区块标题：4 张 KPI 卡标签 + 3 个面板标题，7 处必须同号 */
  blockTitle: 36,
  /** ② 汇总块标题（线体/人员出勤数汇总） */
  summaryBlockTitle: 26,
  /** ③ 状态图例标签 / 对应值 */
  legendLabel: 30,
  legendValue: 34,
  /** ④ 表格基准 = 明细表头；图内 canvas 文字 / 柱图图例 / 表体 / 胶囊 / 出勤率全部跟它同号 */
  tableBase: 22,
  /** ⑤ 辅助字 / 控件下限（圆心角标、全部/仅差异、翻页位置） */
  auxMin: 22,
}
const fonts = dom.fonts
const px = (value) => Number.parseFloat(value ?? '')
const allSameSize = (list) => list.length > 0 && new Set(list.map(px)).size === 1
const describe = (list) => `[${list.join(', ')}]`

// ① 7 个同一层级的区块标题必须同号（当前 24px）
check(
  fonts.blockTitles.length === 7
    && allSameSize(fonts.blockTitles)
    && px(fonts.blockTitles[0]) === FONT_TIERS.blockTitle,
  `R66 同一层级的区块标题应为 7 处 ${FONT_TIERS.blockTitle}px：${describe(fonts.blockTitles)}`,
)
// ② 线体/人员出勤数汇总：两处同号，且比原 15px 明显调大（22px）
check(
  fonts.summaryBlockTitles.length === 2
    && allSameSize(fonts.summaryBlockTitles)
    && px(fonts.summaryBlockTitles[0]) === FONT_TIERS.summaryBlockTitle,
  `R66 线体/人员出勤数汇总字号应为两处 ${FONT_TIERS.summaryBlockTitle}px：${describe(fonts.summaryBlockTitles)}`,
)
// ③ 满勤/缺勤、出勤/缺勤：标签与对应值各自同号
check(
  allSameSize(fonts.statusLabels) && px(fonts.statusLabels[0]) === FONT_TIERS.legendLabel,
  `R66 状态图例标签字号应统一为 ${FONT_TIERS.legendLabel}px：${describe(fonts.statusLabels)}`,
)
check(
  allSameSize(fonts.statusValues) && px(fonts.statusValues[0]) === FONT_TIERS.legendValue,
  `R66 状态图例数值字号应统一为 ${FONT_TIERS.legendValue}px：${describe(fonts.statusValues)}`,
)
// ④ 表格基准字号：表头是基准，图例 / 表体 / 胶囊 / 出勤率必须与它同号
const headerFont = px(fonts.tableHeader[0])
check(allSameSize(fonts.tableHeader), `R66 明细表头字号不一致：${describe(fonts.tableHeader)}`)
check(
  headerFont === FONT_TIERS.tableBase,
  `R66 明细表头应为表格基准 ${FONT_TIERS.tableBase}px，实际 ${fonts.tableHeader.join(', ')}`,
)
for (const [name, list] of [
  ['柱状图图例', fonts.chartLegend],
  ['明细表体', fonts.tableBody],
  ['明细状态胶囊', fonts.badge],
  ['明细出勤率', fonts.rateValue],
]) {
  check(
    list.length > 0 && list.every((value) => px(value) === headerFont),
    `R66 ${name}字号与表头 ${headerFont}px 不一致：${describe(list)}`,
  )
}
// ④' 柱状图 canvas 文字（axes / 轴名 / 柱顶数值 / 滑块）同样对齐表头字号
if (options.available) {
  const chartFonts = options.workforce?.fonts ?? {}
  for (const [name, value] of Object.entries({
    横轴标签: chartFonts.xAxisLabel,
    纵轴标签: chartFonts.yAxisLabel,
    纵轴名称: chartFonts.yAxisName,
    柱顶数值: chartFonts.seriesLabel,
  })) {
    check(
      px(value) === headerFont,
      `R66 柱状图${name}字号 ${value} 与表头 ${headerFont}px 不一致（ECharts canvas 文字不吃 CSS clamp，由 CHART_FONT_SIZE 常量喂）`,
    )
  }
} else /* build 产物读不到 option */ if (!options.reason?.startsWith('build artifact')) {
  check(false, `R66 无法校对柱状图字号：${options.reason}`)
}
notes.push(
  `字号层级：区块标题 ${describe(fonts.blockTitles)}；汇总块 ${describe(fonts.summaryBlockTitles)}；`
  + `图例标签 ${describe(fonts.statusLabels)} / 数值 ${describe(fonts.statusValues)}；`
  + `表格基准 ${headerFont}px（图例/表体/胶囊/出勤率/柱图文字全部对齐）；`
  + `辅助字 ${describe([...fonts.donutCenterLabel, ...fonts.filterSwitch])}`
  + `（期望 ${FONT_TIERS.blockTitle}/${FONT_TIERS.summaryBlockTitle}/${FONT_TIERS.legendLabel}·${FONT_TIERS.legendValue}/${FONT_TIERS.tableBase}/≥${FONT_TIERS.auxMin}）`,
)

// ⑤ 辅助字 / 控件：全板不下于 20px（用户 2026-09-29「一起调大 / 整体调大」，原先有 11–14px 的碎字）
for (const [name, list] of [
  ['环形图圆心角标', fonts.donutCenterLabel],
  ['明细面板按钮（全部/仅差异）', fonts.filterSwitch],
]) {
  check(
    list.length > 0 && list.every((value) => px(value) >= FONT_TIERS.auxMin),
    `R66 ${name}字号小于辅助字下限 ${FONT_TIERS.auxMin}px：${describe(list)}`,
  )
}

// ── 通用守卫 ───────────────────────────────────────────────────────
check(dom.overflow.docW <= dom.overflow.winW, `出现横向滚动：${JSON.stringify(dom.overflow)}`)
check(dom.overflow.docH <= dom.overflow.winH, `出现纵向滚动：${JSON.stringify(dom.overflow)}`)
check(consoleErrors.length === 0, `控制台报错：${consoleErrors.slice(0, 3).join(' | ')}`)

await page.screenshot({ path: resolve(OUT_DIR, 'key-personnel-attendance-2k.png') })

const report = {
  generatedAt: new Date().toISOString(),
  status: failures.length === 0 ? 'passed' : 'failed',
  base: BASE,
  route: ROUTE,
  r31: { totalLineCount, fullLineCount, absentLineCount, requiredPeopleCount, actualPeopleCount, absentPeopleCount, aggregates },
  r34: {
    statusBlocks: dom.statusBlocks,
    barLayout: options.available
      ? { barWidth: options.workforce.seriesBarWidth, barMaxWidth: options.workforce.seriesBarMaxWidth }
      : null,
  },
  r32: { detailStatusValues: statusLabels, hasEmptyPlaceholder: dom.bodyText.includes('暂无数据'), detailRowCount: dom.detailRowCount },
  r66: { fonts: dom.fonts, chartFonts: options.available ? options.workforce?.fonts ?? null : null, headerFont },
  r33: {
    pager: dom.workforcePager,
    workforceLines,
    scroll: dom.workforceScroll,
    dataZoom: options.available ? { hasDataZoom: options.workforce.hasDataZoom } : null,
  },
  dom,
  options,
  consoleErrors,
  notes,
  failures,
  pass: failures.length === 0,
}
writeFileSync(REPORT_PATH, `${JSON.stringify(report, null, 2)}\n`)

await browser.close()

for (const note of notes) console.warn(`[kbn08] 说明：${note}`)
if (failures.length > 0) {
  for (const failure of failures) console.error(`[kbn08] ✗ ${failure}`)
  console.error(`[kbn08] 失败 ${failures.length} 项；报告 ${REPORT_PATH}`)
  process.exit(1)
}
console.log('[kbn08] 通过：R31 / R32 / R33 / R64 / R66 全部满足')
console.log(`[kbn08] 报告 ${REPORT_PATH}`)
