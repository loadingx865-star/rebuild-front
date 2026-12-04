#!/usr/bin/env node
/**
 * 生成 `src/config/kbn01LineProcessSections.ts` —— 线体看板「线体 → 制程段（工段）」权威映射。
 *
 * ## 为什么要生成静态表
 *
 * KBN-01 `/v1/kbn01/routes` **对每条线体都下发全部 8 种 kanbanType**，所以前端按路由反查
 * 只能得到「该线体的授权工段全集」（实测逐线恒为 6 个），无法知道「这条线到底属于哪个工段」。
 * 客户给出的权威来源是 MES 库 `MES_DB.TBLSS.PROCESSSECTION`：
 *
 * ```sql
 * SELECT TRIM(s.SSCODE) AS 线体, s.PROCESSSECTION AS 制程段
 *   FROM MES_DB.TBLSS s INNER JOIN MES_DB.TBLSEG g ON g.SEGCODE = s.SEGCODE
 * ```
 *
 * 后端**不改**的前提下，把它固化成前端静态表（表内查得到才给默认值，查不到保持留空、不猜）。
 *
 * ## 用法
 *
 * ```bash
 * # ① 用客户 SQL 的导出（CSV，含表头：线体 / 制程段 / 车间名称）——覆盖最全，推荐
 * node scripts/generate-line-process-sections.mjs --input=~/tblss.csv
 *
 * # ② 用后端已有的 PRODUCTION_PROCESS_WIP 发现接口（与上面 SQL 同源，无需数据库直连）
 * ACC_USER=admin ACC_PASS='***' \
 *   node scripts/generate-line-process-sections.mjs --fetch --base=http://127.0.0.1:8080
 *
 * # ③ 用 `--fetch --dump=out.json` 先落原始数据，再用 `--input=out.json` 离线重算（可 diff）
 * ```
 *
 * ⚠️ 生成物**不要手改**；改了会在下次生成时被覆盖。新增线体只需重跑本脚本。
 */

import fs from 'node:fs'
import path from 'node:path'
import process from 'node:process'
import { fileURLToPath } from 'node:url'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const REPO_ROOT = path.resolve(__dirname, '..')
const DEFAULT_OUT = 'src/config/kbn01LineProcessSections.ts'

/** MES `PROCESSSECTION` / `PARAMALIAS` → 前端工段键。 */
const PROCESS_SECTION_ALIAS = {
  贴片: 'SMT',
  板测: 'TEST',
  测试: 'TEST',
  预组: '预组段',
  组装: '组装',
  二检: '二测',
  二测: '二测',
  包装: '包装',
  SMT: 'SMT',
  TEST: 'TEST',
  预组段: '预组段',
  维修: '维修',
  // 老化 / 入库 等前端线体看板没有对应视图 → 不映射（丢弃）
}

function text(value) {
  return typeof value === 'string' || typeof value === 'number' ? String(value).trim() : ''
}

/** 车间名含「维修」→ 统一归「维修」（与 KBN-01 维修车间口径一致）。 */
function normalizeRecord(rawLine, rawWorkshop, rawProcessSection) {
  const line = text(rawLine).toUpperCase()
  const workshop = text(rawWorkshop)
  if (!line || !workshop || workshop === '作废') return null
  const section = workshop.includes('维修') ? '维修' : PROCESS_SECTION_ALIAS[text(rawProcessSection)]
  if (!section) return null
  return { line, workshop, processSection: section }
}

// ── 输入 1：客户 SQL 的 CSV 导出 ───────────────────────────────────────────────
function parseCsvLine(row) {
  const cells = []
  let current = ''
  let quote = false
  for (let index = 0; index < row.length; index += 1) {
    const char = row[index]
    if (quote) {
      if (char === '"' && row[index + 1] === '"') {
        current += '"'
        index += 1
      } else if (char === '"') {
        quote = false
      } else {
        current += char
      }
    } else if (char === '"') {
      quote = true
    } else if (char === ',') {
      cells.push(current)
      current = ''
    } else {
      current += char
    }
  }
  cells.push(current)
  return cells.map((cell) => cell.trim())
}

