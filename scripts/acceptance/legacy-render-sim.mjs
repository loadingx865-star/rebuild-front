/**
 * 旧内核兜底样式的**覆盖度**审计（在真实页面上跑）。
 *
 * ── 它回答两个问题 ─────────────────────────────────────────────────────
 *
 *   1. **不挂 `html.no-flex-gap` 时，产物里有没有任何兜底偷偷生效？**
 *      —— 这就是「不要丢失现代浏览器的样式」这条约束的判据。期望：0 处生效。
 *   2. **挂上 `html.no-flex-gap` 后，每个「可见 flex 容器 + 计算 gap > 0」的
 *      子元素是不是都拿到了等于 gap 的外边距？** 期望：除插件主动跳过的
 *      （`flex-wrap`）之外，全部覆盖。
 *
 * ── 为什么判据是「子元素计算外边距 == 容器 gap」而不是「量两点间距」──
 *   看板画布有 `transform: scale()`，量像素要一路换算；而计算样式里的
 *   `gap` 与 `margin-left` 都是**设计像素**，直接可比。并且这样不依赖
 *   两次测量之间的 DOM 不变（看板会实时重渲染）。
 *
 * 用法：
 *   node scripts/acceptance/legacy-render-sim.mjs --base=http://127.0.0.1:4199
 */

import { createRequire } from 'node:module'
import { existsSync, mkdirSync, readdirSync, writeFileSync } from 'node:fs'
import path from 'node:path'

/**
 * 解析 playwright 模块位置。
 *
 * 本项目没有把 playwright 装进 devDependencies（验收工具走 `@playwright/cli`），
 * 所以按以下顺序找：
 *   1. `PW_MODULE` 环境变量指定的目录
 *   2. 项目 node_modules
 *   3. npx 缓存（`~/.npm/_npx/<hash>/node_modules/playwright`）—— 取版本号最大的一个
 */
function resolvePlaywright() {
  const candidates = []
  if (process.env.PW_MODULE) candidates.push(process.env.PW_MODULE)
  candidates.push(path.resolve('node_modules'))

  const npxRoot = path.join(process.env.HOME ?? '', '.npm', '_npx')
  try {
    for (const entry of readdirSync(npxRoot)) {
      const candidate = path.join(npxRoot, entry, 'node_modules')
      if (existsSync(path.join(candidate, 'playwright', 'package.json'))) candidates.push(candidate)
    }
  } catch {
    // 没有 npx 缓存目录就跳过。
  }

  for (const candidate of candidates) {
    try {
      return createRequire(path.join(candidate, 'index.js'))('playwright')
    } catch {
      // 试下一个候选。
    }
  }
  throw new Error(
    '找不到 playwright 模块。装一个（npm i -D playwright）或用 PW_MODULE=<含 node_modules 的目录> 指定。',
  )
}

const { chromium } = resolvePlaywright()

function arg(name, fallback = null) {
  const hit = process.argv.find((v) => v.startsWith(`--${name}=`))
  return hit ? hit.slice(name.length + 3) : fallback
}

const base = arg('base', 'http://127.0.0.1:4199')
const outDir = path.resolve(arg('out', 'artifacts/chrome70-legacy-sim'))
mkdirSync(outDir, { recursive: true })

const VIEWPORT = { width: 1920, height: 1080 }
const ROUTES = (
  arg('routes', '/zero-defect,/key-personnel-attendance,/work-order-query,/equipment-maintenance') || ''
)
  .split(',')
  .map((value) => value.trim())
  .filter(Boolean)

/** 用本机已装的浏览器跑，不走 Playwright 自带的下载（revision 不一定对得上）。 */
function resolveExecutable() {
  const explicit = arg('executable', process.env.PW_EXECUTABLE ?? '')
  const candidates = [
    explicit,
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    `${process.env.HOME}/Library/Caches/ms-playwright/chromium-1217/chrome-mac-arm64/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing`,
  ].filter(Boolean)
  for (const candidate of candidates) {
    if (existsSync(candidate)) return candidate
  }
  return undefined
}

/**
 * 页面内审计（自包含：playwright 只序列化函数源码）。
 *
 * 对每个「可见的 flex / inline-flex 容器 + 主轴 gap > 0 + 至少 2 个可见子元素」，
 * 逐个统计第 2..n 个子元素在主轴方向上的计算外边距：
 *   covered   —— 外边距 ≈ gap（兜底生效）
 *   zero      —— 外边距为 0（兜底没生效）
 *   other     —— 别的值（作者自己写的外边距 / auto 保护等）
 */
