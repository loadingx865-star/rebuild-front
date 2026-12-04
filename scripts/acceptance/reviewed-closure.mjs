#!/usr/bin/env node
/**
 * 已过审看板「依赖闭包零改动」证明脚本。
 *
 * 按 agent.md 的纪律：涉及已通过用户审核的看板（01 贴片头/吸嘴、02 Feeder 保养预警、
 * 14 主板维修、15 SMT 维修工单）默认只读。声称「没影响已过审看板」时，必须用依赖闭包
 * 逐文件 `git diff --quiet` 证明，而不是只看截图。
 *
 * 两种模式：
 *   --capture=<manifest.json>  记录当前闭包文件的 sha256 作为基线
 *   （默认）                   与基线比对，证明「相对基线零改动」
 *
 * 为什么不用 `git diff --quiet` 作为唯一判据：本仓库 0923–0926 的成果**尚未提交**，
 * 已过审看板的依赖闭包在 HEAD 上本来就有 39 个文件的既存改动（含 src/api/mock/**、
 * TechHeader.vue、smtLayoutProfiles.ts 等）。因此「相对 HEAD 零 diff」不可达；
 * 真正要证明的是「本轮修复没有**新增**对已过审看板闭包的改动」→ 用基线 sha256 比对。
 * 两种结果都输出：既存改动面（对 HEAD）+ 新增改动面（对基线）。
 *
 * 用法：node scripts/acceptance/reviewed-closure.mjs [--capture=.pi/reviewed-closure-baseline.json]
 * 输出：每个闭包文件的改动状态 + 汇总；存在**新增**改动时 exit code 1。
 */

import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { dirname, relative, resolve } from 'node:path'

const ROOT = process.cwd()
const SRC = resolve(ROOT, 'src')

const REVIEWED_ENTRIES = [
  { board: '01 SMT贴片头看板', entry: 'src/views/dashboard/SmtPasteHeadUsageDashboard.vue' },
  { board: '01 SMT吸嘴看板', entry: 'src/views/dashboard/PasteHeadUsageDashboard.vue' },
  { board: '02 Feeder保养预警看板', entry: 'src/views/dashboard/FeederMaintenanceDashboard.vue' },
  { board: '14 SMT主板维修看板', entry: 'src/views/dashboard/MotherboardRepairDashboard.vue' },
  { board: '15 SMT维修工单看板', entry: 'src/views/dashboard/SMTRepairWorkOrderDashboard.vue' },
]

