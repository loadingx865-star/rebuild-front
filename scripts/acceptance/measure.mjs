#!/usr/bin/env node
/**
 * 几何/字体测量探针（压缩构建 + 真实后端）。
 *
 * 用途：
 *  1) #55「人员资质看板留白多、不饱满」需要**可量化证据**——量各分区实际高度、
 *     内容填充率（内容高 / 分区高）与字号，才能对照原型给出目标值；
 *  2) 收尾的「字体 / 分辨率」综合测试需要同一套指标。
 *
 * 用法：
 *   ACC_USER=admin ACC_PASS=*** node scripts/acceptance/measure.mjs \
 *     --base=http://127.0.0.1:4180 --out=artifacts/measure \
 *     --boards=personnel-qualification [--viewports=2k,fhd,wxga,hd] \
 *     [--from-portal-report=artifacts/portal-x/direct-urls.json] \
 *     [--selectors='[".main-content",".tech-card"]']
 */

import {
  arg,
  baseUrl,
  launch,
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
  writeReport,
} from './lib.mjs'

const BASE = baseUrl()
const OUT = ensureDir(outDir('measure'))
const PORTAL_URLS = loadPortalUrls(arg('from-portal-report', ''))
const EXPLICIT_URLS = loadExplicitUrls(arg('urls-file', ''))
const EXTRA_SELECTORS = JSON.parse(arg('selectors', '[]'))
const SETTLE_MS = Number(arg('settle', '2000'))

const BASE_SELECTORS = [
  '.tech-dashboard',
  '.dashboard-container',
  '.main-content',
  '.top-section',
  '.middle-section',
  '.bottom-section',
  '.tech-card',
  'h1',
]

async function measure(page, extraSelectors) {
  return page.evaluate((selectors) => {
    const rootEl =
      document.querySelector('.tech-dashboard') ??
      document.querySelector('.smt-production-page') ??
      document.body
    const describe = (element) => {
      const style = getComputedStyle(element)
      const rect = element.getBoundingClientRect()
      const inner = [...element.children].reduce((sum, child) => {
        const childRect = child.getBoundingClientRect()
        return sum + Math.max(0, childRect.height)
      }, 0)
      return {
        selector: element.className ? `${element.tagName.toLowerCase()}.${String(element.className).split(/\s+/).slice(0, 2).join('.')}` : element.tagName.toLowerCase(),
        width: Math.round(rect.width),
        height: Math.round(rect.height),
        fontSize: style.fontSize,
        lineHeight: style.lineHeight,
        fontWeight: style.fontWeight,
        color: style.color,
        display: style.display,
        gridTemplateRows: style.gridTemplateRows === 'none' ? null : style.gridTemplateRows,
        gridTemplateColumns: style.gridTemplateColumns === 'none' ? null : style.gridTemplateColumns,
        overflowX: element.scrollWidth - element.clientWidth,
        overflowY: element.scrollHeight - element.clientHeight,
        childrenHeightSum: Math.round(inner),
        fillRatio: rect.height > 0 ? Number((inner / rect.height).toFixed(3)) : null,
      }
    }
    const out = {}
    for (const selector of selectors) {
      const nodes = [...document.querySelectorAll(selector)].slice(0, 8)
      out[selector] = nodes.map(describe)
    }
    // 主要分区的直接子元素几何（用于判断留白分布）
    const main = document.querySelector('.main-content')
    out['__mainChildren'] = main
      ? [...main.children].map((child) => {
          const rect = child.getBoundingClientRect()
          return {
            cls: String(child.className).slice(0, 60),
            top: Math.round(rect.top),
            height: Math.round(rect.height),
            contentHeight: Math.round(child.scrollHeight),
          }
        })
      : []
    // 文本节点密度：空文本占比（"不饱满" 的客观代理指标）
    const allText = document.querySelectorAll('.tech-dashboard *')
    let emptyBlocks = 0
    let textBlocks = 0
    for (const node of allText) {
      if (node.children.length > 0) continue
      const rect = node.getBoundingClientRect()
      if (rect.width < 40 || rect.height < 10) continue
      textBlocks += 1
      if (((node.textContent ?? '').trim().length) === 0) emptyBlocks += 1
    }
    out['__textDensity'] = { textBlocks, emptyBlocks, emptyRatio: textBlocks ? Number((emptyBlocks / textBlocks).toFixed(3)) : null }
    // 字体审计：车间远距离可读性的客观判据。
    // 只看**有可见文本的叶子节点**，按计算字号统计分布，并列出最小的几个及其上下文，
    // 便于定位「哪块字太小」（而不是靠肉眼看截图猜）。
    const fontBuckets = {}
    const smallest = []
    // 采样上限：线体看板这类页面的叶子节点可达万级，逐节点 getComputedStyle 会拖慢到分钟级。
    const FONT_SAMPLE_CAP = 4000
    let sampled = 0
    for (const node of rootEl.querySelectorAll('*')) {
      if (node.children.length > 0) continue
      const raw = (node.textContent ?? '').trim()
      if (raw.length === 0) continue
      const rect = node.getBoundingClientRect()
      if (rect.width < 2 || rect.height < 2) continue
      const style = getComputedStyle(node)
      if (style.visibility === 'hidden' || style.display === 'none' || Number(style.opacity) === 0) continue
      const size = Math.round(Number.parseFloat(style.fontSize) || 0)
      if (!size) continue
      fontBuckets[size] = (fontBuckets[size] ?? 0) + 1
      sampled += 1
      if (smallest.length < 400) {
        smallest.push({
          size,
          text: raw.slice(0, 24),
          cls: String(node.className || node.tagName).slice(0, 40),
          weight: style.fontWeight,
        })
      }
      if (sampled >= FONT_SAMPLE_CAP) break
    }
    smallest.sort((a, b) => a.size - b.size)
    out['__fonts'] = {
      buckets: Object.fromEntries(Object.entries(fontBuckets).sort((a, b) => Number(a[0]) - Number(b[0]))),
      min: smallest.length ? smallest[0].size : null,
      under12: smallest.filter((item) => item.size < 12).length,
      under14: smallest.filter((item) => item.size < 14).length,
      total: smallest.length,
      smallestSamples: smallest.slice(0, 12),
    }
    out['__viewport'] = {
      innerWidth: window.innerWidth,
      innerHeight: window.innerHeight,
      canvasScale: getComputedStyle(document.querySelector('.tech-dashboard') ?? document.documentElement).transform,
    }
    return out
  }, [...BASE_SELECTORS, ...extraSelectors])
}

