#!/usr/bin/env node
/**
 * 「选线体自动带出工段」现状审计（真实后端只读）。
 *
 * 背景：线体看板族（`smt_production_achievement` / `hmi_line_dashboard`）的筛选项顺序是
 * 基地 → 账套 → 制造部 → 车间 → **线体 → 工段**。用户反馈「选到线体后工段全是 SMT / 6 个工段都展示」。
 *
 * 本脚本用**生产函数 + 真实 `/v1/kbn01/routes`** 复算，回答四个问题：
 *   1. 选到某条线体后，工段候选有几个、是怎么来的；
 *   2. 「自动带出」实际带出什么、有多少线体会被带成 SMT；
 *   3. 客户 Excel 权威表（`DASHBOARD_PROFILE_RULES`）覆盖多少线体；
 *   4. 还有哪些**现成数据源**能推出「线体 → 工段」（覆盖率 / 冲突 / 与权威表是否一致）。
 *
 * 另有一段「Oracle 级联 vs 授权路由」对账（`--oracle` 开启）：线体下拉里的线体来自 C# TBLSS 全量，
 * 而工段候选只从授权路由取 —— 两边不一致的线体选中后**必然带不出工段**。
 * ⚠️ 该段必须走入口代理（`--kbase=http://127.0.0.1:4180`，即 `server.cjs`）：直连 8080 这些
 * `/v1/kbn01/factories/**` 端点返回 403（入口侧语义），本机实测。
 *
 * 用法：
 *   ACC_PASS=*** node --import ./scripts/register-vite-alias.mjs --experimental-strip-types \
 *     scripts/acceptance/audit-line-process-sections.mjs \
 *     [--base=http://127.0.0.1:8080] [--out=artifacts/audit-line-process-sections] [--samples=23F06,12F02]
 */

import { mkdirSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'

const BASE = (process.argv.find((value) => value.startsWith('--base='))?.slice(7) ?? process.env.KANBAN_BASE ?? 'http://127.0.0.1:8080').replace(/\/$/, '')
const OUT = resolve(process.argv.find((value) => value.startsWith('--out='))?.slice(6) ?? 'artifacts/audit-line-process-sections')
const SAMPLES = (process.argv.find((value) => value.startsWith('--samples='))?.slice(10) ?? '23F06,24S04,22P03,23C06,22F03,12F02,34S02')
  .split(',')
  .map((item) => item.trim())
  .filter(Boolean)

const password = process.env.ACC_PASS
if (!password) throw new Error('ACC_PASS 未设置（口令只从环境变量读取）')

async function login() {
  const response = await fetch(`${BASE}/api/v1/auth/token`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ account: process.env.ACC_USER ?? 'admin', password }),
  })
  if (!response.ok) throw new Error(`登录失败：HTTP ${response.status}`)
  return (await response.json()).accessToken
}

const token = await login()
const auth = { authorization: `Bearer ${token}` }
const getJson = async (path) => {
  const response = await fetch(BASE + path, { headers: auth })
  if (!response.ok) return null
  const body = await response.json()
  return Array.isArray(body) ? body : (body.data ?? body.items ?? [])
}

const {
  buildSmtRouteCascadeIndex,
  pickAutoProcessSection,
  querySmtCascadeOptions,
} = await import('../../src/api/smtRouteCascadeIndex.ts')
const { DASHBOARD_PROFILE_RULES, resolveAuthoritativeLineProcessSection } = await import('../../src/config/smtLayoutProfiles.ts')
const { accountSetLabelFromFactoryCode, createSmtOrgMatchContext, resolveSmtDepartmentBigsscode, smtOrgDimensionValues } = await import('../../src/api/smtPortalFilters.ts')

const ALLOWED = ['SMT', 'TEST', '预组段', '组装', '维修', '二测', '包装']
const routes = await getJson('/api/v1/kbn01/routes')
if (!Array.isArray(routes)) throw new Error('KBN-01 路由目录读取失败')

const index = buildSmtRouteCascadeIndex(routes)
const lines = [...new Set(index.entries.map((entry) => entry.line))].filter(Boolean).sort()
const report = { generatedAt: new Date().toISOString(), base: BASE, routeCount: routes.length, lineCount: lines.length }