const IMPORT_RE = /(?:^|[^\w.])(?:import|export)\s[^'"`]*?['"]([^'"]+)['"]|import\(\s*['"]([^'"]+)['"]\s*\)/g

function resolveSpecifier(fromFile, specifier) {
  let target = null
  if (specifier.startsWith('@/')) target = resolve(SRC, specifier.slice(2))
  else if (specifier.startsWith('.')) target = resolve(dirname(fromFile), specifier)
  else return null
  const candidates = [
    target,
    `${target}.ts`,
    `${target}.vue`,
    `${target}.mjs`,
    `${target}.js`,
    resolve(target, 'index.ts'),
  ]
  for (const candidate of candidates) {
    if (existsSync(candidate) && statSync(candidate).isFile()) return candidate
  }
  return null
}

function importsOf(file) {
  const text = readFileSync(file, 'utf8')
  const found = new Set()
  for (const match of text.matchAll(IMPORT_RE)) {
    const specifier = match[1] ?? match[2]
    if (!specifier) continue
    const resolved = resolveSpecifier(file, specifier)
    if (resolved) found.add(resolved)
  }
  return [...found]
}

function closureOf(entry) {
  const seen = new Set()
  const queue = [resolve(ROOT, entry)]
  while (queue.length) {
    const file = queue.pop()
    if (seen.has(file) || !existsSync(file)) continue
    seen.add(file)
    for (const next of importsOf(file)) if (!seen.has(next)) queue.push(next)
  }
  return [...seen].sort()
}

function gitStatusFor(file) {
  const rel = relative(ROOT, file)
  try {
    execFileSync('git', ['diff', '--quiet', '--', rel], { cwd: ROOT })
  } catch {
    return 'modified'
  }
  const tracked = (() => {
    try {
      execFileSync('git', ['ls-files', '--error-unmatch', '--', rel], { cwd: ROOT, stdio: 'ignore' })
      return true
    } catch {
      return false
    }
  })()
  if (!tracked) return 'untracked-new'
  return 'unchanged'
}

function sha256(file) {
  return createHash('sha256').update(readFileSync(file)).digest('hex')
}

const captureArg = process.argv.find((value) => value.startsWith('--capture='))
const manifestPath = resolve(ROOT, captureArg ? captureArg.slice('--capture='.length) : '.pi/reviewed-closure-baseline.json')
const captureMode = Boolean(captureArg)
const baseline = !captureMode && existsSync(manifestPath)
  ? JSON.parse(readFileSync(manifestPath, 'utf8'))
  : null

const closureUnion = new Map()
for (const { board, entry } of REVIEWED_ENTRIES) {
  const closure = closureOf(entry)
  for (const file of closure) {
    const rel = relative(ROOT, file)
    if (!closureUnion.has(rel)) closureUnion.set(rel, { boards: [], sha: sha256(file) })
    closureUnion.get(rel).boards.push(board)
  }
}

if (captureMode) {
  const manifest = {
    capturedAt: new Date().toISOString(),
    note: '已过审看板（01 PH/SN、02 Feeder、14 主板维修、15 维修工单）依赖闭包基线；本轮修复必须证明相对此基线零改动',
    files: Object.fromEntries([...closureUnion.entries()].sort((a, b) => a[0].localeCompare(b[0])).map(([rel, meta]) => [rel, meta.sha])),
  }
  writeFileSync(manifestPath, JSON.stringify(manifest, null, 2))
  console.log(`已记录基线：${relative(ROOT, manifestPath)}（${Object.keys(manifest.files).length} 个文件）`)
  process.exitCode = 0
} else {
  let newChanges = 0
  let preExisting = 0
  const sorted = [...closureUnion.entries()].sort((a, b) => a[0].localeCompare(b[0]))
  console.log('=== 已过审看板依赖闭包（并集）===')
  for (const [rel, meta] of sorted) {
    const gitState = gitStatusFor(resolve(ROOT, rel))
    const baselineSha = baseline?.files?.[rel]
    const nowSha = meta.sha
    let verdict = 'unchanged'
    if (baselineSha && baselineSha !== nowSha) verdict = 'NEW-CHANGE'
    else if (!baselineSha && baseline) verdict = 'NOT-IN-BASELINE'
    else if (!baseline && gitState !== 'unchanged') verdict = 'PRE-EXISTING'
    if (verdict === 'NEW-CHANGE' || verdict === 'NOT-IN-BASELINE') newChanges += 1
    if (gitState !== 'unchanged') preExisting += 1
    if (verdict !== 'unchanged') {
      console.log(`  ${verdict.padEnd(16)} git=${gitState.padEnd(14)} ${rel}`)
    }
  }
  console.log(`\n闭包文件 ${sorted.length} 个｜对 HEAD 有改动 ${preExisting} 个（0923–0926 既存面）`)
  if (!baseline) {
    console.log('⚠️ 未找到基线文件，只做了对 HEAD 的状态盘点。先用 --capture= 记录基线。')
  }
  console.log(`\n结论：${newChanges === 0 && baseline ? '相对基线，已过审看板依赖闭包零新增改动 ✓' : newChanges > 0 ? `有 ${newChanges} 个闭包文件被本轮新增改动 ✗` : '基线缺失，未给出结论'}`)
  process.exitCode = baseline && newChanges === 0 ? 0 : 1
}