async function main() {
  const account = process.env.ACC_USER ?? 'admin'
  const password = process.env.ACC_PASS
  if (!password) throw new Error('ACC_PASS 未设置（口令只从环境变量读取）')
  const { browser, page, state } = await launch()
  const { token, loginStatus } = await login(page, BASE, account, password)
  const specs = selectSpecs()
  const catalog = await discoverRoutes(BASE, token, specs)
  const viewports = selectViewports()

  const results = []
  for (const viewport of viewports) {
    for (const spec of specs) {
      const { url, source } = directUrl(spec, catalog, PORTAL_URLS, EXPLICIT_URLS)
      await page.setViewportSize({ width: viewport.width, height: viewport.height })
      await page.goto(`${BASE}${url}`, { waitUntil: 'domcontentloaded', timeout: 60000 }).catch(() => {})
      await page
        .waitForFunction(() => !!document.querySelector('.tech-dashboard') || !!document.querySelector('.dashboard-error'), null, {
          timeout: 45000,
        })
        .catch(() => {})
      await page.waitForTimeout(SETTLE_MS)
      const metrics = await collectMetrics(page)
      const geometry = await measure(page, EXTRA_SELECTORS)
      const screenshot = `${OUT}/${spec.id}-${viewport.name}.png`
      await page.screenshot({ path: screenshot }).catch(() => {})
      results.push({ id: spec.id, viewport: viewport.name, url, urlSource: source, metrics, geometry, screenshot })
      console.log(`MEASURED ${spec.id} ${viewport.name} text=${metrics.textLength} canvas=${metrics.canvases} overflowX=${metrics.docOverflowX}`)
      const fonts = geometry['__fonts']
      if (fonts) {
        console.log(
          `   fonts: min=${fonts.min}px under14=${fonts.under14}/${fonts.total} under12=${fonts.under12} buckets=${JSON.stringify(fonts.buckets)}`,
        )
      }
      console.log(
        `   mainChildren=${JSON.stringify(geometry['__mainChildren'])} textDensity=${JSON.stringify(geometry['__textDensity'])}`,
      )
      console.log(`   main-content=${JSON.stringify(geometry['.main-content']?.[0] ?? null)}`)
    }
  }
  writeReport(OUT, 'measure.json', {
    generatedAt: new Date().toISOString(),
    base: BASE,
    loginStatus,
    extraSelectors: EXTRA_SELECTORS,
    results,
  })
  await browser.close()
  console.log(`\n报告：${OUT}/measure.json`)
}

main().catch((error) => {
  console.error('测量失败：', error)
  process.exitCode = 1
})