// ① 选到线体后的工段候选 + 自动带出值（样本）
report.samples = SAMPLES.map((line) => {
  const entry = index.entries.find((item) => item.line === line)
  const filters = {
    base: entry?.baseLabel,
    department: entry?.departmentLabel,
    majorLine: entry?.majorLineLabel,
    workshop: entry?.workshopLabel,
    line,
  }
  const options = querySmtCascadeOptions(index, filters, ALLOWED)
  return {
    line,
    filters,
    processSectionCandidates: options.processSections,
    candidateCount: options.processSections.length,
    autoPicked: pickAutoProcessSection(options.processSections, line),
    authoritative: resolveAuthoritativeLineProcessSection(line),
    routeSections: [...new Set(index.entries.filter((item) => item.line === line).map((item) => item.processSection))],
  }
})

// ② 全量：自动带出分布 + 候选数分布 + 权威表命中
const autoDistribution = new Map()
const candidateDistribution = new Map()
let authoritativeHits = 0
for (const line of lines) {
  if (resolveAuthoritativeLineProcessSection(line)) authoritativeHits += 1
  const picked = pickAutoProcessSection(ALLOWED, line)
  autoDistribution.set(picked, (autoDistribution.get(picked) ?? 0) + 1)
  const sections = new Set(index.entries.filter((item) => item.line === line && item.processSection).map((item) => item.processSection))
  candidateDistribution.set(sections.size, (candidateDistribution.get(sections.size) ?? 0) + 1)
}
report.autoPickedDistribution = Object.fromEntries([...autoDistribution.entries()].sort((a, b) => b[1] - a[1]))
report.processSectionCandidateCountDistribution = Object.fromEntries([...candidateDistribution.entries()].sort((a, b) => a[0] - b[0]))
report.authoritativeTable = {
  ruleCount: DASHBOARD_PROFILE_RULES.length,
  distinctLines: new Set(DASHBOARD_PROFILE_RULES.map((rule) => rule.line)).size,
  coveredLines: authoritativeHits,
  coverage: `${authoritativeHits}/${lines.length}`,
}

// ③ 数据源 A：车间名（segDesc）关键词能推出工段吗
const KEYWORDS = [
  [/(贴片|SMT.*贴片)/, 'SMT'],
  [/(测试)/, 'TEST'],
  [/(组装)/, '组装'],
  [/(包装)/, '包装'],
  [/(预组)/, '预组段'],
  [/(二检|二测)/, '二测'],
  [/(维修)/, '维修'],
]
const derivedByLine = new Map()
for (const route of routes) {
  const line = String(route.sscode ?? '').trim()
  const desc = String(route.segDesc ?? '').trim()
  const section = KEYWORDS.find(([pattern]) => pattern.test(desc))?.[1]
  if (!line || !section) continue
  if (!derivedByLine.has(line)) derivedByLine.set(line, new Set())
  derivedByLine.get(line).add(section)
}
report.workshopNameDerivation = {
  linesWithHint: derivedByLine.size,
  uniqueLines: [...derivedByLine.values()].filter((set) => set.size === 1).length,
  conflictLines: [...derivedByLine.entries()].filter(([, set]) => set.size > 1).map(([line, set]) => `${line}->${[...set].join('|')}`),
  linesWithoutHint: lines.length - derivedByLine.size,
}

