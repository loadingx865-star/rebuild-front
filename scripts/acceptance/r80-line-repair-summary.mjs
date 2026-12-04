#!/usr/bin/env node
/**
 * R80（2026-09-30 用户两项）线体看板验收：
 *   ① 「staff-copy 文字居中」（HMI + 通用两块看板）
 *   ② HMI 勾选「维修板布局显示」（`repairStyle=true`）后，A9「维修明细表」：
 *      · **维修员列不得出现缺陷名**（改前前端拿 `defectRanking` 冒充维修员 → 列里显示 `锡桥/偏移/少锡`）
 *      · **汇总行恒在最上**，且它的数量列 = 各明细行之和、当月返修率 = 合计返修数 / 合计维修数
 *      · 一条明细都没有时保持空表，不由前端补全零汇总行
 *
 * 用法：
 *   node scripts/acceptance/r80-line-repair-summary.mjs --base=http://127.0.0.1:5321 --out=artifacts/r80
 *   node scripts/acceptance/r80-line-repair-summary.mjs --server=dist --out=artifacts/r80-dist
 */

import { existsSync, mkdirSync, writeFileSync } from 'node:fs'
import { spawn } from 'node:child_process'
import { resolve } from 'node:path'
import { isIgnorableApiError, login, resolveChromium, resolvePlaywright, VIEWPORTS } from './lib.mjs'

const arg = (name, fallback = null) => {
  const hit = process.argv.find((v) => v.startsWith(`--${name}=`))
  return hit ? hit.slice(name.length + 3) : fallback
}
const SERVER_MODE = arg('server', '')
const PORT = Number(arg('port', '5334'))
const BASE = SERVER_MODE
  ? `http://127.0.0.1:${PORT}`
  : (arg('base', process.env.ACC_BASE ?? 'http://127.0.0.1:5321')).replace(/\/$/, '')
const OUT = resolve(process.cwd(), arg('out', `artifacts/r80-line-repair-summary${SERVER_MODE ? `-${SERVER_MODE}` : ''}`))
const TAG = arg('tag', 'run')
const SCOPES = (arg('viewports', '2k,fhd') || '').split(',').map((v) => v.trim()).filter(Boolean)
mkdirSync(OUT, { recursive: true })

/** 汇总行文案（与渲染器的 `REPAIR_SUMMARY_LABEL` 成对）。 */
const SUMMARY_LABEL = '汇总'
/** mock 贴片线的缺陷名（改前会被冒充成维修员的那几个）。 */
const DEFECT_NAMES = ['锡桥', '偏移', '少锡', '虚焊', '立碑', '锡珠']
const EXPECT = { textCenterTolerancePx: 1.5, monthReworkRateTolerance: 0.02 }

const BOARDS = [
  {
    id: '线体看板-HMI',
    path: '/line-body?customer=%E5%B0%8F%E7%B1%B3&processSection=SMT&line=24S04&date=2026-09-26',
    repairPath: '/line-body?customer=%E5%B0%8F%E7%B1%B3&processSection=SMT&line=24S04&date=2026-09-26&repairStyle=true',
    repairExpect: 'empty',
  },
  {
    id: '线体看板-通用',
    path: '/smt-production?processSection=SMT&line=24S04&date=2026-09-26',
  },
  {
    id: '线体看板-HMI（22F03 + 显式 维修 工段 / repairStyle=true）',
    path: '/line-body?customer=%E5%B0%8F%E7%B1%B3&processSection=%E7%BB%B4%E4%BF%AE&line=22F03&date=2026-09-26&repairStyle=true',
    repairExpect: 'rows',
  },
]

const PROBE = `(() => {
  const copy = document.querySelector('.staff-copy')
  const strong = copy ? copy.querySelector('strong') : null
  let textCentered = null
  let textAlign = null
  if (copy && strong) {
    const cs = getComputedStyle(copy)
    textAlign = cs.textAlign
    const range = document.createRange()
    range.selectNodeContents(strong)
    const textRect = range.getBoundingClientRect()
    const boxRect = copy.getBoundingClientRect()
    /*
     * ⚠️ 看板是「2560 固定画布 + transform: scale」（fhd 0.75）：getComputedStyle 的 padding 是**布局**像素、
     * getBoundingClientRect 是**视口**像素 —— 必须先按缩放比换回同一坐标系再加减。
     * 直接 boxRect.left + paddingLeft 会在 fhd 上凭空差出 ~1.6px（R69 已踩过同一个坑）。
     */
    const scale = copy.offsetWidth > 0 ? boxRect.width / copy.offsetWidth : 1
    const contentLeft = boxRect.left + Number.parseFloat(cs.paddingLeft) * scale
    const contentRight = boxRect.right - Number.parseFloat(cs.paddingRight) * scale
    textCentered = (textRect.left + textRect.right) / 2 - (contentLeft + contentRight) / 2
  }
  const table = document.querySelector('.hmi-repair-table')
  const rows = table
    ? [...table.querySelectorAll('tbody tr')].map((tr) => [...tr.querySelectorAll('td')].map((td) => td.textContent.trim()))
    : null
  return {
    hasStaffCopy: Boolean(copy),
    textAlign,
    textCentered,
    hasRepairTable: Boolean(table),
    repairHeads: table ? [...table.querySelectorAll('thead th')].map((th) => th.textContent.trim()) : null,
    repairRows: rows,
  }
})()`

