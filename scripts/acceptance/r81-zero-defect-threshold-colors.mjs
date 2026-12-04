#!/usr/bin/env node
/**
 * R81 验收门禁：零缺陷看板**下方三张表的阈值颜色**是否与业务口径一致。
 *
 * 业务口径（用户 2026-09-29 提供，逐字）：
 *   【节拍达成数】
 *     良品数量 < 下限值 且 维护时间<>1                     → 深灰 rgb(171,171,171)
 *     良品数量 > 上限值 且 维护时间<>1                     → 深绿 rgb(35,148,92)
 *     上限值 >= 良品数量 >= 下限值 且 维护时间<>1           → 绿   rgb(0,174,96)
 *     sum(良品数量)=0 且 维护时间<>1                       → 深灰 rgb(171,171,171)
 *     维护时间=1                                          → 无色透明
 *     节拍表某一时段所有工序值全为0                                → 灰 rgb(217,217,217)
 *   【DT损失数】
 *     DT损失数>0 且 维护时间<>1                            → 灰   rgb(171,171,171)
 *     DT损失数<=0 或为空 且 维护时间<>1                     → 绿   rgb(0,174,96)
 *     维护时间=1                                          → 无色透明
 *   【一次不良数】
 *     不良数量 < 下限值 且 <>0 且 非空 且 维护时间<>1        → 深绿 rgb(35,148,92)
 *     下限值 < 不良数量 < 上限值                           → 绿
 *     上限值 < 不良数量 <= 最高上限值                      → 绿
 *     不良数量 = 0 或为空                                 → 绿
 *     维护时间=1                                          → 无色透明
 *
 * 参考实现：蓝图 `realtime-dashboard(蓝图)/src/views/dashboard/ZeroDefectDashboard.vue`
 *   `getBeatCellClass` / `getDtCellClass` / `getDefectCellClass`（本脚本的期望值与它逐条对齐）。
 *
 * 本脚本的做法：**不重放业务公式，而是从 DOM 反读**「单元格文字（显示值）+ 实际背景色」，
 * 再用上面规则验证两者是否匹配 —— 这样能同时抓住两类问题：
 *   ① 类名对了但 CSS 没写（例如 `threshold-cell-gray` 曾经只有类名没有样式）；
 *   ② 逻辑分支漏了/写反了。
 *
 * 四种工况（后三种用 `page.route` 改写快照，仓库既有手法）：
 *   A. fixture 原样        —— 覆盖 深灰/绿/深绿 + DT 与不良的分档 + 维护格透明
 *   B. 强制节拍表某时段整列全 0，其他表非零 —— 覆盖「整列灰 217」
 *   C. 强制某工序整行良品全 0 + 节拍表带维护标记 —— 覆盖「深灰 171」与「节拍表维护透明」
 *   D. 节拍混合列、空值列与最新时段全零 —— 验证单个 0、空值及首列
 *
 * 用法：
 *   node scripts/acceptance/r81-zero-defect-threshold-colors.mjs \
 *     [--out=artifacts/r81-zd-threshold-colors] [--vite-port=5252] [--fixture-port=8112] [--viewports=2k]
 */

