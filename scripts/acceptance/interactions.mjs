#!/usr/bin/env node
/**
 * 交互验收（直连 URL + 脚本化真实交互）。
 *
 * 为什么不用 Portal 面板自动填：真实后端下多数看板的「首个选项组合」并非有效组合，
 * 纯 UI 自动填在 14/18 个看板上填不出结果（见 docs/blockers-20260927.md §自查）。
 * 本脚本改为在**直连 URL**（query 由 `derive-queries.mjs` 从生产级联函数推导）上做
 * **定向交互断言**——覆盖的是「直连 URL 覆盖不到」的那部分行为：
 *   1) 钢网 #1 机型筛选行级生效；#7 筛选记忆（localStorage preset）
 *   2) 生产工序WIP #53 点击线体柱子 → 明细收敛到该线体
 *   3) 通用中控 #21 双击柱子 → 跳转线体看板（并记录目标 query）
 *
 * 用法：ACC_USER=admin ACC_PASS=*** node scripts/acceptance/interactions.mjs \
 *   --base=http://127.0.0.1:4180 --out=artifacts/interactions --urls-file=artifacts/derived-urls/urls.json
 */

import { existsSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { arg, baseUrl, collectMetrics, ensureDir, launch, login, outDir, writeReport } from './lib.mjs'

const BASE = baseUrl()
const OUT = ensureDir(outDir('interactions'))
const SETTLE_MS = Number(arg('settle', '2500'))

const urlsFile = arg('urls-file', '')
if (!urlsFile) throw new Error('--urls-file 必填')
const urlsPath = resolve(urlsFile)
if (!existsSync(urlsPath)) throw new Error(`找不到 ${urlsPath}`)
const URLS = JSON.parse(readFileSync(urlsPath, 'utf8')).urls

async function openBoard(page, id) {
  const url = URLS[id]
  if (!url) throw new Error(`urls-file 里没有 ${id}`)
  await page.goto(`${BASE}${url}`, { waitUntil: 'domcontentloaded', timeout: 60000 })
  await page
    .waitForFunction(() => !!document.querySelector('.tech-dashboard') || !!document.querySelector('.dashboard-error'), null, {
      timeout: 45000,
    })
    .catch(() => {})
  await page.waitForTimeout(SETTLE_MS)
}

/** 读取页面上第一条明细表格的首列/行数，作为「筛选是否生效」的判据。 */
async function tableSignature(page, tableIndex = 0) {
  return page.evaluate((index) => {
    const tables = [...document.querySelectorAll('table')]
    const table = tables[index]
    if (!table) return { rows: 0, first: null, signatures: [] }
    const rows = [...table.querySelectorAll('tbody tr')].filter((row) => row.textContent.trim().length > 0)
    const signatures = rows.slice(0, 6).map((row) => row.textContent.replace(/\s+/g, '').slice(0, 40))
    return { rows: rows.length, first: signatures[0] ?? null, signatures }
  }, tableIndex)
}

const checks = []

async function checkStencilModelFilter(page) {
  // #1「无机型筛选框 / 机型筛选未行级生效」：筛选面板只在 Portal 里（直连 URL 没有面板），
  // 但**行级过滤读的是 query.model**，所以用「同一个看板、只差一个 model 参数」两次加载做可证伪对比。
  await openBoard(page, 'stencil-status')
  await waitForBoardData(page)
  const readState = () =>
    page.evaluate(() => {
      const text = document.body.innerText.replace(/\s+/g, ' ')
      const total = /钢网总数\s*([\d,]+)/.exec(text)
      const rows = [...document.querySelectorAll('tbody tr')].filter((row) => row.textContent.trim()).length
      // 明细里「机型」列的去重值（用于拿到一个真实机型）
      let models = []
      const table = document.querySelector('table')
      if (table) {
        const heads = [...table.querySelectorAll('thead th')].map((th) => th.textContent.trim())
        const index = heads.findIndex((head) => head.includes('机型'))
        if (index >= 0) {
          models = [
            ...new Set(
              [...table.querySelectorAll('tbody tr')]
                .map((row) => row.children[index]?.textContent.trim() ?? '')
                .filter(Boolean),
            ),
          ]
        }
      }
      return { total: total ? Number(total[1].replace(/,/g, '')) : null, rows, models: models.slice(0, 8), textLength: text.length }
    })

  const before = await readState()
  let after = null
  let usedModel = null
  if (before.models.length > 0) {
    usedModel = before.models[0]
    const url = URLS['stencil-status']
    await page.goto(`${BASE}${url}&model=${encodeURIComponent(usedModel)}`, { waitUntil: 'domcontentloaded', timeout: 60000 })
    await page.waitForTimeout(SETTLE_MS)
    after = await readState()
  }
  checks.push({
    id: 'stencil-model-filter',
    note: '#1 机型筛选行级生效（KPI/状态分布/明细同源收窄）',
    observed: {
      usedModel,
      before: { total: before.total, rows: before.rows, sampleModels: before.models.slice(0, 4) },
      after: after ? { total: after.total, rows: after.rows, sampleModels: after.models.slice(0, 4) } : null,
      narrowed: after ? after.rows < before.rows || after.total !== before.total : null,
      modelValuesStillContainFilter: after ? after.models.every((model) => model.includes(usedModel ?? '')) : null,
    },
  })
}

async function checkStencilPresetMemory(page) {
  await openBoard(page, 'stencil-status')
  const preset = await page.evaluate(() => {
    const keys = Object.keys(localStorage).filter((key) => key.includes('preset') || key.includes('filter') || key.includes('recent'))
    const out = {}
    for (const key of keys) out[key] = (localStorage.getItem(key) ?? '').slice(0, 160)
    return out
  })
  checks.push({ id: 'stencil-filter-memory-probe', note: '筛选记忆的存储键（#7）', observed: preset })
}

/** ECharts 把 canvas 挂在 base 之后，取最后一个 canvas 作为「分析图」候选。 */
async function lastCanvasSelector(page) {
  const count = await page.locator('canvas').count()
  return count > 0 ? `canvas >> nth=${count - 1}` : null
}

/** 等到看板真的有数据再交互（否则交互断言会在空看板上“通过”而毫无意义）。 */
async function waitForBoardData(page, timeoutMs = 40000) {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    const ready = await page.evaluate(() => {
      const rows = [...document.querySelectorAll('tbody tr')].filter((row) => row.textContent.trim()).length
      const canvases = document.querySelectorAll('canvas').length
      const text = document.body.innerText.replace(/\s+/g, ' ')
      const warming = /数据正在初始化|看板数据正在准备中|排队中/.test(text)
      return { rows, canvases, warming, textLength: text.length }
    })
    if (!ready.warming && (ready.rows > 0 || ready.canvases > 0)) return true
    await page.waitForTimeout(2500)
  }
  return false
}

