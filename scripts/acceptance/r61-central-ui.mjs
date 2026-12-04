#!/usr/bin/env node
/**
 * R61「通用-中控看板 / 中控看板-HMI」0928 十三项 UI 改动的验收门禁。
 *
 * 覆盖需求（用户 2026-09-28 清单）：
 *   通用-中控
 *     ① 项目参数信息固定展示 5 行、超出 5 条要有纵向滚动条（并修掉改前的静默截断）
 *     ② 图/表内字体统一 + 标题加大（面板标题三块统一 26px；图内统一 21px；表内 th = td）
 *     ③ 当前年间汇总情况向下拉点（下移 24px，不动 50/50 对分比例）
 *     ④ 右上角新增「数据加载中断」提示，位于第一行，日期/时间在它下面
 *     ⑤ 项目参数信息表的列名行高与其他行一致
 *     ⑦ 当前年间汇总情况 / 项目参数信息 / 各线体实时累计达成情况 三块标题字号统一
 *   中控看板-HMI
 *     ① 「累计目标」标识线只压高度（12 → 6），宽度保持与柱等宽
 *     ② 看板头补上顶部背景图（对齐通用-中控），不改任何色值
 *     ③ 左上角「当前年间汇总情况」图横坐标字号放大（R61 时 15 → 18，R67 已统一到 21）
 *   全看板
 *     ④' 筛选面板 280 → 320px（FIXED_PANEL_WIDTH，见 `FilterPanel.vue`）
 *
 * 口径与既有验收脚本一致（`scripts/acceptance/hmi-central-3items.mjs`）：
 *   · 看板是 **2560×1440 固定设计画布 + `transform: scale`**，所以四档视口下**逻辑像素值应当完全一致**，
 *     本脚本对四档逐档断言同一批不变量；
 *   · 口令只从环境变量读（真实后端链路需要 `ACC_USER` / `ACC_PASS`）；
 *   · 默认跑 mock 模式（`npm run dev:mock -- --port 5210`），不需要后端与口令。
 *
 * 用法：
 *   node scripts/acceptance/r61-central-ui.mjs --base=http://127.0.0.1:5210 --out=artifacts/r61-acceptance
 *   ACC_USER=admin ACC_PASS=*** node scripts/acceptance/r61-central-ui.mjs --base=http://127.0.0.1:4180
 */

import { mkdirSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { isIgnorableApiError, login, resolveChromium, resolvePlaywright } from './lib.mjs'

const arg = (name, fallback = null) => {
  const hit = process.argv.find((v) => v.startsWith(`--${name}=`))
  return hit ? hit.slice(name.length + 3) : fallback
}

const BASE = arg('base', process.env.ACC_BASE ?? 'http://127.0.0.1:5210').replace(/\/$/, '')
const OUT = resolve(process.cwd(), arg('out', 'artifacts/r61-acceptance'))
const TAG = arg('tag', 'run')
mkdirSync(OUT, { recursive: true })

const VIEWPORTS = {
  '2k': { width: 2560, height: 1440 },
  fhd: { width: 1920, height: 1080 },
  wxga: { width: 1366, height: 768 },
  hd: { width: 1280, height: 720 },
}
const SCOPES = (arg('viewports', '2k,fhd,wxga,hd') || '').split(',').filter(Boolean)

/** 期望值集中在此，便于后续版本改数值时一眼看到全部契约。 */
const EXPECT = {
  headerHeight: 112,
  panelTitleFontSize: '26px',
  /*
   * ⚠️ R67（2026-09-29）接管了这两个字号：用户要求「主体区域字体与最下方表格表头字号一致」
   *    → 通用图内 18 → **21**；HMI 汇总图横坐标 18 → **21**（三张图统一）。
   *    本脚本其余断言（看板头高 / 项目参数行高与容器高 / 中断提示 / 标记线 / 筛选面板宽）
   *    仍是 R61 的回归门禁，保持不变。
   */
  chartFontSize: 21,
  projectRowHeight: 55,
  projectShellHeight: 331,
  hmiSummaryXAxisFontSize: 21,
  targetMarkerHeight: 6,
  filterPanelWidth: 320,
  hintNormalText: '数据正常',
}

const Q = (obj) => new URLSearchParams(obj).toString()
const GENERAL_GENERAL = {
  customer: '通用',
  base: '惠州',
  accountSet: '惠州-制造-制造一部【二期4楼】',
  workshop: 'FA6(组装)',
  routeId: 'kbn03-hz-md1-longcheer',
}
/** 同一个「通用-中控」看板切到示例客户参数组：mock 返回 **7** 条项目 → 触发 >5 行的滚动分支。 */
const GENERAL_OVERFLOW = {
  customer: '示例客户',
  base: '惠州',
  accountSet: '惠州-制造-制造三部【二期】',
  workshop: 'SMT2(贴片)',
  routeId: 'kbn03-hz-smt-demoCustomer~SMT2',
}
const HMI = { ...GENERAL_OVERFLOW }

const BOARDS = [
  {
    id: 'centralGeneral',
    path: '/central-control',
    query: GENERAL_GENERAL,
    root: '[data-dashboard="central-control"]',
    kind: 'general',
    expectOverflow: false,
  },
  {
    id: 'centralOverflow',
    path: '/central-control',
    query: GENERAL_OVERFLOW,
    root: '[data-dashboard="central-control"]',
    kind: 'general',
    expectOverflow: true,
  },
  {
    id: 'hmi',
    path: '/packaging-production',
    query: HMI,
    root: '[data-dashboard-visual="packaging-production-fixed"]',
    kind: 'hmi',
    expectOverflow: true,
  },
]

const PROBE = () => {
  /*
   * ⚠️ 所有尺寸一律用**布局像素**（`offsetHeight` / `clientHeight` / `offsetWidth`），
   * 不能用 `getBoundingClientRect()`：本看板是 2560×1440 固定设计画布 + `transform: scale`
   * （2k=1、fhd=0.75、wxga≈0.533、hd=0.5），`getBoundingClientRect()` 返回的是**缩放后**坐标。
   * 这正是 `docs/hmi-project-table-fifth-row-20260928.md` 记录过的验收脚本坑（子像素假溢出）。
   * `getComputedStyle(el).fontSize` 也是布局像素，不受 transform 影响，可以照用。
   */
  const layoutH = (el) => (el ? el.offsetHeight : null)
  const layoutW = (el) => (el ? el.offsetWidth : null)
  const font = (el) => (el ? getComputedStyle(el).fontSize : null)
  const rows = (table) => [...table.querySelectorAll('thead tr')].map((r) => layoutH(r))
  const bodyRows = (table) => [...table.querySelectorAll('tbody tr')].map((r) => layoutH(r))

  /*
   * R68：项目参数表拆成「表头表 + 正文表（在 viewport 里滚）」，
   * 所以表头相关测量用 `.project-table--head`、正文行用 `.project-table--body`、滚动量用 viewport。
   */
  const projectHead = document.querySelector('.project-table--head') || document.querySelector('.project-table, .operations-table.project-table')
  const projectBody = document.querySelector('.project-table--body') || projectHead
  const projectTable = projectHead
  const projectViewport = projectHead
    ? (projectHead.parentElement && projectHead.parentElement.querySelector('.project-param-table-viewport, .project-table-viewport'))
    : null
  const projectShell = projectTable
    ? projectTable.closest('[class*="table-shell"]') /* 通用侧 = .project-param-table-shell；HMI = .project-table-shell */
    : null
  const productionTable = document.querySelector('.production-table')

  const titles = [...document.querySelectorAll('h1,h2')].map((el) => ({
    text: (el.textContent || '').trim(),
    className: el.className,
    fontSize: font(el),
  }))

  // ECharts 生效选项（沿用 hmi-central-3items.mjs 的 Vue 组件树探针）
  const charts = (() => {
    const app = (document.querySelector('#app') || {}).__vue_app__
    if (!app) return []
    const out = []
    const seen = new Set()
    const visit = (instance) => {
      if (!instance || seen.has(instance)) return
      seen.add(instance)
      if (instance.exposed && typeof instance.exposed.getInstance === 'function') {
        const chart = instance.exposed.getInstance()
        if (chart) {
          try {
            out.push(chart.getOption())
          } catch (error) {
            out.push({ error: String(error) })
          }
        }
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
    walkRoot(app._instance ? app._instance.subTree : null)
    return out
  })()

  const chartFontSizes = charts.map((option) => {
    const sizes = new Set()
    const walk = (node, depth) => {
      if (!node || depth > 8) return
      if (Array.isArray(node)) return node.forEach((n) => walk(n, depth + 1))
      if (typeof node !== 'object') return
      for (const [k, v] of Object.entries(node)) {
        if (k === 'fontSize' && typeof v === 'number') sizes.add(v)
        walk(v, depth + 1)
      }
    }
    walk(option, 0)
    return [...sizes].sort((a, b) => a - b)
  })

  const barCharts = charts
    .filter((option) => Array.isArray(option.series))
    .map((option) => {
      const target = option.series.find((s) => s.name === '累计目标')
      const bar = option.series.find((s) => s.type === 'bar')
      return {
        targetMarkerSymbolSize: target ? target.symbolSize : null,
        barWidth: bar ? bar.barWidth : null,
        xAxisLabelFontSize:
          option.xAxis && option.xAxis[0] && option.xAxis[0].axisLabel
            ? option.xAxis[0].axisLabel.fontSize
            : null,
      }
    })

  const header =
    document.querySelector('.tech-header-wrapper') || document.querySelector('.reference-header')
  const hint = document.querySelector('[data-load-interruption-hint]')
  const filterPanel = document.querySelector('.filter-panel')

  return {
    header: {
      height: layoutH(header),
      backgroundImage: header ? getComputedStyle(header).backgroundImage : null,
    },
    hint: hint ? { text: (hint.textContent || '').trim(), height: layoutH(hint) } : null,
    filterPanelWidth: layoutW(filterPanel),
    titles,
    projectTable: projectTable
      ? {
          headRowHeights: rows(projectHead),
          bodyRowHeights: bodyRows(projectBody),
          bodyRowCount: bodyRows(projectBody).length,
          headFontSize: font(projectHead.querySelector('thead th')),
          bodyFontSize: font(projectBody.querySelector('tbody td')),
          shellHeight: projectShell ? projectShell.clientHeight : null,
          shellClientHeight: projectShell ? projectShell.clientHeight : null,
          shellScrollHeight: projectShell ? projectShell.scrollHeight : null,
          shellOverflowY: projectShell ? getComputedStyle(projectShell).overflowY : null,
          viewportClientHeight: projectViewport ? projectViewport.clientHeight : null,
          viewportScrollHeight: projectViewport ? projectViewport.scrollHeight : null,
          viewportOverflowY: projectViewport ? getComputedStyle(projectViewport).overflowY : null,
          canScroll: projectViewport ? projectViewport.scrollHeight > projectViewport.clientHeight + 1 : null,
          visibleStrides: projectShell ? projectShell.dataset.visibleStrides ?? null : null,
          /*
           * R61 自查发现的缺陷对应的不变量（改前没人测这两项，所以它们全绿时缺陷依然存在）：
           *   ① 静止位置必须未被 scroll-snap 拉偏（`dashboard-refresh.css` 的全局规则
           *      `:is(.table-shell:not(…)) { scroll-snap-type: y proximity }` + `tbody tr {scroll-snap-align: start}`
           *      曾把静止位置拉偏半行）；
           *   ② 表头行与第 1 行正文**不得重叠**。
           * ② 用两个矩形的**相对比较**（`a.bottom <= b.top`），所以不受 `transform: scale` 影响
           * （缩放是单调变换、保序，不会把重叠变成不重叠）。
           */
          scrollTop: projectShell ? projectShell.scrollTop : null,
          scrollSnapType: projectShell ? getComputedStyle(projectShell).scrollSnapType : null,
          /*
           * R68：表头与正文现在是「两张表 + 一个裁剪视口」，逐行间距会随 scrollTop 变成负数
           * （不能用来断言「不重叠」），所以另测「表头表底 ↔ 正文视口顶」这个与滚动无关的间距。
           */
          headerViewportGap:
            projectHead && projectViewport
              ? Math.round((projectViewport.getBoundingClientRect().top - projectHead.getBoundingClientRect().bottom) * 100) / 100
              : null,
          headerFirstBodyGap: (() => {
            const head = projectHead.querySelector('thead tr')
            const first = projectBody.querySelector('tbody tr')
            if (!head || !first) return null
            return (
              Math.round((first.getBoundingClientRect().top - head.getBoundingClientRect().bottom) * 100) /
              100
            )
          })(),
        }
      : null,
    productionTable: productionTable
      ? {
          headFontSize: font(productionTable.querySelector('thead th')),
          bodyFontSize: font(productionTable.querySelector('tbody td')),
        }
      : null,
    chartFontSizes,
    barCharts,
  }
}

const report = {
  tag: TAG,
  base: BASE,
  expect: EXPECT,
  startedAt: new Date().toISOString(),
  checks: [],
  scopes: {},
}
let failures = 0
let skipped = 0

function check(scope, name, ok, detail) {
  report.checks.push({ scope, name, ok: Boolean(ok), detail })
  if (!ok) failures += 1
  const mark = ok ? 'PASS' : 'FAIL'
  console.log(`${mark} ${scope} :: ${name}${ok ? '' : `  → ${JSON.stringify(detail)}`}`)
}
function skip(scope, name, detail) {
  skipped += 1
  console.log(`SKIP ${scope} :: ${name}  → ${JSON.stringify(detail)}`)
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
      report.scopes[scope][board.id] = m
      await page.screenshot({ path: `${OUT}/${TAG}-${scope}-${board.id}.png` })

      if (board.kind === 'general') {
        check(scope, `${board.id} 看板头高 = ${EXPECT.headerHeight}`, m.header.height === EXPECT.headerHeight, m.header)
        check(
          scope,
          `${board.id} 中断提示存在且正常态文案为「${EXPECT.hintNormalText}」`,
          Boolean(m.hint) && m.hint.text === EXPECT.hintNormalText,
          m.hint,
        )
        const wanted = ['当前车间汇总情况', '项目参数信息', '各线体实时累计达成情况']
        for (const text of wanted) {
          const hit = m.titles.find((t) => t.text === text)
          check(
            scope,
            `${board.id} 标题「${text}」字号 = ${EXPECT.panelTitleFontSize}`,
            Boolean(hit) && hit.fontSize === EXPECT.panelTitleFontSize,
            hit || null,
          )
        }
        const pt = m.projectTable
        if (!pt) {
          check(scope, `${board.id} 项目参数表存在`, false, null)
        } else {
          const head = pt.headRowHeights[0]
          const body = pt.bodyRowHeights[0]
          check(scope, `${board.id} 列名行高 = 正文行高`, head === body, {
            headRowHeights: pt.headRowHeights,
            bodyRowHeights: pt.bodyRowHeights,
          })
          check(
            scope,
            `${board.id} 行高 = ${EXPECT.projectRowHeight}px`,
            head === EXPECT.projectRowHeight && body === EXPECT.projectRowHeight,
            { head, body },
          )
          check(
            scope,
            `${board.id} 容器高 = ${EXPECT.projectShellHeight}px`,
            Math.abs(pt.shellHeight - EXPECT.projectShellHeight) <= 1,
            { shellHeight: pt.shellHeight },
          )
          if (board.expectOverflow) {
            check(scope, `${board.id} 项目 > 5 条时出现纵向滚动（正文视口）`, pt.canScroll === true && pt.viewportOverflowY === 'auto', {
              canScroll: pt.canScroll,
              overflowY: pt.viewportOverflowY,
              bodyRowCount: pt.bodyRowCount,
            })
            check(scope, `${board.id} 项目 > 5 条时容器高不变`, Math.abs(pt.shellHeight - EXPECT.projectShellHeight) <= 1, {
              shellHeight: pt.shellHeight,
            })
          } else {
            check(
              scope,
              `${board.id} 项目 ≤ 5 条时不出假滚动条`,
              pt.canScroll === false &&
                Math.abs((pt.viewportClientHeight ?? pt.shellClientHeight) - (pt.viewportScrollHeight ?? pt.shellScrollHeight)) <= 1,
              { canScroll: pt.canScroll, client: pt.viewportClientHeight, scroll: pt.viewportScrollHeight },
            )
          }
          check(scope, `${board.id} 表内 th 字号 = td 字号`, pt.headFontSize === pt.bodyFontSize, {
            headFontSize: pt.headFontSize,
            bodyFontSize: pt.bodyFontSize,
          })
          // R61 自查发现项：这两个不变量改前没人测，缺陷因此能带着全绿的几何断言上线。
          // R68（需求 ④）：这条断言原来还要求 `scrollTop === 0`，但本轮给该表加了
          // **自动缓慢向下滚动**（滚动本身是需求），所以只能保留它的本意 ——
          // 「容器不被 scroll-snap 接管、不会被拉到半行位置」，把 scrollTop 的值交给 R68 验收脚本管。
          check(scope, `${board.id} 容器未被 scroll-snap 接管（scrollSnapType = none）`, pt.scrollSnapType === 'none', {
            scrollTop: pt.scrollTop,
            scrollSnapType: pt.scrollSnapType,
          })
          check(
            scope,
            `${board.id} 表头与正文视口不重叠（R68 拆表后由视口裁剪保证）`,
            pt.headerViewportGap !== null && Math.abs(pt.headerViewportGap) <= 1,
            { headerViewportGap: pt.headerViewportGap, headerFirstBodyGap: pt.headerFirstBodyGap },
          )
        }
        const onlyExpected = m.chartFontSizes.every(
          (sizes) => sizes.length === 1 && sizes[0] === EXPECT.chartFontSize,
        )
        check(scope, `${board.id} 图内字号统一为 ${EXPECT.chartFontSize}`, onlyExpected, m.chartFontSizes)
      }

      if (board.kind === 'hmi') {
        check(
          scope,
          `${board.id} 看板头有顶部背景图（header-bg.png）`,
          typeof m.header.backgroundImage === 'string' && m.header.backgroundImage.includes('header-bg.png'),
          m.header.backgroundImage,
        )
        const summary = m.barCharts[0]
        if (!summary) {
          skip(scope, `${board.id} 汇总图 x 轴字号`, '未取到图表选项')
        } else {
          check(
            scope,
            `${board.id} 汇总图横坐标字号 = ${EXPECT.hmiSummaryXAxisFontSize}`,
            summary.xAxisLabelFontSize === EXPECT.hmiSummaryXAxisFontSize,
            summary,
          )
        }
        const markers = m.barCharts.slice(1)
        if (markers.length === 0) {
          skip(scope, `${board.id} 累计目标标识线`, '未取到线体图选项')
        } else {
          const ok = markers.every(
            (item) =>
              Array.isArray(item.targetMarkerSymbolSize) &&
              item.targetMarkerSymbolSize[1] === EXPECT.targetMarkerHeight &&
              item.targetMarkerSymbolSize[0] === item.barWidth,
          )
          check(scope, `${board.id} 累计目标标识线 = [柱宽, ${EXPECT.targetMarkerHeight}]（保持等宽、只压高度）`, ok, markers)
        }
      }
    }

    const fatalApi = apiErrors.filter((item) => item.status !== 503 && item.status !== 429 && !isIgnorableApiError(item))
    check(scope, `${scope} 无 console error / page error`, consoleErrors.length === 0 && pageErrors.length === 0, {
      consoleErrors: consoleErrors.slice(0, 3),
      pageErrors: pageErrors.slice(0, 3),
    })
    check(scope, `${scope} 无致命 API 错误`, fatalApi.length === 0, fatalApi.slice(0, 3))
    await context.close()
  }
} catch (error) {
  console.error('验收中断：', error)
  failures += 1
}

// 筛选面板宽度（Portal 层，与看板无关，单独跑一次）
// ⚠️ 不能用 `/central-control`：那是看板直连路由，筛选面板只存在于 **Portal 的预览态**。
// 也不走「点卡片 → 点筛选」那套 UI 流程（脆且慢）：直接扫样式表读 `.filter-panel` 的
// `flex-basis` / `width`。FilterPanel 是被 Portal.vue 静态引用的，其 `<style scoped>`
// 在 Portal 页面加载时就已注入，无需把面板真的打开。
// ⚠️ 必须在 `browser.close()` **之前**跑。
{
  const context = await browser.newContext({ viewport: VIEWPORTS['2k'], deviceScaleFactor: 1 })
  const page = await context.newPage()
  await page.goto(`${BASE}/login`, { waitUntil: 'domcontentloaded' })
  await page.fill('input[type="text"]', 'admin')
  await page.fill('input[type="password"]', 'mock-password')
  await page.click('button')
  await page.waitForTimeout(2500)
  await page.goto(`${BASE}/`, { waitUntil: 'domcontentloaded' })
  await page.waitForTimeout(3000)
  const panelRules = await page.evaluate(() => {
    const out = []
    for (const sheet of document.styleSheets) {
      let rules = []
      try {
        rules = sheet.cssRules || []
      } catch {
        continue
      }
      for (const rule of rules) {
        const selector = rule.selectorText || ''
        if (!/\.filter-panel(?![-\w])/.test(selector) || !rule.style) continue
        const flexBasis = rule.style.getPropertyValue('flex-basis')
        const flex = rule.style.getPropertyValue('flex')
        const width = rule.style.getPropertyValue('width')
        if (flexBasis || flex || width) out.push({ selector, flexBasis, flex, width })
      }
    }
    return out
  })
  const expected = `${EXPECT.filterPanelWidth}px`
  const matched = panelRules.filter(
    (r) => r.flexBasis === expected || r.width === expected || r.flex.includes(expected),
  )
  if (panelRules.length === 0) {
    skip('portal', `筛选面板宽 = ${expected}`, { reason: '未扫到 .filter-panel 的宽度声明' })
  } else {
    check('portal', `筛选面板宽 = ${expected}`, matched.length > 0, { panelRules })
  }
  await context.close()
}

await browser.close()

report.finishedAt = new Date().toISOString()
report.summary = { total: report.checks.length, failures, skipped }
writeFileSync(resolve(OUT, `report-${TAG}.json`), JSON.stringify(report, null, 2))
console.log(
  `\n== R61 验收（${TAG} @ ${BASE}）：${report.checks.length} 条断言 / ${failures} 条失败 / ${skipped} 条跳过 ==`,
)
process.exit(failures > 0 ? 1 : 0)