const AUDIT = () => {
  const near = (a, b) => Math.abs(a - b) < 0.6
  const containers = []

  for (const el of document.querySelectorAll('*')) {
    const cs = getComputedStyle(el)
    if (cs.display !== 'flex' && cs.display !== 'inline-flex') continue
    if (cs.visibility === 'hidden') continue
    const rect = el.getBoundingClientRect()
    if (rect.width < 4 || rect.height < 4) continue

    const column = String(cs.flexDirection || 'row').startsWith('column')
    const gap = Number.parseFloat((column ? cs.rowGap : cs.columnGap) || '0')
    if (!Number.isFinite(gap) || gap <= 0) continue

    const children = Array.from(el.children).filter((child) => {
      const c = getComputedStyle(child)
      if (c.display === 'none') return false
      const r = child.getBoundingClientRect()
      return r.width + r.height > 0
    })
    if (children.length < 2) continue

    let covered = 0
    let zero = 0
    let other = 0
    const samples = []
    for (let i = 1; i < children.length; i += 1) {
      const c = getComputedStyle(children[i])
      const margin = Number.parseFloat((column ? c.marginTop : c.marginLeft) || '0')
      if (near(margin, gap)) covered += 1
      else if (Math.abs(margin) < 0.01) zero += 1
      else {
        other += 1
        if (samples.length < 3) samples.push({ margin, value: column ? c.marginTop : c.marginLeft })
      }
    }

    const cls =
      typeof el.className === 'string' ? el.className.trim().split(/\s+/).slice(0, 3).join('.') : ''
    containers.push({
      selector: `${el.tagName.toLowerCase()}${cls ? '.' + cls : ''}`,
      gap,
      column,
      children: children.length - 1,
      covered,
      zero,
      other,
      samples,
    })
  }
  return containers
}

function summarize(containers) {
  const fullyCovered = containers.filter((c) => c.covered === c.children)
  const untouched = containers.filter((c) => c.covered === 0)
  const partial = containers.filter((c) => c.covered > 0 && c.covered < c.children)
  return { total: containers.length, fullyCovered: fullyCovered.length, untouched: untouched.length, partial }
}

const browser = await chromium.launch({ executablePath: resolveExecutable() })
const context = await browser.newContext({ viewport: VIEWPORT })
const page = await context.newPage()

const consoleErrors = []
page.on('console', (msg) => {
  if (msg.type() === 'error') consoleErrors.push(msg.text())
})
page.on('pageerror', (err) => consoleErrors.push(String(err)))

await page.goto(`${base}/login`, { waitUntil: 'domcontentloaded' })
await page.fill('input[autocomplete="username"]', 'admin')
await page.fill('input[autocomplete="current-password"]', 'mock')
await page.click('button')
await page.waitForURL('**/portal', { timeout: 30000 }).catch(() => {})
await page.waitForTimeout(3000)

const report = { base, viewport: VIEWPORT, views: [] }

async function auditView(id) {
  await page.evaluate(() => document.documentElement.classList.remove('no-flex-gap'))
  await page.waitForTimeout(500)
  const modern = await page.evaluate(AUDIT)
  await page.screenshot({ path: path.join(outDir, `${id}-modern.png`) })

  await page.evaluate(() => document.documentElement.classList.add('no-flex-gap'))
  await page.waitForTimeout(500)
  const legacy = await page.evaluate(AUDIT)
  await page.screenshot({ path: path.join(outDir, `${id}-legacy-sim.png`) })

  await page.evaluate(() => document.documentElement.classList.remove('no-flex-gap'))

  const modernSummary = summarize(modern)
  const legacySummary = summarize(legacy)
  const result = {
    id,
    url: page.url(),
    modern: { ...modernSummary, leaked: modern.filter((c) => c.covered > 0) },
    legacy: { ...legacySummary, untouched: legacy.filter((c) => c.covered === 0) },
  }
  report.views.push(result)

  console.log(
    `[${id}] 容器 ${modernSummary.total} 个｜未加类时兜底生效 ${modernSummary.fullyCovered + modernSummary.partial} 个（应为 0）` +
      `|加类后全覆盖 ${legacySummary.fullyCovered} 个、完全没覆盖 ${legacySummary.untouched} 个`,
  )
  for (const item of result.modern.leaked.slice(0, 5)) {
    console.log(`    ⚠ 泄露(modern 生效了兜底)：${item.selector} gap=${item.gap}`)
  }
  for (const item of result.legacy.untouched.slice(0, 10)) {
    console.log(`    · 未覆盖：${item.selector} gap=${item.gap} children=${item.children}`)
  }
  for (const item of legacy.filter((c) => c.partial > 0 || (c.other > 0 && c.covered > 0)).slice(0, 5)) {
    console.log(
      `    ~ 部分覆盖：${item.selector} gap=${item.gap} covered=${item.covered}/${item.children} other=${item.other} ${JSON.stringify(item.samples)}`,
    )
  }
}

await auditView('portal')

for (const route of ROUTES) {
  try {
    await page.goto(`${base}${route}`, { waitUntil: 'domcontentloaded', timeout: 20000 })
    await page.waitForTimeout(6000)
    await auditView(`route${route.replace(/\//g, '-')}`)
  } catch (error) {
    console.log(`[${route}] 跳过：${error instanceof Error ? error.message : String(error)}`)
  }
}

writeFileSync(path.join(outDir, 'report.json'), JSON.stringify({ ...report, consoleErrors }, null, 2))
await browser.close()
console.log(`\n报告：${path.join(outDir, 'report.json')}`)
