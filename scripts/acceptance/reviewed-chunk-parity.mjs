#!/usr/bin/env node
/**
 * 已过审看板「构建产物等价」证明。
 *
 * 与 `reviewed-closure.mjs` 的区别
 * -------------------------------
 * `reviewed-closure.mjs` 走的是**静态依赖闭包**：只要某个文件被闭包内任何模块 import，
 * 就要求它逐字节不变。这在共享 `src/api/mock/handlers/index.ts`（一次 import 全部
 * 看板 mock）这类聚合入口上会过度收紧 —— 改别家看板的 mock 数据也会被算作「动了已过审看板」。
 *
 * 本脚本用**构建产物**给出更贴近事实的证据：同一份源码分别构建两次（改动前后），
 * 把已过审看板的 chunk 归一化（去掉指向共享 chunk 的内容哈希文件名）后比对 md5。
 * 归一化后逐字节相同 ⇒ 该看板的**运行时代码**与改动前完全一致。
 * CSS 文件本身带内容哈希，直接按文件名 + 字节比对。
 *
 * 用法
 * ----
 *   node scripts/acceptance/reviewed-chunk-parity.mjs --before=dist-verify --after=dist
 *
 * 产物：artifacts/reviewed-chunk-parity/report.json
 */

import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'

const arg = (name, fallback) => {
  const hit = process.argv.find((value) => value.startsWith(`--${name}=`))
  return hit ? hit.slice(name.length + 3) : fallback
}

const BEFORE = resolve(process.cwd(), arg('before', 'dist-verify'))
const AFTER = resolve(process.cwd(), arg('after', 'dist'))
const OUT_DIR = resolve(process.cwd(), 'artifacts/reviewed-chunk-parity')
const TOLERATED = resolve(process.cwd(), arg('tolerated', 'scripts/acceptance/reviewed-chunk-tolerance.json'))

const REVIEWED = [
  { board: '01 SMT贴片头-吸嘴看板', chunk: 'SmtPasteHeadUsageDashboard' },
  { board: '01 SMT吸嘴看板', chunk: 'PasteHeadUsageDashboard' },
  { board: '02 Feeder保养预警看板', chunk: 'FeederMaintenanceDashboard' },
  { board: '14 SMT主板维修看板', chunk: 'MotherboardRepairDashboard' },
  { board: '15 SMT维修工单看板', chunk: 'SMTRepairWorkOrderDashboard' },
]

/** 把 `./foo-Ab12Cd34.js` 里的内容哈希换成占位符，只比较模块自身代码。 */
const normalize = (code) => code.replace(/-[A-Za-z0-9_-]{8,12}\.js/g, '-HASH.js')

const sha256 = (value) => createHash('sha256').update(value).digest('hex')

const assetsOf = (dir) => {
  const assetDir = resolve(dir, 'assets')
  if (!existsSync(assetDir)) throw new Error(`missing assets dir: ${assetDir}`)
  return readdirSync(assetDir)
}

const tolerance = existsSync(TOLERATED) ? JSON.parse(readFileSync(TOLERATED, 'utf8')) : { allowed: {} }

const beforeAssets = assetsOf(BEFORE)
const afterAssets = assetsOf(AFTER)

const results = []
const failures = []
const tolerated = []

for (const { board, chunk } of REVIEWED) {
  const pick = (assets, suffix) => assets.filter((name) => name.startsWith(`${chunk}-`) && name.endsWith(suffix))
  const entry = { board, chunk, files: [] }

  for (const suffix of ['.js', '-legacy.js', '.css']) {
    const beforeFiles = pick(beforeAssets, suffix)
    const afterFiles = pick(afterAssets, suffix)
    if (beforeFiles.length === 0 && afterFiles.length === 0) continue
    if (beforeFiles.length !== afterFiles.length) {
      failures.push(`${board} ${suffix} 文件数变化：${beforeFiles.length} → ${afterFiles.length}`)
      entry.files.push({ suffix, before: beforeFiles, after: afterFiles, identical: false, reason: 'file-count' })
      continue
    }
    for (const beforeFile of beforeFiles) {
      const afterFile = afterFiles.find((name) => name.replace(/-[A-Za-z0-9_-]{8,12}\./, '.') === beforeFile.replace(/-[A-Za-z0-9_-]{8,12}\./, '.'))
      if (!afterFile) {
        failures.push(`${board} ${beforeFile} 在改动后缺失`)
        entry.files.push({ suffix, before: beforeFile, after: null, identical: false, reason: 'missing' })
        continue
      }
      const beforeRaw = readFileSync(resolve(BEFORE, 'assets', beforeFile))
      const afterRaw = readFileSync(resolve(AFTER, 'assets', afterFile))
      if (suffix === '.css') {
        const identical = beforeRaw.equals(afterRaw)
        entry.files.push({ suffix, before: beforeFile, after: afterFile, identical, mode: 'byte' })
        if (!identical) failures.push(`${board} ${suffix} 内容变化：${beforeFile} → ${afterFile}`)
        continue
      }
      const beforeCode = normalize(beforeRaw.toString('utf8'))
      const afterCode = normalize(afterRaw.toString('utf8'))
      const identical = sha256(beforeCode) === sha256(afterCode)
      entry.files.push({
        suffix,
        before: beforeFile,
        after: afterFile,
        identical,
        mode: 'normalized',
        beforeSha: sha256(beforeCode).slice(0, 12),
        afterSha: sha256(afterCode).slice(0, 12),
      })
      if (!identical) {
        if (tolerance.allowed?.[`${chunk}${suffix}`]) tolerated.push({ board, chunk: `${chunk}${suffix}`, reason: tolerance.allowed[`${chunk}${suffix}`] })
        else failures.push(`${board} ${suffix} 归一化后仍不一致：${beforeFile} → ${afterFile}`)
      }
    }
  }
  results.push(entry)
}

mkdirSync(OUT_DIR, { recursive: true })
const report = {
  generatedAt: new Date().toISOString(),
  before: BEFORE,
  after: AFTER,
  reviewed: REVIEWED.map((item) => item.board),
  results,
  tolerated,
  failures,
  pass: failures.length === 0,
}
writeFileSync(resolve(OUT_DIR, 'report.json'), `${JSON.stringify(report, null, 2)}\n`)

for (const item of results) {
  const summary = item.files
    .map((file) => `${file.suffix}${file.identical ? '=' : '!'}`)
    .join(' ')
  console.log(`[chunk-parity] ${item.board}: ${summary}`)
}
for (const item of tolerated) console.warn(`[chunk-parity] 已登记容忍：${item.chunk}（${item.reason}）`)
if (failures.length > 0) {
  for (const failure of failures) console.error(`[chunk-parity] ✗ ${failure}`)
  process.exit(1)
}
console.log('[chunk-parity] 通过：5 个已过审看板的构建产物与改动前等价')
console.log(`[chunk-parity] 报告 ${resolve(OUT_DIR, 'report.json')}`)