const report = { tag: TAG, base: BASE, expect: EXPECT, startedAt: new Date().toISOString(), checks: [], scopes: {} }
let failures = 0
let skipped = 0
function check(scope, name, ok, detail) {
  report.checks.push({ scope, name, ok: Boolean(ok), detail })
  if (!ok) failures += 1
  console.log(`${ok ? 'PASS' : 'FAIL'} ${scope} :: ${name}${ok ? '' : `  → ${JSON.stringify(detail)}`}`)
}
function skip(scope, name, detail) {
  skipped += 1
  console.log(`SKIP ${scope} :: ${name}  → ${JSON.stringify(detail)}`)
}

/** "1.08%" / "0%" → 1.08 / 0；"—" / 空 → null。 */
const parsePercent = (text) => {
  const matched = String(text ?? '').match(/-?\d+(?:\.\d+)?/)
  return matched ? Number(matched[0]) : null
}
const parseCount = (text) => {
  const normalized = String(text ?? '').replace(/,/g, '')
  return /^-?\d+(?:\.\d+)?$/.test(normalized) ? Number(normalized) : null
}

const { chromium } = resolvePlaywright()
if (SERVER_MODE === 'dist' && !existsSync(resolve(process.cwd(), 'dist-mock/index.html'))) {
  throw new Error('缺少 dist-mock/index.html —— 先跑 `VITE_DATA_SOURCE=mock npx vite build --outDir dist-mock`')
}
const server = SERVER_MODE === 'dist'
  ? spawn('node', ['server.cjs'], {
      cwd: process.cwd(),
      env: { ...process.env, PORT: String(PORT), DIST_DIR: 'dist-mock', BACKEND_URL: 'http://127.0.0.1:9' },
      stdio: 'ignore',
    })
  : null
if (server) console.log(`[r80] server: dist-mock @ ${BASE}`)
const MOCK_AUTH_SNAPSHOT = JSON.stringify({
  token: 'r80-mock-token',
  tokenExpiresAt: new Date(Date.now() + 86_400_000).toISOString(),
  scopeSelected: true,
  activeScope: {},
  userProfile: { account: 'r80-mock', displayName: 'R80 Mock', allowedScopes: { factories: [], workshops: [], lines: [], shifts: [] } },
})
const browser = await chromium.launch({ executablePath: resolveChromium() })

