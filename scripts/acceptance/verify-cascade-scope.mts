#!/usr/bin/env node
/**
 * 交叉验证：线体看板筛选级联「每一级的候选 ⊆ 该级父链在真实路由索引下的候选」。
 *
 * 背景（用户 2026-09-27）：要求确认两个线体看板的筛选是否**逐级缩小范围**
 * （选基地 → 账套限于该基地；选账套 → 制造部限于该账套；以此类推）。
 *
 * 做法：读取 UI 抓取结果（`line-cascade-scope.mjs`），对每个
 *（基地 / 基地+账套 / +制造部 / +车间 / +线体）组合，用**同一套生产函数**
 *（`buildSmtRouteCascadeIndex` + `querySmtCascadeOptions`）在后端真实 `/v1/kbn01/routes`
 * 上算出「该父链作用下的应然候选」，断言 UI 候选全部落在其中（子集），
 * 并报告每级的候选集合大小；同时报告兄弟分支差异（父级不同 ⇒ 子级候选不同）。
 *
 * 只读：只 GET /auth/token 与 /kbn01/routes，不写任何业务数据。
 *
 * 用法：
 *   ACC_USER=admin ACC_PASS=*** node --import ./scripts/register-vite-alias.mjs \
 *     --experimental-strip-types scripts/acceptance/verify-cascade-scope.mts \
 *     [--scope=artifacts/line-cascade-scope/scope.json] [--base=http://127.0.0.1:8080] \
 *     [--out=artifacts/line-cascade-scope/verify.json]
 */

import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'
import { buildSmtRouteCascadeIndex, collectProcessSectionsFromRoutes, querySmtCascadeOptions } from '../../src/api/smtRouteCascadeIndex.ts'
import type { Kbn01RouteOption } from '../../src/types/kbn01.ts'

const arg = (name: string, fallback: string): string => {
  const hit = process.argv.find((value) => value.startsWith(`--${name}=`))
  return hit ? hit.slice(name.length + 3) : fallback
}

const SCOPE = arg('scope', 'artifacts/line-cascade-scope/scope.json')
const BASE = arg('base', 'http://127.0.0.1:8080').replace(/\/$/, '')
const OUT = arg('out', 'artifacts/line-cascade-scope/verify.json')
const ACCOUNT = process.env.ACC_USER ?? 'admin'
const PASSWORD = process.env.ACC_PASS
if (!PASSWORD) throw new Error('ACC_PASS 未设置（口令只从环境变量读取）')

/**
 * 与 Portal.vue 同口径：级联索引用**全量**授权路由。
 *
 * 旧实现在这里复制了 `isServableSmtRoute`（`!routeId.includes('%')`），2026-10-11 已随
 * Portal.vue 一并移除 —— routeId 带 `%XX` 只是「segcode 是中文制造部名」，不是「取不到快照」；
 * 真正原因是 routeId 被二次编码，`src/api/routeIdPath.ts` 已修（快照请求原样透传）。
 * 继续按 `%` 过滤会连带删掉南昌五部/二部的账套维度，导致对应账套从下拉消失。
 */

const results: Array<{ name: string; ok: boolean; detail?: string }> = []
let routeCountForReport = 0
let allowedProcessSectionsForReport: string[] = []
function check(name: string, ok: boolean, detail = ''): void {
  results.push({ name, ok, detail })
  console.log(`${ok ? 'ok  ' : 'FAIL'} - ${name}${detail ? ` :: ${detail}` : ''}`)
}

