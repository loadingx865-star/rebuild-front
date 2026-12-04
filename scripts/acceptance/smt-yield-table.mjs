#!/usr/bin/env node
/**
 * 验收：线体看板 A8「FPY/PY 明细」表（主要工站产能达成下方那张表）
 *
 * 用户口径（2026-09-23 #10/#22，2026-09-28 再次上报）：
 *   1) `FPY < FPY目标` → 红；`PY < PY目标` → 红；**高于/等于目标不变色**；无数据（「—」）不得变红；
 *   2) 工序列按（目标 − 实际）差值降序，「差异越大的工站排在表格最前面」；
 *      列多于可视宽度时**可有横向滚动条**左右滑动查看。
 *
 * ── 为什么脚本自己算「期望值」而不是写死快照 ─────────────────────────────
 * 判据全部从**表格自己渲染出来的数字**反推（目标行 vs 实际行），因此：
 *   · 与后端的返回值无关，任何线体、任何时刻都能跑（不会因为数据变化而假红）；
 *   · 仍能抓出真 Bug —— 2026-09-28 修的两个反例（22F03 好值被染红、22C22 的「—」被染红）
 *     就是这条不变式抓出来的。
 *
 * 用法（真实后端）：
 *   ACC_USER=admin ACC_PASS=*** node scripts/acceptance/smt-yield-table.mjs \
 *     --base=http://127.0.0.1:4180 --viewports=2k,fhd,wxga
 * 用法（mock 数据源，无需口令）：
 *   node scripts/acceptance/smt-yield-table.mjs --base=http://127.0.0.1:5199 --auth=inject \
 *     --cases=mock:包装:22P03:smt-production --viewports=2k
 *
 * `--cases` 语法：`name:制程段:线体:routeId[:mode]`（分号分隔多个）；routeId 可留空。
 * `mode` 省略 = `general`（线体看板-通用，`/smt-production` + `.fixed-station-matrix` + `.bad`）；
 * `mode=hmi` = 线体看板-HMI（`/line-body` + `.hmi-station-table` + `.below-target`）。
 */

import { arg, baseUrl, ensureDir, launch, login, outDir, VIEWPORTS, writeReport } from './lib.mjs'

const BASE = baseUrl()
const OUT = ensureDir(outDir('smt-yield-table'))
const AUTH_MODE = arg('auth', 'login')
const USER = process.env.ACC_USER ?? 'admin'
const PASS = process.env.ACC_PASS
const SETTLE_MS = Number(arg('settle', '3000'))

/**
 * 默认用例（两侧都覆盖）：
 *   通用侧：一条有真实良率数据的线 + 一条无良率数据的线（贴片 22C22）；
 *   HMI 侧：同一条真实线。
 * 注：22F03 自 2026-10-08 起是**组装**工段（不再是维修线）；这里仍用 `processSection=维修`
 *     是刻意用它的真实数据去跑「维修」布局（维修工段的制程段级 profile 仍然存在），
 *     不是声称 22F03 是维修线。
 */
const DEFAULT_CASES = [
  '通用-维修-22F03:维修:22F03:kbn01-hz-md3~FA2~22F03~KanBanDetail:general',
  '通用-贴片-22C22:SMT:22C22:kbn01-hz-md3~FA5~22C22~SMT:general',
  'HMI-维修-22F03:维修:22F03:kbn01-hz-md3~FA2~22F03~KanBanDetail:hmi',
].join(';')

/** 两种模式的选择器与「低于目标」类名（两侧表结构不同：通用 `.bad` / HMI `.below-target`）。 */
const MODES = {
  general: {
    route: '/smt-production',
    viewport: '.station-table-viewport',
    table: '.fixed-station-matrix',
    badClass: 'bad',
    stepPx: 242,
    label: '线体看板-通用',
  },
  hmi: {
    route: '/line-body',
    viewport: '.hmi-station-table',
    table: '.hmi-station-table table',
    badClass: 'below-target',
    stepPx: 130,
    label: '线体看板-HMI',
  },
}

const CASES = (arg('cases', DEFAULT_CASES) || '')
  .split(';')
  .map((item) => item.trim())
  .filter(Boolean)
  .map((item) => {
    const [name, section, line, route, mode] = item.split(':')
    const resolved = MODES[mode] ? mode : 'general'
    return { name: name || line, section, line, route: (route ?? '').replace(/^mock:/, ''), mode: resolved }
  })

const VIEWPORT_NAMES = (arg('viewports', '2k,fhd,wxga') || '').split(',').map((v) => v.trim()).filter(Boolean)

