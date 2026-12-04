#!/usr/bin/env node
/**
 * R67 需求 6 探针：**用真实 KBN-01 目录 + 真实 KBN-03 车间 discovery**，逐条复刻
 * 「中控看板-HMI」双击柱子时的候选序列与消歧结果，回答
 * 「贴片跳不了、板测能跳」到底差在哪一档。
 *
 * 只做决策复算，不发请求、不开窗口 —— 数据来自 `artifacts/r67-probe/probe-*.json`
 * （`scripts/acceptance/r67-central-probe.mjs` 拉的真实后端快照）。
 *
 * 用法：
 *   node --import ./scripts/register-vite-alias.mjs --experimental-strip-types \
 *     scripts/acceptance/r67-line-jump-probe.mts
 */

import { readdirSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { accountSetLabelFromFactoryCode, displayKbn01BigLine } from '../../src/api/smtPortalFilters.ts'
import { resolveCentralControlBigsscode } from '../../src/api/kbn03CentralControlPortalFilters.ts'
import {
  buildLineBoardCandidates,
  lookupLineBoardQuery,
  scopedLineBoardMatchCount,
  type LineBoardOrgVariant,
} from '../../src/utils/centralLineBoardJump.ts'
import { SMT_PROCESS_BACKEND_ROUTE_MAP } from '../../src/config/smtProduction.ts'
import { resolveDashboardContext } from '../../src/config/smtLayoutProfiles.ts'
import type { Kbn01RouteOption } from '../../src/types/kbn01.ts'

const PROBE_DIR = resolve(process.cwd(), 'artifacts/r67-probe')
const file = readdirSync(PROBE_DIR).filter((name) => name.endsWith('.json')).sort().pop()
if (!file) throw new Error('缺少 artifacts/r67-probe/probe-*.json，请先跑 r67-central-probe.mjs')
const report = JSON.parse(readFileSync(resolve(PROBE_DIR, file), 'utf8')) as {
  workshops: Record<string, Array<{ paramCode: string; segcode: string; processName: string; ssCodes: string }>>
  kbn01Routes: Kbn01RouteOption[]
}
const routes = report.kbn01Routes

const PROCESS_SECTION_BY_BACKEND_NAME: Record<string, string> = (() => {
  const index: Record<string, string> = {}
  for (const [section, config] of Object.entries(SMT_PROCESS_BACKEND_ROUTE_MAP)) {
    if (config.processName && !(config.processName in index)) index[config.processName] = section
  }
  return index
})()

const normalizeBoardProcessSection = (name: string): string => {
  const token = String(name ?? '').trim()
  if (!token) return ''
  if (token in SMT_PROCESS_BACKEND_ROUTE_MAP) return token
  return PROCESS_SECTION_BY_BACKEND_NAME[token] || ''
}

/** 与 `PackagingProductionDashboard.buildLineBoardQueryCandidates` 同构（customer 固定示例客户）。 */
const buildHmiCandidates = (options: {
  base: string
  accountSet: string
  department: string
  workshopSegcode: string
  lineCode: string
  processSection: string
}) => {
  const bigsscode = resolveCentralControlBigsscode(options.accountSet, options.department)
  const canonical = bigsscode ? accountSetLabelFromFactoryCode(bigsscode) : ''
  const department = String(canonical || options.department || options.accountSet || '').trim()
  const bigLine = bigsscode ? displayKbn01BigLine(bigsscode) : ''
  const variants: LineBoardOrgVariant[] = []
  if (options.workshopSegcode) {
    variants.push({ label: '基地+账套+车间', base: options.base, department, workshop: options.workshopSegcode })
  }
  variants.push({ label: '基地+账套', base: options.base, department })
  if (bigLine && bigLine !== department) {
    variants.push({ label: '基地+大线', base: options.base, department: bigLine })
  }
  if (options.workshopSegcode) variants.push({ label: '仅车间', workshop: options.workshopSegcode })
  variants.push({ label: '无组织维度' })
  return {
    bigsscode,
    department,
    bigLine,
    candidates: buildLineBoardCandidates({
      customers: ['示例客户'],
      processSection: options.processSection,
      lineCode: options.lineCode,
      orgVariants: variants,
    }),
  }
}

const WATCH = [
  'LCT_MESSMT',
  'LCT_MES3HSMT',
  'LCT_MESProd',
  'LCT_MES01',
  'LCT_MES05',
]

let unresolved = 0
let total = 0
for (const [key, workshops] of Object.entries(report.workshops)) {
  const [bigsscode] = key.split('::')
  if (!key.endsWith('::zkkbsscode')) continue
  if (!WATCH.includes(bigsscode)) continue
  for (const workshop of workshops) {
    const processSection = normalizeBoardProcessSection(workshop.processName)
    const lines = String(workshop.ssCodes || '').split(',').map((v) => v.trim()).filter(Boolean)
    if (lines.length === 0) continue
    // 只取前 4 条 + 最后 1 条，够说明问题又不刷屏
    const sample = [...new Set([...lines.slice(0, 4), lines[lines.length - 1]])]
    console.log(
      `\n=== ${bigsscode} / ${workshop.paramCode}（processName=${workshop.processName} → 制程段=${JSON.stringify(processSection)}）`,
    )
    const profileOk = Boolean(resolveDashboardContext({ customer: '示例客户', processSection, line: sample[0] }))
    console.log(`    布局 Profile 可解析: ${profileOk}`)
    for (const lineCode of sample) {
      total += 1
      const { bigsscode: resolvedBig, department, bigLine, candidates } = buildHmiCandidates({
        base: '惠州',
        accountSet: bigsscode,
        department: '',
        workshopSegcode: workshop.segcode,
        lineCode,
        processSection,
      })
      const detail = candidates.map((query, index) => {
        const scoped = scopedLineBoardMatchCount(routes, query)
        const hit = lookupLineBoardQuery(routes, query)
        return { index, label: query.department === bigLine && bigLine ? `大线:${bigLine}` : query.workshop ? '车间档' : '其它', scoped, resolved: hit.route !== null, matchCount: hit.matchCount }
      })
      // 与 pickResolvedLineBoardQuery 同样的三级择优
      const uniqueIndex = detail.findIndex((item) => item.scoped === 1)
      const resolvedIndex = uniqueIndex >= 0 ? uniqueIndex : detail.findIndex((item) => item.resolved)
      const scopedIndexes = detail.map((item, index) => (item.scoped > 0 ? index : -1)).filter((i) => i >= 0)
      const fallbackIndex = scopedIndexes.length > 0 ? scopedIndexes[0] : detail.length - 1
      const pickIndex = uniqueIndex >= 0 ? uniqueIndex : resolvedIndex >= 0 ? resolvedIndex : fallbackIndex
      const reason = uniqueIndex >= 0 || resolvedIndex >= 0 ? 'resolved' : 'unresolved'
      if (reason === 'unresolved') unresolved += 1
      console.log(`    ${lineCode}: bigsscode=${resolvedBig} department=${department} 大线=${bigLine}`)
      for (const item of detail) {
        console.log(`        [${item.index}] ${item.label} scoped=${item.scoped} resolved=${item.resolved} matchCount=${item.matchCount}`)
      }
      console.log(`        → 选中 [${pickIndex}] ${reason}；最终 query=${JSON.stringify(candidates[pickIndex])}`)
    }
  }
}
console.log(`\n合计 ${total} 条样本，其中无法唯一解析 ${unresolved} 条`)