// ④ 数据源 B：中控车间台账（/factories/{bigsscode}/workshops）按「账套统称 + 线体」连接
const centralLedger = new Map()
const factories = (await getJson('/api/v1/dashboards/CONTROL_CENTER_GENERAL/factories')) ?? []
for (const factory of factories) {
  const accountSet = accountSetLabelFromFactoryCode(String(factory.bigsscode ?? ''))
  if (!accountSet) continue
  for (const paramGroupCode of ['zkkbsscode', 'zkkbsscode_longcheer']) {
    const workshops = await getJson(
      `/api/v1/dashboards/CONTROL_CENTER_GENERAL/factories/${encodeURIComponent(factory.bigsscode)}/workshops?paramGroupCode=${paramGroupCode}`,
    )
    if (!Array.isArray(workshops)) continue
    for (const workshop of workshops) {
      const section = String(workshop.processName ?? '').trim()
      for (const raw of String(workshop.ssCodes ?? '').split(',')) {
        const line = raw.trim()
        if (!line) continue
        const key = `${accountSet}|${line}`
        if (!centralLedger.has(key)) centralLedger.set(key, new Set())
        if (section) centralLedger.get(key).add(section)
      }
    }
  }
}
const orgContext = createSmtOrgMatchContext(routes)
const kbn01Keys = new Set()
for (const route of routes) {
  const accountSet = smtOrgDimensionValues(route, 'department', orgContext)[0] ?? ''
  const line = String(route.sscode ?? '').trim()
  if (accountSet && line) kbn01Keys.add(`${accountSet}|${line}`)
}
const joined = [...centralLedger.keys()].filter((key) => kbn01Keys.has(key))
const joinedUnique = joined.filter((key) => centralLedger.get(key).size === 1)
let agree = 0
const disagreements = []
let ledgerMissing = 0
for (const rule of DASHBOARD_PROFILE_RULES) {
  const hit = [...centralLedger.entries()].find(([key]) => key.endsWith(`|${rule.line}`))
  if (!hit) {
    ledgerMissing += 1
    continue
  }
  const sections = [...hit[1]]
  if (sections.length === 1 && sections[0] === rule.processSection) agree += 1
  else disagreements.push(`${rule.line}: 表=${rule.processSection} 台账=${sections.join('|')}`)
}
report.centralWorkshopLedger = {
  ledgerKeys: centralLedger.size,
  kbn01AccountSetLineKeys: kbn01Keys.size,
  joinedKeys: joined.length,
  uniqueSectionKeys: joinedUnique.length,
  conflictKeys: joined.length - joinedUnique.length,
  conflictSamples: joined.filter((key) => centralLedger.get(key).size > 1).slice(0, 10).map((key) => `${key}->${[...centralLedger.get(key)].join('|')}`),
  agreementWithAuthoritativeTable: { agree, disagree: disagreements.length, ledgerMissing, samples: disagreements.slice(0, 10) },
}


// ⑤ 「用上级筛选（基地/制造部/车间）定工段」是否可行 —— 用客户 Excel 16 条参考线体验证
const DESC_RULES = [
  [/贴片/, 'SMT'],
  [/板测|测试/, 'TEST'],
  [/预组/, '预组段'],
  [/组装/, '组装'],
  [/二测|二检/, '二测'],
  [/包装/, '包装'],
  [/维修/, '维修'],
]
const LINE_CODE_SECTION = { S: 'SMT', T: 'TEST', F: '组装', C: '二测', P: '包装', G: '预组段' }
const lineCodeChar = (line) => String(line ?? '').toUpperCase().match(/^\d+([A-Z])/)?.[1]
  ?? String(line ?? '').toUpperCase().match(/^[A-Z]+\d+([A-Z])/)?.[1]
  ?? ''
const workshopHintsByLine = new Map()
for (const route of routes) {
  const line = String(route.sscode ?? '').trim()
  if (!line) continue
  if (!workshopHintsByLine.has(line)) workshopHintsByLine.set(line, new Set())
  const desc = String(route.segDesc ?? '').trim()
  for (const [pattern, section] of DESC_RULES) if (pattern.test(desc)) workshopHintsByLine.get(line).add(section)
}
const ruleValidation = { comparable: 0, workshopNameAgree: 0, lineCodeAgree: 0, rows: [] }
for (const rule of DASHBOARD_PROFILE_RULES) {
  if (!workshopHintsByLine.has(rule.line)) continue
  ruleValidation.comparable += 1
  const hints = workshopHintsByLine.get(rule.line) ?? new Set()
  const byWorkshop = hints.size === 1 ? [...hints][0] : hints.size === 0 ? '(无线索)' : `(冲突${[...hints].join('|')})`
  const byCode = LINE_CODE_SECTION[lineCodeChar(rule.line)] ?? `?( ${lineCodeChar(rule.line) || '空'} )`
  if (byWorkshop === rule.processSection) ruleValidation.workshopNameAgree += 1
  if (byCode === rule.processSection) ruleValidation.lineCodeAgree += 1
  ruleValidation.rows.push({ line: rule.line, expected: rule.processSection, byWorkshop, byCode })
}
report.ruleValidation = ruleValidation