async function main(): Promise<void> {
  const captured = JSON.parse(readFileSync(SCOPE, 'utf8')) as {
    boards: Array<{ board: string; samples: Record<string, unknown> }>
  }
  const loginResponse = await fetch(`${BASE}/api/v1/auth/token`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ account: ACCOUNT, password: PASSWORD }),
  })
  const loginPayload = await loginResponse.json() as { accessToken?: string; data?: { accessToken?: string } }
  // 后端登录响应是**扁平**结构（`accessToken` 直接在最外层）；兼容 `data.accessToken` 包裹形态。
  const token = loginPayload.accessToken ?? loginPayload.data?.accessToken
  check('登录后端取得 token', Boolean(token), `HTTP ${loginResponse.status}`)

  const routesResponse = await fetch(`${BASE}/api/v1/kbn01/routes`, {
    headers: { authorization: `Bearer ${token}` },
  })
  const routes = await routesResponse.json() as Kbn01RouteOption[]
  check(
    '拉取 /v1/kbn01/routes',
    Array.isArray(routes) && routes.length > 0,
    `HTTP ${routesResponse.status} ${Array.isArray(routes) ? `${routes.length} 条` : JSON.stringify(routes).slice(0, 120)}`,
  )
  if (!Array.isArray(routes) || routes.length === 0) {
    console.log('路由为空，无法继续交叉验证')
    process.exitCode = 1
    return
  }

  const index = buildSmtRouteCascadeIndex(routes)
  const allowed = collectProcessSectionsFromRoutes(routes)
  routeCountForReport = routes.length
  allowedProcessSectionsForReport = allowed
  console.log(`授权路由 ${routes.length}｜索引条目 ${index.entries.length}｜允许工段 ${JSON.stringify(allowed)}`)

  const optionsFor = (filters: Record<string, string>) => querySmtCascadeOptions(index, filters, allowed)

  for (const board of captured.boards) {
    console.log(`\n########## ${board.board} ##########`)
    const samples = board.samples as {
      baseOptions?: string[]
      departmentsByBase?: Record<string, string[]>
      majorLinesByAccountSet?: Record<string, string[]>
      workshopsByMajorLine?: Record<string, string[]>
      linesByWorkshop?: Record<string, string[]>
      sectionsByLine?: Record<string, string[]>
    }

    // ① 账套 ⊆ 该基地
    for (const [baseValue, departments] of Object.entries(samples.departmentsByBase ?? {})) {
      const expected = new Set(optionsFor({ base: baseValue }).departments)
      const leaked = departments.filter((value) => !expected.has(value))
      check(
        `[${board.board}] 基地=${baseValue} 的账套候选 ⊆ 该基地路由候选`,
        leaked.length === 0,
        `ui=${departments.length} 应然=${expected.size} 越界=${JSON.stringify(leaked)}`,
      )
    }

    // ② 制造部 ⊆ 该基地+账套
    for (const [acct, majorLines] of Object.entries(samples.majorLinesByAccountSet ?? {})) {
      const expected = new Set(optionsFor({ base: '惠州', department: acct }).majorLines)
      const leaked = majorLines.filter((value) => !expected.has(value))
      check(
        `[${board.board}] 账套=${acct} 的制造部候选 ⊆ 该账套路由候选`,
        leaked.length === 0,
        `ui=${majorLines.length} 应然=${expected.size} 越界=${JSON.stringify(leaked)}`,
      )
    }

    // ③ 车间 ⊆ 该基地+账套+制造部
    for (const [key, workshops] of Object.entries(samples.workshopsByMajorLine ?? {})) {
      const [acct, major] = key.split('|')
      const expected = new Set(optionsFor({ base: '惠州', department: acct!, majorLine: major! }).workshops)
      const leaked = workshops.filter((value) => !expected.has(value))
      check(
        `[${board.board}] ${acct} / ${major} 的车间候选 ⊆ 该父链路由候选`,
        leaked.length === 0,
        `ui=${workshops.length} 应然=${expected.size} 越界=${JSON.stringify(leaked)}`,
      )
    }

    // ④ 线体 ⊆ 该父链（含车间）
    for (const [key, lines] of Object.entries(samples.linesByWorkshop ?? {})) {
      const [acct, major, shop] = key.split('|')
      const expected = new Set(optionsFor({ base: '惠州', department: acct!, majorLine: major!, workshop: shop! }).lines)
      const leaked = lines.filter((value) => !expected.has(value))
      check(
        `[${board.board}] ${acct} / ${major} / ${shop} 的线体候选 ⊆ 该父链路由候选`,
        leaked.length === 0,
        `ui=${lines.length} 应然=${expected.size} 越界(应重点看 Oracle 兜底)=${JSON.stringify(leaked.slice(0, 10))}`,
      )
    }

    // ⑤ 工段 ⊆ 该线体在父链下的授权工段
    for (const [key, sections] of Object.entries(samples.sectionsByLine ?? {})) {
      const [acct, major, shop, line] = key.split('|')
      const expected = new Set(
        optionsFor({ base: '惠州', department: acct!, majorLine: major!, workshop: shop!, line: line! }).processSections,
      )
      const leaked = sections.filter((value) => !expected.has(value))
      check(
        `[${board.board}] 线体 ${line} 的工段候选 ⊆ 该父链授权工段`,
        leaked.length === 0,
        `ui=${JSON.stringify(sections)} 应然=${JSON.stringify([...expected])} 越界=${JSON.stringify(leaked)}`,
      )
    }

    // ⑥ 兄弟分支差异：父级不同 ⇒ 子级候选应不同（否则说明没按父级裁剪）
    const acctEntries = Object.entries(samples.departmentsByBase ?? {})
    if (acctEntries.length >= 2) {
      const [baseA, listA] = acctEntries[0]!
      const [baseB, listB] = acctEntries[1]!
      const same = JSON.stringify([...listA].sort()) === JSON.stringify([...listB].sort())
      check(
        `[${board.board}] 不同基地的账套候选不同（${baseA} vs ${baseB}）`,
        !same,
        `${baseA}=${listA.length} 项 / ${baseB}=${listB.length} 项`,
      )
    }
    for (const [label, record] of [
      ['制造部', samples.majorLinesByAccountSet],
      ['车间', samples.workshopsByMajorLine],
      ['线体', samples.linesByWorkshop],
    ] as const) {
      const entries = Object.entries(record ?? {})
      if (entries.length < 2) continue
      const [keyA, listA] = entries[0]!
      const [keyB, listB] = entries[1]!
      const same = JSON.stringify([...listA].sort()) === JSON.stringify([...listB].sort())
      check(
        `[${board.board}] 父级不同的 ${label} 候选不同（${keyA} vs ${keyB}）`,
        !same,
        `${listA.length} 项 vs ${listB.length} 项`,
      )
    }
  }

  const failed = results.filter((item) => !item.ok)
  mkdirSync(dirname(OUT), { recursive: true })
  writeFileSync(
    OUT,
    JSON.stringify(
      {
        generatedAt: new Date().toISOString(),
        scope: SCOPE,
        backend: BASE,
        routeCount: routeCountForReport,
        allowedProcessSections: allowedProcessSectionsForReport,
        total: results.length,
        failed: failed.length,
        results,
      },
      null,
      1,
    ),
  )
  console.log(`\n报告：${OUT}`)
  console.log(`断言 ${results.length - failed.length}/${results.length} 通过；失败 ${failed.length}`)
  for (const item of failed) console.log(`  失败: ${item.name} :: ${item.detail}`)
  if (failed.length > 0) process.exitCode = 1
}

await main()