function readCsv(file) {
  const raw = fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, '')
  const rows = raw.split(/\r?\n/).filter((row) => row.trim())
  if (rows.length === 0) return []
  const header = parseCsvLine(rows[0])
  const find = (...names) => header.findIndex((cell) => names.includes(cell))
  const lineIndex = find('线体', 'SSCODE', 'sscode', 'line')
  const workshopIndex = find('车间名称', '车间', 'SEGDESC', 'segdesc', 'workshop')
  const sectionIndex = find('制程段', 'PROCESSSECTION', 'processSection', '工段')
  if (lineIndex < 0 || workshopIndex < 0 || sectionIndex < 0) {
    throw new Error(`CSV 缺少必要列（线体/车间名称/制程段）：实际表头 = ${JSON.stringify(header)}`)
  }
  return rows.slice(1).map((row) => {
    const cells = parseCsvLine(row)
    return normalizeRecord(cells[lineIndex], cells[workshopIndex], cells[sectionIndex])
  })
}

// ── 输入 2：后端发现接口（与客户 SQL 同源） ─────────────────────────────────────
async function fetchJson(base, requestPath, token) {
  const response = await fetch(`${base}/api/v1${requestPath}`, {
    headers: token ? { Authorization: `Bearer ${token}` } : {},
  })
  if (!response.ok) {
    throw new Error(`GET ${requestPath} → HTTP ${response.status}`)
  }
  return response.json()
}

async function collectFromBackend(base) {
  const account = process.env.ACC_USER || 'admin'
  const password = process.env.ACC_PASS
  if (!password) {
    throw new Error('--fetch 需要设置 ACC_PASS（登录口令）；用户名用 ACC_USER，默认 admin')
  }
  const login = await fetch(`${base}/api/v1/auth/token`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ account, password }),
  })
  if (!login.ok) throw new Error(`登录失败：HTTP ${login.status}`)
  const token = (await login.json()).accessToken
  const scope = '/dashboards/PRODUCTION_PROCESS_WIP'
  const departments = await fetchJson(base, `${scope}/departments`, token)
  const records = []
  for (const department of departments) {
    const factoryCode = text(department.factoryCode)
    const workshops = await fetchJson(base, `${scope}/departments/${encodeURIComponent(factoryCode)}/workshops`, token)
    for (const workshop of workshops) {
      const workshopName = text(workshop.workshopName)
      const sections = await fetchJson(
        base,
        `${scope}/departments/${encodeURIComponent(factoryCode)}/workshops/${encodeURIComponent(workshopName)}/process-sections`,
        token,
      )
      for (const section of sections) {
        const processSection = text(section.processSection)
        const lines = await fetchJson(
          base,
          `${scope}/departments/${encodeURIComponent(factoryCode)}/workshops/${encodeURIComponent(workshopName)}/process-sections/${encodeURIComponent(processSection)}/lines`,
          token,
        )
        for (const line of lines) {
          records.push(normalizeRecord(line.lineCode, workshopName, processSection))
        }
      }
    }
    console.log(`  · ${factoryCode} 已采集`)
  }
  return records
}

function readHarvestJson(file) {
  const parsed = JSON.parse(fs.readFileSync(file, 'utf8'))
  if (Array.isArray(parsed)) return parsed.map((row) => normalizeRecord(row.line, row.workshop, row.processSection))
  // 采集脚本落盘的形状：{ "11C01": [{ dept, workshop, processSection }, ...], ... }
  const records = []
  for (const [line, rows] of Object.entries(parsed)) {
    for (const row of rows || []) {
      records.push(normalizeRecord(line, row.workshop, row.processSection))
    }
  }
  return records
}