// ⑥ 「线体编码规则 + 客户 Excel 例外」的全量覆盖模拟
const kanbanToSection = { SMT: 'SMT', BC: 'TEST', TH: '预组段', ZZ: '组装', EC: '二测', BZ: '包装' }
const simulated = new Map()
const simulatedDist = new Map()
let fromTable = 0
let fromCode = 0
const unresolvedLines = []
for (const line of lines) {
  const authorized = new Set(
    index.entries.filter((entry) => entry.line === line && entry.processSection).map((entry) => entry.processSection),
  )
  for (const kanban of new Set(routes.filter((route) => String(route.sscode ?? '').trim() === line).map((route) => String(route.kanbanType ?? '')))) {
    const section = kanbanToSection[kanban]
    if (section) authorized.add(section)
  }
  const table = resolveAuthoritativeLineProcessSection(line)
  let value = ''
  if (table && ALLOWED.includes(table)) {
    value = table
    fromTable += 1
  } else {
    const guess = LINE_CODE_SECTION[lineCodeChar(line)]
    if (guess && authorized.has(guess)) {
      value = guess
      fromCode += 1
    }
  }
  if (!value) unresolvedLines.push(line)
  simulated.set(line, { value, authorized: [...authorized] })
  simulatedDist.set(value || '(留空)', (simulatedDist.get(value || '(留空)') ?? 0) + 1)
}
report.lineCodeRuleSimulation = {
  totalLines: lines.length,
  fromAuthoritativeTable: fromTable,
  fromLineCodeRule: fromCode,
  unresolved: unresolvedLines.length,
  unresolvedSamples: unresolvedLines.slice(0, 20),
  distribution: Object.fromEntries([...simulatedDist.entries()].sort((a, b) => b[1] - a[1])),
  outOfAuthorizedSet: [...simulated.entries()].filter(([, item]) => item.value && !item.authorized.includes(item.value)).length,
}


// ⑦ Oracle 级联 vs 授权路由对账（--oracle）：线体下拉里的线体有多少在授权路由里不存在
const withOracle = process.argv.includes('--oracle')
if (withOracle) {
  const KBASE = (process.argv.find((value) => value.startsWith('--kbase='))?.slice(8) ?? 'http://127.0.0.1:4180').replace(/\/$/, '')
  const kbn01ProxyGet = async (path) => {
    const response = await fetch(`${KBASE}/api${path}`, { headers: auth })
    if (!response.ok) return []
    const body = await response.json()
    return Array.isArray(body) ? body : (body.data ?? [])
  }
  // 与 Portal.vue 同口径：级联索引用全量授权路由。旧的「routeId 带 % 即不可服务」过滤已移除
  //（routeId 带 %XX 只说明 segcode 是中文制造部名；400 真因是二次编码，见 src/api/routeIdPath.ts）。
  const scopedIndex = buildSmtRouteCascadeIndex(routes)
  const combos = (process.env.AUDIT_COMBOS ?? '惠州-制造-制造一部【二期2&3楼】|制造一部,惠州-制造-制造五部|制造二部,惠州-制造-制造五部|制造三部')
    .split(',')
    .map((item) => item.split('|'))
  const rows = []
  let oracleTotal = 0
  let missingTotal = 0
  for (const [department, majorLine] of combos) {
    const bigsscode = resolveSmtDepartmentBigsscode(department, routes)
    const workshops = await kbn01ProxyGet(`/v1/kbn01/factories/${encodeURIComponent(bigsscode ?? '')}/big-lines/${encodeURIComponent(majorLine)}/workshops`)
    let oracleLines = 0
    let missingLines = 0
    for (const workshop of workshops) {
      const segcode = String(workshop.segcode ?? '').trim()
      const segdesc = String(workshop.segdesc ?? '').trim()
      const lines = await kbn01ProxyGet(
        `/v1/kbn01/factories/${encodeURIComponent(bigsscode)}/big-lines/${encodeURIComponent(majorLine)}/workshops/${encodeURIComponent(segcode)}/lines`,
      )
      const codes = lines.map((line) => String(line.sscode ?? '').trim()).filter(Boolean)
      const routeLines = new Set(
        scopedIndex.entries
          .filter((entry) => entry.departmentLabel === department && entry.majorLineLabel === majorLine && entry.workshopKeys.includes(segdesc))
          .map((entry) => entry.line),
      )
      oracleLines += codes.length
      missingLines += codes.filter((code) => !routeLines.has(code)).length
    }
    oracleTotal += oracleLines
    missingTotal += missingLines
    rows.push({ department, majorLine, bigsscode, oracleLines, missingLines })
  }
  const aliasesWithRoutes = new Set(scopedIndex.entries.map((entry) => entry.majorLineLabel))
  const aliasesMismatch = []
  for (const [department] of combos) {
    const bigsscode = resolveSmtDepartmentBigsscode(department, routes)
    const bigLines = await kbn01ProxyGet(`/v1/kbn01/factories/${encodeURIComponent(bigsscode ?? '')}/big-lines`)
    for (const item of bigLines) {
      const alias = String(item.paramAlias ?? '').trim()
      if (alias && !aliasesWithRoutes.has(alias)) aliasesMismatch.push(`${department}/${alias}`)
    }
  }
  report.oracleCascadeVersusRoutes = {
    kbase: KBASE,
    rows,
    oracleLinesTotal: oracleTotal,
    linesWithoutRouteTotal: missingTotal,
    linesWithoutRouteRatio: oracleTotal ? `${((missingTotal / oracleTotal) * 100).toFixed(0)}%` : '0%',
    majorLineValuesWithoutRoutes: [...new Set(aliasesMismatch)],
  }
  console.log('\n⑦ Oracle 级联 vs 授权路由：(线体下拉含 TBLSS 全量，工段候选只从授权路由取)')
  for (const row of rows) {
    console.log(`   ${row.department} / ${row.majorLine}：Oracle 线体 ${row.oracleLines}｜无授权路由 ${row.missingLines}（选中后工段候选为空）`)
  }
  console.log(`   合计 ${oracleTotal} 条中 ${missingTotal} 条无授权路由（${report.oracleCascadeVersusRoutes.linesWithoutRouteRatio}）`)
  console.log(`   制造部下拉里在授权路由中不存在的取值：${JSON.stringify(report.oracleCascadeVersusRoutes.majorLineValuesWithoutRoutes.slice(0, 8))}`)
}