import { spawn } from 'node:child_process'
import { mkdirSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { resolveChromium, resolvePlaywright } from './lib.mjs'
import { startR65FixtureServer } from './r65-visual-fixture.mjs'

const arg = (name, fallback = null) => {
  const hit = process.argv.find((value) => value.startsWith(`--${name}=`))
  return hit ? hit.slice(name.length + 3) : fallback
}

const OUT = resolve(process.cwd(), arg('out', 'artifacts/r81-zd-threshold-colors'))
const VITE_PORT = Number(arg('vite-port', '5252'))
const FIXTURE_PORT = Number(arg('fixture-port', '8112'))
const SCOPES = (arg('viewports', '2k') || '').split(',').filter(Boolean)
mkdirSync(OUT, { recursive: true })

const VIEWPORTS = {
  '2k': { width: 2560, height: 1440 },
  fhd: { width: 1920, height: 1080 },
  wxga: { width: 1366, height: 768 },
  hd: { width: 1280, height: 720 },
}

const ROUTE = '/zero-defect?' + new URLSearchParams({ routeId: 'FIXTURE_ZD_SHORT', taktMinutes: '10', base: '惠州', department: '惠州-制造-制造三部【二期】', workshop: 'SMT', process: 'SMT', line: '24S01' })

/** 业务确认的颜色；整行全零用深灰，整列全零用灰色。 */
const PALETTE = {
  'dark-gray': { rgb: 'rgb(171, 171, 171)', business: '深灰 171,171,171' },
  'dark-green': { rgb: 'rgb(35, 148, 92)', business: '深绿 35,148,92' },
  green: { rgb: 'rgb(0, 174, 96)', business: '绿 0,174,96' },
  gray: { rgb: 'rgb(217, 217, 217)', business: '灰 217,217,217' },
  transparent: { rgb: 'rgba(0, 0, 0, 0)', business: '无色透明' },
}
const CLASS_OF = Object.fromEntries(
  Object.keys(PALETTE).map((tone) => [tone, tone === 'transparent' ? 'threshold-cell-transparent' : `threshold-cell-${tone}`]),
)

/** fixture 快照里的节拍阈值：`upph=160, min=24, max=29, large=35`。 */
const BEAT = { lowerLimit: 24, upperLimit: 29 }
/** 一次不良的阈值：后端不下发，前端取蓝图默认 {2,5,10}（见 legacyDashboardSnapshots 注释）。 */
const DEFECT = { lowerLimit: 2, upperLimit: 5, highestUpperLimit: 10 }

/* ---------------------------------------------------------------- DOM 探针 */

const COLLECT = () => {
  const tables = [
    ['beat', '.beat-table'],
    ['dt', '.dt-table'],
    ['defect', '.defect-table'],
  ]
  const rows = []
  for (const [table, selector] of tables) {
    const root = document.querySelector(`.section-2 ${selector}`)
    if (!root) continue
    for (const tr of root.querySelectorAll('tbody tr')) {
      if (tr.classList.contains('detail-table-pad-row')) continue
      const station = tr.querySelector('td')?.textContent?.trim() ?? ''
      const timeCells = [...tr.querySelectorAll('td')].slice(table === 'defect' ? 3 : 4)
      /*
       * ⚠️ 表格把时段列 **reverse()** 了（最新时间在最左，见 `displayTableTimeSlots`），
       * 而着色函数收到的是 `toTimeSeriesSourceIndex(displayIndex) = count - 1 - displayIndex`。
       * 所以探针必须把 DOM 顺序换回**源码列号**再验证，否则维护列之类的断言会整列错位。
       */
      timeCells.forEach((td, displayIndex) => {
        const cls = [...td.classList].find((name) => name.startsWith('threshold-cell-'))
        const text = td.textContent.trim()
        rows.push({
          table,
          station,
          displayIndex,
          index: timeCells.length - 1 - displayIndex,
          tone: cls ? cls.replace('threshold-cell-', '') : 'latest',
          text,
          value: text === '—' || text === '' ? null : Number(text),
          bg: getComputedStyle(td).backgroundColor,
          color: getComputedStyle(td).color,
        })
      })
    }
  }
  return rows
}

/**
 * 业务规则 → 期望 tone。`value === null` 代表「空值」。
 * `maintenance` 为 true 表示该格维护时间=1（fixture 在第 7 列给了标记）。
 */
const expectedTone = (table, value, maintenance, rowTotalIsZero = false, columnAllZero = false) => {
  if (maintenance) return 'transparent'
  if (table === 'beat') {
    if (value === null) return 'transparent'
    if (columnAllZero && value === 0) return 'gray'
    if (rowTotalIsZero) return 'dark-gray'
    if (value < BEAT.lowerLimit) return 'dark-gray'
    if (value > BEAT.upperLimit) return 'dark-green'
    return 'green'
  }
  if (table === 'dt') {
    if (value === null) return 'green'
    return value > 0 ? 'dark-gray' : 'green'
  }
  if (value === null || value === 0) return 'green'
  if (value < DEFECT.lowerLimit) return 'dark-green'
  if (value < DEFECT.upperLimit) return 'green'
  if (value <= DEFECT.highestUpperLimit) return 'green'
  return 'green'
}

/* ---------------------------------------------------------------- 断言 */

const failures = []
const check = (label, ok, detail = '') => {
  if (!ok) failures.push(`${label}${detail ? ` — ${detail}` : ''}`)
  console.log(`${ok ? '  ok  ' : '  FAIL'} ${label}${!ok && detail ? ` — ${detail}` : ''}`)
}

/** fixture 约定的**源码**维护列（`zdCellsFor(buckets, 7)`；显示列是反过来的）。 */
const MAINTENANCE_COLUMN = 7

function verifyScenario(
  name,
  cells,
  { expectGray = false, beatMaintenanceColumn = -1 } = {},
) {
  console.log(`\n[${name}] 共 ${cells.length} 个带颜色类名的时段格`)
  const byTone = {}
  for (const cell of cells) byTone[cell.tone] = (byTone[cell.tone] ?? 0) + 1
  console.log('  tone 分布:', JSON.stringify(byTone))

  for (const cell of cells) {
    if (cell.displayIndex === 0) {
      check(`${cell.table} ${cell.station} 最新时段保持不填色`, cell.tone === 'latest')
      continue
    }
    // ① 类名 → 颜色必须与业务 RGB 一致（能抓住「类名有、CSS 没写」）
    const expected = PALETTE[cell.tone]
    check(
      `${cell.table} ${cell.station} #${cell.index} 「${cell.text}」类名 ${cell.tone} 的颜色`,
      expected !== undefined && cell.bg === expected.rgb,
      expected ? `期望 ${expected.rgb}，实际 ${cell.bg}` : `未知 tone ${cell.tone}`,
    )
    // ② 显示值 → 规则必须给出同一个 tone
    // C 工况会**故意**在节拍表也塞一个维护格（用来验「节拍表维护=1 → 透明」），
    // 所以维护列要按工况传进来，别写死成「非 beat 才算」。
    const maintenance =
      cell.table === 'beat'
        ? cell.index === beatMaintenanceColumn
        : cell.index === MAINTENANCE_COLUMN
    const beatRow = cells.filter((item) => item.table === 'beat' && item.station === cell.station && item.value !== null)
    const beatColumn = cells.filter((item) => item.table === 'beat' && item.index === cell.index)
    const rowTotalIsZero = beatRow.length > 0 && beatRow.reduce((sum, item) => sum + item.value, 0) === 0
    const columnAllZero = beatColumn.length > 0 && beatColumn.every((item) => item.value === 0)
    const want = expectedTone(cell.table, cell.value, maintenance, rowTotalIsZero, columnAllZero)
    if (cell.table === 'beat' && cell.value === 0 && !maintenance) {
      check(`${cell.station} #${cell.index} 的 0 使用白色文字`, cell.color === 'rgb(255, 255, 255)', cell.color)
    }
    check(
      `${cell.table} ${cell.station} #${cell.index} 值=${cell.text} 的规则`,
      cell.tone === want,
      `期望 ${want}，实际 ${cell.tone}`,
    )
  }

  if (expectGray) {
    check(`${name}：出现业务灰 217,217,217`, byTone.gray > 0, `实际计数 ${byTone.gray ?? 0}`)
  }
}

/* ---------------------------------------------------------------- 主流程 */

const fixture = await startR65FixtureServer(FIXTURE_PORT)
console.log(`[r81] fixture: ${fixture.url}`)
/*
 * 🔴 默认用 `node server.cjs` 服**构建产物**（= 用户门户 4180 的真实形态），而不是 `npx vite` dev：
 * ① `dashboard-refresh.css` 里的 `:is()` 在构建期会被降级成 `:-webkit-any()`，后者多算一个类的
 *    特异性 —— dev 与 dist 的胜负关系不一样（R72 踩过，见 memory.md）；
 * ② 本机在并发会话下 `npx` 起动会长时间无响应（本轮实测 10 分钟无输出），直连本地二进制/server.cjs 更稳。
 * 需要开发态时加 `--server=dev`。
 */
const SERVER_MODE = arg('server', 'dist')
const server =
  SERVER_MODE === 'dist'
    ? spawn('node', ['server.cjs'], {
        cwd: process.cwd(),
        env: { ...process.env, PORT: String(VITE_PORT), BACKEND_URL: fixture.url, DIST_DIR: 'dist' },
        stdio: ['ignore', 'pipe', 'pipe'],
      })
    : spawn('./node_modules/.bin/vite', ['--port', String(VITE_PORT), '--strictPort', '--host', '127.0.0.1'], {
        cwd: process.cwd(),
        env: { ...process.env, VITE_DEV_PROXY_TARGET: fixture.url },
        stdio: ['ignore', 'pipe', 'pipe'],
      })
const BASE = `http://127.0.0.1:${VITE_PORT}`
server.stdout.on('data', (b) => process.stdout.write(`[server] ${b}`))
server.stderr.on('data', (b) => process.stderr.write(`[server!] ${b}`))
console.log(`[r81] ${SERVER_MODE} server: ${BASE}`)

const AUTH_SNAPSHOT = JSON.stringify({
  token: 'r81-fixture-token',
  tokenExpiresAt: new Date(Date.now() + 86_400_000).toISOString(),
  scopeSelected: true,
  activeScope: {},
  userProfile: {
    account: 'fixture',
    displayName: 'R81 Fixture',
    allowedScopes: { factories: [], workshops: [], lines: [], shifts: [] },
  },
})

const report = { generatedAt: new Date().toISOString(), base: BASE, scenarios: {} }
let exitCode = 0

try {
  const deadline = Date.now() + 120_000
  let ready = false
  while (Date.now() < deadline) {
    if (server.exitCode !== null) throw new Error(`${SERVER_MODE} server 提前退出（code ${server.exitCode}）`)
    try {
      const response = await fetch(`${BASE}${SERVER_MODE === 'dist' ? '/' : '/login'}`)
      if (response.ok) {
        ready = true
        break
      }
    } catch {
      /* 启动中 */
    }
    await new Promise((r) => setTimeout(r, 250))
  }
  if (!ready) throw new Error(`server 未在 ${BASE} 就绪`)

  const { chromium } = resolvePlaywright()
  const browser = await chromium.launch({ executablePath: resolveChromium() })

  try {
    for (const scope of SCOPES) {
      const viewport = VIEWPORTS[scope]
      if (!viewport) throw new Error(`未知视口档：${scope}`)
      const context = await browser.newContext({ viewport, deviceScaleFactor: 1 })
      // 验收使用固定登录态，当前用户接口也使用同一份 fixture profile。
      await context.route('**/api/v1/auth/me', (route) => route.fulfill({
        json: JSON.parse(AUTH_SNAPSHOT).userProfile,
      }))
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
      const errors = []
      page.on('console', (m) => {
        if (m.type() === 'error') errors.push(`${m.text()} ${m.location().url}`.slice(0, 400))
      })
      page.on('pageerror', (e) => errors.push(String(e.message).slice(0, 200)))

      const open = async () => {
        await page.goto(`${BASE}${ROUTE}`, { waitUntil: 'domcontentloaded' })
        await page.waitForSelector('.section-2 .beat-table tbody td.threshold-cell-green', { timeout: 40_000 })
        await page.waitForTimeout(1500)
      }
      const shoot = async (suffix) => {
        await page.screenshot({ path: `${OUT}/${scope}-${suffix}.png`, fullPage: true })
      }

      /* ---------- A：fixture 原样 ---------- */
      await open()
      const a = await page.evaluate(COLLECT)
      report.scenarios[`${scope}-A-fixture`] = a
      await shoot('A-fixture')
      verifyScenario(`${scope} A 原样`, a)

      /* ---------- B：节拍整列全 0 → 灰 217 ---------- */
      await page.route('**/snapshot**', async (route) => {
        const response = await route.fetch()
        const json = await response.json()
        const tt = json?.data?.components?.summary?.ttMetrics ?? json?.components?.summary?.ttMetrics
        if (tt) {
          const column = 3
          for (const key of ['ttProcesses', 'dtProcesses', 'fpyProcesses']) {
            for (const row of tt[key] ?? []) {
              if (row.cells?.[column]) row.cells[column] = { ...row.cells[column], passNum: key === 'ttProcesses' ? 0 : 9, goodQty: key === 'ttProcesses' ? 0 : 9, maintainTime: 0 }
            }
          }
        }
        await route.fulfill({ response, json })
      })
      await open()
      const b = await page.evaluate(COLLECT)
      report.scenarios[`${scope}-B-columnZero`] = b
      await shoot('B-columnZero')
      const columnZero = b.filter((cell) => cell.index === 3)   // 源码第 3 列
      const zeroBeat = columnZero.filter((cell) => cell.table === 'beat')
      const zeroOthers = columnZero.filter((cell) => cell.table !== 'beat')
      // 业务那条写在「节拍达成数」之下 → 整列全零规则**只作用于节拍达成数表**，DT / 一次不良仍走各自规则。
      check(
        `${scope} B 节拍整列全 0 → 节拍表该列全部灰 217`,
        zeroBeat.length > 0 && zeroBeat.every((cell) => cell.tone === 'gray'),
        `节拍表第 3 列 tone：${JSON.stringify([...new Set(zeroBeat.map((c) => c.tone))])}`,
      )
      check(
        `${scope} B 整列灰不外溢到 DT / 一次不良表`,
        zeroOthers.every((cell) => cell.tone !== 'gray'),
        `其它表 tone：${JSON.stringify([...new Set(zeroOthers.map((c) => c.tone))])}`,
      )
      // 整列/整行全零工况都必须逐格检查实际 RGB。
      verifyScenario(`${scope} B 整列全 0`, b, { expectGray: true })
      await page.unroute('**/snapshot**')

      /* ---------- C：某工序整行良品全 0 + 节拍表维护标记 → 深灰 171 / 透明 ---------- */
      await page.route('**/snapshot**', async (route) => {
        const response = await route.fetch()
        const json = await response.json()
        const tt = json?.data?.components?.summary?.ttMetrics ?? json?.components?.summary?.ttMetrics
        if (tt) {
          // 第一行整行良品=0 → sum(良品数量)=0 → 该行应全是深灰 171
          for (const cell of tt.ttProcesses?.[0]?.cells ?? []) {
            cell.passNum = 0
            cell.goodQty = 0
            cell.maintainTime = 0
          }
          // **所有**节拍行的第 7 格都标维护=1 → 这些格必须透明（期望表按「节拍表维护列」逐行验）
          for (const row of tt.ttProcesses ?? []) {
            if (row.cells?.[MAINTENANCE_COLUMN]) {
              row.cells[MAINTENANCE_COLUMN] = { ...row.cells[MAINTENANCE_COLUMN], maintainTime: 1 }
            }
          }
        }
        await route.fulfill({ response, json })
      })
      await open()
      const c = await page.evaluate(COLLECT)
      report.scenarios[`${scope}-C-rowZero`] = c
      await shoot('C-rowZero')
      // 该行在维护列被刻意标了 maintainTime=1（透明优先于深灰），所以「整行深灰」断言要排除维护列
      const firstRow = c.filter(
        (cell) =>
          cell.table === 'beat' &&
          cell.displayIndex !== 0 &&
          cell.index !== MAINTENANCE_COLUMN &&
          cell.station === (c.find((x) => x.table === 'beat')?.station ?? ''),
      )
      check(
        `${scope} C 某工序整行良品全 0 → 该行其余格全深灰 171（最新时段、维护列除外）`,
        firstRow.length > 0 && firstRow.every((cell) => cell.tone === 'dark-gray'),
        `tone：${JSON.stringify([...new Set(firstRow.map((cell) => cell.tone))])}`,
      )
      const beatMaintenance = c.filter((cell) => cell.table === 'beat' && cell.index === MAINTENANCE_COLUMN)
      check(
        `${scope} C 节拍表维护时间=1 → 透明`,
        beatMaintenance.some((cell) => cell.tone === 'transparent'),
        `第 ${MAINTENANCE_COLUMN} 列 tone：${JSON.stringify([...new Set(beatMaintenance.map((cell) => cell.tone))])}`,
      )
      verifyScenario(`${scope} C 整行全 0`, c, { beatMaintenanceColumn: MAINTENANCE_COLUMN })
      await page.unroute('**/snapshot**')

      /* ---------- D：混合列 / 空值列 / 最新时段全零 ---------- */
      await page.route('**/snapshot**', async (route) => {
        const response = await route.fetch()
        const json = await response.json()
        const tt = json?.data?.components?.summary?.ttMetrics ?? json?.components?.summary?.ttMetrics
        if (tt) {
          for (const [index, row] of (tt.ttProcesses ?? []).entries()) {
            for (const [column, goodQty] of [[3, [2, 0, 12][index % 3]], [4, index === 2 ? null : 0], [row.cells.length - 1, 0]]) {
              if (row.cells?.[column]) row.cells[column] = { ...row.cells[column], goodQty, maintainTime: 0 }
            }
          }
        }
        await route.fulfill({ response, json })
      })
      await open()
      const d = await page.evaluate(COLLECT)
      report.scenarios[`${scope}-D-mixedAndEmpty`] = d
      await shoot('D-mixedAndEmpty')
      verifyScenario(`${scope} D 混合列、空值与首列`, d)
      check(`${scope} D 混合列和空值列不标整列灰`, d.filter((cell) => cell.table === 'beat' && [3, 4].includes(cell.index)).every((cell) => cell.tone !== 'gray'))
      const latest = d.filter((cell) => cell.table === 'beat' && cell.displayIndex === 0)
      check(`${scope} D 最新时段全零仍保持不填色`, latest.length > 0 && latest.every((cell) => cell.tone === 'latest'))
      await page.unroute('**/snapshot**')

      check(`${scope}：无 console error / page error`, errors.length === 0, errors.slice(0, 2).join(' | '))

      await context.close()
    }
  } finally {
    await browser.close()
  }
} catch (error) {
  failures.push(`运行异常：${error instanceof Error ? error.message : String(error)}`)
  console.error('[r81] 异常:', error)
} finally {
  server.kill('SIGTERM')
  await fixture.close?.()
}

report.failures = failures
writeFileSync(`${OUT}/report.json`, `${JSON.stringify(report, null, 1)}\n`)
console.log('\n================ R81 零缺陷阈值颜色 ================')
if (failures.length > 0) {
  console.log(`FAILED：${failures.length} 条`)
  for (const failure of failures.slice(0, 20)) console.log(`  - ${failure}`)
  exitCode = 1
} else {
  console.log('ALL PASS：三张表的类名、实际 RGB 与业务规则逐格一致（含整行深灰 171 / 整列灰 217 / 维护透明 / 最新时段不填色）')
}
console.log(`报告：${OUT}/report.json`)
process.exit(exitCode)