// ── 归并 ──────────────────────────────────────────────────────────────────────
function buildTables(records) {
  const byWorkshopLine = new Map()
  for (const record of records) {
    if (!record) continue
    const key = `${record.workshop}\u0000${record.line}`
    if (!byWorkshopLine.has(key)) byWorkshopLine.set(key, new Set())
    byWorkshopLine.get(key).add(record.processSection)
  }
  const byLine = new Map()
  for (const [key, sections] of byWorkshopLine) {
    const line = key.split('\u0000')[1]
    if (!byLine.has(line)) byLine.set(line, new Set())
    for (const section of sections) byLine.get(line).add(section)
  }
  const lineEntries = []
  const conflictEntries = []
  for (const [line, sections] of [...byLine].sort(([a], [b]) => a.localeCompare(b))) {
    if (sections.size === 1) {
      lineEntries.push([line, [...sections][0]])
      continue
    }
    for (const [key, workshopSections] of [...byWorkshopLine].sort(([a], [b]) => a.localeCompare(b))) {
      const [workshop, candidateLine] = key.split('\u0000')
      if (candidateLine !== line || workshopSections.size !== 1) continue
      conflictEntries.push([line, workshop, [...workshopSections][0]])
    }
  }
  return { lineEntries, conflictEntries }
}

function render({ lineEntries, conflictEntries }) {
  const lines = []
  lines.push('/**')
  lines.push(' * KBN-01 线体看板：**线体 → 制程段（工段）**权威映射（自动生成，请勿手改）。')
  lines.push(' *')
  lines.push(' * 数据来源：`MES_DB.TBLSS.PROCESSSECTION`（客户提供口径），经')
  lines.push(' * `scripts/generate-line-process-sections.mjs` 固化。重新生成：')
  lines.push(' *')
  lines.push(' *   node scripts/generate-line-process-sections.mjs --input=<客户 SQL 导出.csv>')
  lines.push(' *')
  lines.push(' * 规则：')
  lines.push(' *   · 一个线体只命中一个工段 → 进 `KBN01_LINE_PROCESS_SECTION_ENTRIES`（唯一权威）；')
  lines.push(' *   · 同一线体在不同账套/车间命中多个工段（真实冲突）→ 改按「车间名 + 线体」进')
  lines.push(' *     `KBN01_WORKSHOP_LINE_PROCESS_SECTION_ENTRIES`，用当前选中的车间消歧；')
  lines.push(' *   · 车间名含「维修」→ 统一归「维修」；车间名「作废」与前端未知工段一律丢弃；')
  lines.push(' *   · 表内查不到的线体返回 null —— 调用方保持现状（不猜、不默认），由操作员显式选择。')
  lines.push(' */')
  lines.push('')
  lines.push('/** 唯一命中一个工段的线体（line → 前端工段键）。 */')
  lines.push('export const KBN01_LINE_PROCESS_SECTION_ENTRIES: readonly (readonly [string, string])[] = [')
  for (const [line, section] of lineEntries) lines.push(`  ['${line}', '${section}'],`)
  lines.push('] as const')
  lines.push('')
  lines.push('/** 真实冲突的线体：车间名 + 线体 → 前端工段键（用车间消歧）。 */')
  lines.push(
    'export const KBN01_WORKSHOP_LINE_PROCESS_SECTION_ENTRIES: readonly (readonly [string, string, string])[] = [',
  )
  for (const [line, workshop, section] of conflictEntries) lines.push(`  ['${line}', '${workshop}', '${section}'],`)
  lines.push('] as const')
  lines.push('')
  lines.push('/** 车间名 + 线体 → 索引键；车间名去掉末尾「(segcode)」后缀再比较。 */')
  lines.push('function workshopKey(workshop: string, line: string): string {')
  lines.push("  const normalizedWorkshop = String(workshop ?? '')")
  lines.push("    .replace(/\\s*\\([^)]*\\)\\s*$/, '')")
  lines.push('    .trim()')
  lines.push("  const normalizedLine = String(line ?? '')")
  lines.push('    .trim()')
  lines.push('    .toUpperCase()')
  lines.push('  return `${normalizedWorkshop}\\u0000${normalizedLine}`')
  lines.push('}')
  lines.push('')
  lines.push('const LINE_INDEX = new Map<string, string>()')
  lines.push('for (const [line, section] of KBN01_LINE_PROCESS_SECTION_ENTRIES) {')
  lines.push('  LINE_INDEX.set(line.trim().toUpperCase(), section)')
  lines.push('}')
  lines.push('')
  lines.push('const WORKSHOP_LINE_INDEX = new Map<string, string>()')
  lines.push('for (const [line, workshop, section] of KBN01_WORKSHOP_LINE_PROCESS_SECTION_ENTRIES) {')
  lines.push('  WORKSHOP_LINE_INDEX.set(workshopKey(workshop, line), section)')
  lines.push('}')
  lines.push('')
  lines.push('/**')
  lines.push(' * 查线体的权威工段；查不到返回 null（调用方不得据此猜测）。')
  lines.push(' *')
  lines.push(' * @param line     线体编码（大小写不敏感）')
  lines.push(' * @param workshop 当前选中的车间展示名（用于消解真实冲突；可不传）')
  lines.push(' */')
  lines.push('export function resolveKbn01LineProcessSection(line: string, workshop?: string): string | null {')
  lines.push("  const normalizedLine = String(line ?? '')")
  lines.push('    .trim()')
  lines.push('    .toUpperCase()')
  lines.push('  if (!normalizedLine) return null')
  lines.push('  const byLine = LINE_INDEX.get(normalizedLine)')
  lines.push('  if (byLine) return byLine')
  lines.push("  const normalizedWorkshop = String(workshop ?? '').trim()")
  lines.push('  if (!normalizedWorkshop) return null')
  lines.push('  return WORKSHOP_LINE_INDEX.get(workshopKey(normalizedWorkshop, normalizedLine)) ?? null')
  lines.push('}')
  lines.push('')
  return lines.join('\n')
}