mkdirSync(OUT, { recursive: true })
const file = resolve(OUT, 'report.json')
writeFileSync(file, JSON.stringify(report, null, 2))

console.log('=== 选线体带出工段 · 现状审计（真实后端）===')
console.log(`KBN-01 路由 ${report.routeCount} 条｜线体 ${report.lineCount} 条`)
console.log('\n① 样本：选到线体后的工段候选与自动带出')
for (const sample of report.samples) {
  console.log(`  ${sample.line}  候选(${sample.candidateCount})=${JSON.stringify(sample.processSectionCandidates)}  自动带出=${JSON.stringify(sample.autoPicked)}  客户表=${JSON.stringify(sample.authoritative)}`)
}
console.log('\n② 全量：自动带出分布', JSON.stringify(report.autoPickedDistribution))
console.log('   候选数分布（工段候选个数 → 线体数）', JSON.stringify(report.processSectionCandidateCountDistribution))
console.log('   客户 Excel 权威表覆盖', report.authoritativeTable.coverage, `（表内 ${report.authoritativeTable.distinctLines} 条）`)
console.log('\n③ 车间名(segDesc)关键词推导：有线索', report.workshopNameDerivation.linesWithHint, '｜唯一', report.workshopNameDerivation.uniqueLines, '｜冲突', report.workshopNameDerivation.conflictLines.length, '｜无线索', report.workshopNameDerivation.linesWithoutHint)
console.log('④ 中控车间台账：键', report.centralWorkshopLedger.ledgerKeys, '｜命中 KBN01', report.centralWorkshopLedger.joinedKeys, '｜唯一', report.centralWorkshopLedger.uniqueSectionKeys, '｜冲突', report.centralWorkshopLedger.conflictKeys)
console.log('   与客户 Excel 交叉验证：一致', report.centralWorkshopLedger.agreementWithAuthoritativeTable.agree, '｜不一致', report.centralWorkshopLedger.agreementWithAuthoritativeTable.disagree, '｜台账缺', report.centralWorkshopLedger.agreementWithAuthoritativeTable.ledgerMissing)
console.log('\n⑤ 「用上级筛选（基地/制造部/车间）定工段」验证（对客户 Excel 参考线体）：')
console.log('   可比', report.ruleValidation.comparable, '条｜车间名规则一致', report.ruleValidation.workshopNameAgree, '条｜线体编码规则一致', report.ruleValidation.lineCodeAgree, '条')
for (const row of report.ruleValidation.rows) {
  console.log(`     ${row.line.padEnd(9)} 客户表=${row.expected.padEnd(4)} 车间名推出=${String(row.byWorkshop).padEnd(8)} 线体码推出=${row.byCode}`)
}
console.log('\n⑥ 「线体编码规则 + 客户 Excel 例外」全量模拟：')
console.log('   客户表', report.lineCodeRuleSimulation.fromAuthoritativeTable, '条｜线体码', report.lineCodeRuleSimulation.fromLineCodeRule, '条｜留空', report.lineCodeRuleSimulation.unresolved, '条')
console.log('   带出分布', JSON.stringify(report.lineCodeRuleSimulation.distribution))
console.log('   留空样例', report.lineCodeRuleSimulation.unresolvedSamples.slice(0, 12).join(', '))
console.log(`\n报告：${file}`)