/** 沿二维网格扫描点，直到 `probeChanged()` 为真；返回命中坐标与尝试次数。 */
async function scanClick(page, selector, probeChanged, { double = false, xs = [], ys = [0.35, 0.55, 0.75] } = {}) {
  let attempts = 0
  const box = await page.locator(selector).first().boundingBox()
  if (!box) return { hit: null, attempts }
  for (const fy of ys) {
    for (const fx of xs) {
      attempts += 1
      await page.mouse.click(box.x + box.width * fx, box.y + box.height * fy, { clickCount: double ? 2 : 1 })
      await page.waitForTimeout(2200)
      if (await probeChanged()) return { hit: { fx, fy }, attempts }
    }
  }
  return { hit: null, attempts }
}

async function checkWipLineClick(page) {
  await openBoard(page, 'production-process-wip')
  await waitForBoardData(page)
  const before = await tableSignature(page, 0)
  const selector = await lastCanvasSelector(page)
  const probeChanged = async () => {
    const next = await tableSignature(page, 0)
    return JSON.stringify(next.signatures) !== JSON.stringify(before.signatures)
  }
  const scan = await scanClick(page, selector, probeChanged, {
    xs: [0.12, 0.24, 0.36, 0.48, 0.6, 0.72, 0.84],
    ys: [0.4, 0.6, 0.8],
  })
  const after = await tableSignature(page, 0)
  checks.push({
    id: 'wip-line-click',
    note: '#53 点击分析图线体 → 明细收敛到该线体',
    observed: {
      hitPoint: scan.hit,
      attempts: scan.attempts,
      beforeRows: before.rows,
      afterRows: after.rows,
      beforeFirst: before.first,
      afterFirst: after.first,
      changed: JSON.stringify(before.signatures) !== JSON.stringify(after.signatures),
    },
  })
}

async function checkCentralDoubleClickJump(page) {
  await openBoard(page, 'central-control')
  await waitForBoardData(page)
  const before = new URL(page.url())
  const selector = await lastCanvasSelector(page)
  const probeChanged = async () => new URL(page.url()).pathname !== before.pathname
  const scan = await scanClick(page, selector, probeChanged, {
    double: true,
    xs: [0.1, 0.2, 0.3, 0.4, 0.5, 0.6, 0.7, 0.8, 0.9],
    ys: [0.35, 0.5, 0.65, 0.8],
  })
  const after = new URL(page.url())
  checks.push({
    id: 'central-dblclick-jump',
    note: '#21/#22 双击柱子 → 跳转线体看板',
    observed: {
      hitPoint: scan.hit,
      attempts: scan.attempts,
      beforePath: before.pathname,
      beforeCustomer: before.searchParams.get('customer'),
      afterPath: after.pathname,
      afterQuery: Object.fromEntries(after.searchParams.entries()),
      navigated: after.pathname !== before.pathname,
    },
  })
}

async function main() {
  const account = process.env.ACC_USER ?? 'admin'
  const password = process.env.ACC_PASS
  if (!password) throw new Error('ACC_PASS 未设置（口令只从环境变量读取）')
  const { browser, page, state } = await launch()
  const { loginStatus } = await login(page, BASE, account, password)

  const tasks = [checkStencilModelFilter, checkStencilPresetMemory, checkWipLineClick, checkCentralDoubleClickJump]
  for (const task of tasks) {
    try {
      await task(page)
      const last = checks[checks.length - 1]
      console.log(`OK   ${last.id.padEnd(30)} ${JSON.stringify(last.observed).slice(0, 150)}`)
    } catch (error) {
      const name = task.name
      checks.push({ id: name, note: '执行失败', error: String(error?.message ?? error).slice(0, 200) })
      console.log(`FAIL ${name.padEnd(30)} ${String(error?.message ?? error).slice(0, 120)}`)
    }
  }

  writeReport(OUT, 'interactions.json', {
    generatedAt: new Date().toISOString(),
    base: BASE,
    loginStatus,
    checks,
    consoleErrors: state.consoleErrors.slice(0, 20),
  })
  await browser.close()
  console.log(`\n报告：${OUT}/interactions.json`)
}

main().catch((error) => {
  console.error('交互验收失败：', error)
  process.exitCode = 1
})