function parseArgs(argv) {
  const options = { fetch: false, base: process.env.KANBAN_BASE_URL || 'http://127.0.0.1:8080', out: DEFAULT_OUT }
  for (const arg of argv) {
    if (arg === '--fetch') options.fetch = true
    else if (arg.startsWith('--input=')) options.input = arg.slice('--input='.length)
    else if (arg.startsWith('--dump=')) options.dump = arg.slice('--dump='.length)
    else if (arg.startsWith('--base=')) options.base = arg.slice('--base='.length)
    else if (arg.startsWith('--out=')) options.out = arg.slice('--out='.length)
    else throw new Error(`未知参数：${arg}`)
  }
  return options
}

async function main() {
  const options = parseArgs(process.argv.slice(2))
  let records
  if (options.input) {
    const file = path.resolve(options.input)
    console.log(`读取 ${file}`)
    records = file.toLowerCase().endsWith('.json') ? readHarvestJson(file) : readCsv(file)
  } else if (options.fetch) {
    console.log(`从后端采集：${options.base}`)
    records = await collectFromBackend(options.base)
  } else {
    throw new Error('请指定 --input=<客户 SQL 导出.csv> 或 --fetch（见脚本头部用法）')
  }
  if (options.dump) {
    const dumpPath = path.resolve(options.dump)
    fs.writeFileSync(dumpPath, JSON.stringify(records, null, 2))
    console.log(`原始记录已落盘：${dumpPath}`)
  }
  const tables = buildTables(records)
  const outPath = path.resolve(REPO_ROOT, options.out)
  fs.writeFileSync(outPath, render(tables))
  console.log(
    `已生成 ${outPath}：唯一工段线体 ${tables.lineEntries.length} 条，冲突线体消歧 ${tables.conflictEntries.length} 条`,
  )
}

main().catch((error) => {
  console.error(`生成失败：${error instanceof Error ? error.message : String(error)}`)
  process.exitCode = 1
})
