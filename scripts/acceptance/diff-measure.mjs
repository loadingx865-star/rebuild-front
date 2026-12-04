#!/usr/bin/env node
/**
 * 对比两次 `measure.mjs` 产出，判断「现代渲染是否发生变化」。
 *
 * 为什么不用像素 diff：验收环境接的是**真实生产后端**，数据本身每次都在变，
 * 截图必然有差异。而约束 1 关心的是「改动是否改变了渲染」——那是**几何与排版**层面的性质：
 * 分区尺寸、网格轨道、字号/行高、溢出量、内容填充率。这些对数据不敏感（除列表长度类）。
 *
 * 用法：node scripts/acceptance/diff-measure.mjs <before.json> <after.json> [--tolerance=1]
 * 退出码：0 = 无超容差差异；1 = 有差异（列出明细）。
 */

import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'

const [beforePath, afterPath] = process.argv.slice(2).filter((value) => !value.startsWith('--'))
const toleranceArg = process.argv.find((value) => value.startsWith('--tolerance='))
const TOLERANCE = Number(toleranceArg ? toleranceArg.slice('--tolerance='.length) : '1')

if (!beforePath || !afterPath) {
  console.error('用法：node scripts/acceptance/diff-measure.mjs <before.json> <after.json> [--tolerance=1]')
  process.exit(2)
}

const before = JSON.parse(readFileSync(resolve(beforePath), 'utf8'))
const after = JSON.parse(readFileSync(resolve(afterPath), 'utf8'))

function index(report) {
  const map = new Map()
  for (const item of report.results ?? []) {
    map.set(`${item.id}@${item.viewport}`, item)
  }
  return map
}

const beforeIndex = index(before)
const afterIndex = index(after)

const NUMERIC_FIELDS = ['width', 'height', 'fontSize', 'lineHeight', 'overflowX', 'overflowY']
const differences = []
let compared = 0

for (const [key, beforeItem] of beforeIndex) {
  const afterItem = afterIndex.get(key)
  if (!afterItem) {
    differences.push({ key, kind: 'missing-after', detail: 'after 报告里没有该看板/视口' })
    continue
  }
  compared += 1
  const beforeGeometry = beforeItem.geometry ?? {}
  const afterGeometry = afterItem.geometry ?? {}
  for (const selector of Object.keys(beforeGeometry)) {
    if (selector.startsWith('__')) continue
    const beforeNodes = beforeGeometry[selector] ?? []
    const afterNodes = afterGeometry[selector] ?? []
    if (beforeNodes.length !== afterNodes.length) {
      differences.push({
        key,
        kind: 'node-count',
        detail: `${selector}: ${beforeNodes.length} → ${afterNodes.length}`,
      })
      continue
    }
    for (let index = 0; index < beforeNodes.length; index += 1) {
      for (const field of NUMERIC_FIELDS) {
        const beforeValue = Number.parseFloat(String(beforeNodes[index][field]))
        const afterValue = Number.parseFloat(String(afterNodes[index][field]))
        if (!Number.isFinite(beforeValue) || !Number.isFinite(afterValue)) continue
        const delta = Math.abs(beforeValue - afterValue)
        if (delta > TOLERANCE) {
          differences.push({
            key,
            kind: 'geometry',
            detail: `${selector}[${index}].${field}: ${beforeValue} → ${afterValue} (Δ${delta.toFixed(2)})`,
          })
        }
      }
      for (const field of ['gridTemplateRows', 'gridTemplateColumns', 'display']) {
        const beforeValue = beforeNodes[index][field]
        const afterValue = afterNodes[index][field]
        if (beforeValue !== afterValue) {
          differences.push({
            key,
            kind: 'style',
            detail: `${selector}[${index}].${field}: ${beforeValue} → ${afterValue}`,
          })
        }
      }
    }
  }
  const beforeMain = JSON.stringify(beforeGeometry['__mainChildren'] ?? [])
  const afterMain = JSON.stringify(afterGeometry['__mainChildren'] ?? [])
  if (beforeMain !== afterMain) {
    differences.push({ key, kind: 'main-children', detail: `${beforeMain} → ${afterMain}` })
  }
}

console.log(`对比 ${compared} 个「看板@视口」，容差 ±${TOLERANCE}px`)
if (differences.length === 0) {
  console.log('✓ 几何 / 网格 / 字号 / 溢出 无超容差差异（现代渲染未改变）')
} else {
  console.log(`✗ 发现 ${differences.length} 处差异：`)
  for (const item of differences.slice(0, 60)) {
    console.log(`  [${item.kind}] ${item.key} :: ${item.detail}`)
  }
  if (differences.length > 60) console.log(`  …以及另外 ${differences.length - 60} 处`)
}
process.exitCode = differences.length === 0 ? 0 : 1