try {
  if (server) {
    const deadline = Date.now() + 60_000
    let ready = false
    while (Date.now() < deadline) {
      if (server.exitCode !== null) throw new Error(`server.cjs 提前退出（code ${server.exitCode}）`)
      try {
        const response = await fetch(`${BASE}/`)
        if (response.ok) {
          ready = true
          break
        }
      } catch {
        /* 还在启动 */
      }
      await new Promise((r) => setTimeout(r, 250))
    }
    if (!ready) throw new Error(`server 未在 ${BASE} 就绪`)
  }

  for (const scope of SCOPES) {
    const viewport = VIEWPORTS[scope]
    if (!viewport) throw new Error(`未知视口档：${scope}`)
    const context = await browser.newContext({ viewport, deviceScaleFactor: 1 })
    if (SERVER_MODE === 'dist') {
      await context.addInitScript(
        ([key, value]) => {
          try {
            window.localStorage.setItem(key, value)
          } catch {
            /* ignore */
          }
        },
        ['mioc-auth-snapshot', MOCK_AUTH_SNAPSHOT],
      )
    }
    const page = await context.newPage()
    const consoleErrors = []
    const pageErrors = []
    const apiErrors = []
    page.on('console', (m) => {
      if (m.type() === 'error') consoleErrors.push(m.text().slice(0, 300))
    })
    page.on('pageerror', (e) => pageErrors.push(String(e.message ?? e).slice(0, 300)))
    page.on('response', (r) => {
      if (!r.url().includes('/api/')) return
      if (r.status() >= 400) apiErrors.push({ status: r.status(), url: r.url().slice(0, 160) })
    })

    if (SERVER_MODE === 'dist') {
      await page.goto(`${BASE}/login`, { waitUntil: 'domcontentloaded' })
      await page.waitForTimeout(1200)
    } else if (process.env.ACC_USER && process.env.ACC_PASS) {
      await login(page, BASE, process.env.ACC_USER, process.env.ACC_PASS)
    } else {
      await page.goto(`${BASE}/login`, { waitUntil: 'domcontentloaded' })
      await page.fill('input[type="text"]', 'admin')
      await page.fill('input[type="password"]', 'mock-password')
      await page.click('button')
      await page.waitForTimeout(2000)
    }
    report.scopes[scope] = {}

    for (const board of BOARDS) {
      const path = board.repairPath || board.path
      await page.goto(`${BASE}${path}`, { waitUntil: 'domcontentloaded' })
      let ready = true
      try {
        await page.waitForFunction(
          () =>
            Boolean(document.querySelector('.staff-copy')) &&
            /* 通用模板的 TOP3 卡是 `.top3-card`，HMI 是 `.hmi-top3-card`（两块都要认）。 */
            Boolean(document.querySelector('.hmi-repair-table, .hmi-top3-card, .top3-card')),
          null,
          { timeout: 30000 },
        )
        await page.waitForTimeout(2500)
      } catch {
        ready = false
        check(scope, `${board.id} 渲染出主体`, false, { url: page.url() })
      }
      if (!ready) continue
      const data = await page.evaluate(PROBE)
      report.scopes[scope][board.id] = data

      /* ① staff-copy 文字居中 */
      check(
        scope,
        `${board.id} staff-copy 文字居中（text-align:center 且文字中心与内容盒中心偏差 ≤ ${EXPECT.textCenterTolerancePx}px）`,
        data.textAlign === 'center' && Math.abs(data.textCentered ?? 99) <= EXPECT.textCenterTolerancePx,
        { textAlign: data.textAlign, textCentered: data.textCentered },
      )

      /* ② 维修明细表（只在勾了 repairStyle 的两张上看） */
      if (!board.repairExpect) continue
      if (!data.hasRepairTable) {
        check(scope, `${board.id} 渲染出维修明细表`, false, data.repairHeads)
        continue
      }
      const rows = data.repairRows || []
      if (board.repairExpect === 'empty') {
        check(scope, `${board.id} 无明细数据时保持空表（不补全零汇总行）`, rows.length === 0, rows)
        await page.screenshot({ path: `${OUT}/${TAG}-${scope}-${encodeURIComponent(board.id)}.png` })
        continue
      }
      check(scope, `${board.id} 有维修数据时显示汇总行`, rows.length >= 1, rows.length)
      const summary = rows[0] || []
      check(
        scope,
        `${board.id} 汇总行在最上且「维修员」= ${SUMMARY_LABEL}`,
        String(summary[0] || '') === SUMMARY_LABEL,
        { first: summary[0], allFirstCells: rows.map((r) => r[0]) },
      )
      check(
        scope,
        `${board.id} 维修员列不出现缺陷名（改前用 defectRanking 冒充维修员）`,
        rows.every((row) => !DEFECT_NAMES.includes(String(row[0] || '').trim())),
        rows.map((r) => r[0]),
      )
      const detail = rows.slice(1)
      const sumOf = (index) => detail.reduce((sum, row) => sum + (parseCount(row[index]) ?? 0), 0)
      check(
        scope,
        `${board.id} 汇总行数量列 = 各明细行之和（维修数量/投入数/产出数/当月维修数/当月返修数）`,
        [1, 2, 3, 5, 6].every((index) => (parseCount(summary[index]) ?? -1) === sumOf(index)),
        {
          summary: [summary[1], summary[2], summary[3], summary[5], summary[6]],
          sums: [1, 2, 3, 5, 6].map(sumOf),
          detailRows: detail.length,
        },
      )
      const monthRepair = parseCount(summary[5]) ?? 0
      const monthRework = parseCount(summary[6]) ?? 0
      const expectedRate = monthRepair > 0 ? (monthRework / monthRepair) * 100 : 0
      const actualRate = parsePercent(summary[7])
      check(
        scope,
        `${board.id} 汇总行当月返修率 = 合计返修数 / 合计维修数（分母 0 → 0%）`,
        actualRate !== null && Math.abs(actualRate - expectedRate) <= EXPECT.monthReworkRateTolerance,
        { monthRepair, monthRework, expectedRate: Number(expectedRate.toFixed(2)), actualRate, raw: summary[7] },
      )
      await page.screenshot({ path: `${OUT}/${TAG}-${scope}-${encodeURIComponent(board.id)}.png` })
    }

    const fatalApi = apiErrors.filter((item) => item.status !== 503 && item.status !== 429 && !isIgnorableApiError(item))
    const realConsoleErrors = consoleErrors.filter(
      (text) => !/Failed to load resource/.test(text) || !/\b(503|429)\b/.test(text),
    )
    check(scope, `${scope} 无 console error / page error`, realConsoleErrors.length === 0 && pageErrors.length === 0, {
      consoleErrors: realConsoleErrors.slice(0, 3),
      pageErrors: pageErrors.slice(0, 3),
    })
    check(scope, `${scope} 无致命 API 错误`, fatalApi.length === 0, fatalApi.slice(0, 3))
    await context.close()
  }
} catch (error) {
  console.error('验收中断：', error)
  failures += 1
}

await browser.close()
if (server) server.kill()

report.finishedAt = new Date().toISOString()
report.summary = { total: report.checks.length, failures, skipped }
writeFileSync(resolve(OUT, `report-${TAG}.json`), JSON.stringify(report, null, 2))
console.log(`\n== R80 线体看板（staff-copy 居中 / 维修明细汇总）验收（${TAG} @ ${BASE}）：${report.checks.length} 条断言 / ${failures} 条失败 / ${skipped} 条跳过 ==`)
process.exit(failures > 0 ? 1 : 0)
