#!/usr/bin/env node
/**
 * URL 变体探针：对同一看板试多个 query 组合，找出「能拿到真实数据」的那一个。
 *
 * 为什么需要它：`/smt-production`、`/line-body` 这类线体看板在真实后端下**同一线体属于多个
 * 制造部/车间**（实测 22F03 有 3 条、24S04 有 4 条授权路由），只给 `line` 会报
 * `ROUTE_NOT_FOUND：线体 X 匹配到 N 条授权路由，请补充基地/制造部/车间后重试`。
 * 与其猜组合，不如一次把候选全试一遍，用同一套三态分类（DATA/EMPTY/WARM/FAIL）判定。
 *
 * 用法：
 *   ACC_USER=admin ACC_PASS=*** node scripts/acceptance/probe-urls.mjs \
 *     --base=http://127.0.0.1:4181 --out=artifacts/probe-line \
 *     --urls-file=/tmp/variants.json      # {"label": "/path?query", ...}
 *     [--retries=3 --retry-wait=5000 --settle=2500]
 */

import {
  arg,
  baseUrl,
  classify,
  collectMetrics,
  ensureDir,
  launch,
  login,
  outDir,
  STATE_LABEL,
  writeReport,
} from './lib.mjs'
import { existsSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'

const BASE = baseUrl()
const OUT = ensureDir(outDir('probe'))
const SETTLE_MS = Number(arg('settle', '2500'))
const RETRIES = Number(arg('retries', '3'))
const RETRY_WAIT_MS = Number(arg('retry-wait', '5000'))

const urlsFile = arg('urls-file', '')
if (!urlsFile) throw new Error('--urls-file 必填')
const file = resolve(urlsFile)
if (!existsSync(file)) throw new Error(`找不到 ${file}`)
const parsed = JSON.parse(readFileSync(file, 'utf8'))
const entries = Array.isArray(parsed)
  ? parsed.map((item) => [item.label ?? item.id ?? item.url, item.url ?? item.path])
  : Object.entries(parsed.urls ?? parsed)

async function main() {
  const account = process.env.ACC_USER ?? 'admin'
  const password = process.env.ACC_PASS
  if (!password) throw new Error('ACC_PASS 未设置（口令只从环境变量读取）')
  const { browser, page, state } = await launch()
  const { loginStatus } = await login(page, BASE, account, password)

  const results = []
  for (const [label, url] of entries) {
    if (!url) continue
    let result = null
    for (let attempt = 0; attempt <= RETRIES; attempt += 1) {
      const apiStart = state.apiErrors.length
      await page.goto(`${BASE}${url}`, { waitUntil: 'domcontentloaded', timeout: 60000 }).catch(() => {})
      await page
        .waitForFunction(
          () => !!document.querySelector('.tech-dashboard') || !!document.querySelector('.dashboard-error'),
          null,
          { timeout: 40000 },
        )
        .catch(() => {})
      await page.waitForTimeout(SETTLE_MS)
      const metrics = await collectMetrics(page)
      const apiErrors = state.apiErrors.slice(apiStart)
      const verdict = classify(metrics, apiErrors)
      result = { label, url, state: verdict.state, reason: verdict.reason, metrics, apiErrors }
      if (verdict.state !== 'warming' && verdict.state !== 'error') break
      if (attempt === RETRIES) break
      await page.waitForTimeout(RETRY_WAIT_MS)
    }
    results.push(result)
    console.log(
      `${STATE_LABEL[result.state].padEnd(5)} ${String(result.label).slice(0, 46).padEnd(46)} nums=${String(result.metrics.positiveNumbers).padEnd(4)} rows=${String(result.metrics.tableRows).padEnd(4)} canvas=${String(result.metrics.canvases).padEnd(3)} ${result.state === 'data' || result.state === 'empty' ? '' : result.reason.slice(0, 70)}`,
    )
  }
  writeReport(OUT, 'probe.json', { generatedAt: new Date().toISOString(), base: BASE, loginStatus, results })
  await browser.close()
  console.log(`\n报告：${OUT}/probe.json`)
}

main().catch((error) => {
  console.error('探针失败：', error)
  process.exitCode = 1
})