async function injectMockAuth(page, base) {
  await page.goto(`${base}/login`, { waitUntil: 'domcontentloaded' })
  await page.evaluate(() => {
    window.localStorage.setItem('mioc-auth-snapshot', JSON.stringify({
      token: 'mock-access-token',
      tokenExpiresAt: null,
      scopeSelected: true,
      activeScope: {},
      userProfile: {
        account: 'mock', displayName: '联调演示账号', userId: 'mock-user-0001',
        roleCodes: ['ADMIN'], permissions: ['*'],
        allowedScopes: { factories: [], workshops: [], lines: [], shifts: [] },
      },
    }))
  })
}

/** 从表里读出结构与数值（只依赖 DOM，不依赖接口契约）。 */
async function readYieldTable(page, mode) {
  const spec = MODES[mode]
  // 通用侧：`<div class="station-table-viewport"><table class="fixed-station-matrix">`
  // HMI 侧 ：`<div class="hmi-station-table"><table>`
  const viewportSelector = spec.viewport
  const tableSelector = spec.table
  return page.evaluate(({ viewportSelector: containerSel, tableSelector: tblSel }) => {
    const table = document.querySelector(tblSel)
    if (!table) return null
    const viewport = table.closest(containerSel) ?? table.parentElement
    const headers = [...table.querySelectorAll('thead th')].map((th) => th.textContent.trim())
    // 行首单元格：通用侧是 `td.station-matrix-label`，HMI 侧是 `th`；统一取「第一个子元素」。
    const rows = [...table.querySelectorAll('tbody tr')].map((tr) => {
      const cells = [...tr.children]
      return {
        label: cells[0]?.textContent?.trim() ?? '',
        cells: cells.slice(1).map((cell) => ({ value: cell.textContent.trim(), cls: cell.className.trim() })),
      }
    })
    const firstHeader = table.querySelector('thead th')
    return {
      headers,
      rows,
      scroll: {
        clientWidth: viewport?.clientWidth ?? 0,
        scrollWidth: viewport?.scrollWidth ?? 0,
        overflowX: viewport ? getComputedStyle(viewport).overflowX : '',
        firstHeaderLeft: firstHeader ? Math.round(firstHeader.getBoundingClientRect().left) : null,
        viewportLeft: viewport ? Math.round(viewport.getBoundingClientRect().left) : null,
      },
      errorText: document.querySelector('.dashboard-error')?.textContent?.replace(/\s+/g, ' ').trim().slice(0, 160) ?? '',
    }
  }, { viewportSelector, tableSelector })
}

/** 表内数字：「98.70%」/「100.0%」→ number；「—」/空 → null。 */
function parseCell(text) {
  if (!text || text === '—') return null
  const value = Number.parseFloat(String(text).replace('%', ''))
  return Number.isFinite(value) ? value : null
}

function rowOf(dump, label) {
  return dump.rows.find((row) => row.label === label)
}

/**
 * ① 着色不变式：`cls === 'bad'` ⟺ 实际 < 目标（两侧都得是有效数字）。
 * ② 排序不变式：FPY 差值序列非递增；差值相等处 PY 差值非递增。
 */
function auditYieldTable(dump, mode) {
  const badClass = MODES[mode].badClass
  const issues = []
  const fpyTarget = rowOf(dump, 'FPY目标')
  const fpy = rowOf(dump, 'FPY')
  const pyTarget = rowOf(dump, 'PY目标')
  const py = rowOf(dump, 'PY')
  if (!fpyTarget || !fpy || !pyTarget || !py) {
    issues.push(`缺少指标行（现有：${dump.rows.map((row) => row.label).join('/')}）`)
    return { issues, colorBad: [], orderOk: false, gaps: [] }
  }

  const colorBad = []
  const auditRow = (label, actual, target) => {
    actual.cells.forEach((cell, index) => {
      const value = parseCell(cell.value)
      const targetValue = parseCell(target.cells[index]?.value ?? '')
      const expectedBad = value !== null && targetValue !== null && value < targetValue
      const actualBad = cell.cls.split(/\s+/).includes(badClass)
      if (expectedBad !== actualBad) {
        issues.push(
          `[着色] ${label}/${dump.headers[index + 1]} = ${cell.value}（目标 ${target.cells[index]?.value}）应${expectedBad ? '变红' : '不变色'}，实际${actualBad ? '变红' : '不变色'}`,
        )
      }
      if (actualBad) colorBad.push(`${label}/${dump.headers[index + 1]}`)
    })
  }
  auditRow('FPY', fpy, fpyTarget)
  auditRow('PY', py, pyTarget)

  // 排序：用表内数字复算差值
  const gaps = dump.headers.slice(1).map((station, index) => ({
    station,
    fpyGap: subs(fpyTarget.cells[index]?.value, fpy.cells[index]?.value),
    pyGap: subs(pyTarget.cells[index]?.value, py.cells[index]?.value),
  }))
  for (let i = 1; i < gaps.length; i += 1) {
    const prev = gaps[i - 1]
    const next = gaps[i]
    const prevFpy = prev.fpyGap ?? Number.NEGATIVE_INFINITY
    const nextFpy = next.fpyGap ?? Number.NEGATIVE_INFINITY
    if (nextFpy > prevFpy + 1e-9) {
      issues.push(`[排序] FPY 差值未降序：${prev.station}(${prev.fpyGap}) 在 ${next.station}(${next.fpyGap}) 之前`)
      continue
    }
    if (Math.abs(nextFpy - prevFpy) <= 1e-9) {
      const prevPy = prev.pyGap ?? Number.NEGATIVE_INFINITY
      const nextPy = next.pyGap ?? Number.NEGATIVE_INFINITY
      if (nextPy > prevPy + 1e-9) {
        issues.push(`[排序] FPY 差值并列时 PY 差值未降序：${prev.station}(${prev.pyGap}) 在 ${next.station}(${next.pyGap}) 之前`)
      }
    }
  }

  return { issues, colorBad, orderOk: !issues.some((item) => item.startsWith('[排序]')), gaps }
}

