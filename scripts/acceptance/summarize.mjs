#!/usr/bin/env node
/**
 * 收尾汇总：把各验收产物合并成一张「看板 × 档位」结论表 + 总账。
 *
 * 输入（都存在就用，缺失就标注跳过）：
 *   artifacts/acceptance-final-4v/report.json   四档直连验收（harness.mjs）
 *   artifacts/derived-urls/urls.json            权威直连 URL（derive-queries.mjs 生产级联推导）
 *   artifacts/fonts-2k/measure.json             字体审计（measure.mjs）
 *   artifacts/interactions/interactions.json     交互断言（interactions.mjs）
 *   docs/blockers-20260927.md                   阻碍项判定（人读，不在本脚本里解析）
 *
 * 用法：node scripts/acceptance/summarize.mjs [--out=artifacts/summary.json]
 */

import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { arg, ensureDir } from './lib.mjs'

const ROOT = process.cwd()
const OUT = resolve(arg('out', 'artifacts/summary.json'))

function readJson(path) {
  const file = resolve(ROOT, path)
  if (!existsSync(file)) return null
  try {
    return JSON.parse(readFileSync(file, 'utf8'))
  } catch {
    return null
  }
}

const acceptance = readJson('artifacts/acceptance-final-4v/report.json')
const urls = readJson('artifacts/derived-urls/urls.json')
const fonts = readJson('artifacts/fonts-2k/measure.json')
// 线体族（KBN01/18）的根节点是 `.smt-production-page`，历史上单独跑过一份；合并进来避免字体缺失。
const fontsExtra = arg('fonts-extra', '')
  ? readJson(arg('fonts-extra'))
  : readJson('artifacts/fonts-line/measure.json')
const interactions = readJson('artifacts/interactions/interactions.json')

const summary = {
  generatedAt: new Date().toISOString(),
  boards: {},
  totals: { byState: {}, overflow: 0, collected: 0 },
  fonts: {},
  interactions: interactions?.checks ?? null,
  missing: [],
}

if (!acceptance) summary.missing.push('artifacts/acceptance-final-4v/report.json')
if (!urls) summary.missing.push('artifacts/derived-urls/urls.json')
if (!fonts) summary.missing.push('artifacts/fonts-2k/measure.json')
if (!interactions) summary.missing.push('artifacts/interactions/interactions.json')

for (const item of acceptance?.results ?? []) {
  const board = (summary.boards[item.id] ??= { viewports: {}, url: urls?.urls?.[item.id] ?? null, reviewed: !!item.reviewed })
  board.viewports[item.viewport] = {
    state: item.state,
    reason: item.stateReason,
    positiveNumbers: item.metrics.positiveNumbers,
    tableRows: item.metrics.tableRows,
    canvases: item.metrics.canvases,
    overflowX: item.metrics.docOverflowX,
    urlSource: item.urlSource,
  }
  summary.totals.collected += 1
  summary.totals.byState[item.state] = (summary.totals.byState[item.state] ?? 0) + 1
  if (item.metrics.docOverflowX > 0) summary.totals.overflow += 1
}

for (const item of fonts?.results ?? []) {
  const fontInfo = item.geometry?.['__fonts']
  summary.fonts[item.id] = fontInfo
    ? { min: fontInfo.min, under12: fontInfo.under12, under14: fontInfo.under14, total: fontInfo.total, buckets: fontInfo.buckets }
    : null
}
for (const item of fontsExtra?.results ?? []) {
  const fontInfo = item.geometry?.['__fonts']
  if (!fontInfo) continue
  summary.fonts[item.id] = {
    min: fontInfo.min,
    under12: fontInfo.under12,
    under14: fontInfo.under14,
    total: fontInfo.total,
    buckets: fontInfo.buckets,
    source: 'fonts-line',
  }
}

ensureDir(resolve(OUT, '..'))
writeFileSync(OUT, JSON.stringify(summary, null, 2))

console.log('看板 × 档位结论：')
const order = ['2k', 'fhd', 'wxga', 'hd']
for (const [id, board] of Object.entries(summary.boards)) {
  const cells = order.map((vp) => {
    const cell = board.viewports[vp]
    if (!cell) return `${vp}:--`
    const short = { data: 'DATA', empty: 'EMPTY', warming: 'WARM', error: 'FAIL' }[cell.state] ?? cell.state
    return `${vp}:${short}${cell.overflowX > 0 ? `(ovf${cell.overflowX})` : ''}`
  })
  const font = summary.fonts[id]
  console.log(
    `  ${id.padEnd(26)} ${board.reviewed ? '[已过审]' : '        '} ${cells.join('  ')}${font ? `  字体min=${font.min}px under14=${font.under14}/${font.total}` : ''}`,
  )
}
console.log(`\n总账：采集 ${summary.totals.collected} 次｜状态 ${JSON.stringify(summary.totals.byState)}｜横向溢出 ${summary.totals.overflow} 次`)
if (summary.missing.length) console.log(`缺失输入：${summary.missing.join(', ')}`)
console.log(`\n汇总：${OUT}`)
