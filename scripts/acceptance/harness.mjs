#!/usr/bin/env node
/**
 * 直连 URL 验收（压缩构建 dist + /api 反代 127.0.0.1:8080）。
 *
 * 每个看板用真实 routeId 直连，采集：根节点、错误横幅、空态标记、文本量、canvas 数、
 * 视口溢出、console 错误、/api 非 2xx；输出 JSON 报告 + 截图到 artifacts/。
 * 503（DATA_WARMING_UP）/ 429（REFRESH_QUEUE_BUSY）按退避重试。
 *
 * 用法：
 *   ACC_USER=admin ACC_PASS=*** node scripts/acceptance/harness.mjs \
 *     --base=http://127.0.0.1:4180 --out=artifacts/acceptance-2k \
 *     [--boards=stencil-status,equipment-maintenance] [--viewports=2k,fhd] [--retries=8]
 */

import {
  arg,
  baseUrl,
  launch,
  classify as classifyMetrics,
  collectMetrics,
  directUrl,
  discoverRoutes,
  ensureDir,
  loadExplicitUrls,
  loadPortalUrls,
  login,
  outDir,
  selectSpecs,
  selectViewports,
  STATE_LABEL,
  writeReport,
} from './lib.mjs'

const BASE = baseUrl()
const OUT = ensureDir(outDir('acceptance'))
const RETRIES = Number(arg('retries', '8'))
const RETRY_WAIT_MS = Number(arg('retry-wait', '5000'))
const SETTLE_MS = Number(arg('settle', '1500'))
const PORTAL_URLS = loadPortalUrls(arg('from-portal-report', ''))
const EXPLICIT_URLS = loadExplicitUrls(arg('urls-file', ''))

async function collectBoard(page, state, spec, catalog, viewport, dir) {
  const { url, routeId, source } = directUrl(spec, catalog, PORTAL_URLS, EXPLICIT_URLS)
  const consoleStart = state.consoleErrors.length
  const apiStart = state.apiErrors.length
  await page.setViewportSize({ width: viewport.width, height: viewport.height })
  let navigationError = null
  try {
    await page.goto(`${BASE}${url}`, { waitUntil: 'domcontentloaded', timeout: 60000 })
  } catch (error) {
    navigationError = String(error.message ?? error).slice(0, 300)
  }
  await page
    .waitForFunction(
      () => !!document.querySelector('.tech-dashboard') || !!document.querySelector('.dashboard-error'),
      null,
      // 20s 足够（失败看板会很快渲染出 `.dashboard-error` 横幅）；
      // 原来 45s 会让每个失败看板每档多花 45s，在四档 × 多板下很贵。
      { timeout: 20000 },
    )
    .catch(() => {})
  await page.waitForTimeout(SETTLE_MS)
  const metrics = await collectMetrics(page)
  const screenshot = `${dir}/${spec.id}-${viewport.name}.png`
  await page.screenshot({ path: screenshot, fullPage: false }).catch(() => {})
  return {
    id: spec.id,
    reviewed: !!spec.reviewed,
    viewport: viewport.name,
    url,
    routeId,
    urlSource: source,
    navigationError,
    metrics,
    consoleErrors: state.consoleErrors.slice(consoleStart).slice(0, 12),
    apiErrors: state.apiErrors.slice(apiStart).slice(0, 12),
    screenshot,
  }
}

/**
 * 对一次采集做三态分类（实现在 lib.mjs，供 harness / portal-path / probe 共用）。
 */
function classify(result) {
  return classifyMetrics(result.metrics, result.apiErrors)
}

function isUsable(result) {
  const { state } = classify(result)
  return state === 'data' || state === 'empty'
}

async function main() {
  const account = process.env.ACC_USER ?? 'admin'
  const password = process.env.ACC_PASS
  if (!password) throw new Error('ACC_PASS 未设置（口令只从环境变量读取）')
  const { browser, page, state, executablePath } = await launch()
  const { token, snapshot, loginStatus, displayName } = await login(page, BASE, account, password)
  const specs = selectSpecs()
  const catalog = await discoverRoutes(BASE, token, specs)
  const viewports = selectViewports()

  const results = []
  // ⚠️ 循环顺序必须是「看板 → 档位」而不是「档位 → 看板」：
  // 后端快照是**按 route 预热**的（首次 503 DATA_WARMING_UP，缓存 ~3 分钟）。
  // 同一条 URL 的四档连续访问 = 1 次预热 + 3 次命中缓存；若把档位放在外层（每轮走完 19 个看板），
  // 回到同一看板时缓存早已过期，会把预热成本付 4 遍（实测慢约 4 倍）。
  for (const spec of specs) {
    for (const viewport of viewports) {
      let result = null
      for (let attempt = 0; attempt <= RETRIES; attempt += 1) {
        result = await collectBoard(page, state, spec, catalog, viewport, OUT)
        // 只在「预热/排队」与「硬错误」时重试；已经拿到内容（含确实为空态）就结束。
        const { state: boardState } = classify(result)
        if (boardState !== 'warming' && boardState !== 'error') break
        if (attempt === RETRIES) break
        await page.waitForTimeout(RETRY_WAIT_MS)
      }
      const verdict = classify(result)
      result.state = verdict.state
      result.stateReason = verdict.reason
      results.push(result)
      const flag = STATE_LABEL[verdict.state]
      console.log(
        `${flag.padEnd(5)} ${result.id.padEnd(26)} ${viewport.name.padEnd(5)} nums=${String(result.metrics.positiveNumbers).padEnd(4)} rows=${String(result.metrics.tableRows).padEnd(4)} canvas=${String(result.metrics.canvases).padEnd(3)} overflowX=${String(result.metrics.docOverflowX).padEnd(5)} apiErr=${String(result.apiErrors.length).padEnd(3)} ${verdict.state === 'data' || verdict.state === 'empty' ? '' : verdict.reason.slice(0, 60)}`,
      )
    }
  }
  const report = {
    generatedAt: new Date().toISOString(),
    mode: 'direct',
    base: BASE,
    urlSource: PORTAL_URLS ? 'portal' : 'catalog-first',
    outDir: OUT,
    executablePath,
    loginStatus,
    displayName,
    catalog: Object.fromEntries(
      Object.entries(catalog).map(([code, value]) => [
        code,
        { status: value.status, count: value.count, routeId: value.picked?.routeId ?? null },
      ]),
    ),
    results,
  }
  writeReport(OUT, 'report.json', report)
  await browser.close()

  console.log(`\n报告：${OUT}/report.json`)
  const byState = results.reduce((acc, item) => {
    acc[item.state] = (acc[item.state] ?? 0) + 1
    return acc
  }, {})
  console.log(`总计 ${results.length} 次采集：` + Object.entries(byState).map(([key, value]) => `${key}=${value}`).join(' '))
  const bad = results.filter((item) => item.state === 'error')
  if (bad.length) console.log(`硬失败（需处理）：${bad.map((item) => `${item.id}/${item.viewport}`).join(', ')}`)
  const overflow = results.filter((item) => item.metrics.docOverflowX > 0)
  if (overflow.length) {
    console.log(`横向溢出：${overflow.map((item) => `${item.id}/${item.viewport}=${item.metrics.docOverflowX}px`).join(', ')}`)
  } else {
    console.log('横向溢出：全部为 0（四档视口均无横向溢出）')
  }
}

main().catch((error) => {
  console.error('直连验收失败：', error)
  process.exitCode = 1
})