function subs(targetText, actualText) {
  const target = parseCell(targetText)
  const actual = parseCell(actualText)
  return target === null || actual === null ? null : Number((target - actual).toFixed(4))
}

/**
 * ③ 横向浏览（用户要求「数据多的时候支持左右滑动」）：
 *   列多于可视宽时必须能滑（滚轮 / 拖拽 / 横向滚轮 任一），且滚动后首列「工序」仍冻结。
 *   2026-09-28 审查发现：只靠原生滚动条时，**竖轮与鼠标拖拽都是 0px**（实测 22C22），
 *   现场大屏操作员基本无法滑动；故同时断言这两种"人手"操作。
 */
async function auditHorizontalScroll(page, dump, mode) {
  const spec = MODES[mode]
  const needsScroll = dump.scroll.scrollWidth > dump.scroll.clientWidth + 1
  const result = {
    needsScroll,
    overflowX: dump.scroll.overflowX,
    clientWidth: dump.scroll.clientWidth,
    scrollWidth: dump.scroll.scrollWidth,
    scrolled: null,
    wheelVertical: null,
    wheelHorizontal: null,
    dragged: null,
    frozenColumnKept: null,
  }
  if (!needsScroll) return result
  if (!['auto', 'scroll'].includes(result.overflowX)) {
    result.scrolled = false
    return result
  }

  const box = await page.locator(spec.viewport).boundingBox()
  const reset = () => page.evaluate((selector) => {
    const viewport = document.querySelector(selector)
    if (viewport) viewport.scrollLeft = 0
  }, spec.viewport)
  const readScroll = () => page.evaluate((selector) => document.querySelector(selector)?.scrollLeft ?? 0, spec.viewport)

  await reset()
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2)
  await page.mouse.wheel(0, 240) // 普通鼠标滚轮（竖轮）
  await page.waitForTimeout(400)
  result.wheelVertical = await readScroll()

  await reset()
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2)
  await page.mouse.wheel(240, 0) // 横向滚轮 / 触控板横滑
  await page.waitForTimeout(400)
  result.wheelHorizontal = await readScroll()

  await reset()
  await page.mouse.move(box.x + box.width * 0.7, box.y + box.height / 2)
  await page.mouse.down()
  await page.mouse.move(box.x + box.width * 0.2, box.y + box.height / 2, { steps: 12 })
  await page.mouse.up()
  await page.waitForTimeout(400)
  result.dragged = await readScroll()

  result.scrolled = (result.wheelVertical ?? 0) > 0 || (result.wheelHorizontal ?? 0) > 0 || (result.dragged ?? 0) > 0
  const geometry = await page.evaluate(({ tableSelector, viewportSelector }) => {
    const table = document.querySelector(tableSelector)
    const viewport = table?.closest(viewportSelector) ?? table?.parentElement
    const firstHeader = table?.querySelector('thead th')
    const lastHeader = [...(table?.querySelectorAll('thead th') ?? [])].pop()
    return {
      viewportLeft: viewport ? Math.round(viewport.getBoundingClientRect().left) : null,
      firstHeaderLeft: firstHeader ? Math.round(firstHeader.getBoundingClientRect().left) : null,
      lastHeaderRight: lastHeader ? Math.round(lastHeader.getBoundingClientRect().right) : null,
      viewportRight: viewport ? Math.round(viewport.getBoundingClientRect().right) : null,
    }
  }, { tableSelector: spec.table, viewportSelector: spec.viewport })
  // 冻结列：滚动后「工序」表头的左边缘仍应贴着容器左边缘（允许 2px 误差）
  result.frozenColumnKept =
    geometry.firstHeaderLeft !== null && geometry.viewportLeft !== null
      ? Math.abs(geometry.firstHeaderLeft - geometry.viewportLeft) <= 2
      : null
  result.lastColumnReachable =
    geometry.lastHeaderRight !== null && geometry.viewportRight !== null
      ? geometry.lastHeaderRight <= geometry.viewportRight + 2
      : null
  return result
}

const { browser, page, state } = await launch()
if (AUTH_MODE === 'inject') await injectMockAuth(page, BASE)
else {
  if (!PASS) throw new Error('ACC_PASS 未设置（口令只从环境变量读取）')
  const { loginStatus } = await login(page, BASE, USER, PASS)
  console.log(`login=${loginStatus}`)
}

const results = []
for (const testCase of CASES) {
  for (const viewportName of VIEWPORT_NAMES) {
    const viewport = VIEWPORTS[viewportName]
    if (!viewport) throw new Error(`未知视口 ${viewportName}`)
    await page.setViewportSize(viewport)
    const spec = MODES[testCase.mode]
    const query = `customer=示例客户&processSection=${encodeURIComponent(testCase.section)}&line=${testCase.line}${testCase.route ? `&routeId=${encodeURIComponent(testCase.route)}` : ''}`
    await page.goto(`${BASE}${spec.route}?${query}`, { waitUntil: 'domcontentloaded' })
    const seen = await page
      .waitForSelector(`${spec.table} tbody tr`, { timeout: 120000 })
      .then(() => true)
      .catch(() => false)
    await page.waitForTimeout(SETTLE_MS)

    const dump = seen ? await readYieldTable(page, testCase.mode) : null
    if (!dump) {
      results.push({ case: testCase.name, viewport: viewportName, ok: false, issues: ['表格未渲染'] })
      console.log(`FAIL [${testCase.name}/${viewportName}] 表格未渲染`)
      continue
    }
    const audit = auditYieldTable(dump, testCase.mode)
    const scroll = await auditHorizontalScroll(page, dump, testCase.mode)
    await page.screenshot({ path: `${OUT}/${testCase.name}-${viewportName}.png` })
    await page.evaluate((selector) => {
      const viewport = document.querySelector(selector)
      if (viewport) viewport.scrollLeft = 0
    }, spec.viewport)

    const issues = [...audit.issues]
    if (scroll.needsScroll && scroll.scrolled !== true) issues.push('[横滚] 列多于可视宽但滚轮/拖拽都无法左右滑动')
    if (scroll.needsScroll && scroll.frozenColumnKept === false) issues.push('[横滚] 滚动后「工序」首列未冻结')
    if (scroll.needsScroll && (scroll.wheelVertical ?? 0) <= 0) issues.push('[横滚] 普通鼠标滚轮（竖轮）不能左右滑动')
    if (scroll.needsScroll && (scroll.dragged ?? 0) <= 0) issues.push('[横滚] 鼠标拖拽不能左右滑动')
    if (!scroll.needsScroll && scroll.overflowX && scroll.overflowX !== 'auto') issues.push(`[横滚] 不溢出时也应保持 overflow-x:auto，实际 ${scroll.overflowX}`)
    if (dump.errorText) issues.push(`[错误] ${dump.errorText}`)

    const record = {
      case: testCase.name,
      mode: testCase.mode,
      section: testCase.section,
      line: testCase.line,
      viewport: viewportName,
      columns: dump.headers.slice(1),
      orderAfterSort: dump.headers.slice(1),
      colorBad: audit.colorBad,
      gaps: audit.gaps,
      scroll,
      issues,
      ok: issues.length === 0,
    }
    results.push(record)
    console.log(
      `${record.ok ? 'OK  ' : 'FAIL'} [${spec.label}/${testCase.name}/${viewportName}] 列=${dump.headers.slice(1).join(',')}`
      + ` ｜红格=${audit.colorBad.join(',') || '无'}`
      + ` ｜横滚=${scroll.needsScroll ? `竖轮${scroll.wheelVertical}px/拖拽${scroll.dragged}px/横轮${scroll.wheelHorizontal}px` : '不需要'}`
      + (record.ok ? '' : `\n      ↳ ${issues.join('\n      ↳ ')}`),
    )
  }
}

writeReport(OUT, 'report.json', {
  generatedAt: new Date().toISOString(),
  base: BASE,
  authMode: AUTH_MODE,
  results,
  pageErrors: state.pageErrors.slice(-10),
  consoleErrors: state.consoleErrors.slice(-10),
  dialogs: state.dialogs.slice(-5),
})
await browser.close()

const failed = results.filter((item) => !item.ok)
console.log(`\n共 ${results.length} 项：通过 ${results.length - failed.length}｜失败 ${failed.length}`)
if (failed.length) process.exitCode = 1
console.log(`报告：${OUT}/report.json`)
