#!/usr/bin/env node
/**
 * **从后端返回值开始查**：把中控看板快照里的原始 `lines[]` 打出来（只读，不改任何东西）。
 *
 * 为什么需要它：中控看板的「各线体实时累计达成情况」图，x 轴就是后端 `lines[].sscode`，
 * 前端**没有任何聚合/去重路径**（一行后端 = 一根柱，见 `docs/central-control-chart-dimension-*.md`）。
 * 所以「多个线体聚合到一起」只能在后端返回值里查证，而浏览器 DevTools 看这坨 JSON 很费劲。
 *
 * ## 用法（口令只从环境变量读，不落盘）
 *
 * ```bash
 * ACC_USER=admin ACC_PASS='***' ACC_BASE=http://127.0.0.1:8080 \
 *   node scripts/dump-central-control-lines.mjs
 *
 * # 只看某个 routeId：
 *   ... node scripts/dump-central-control-lines.mjs --routeId=kbn03-hz-3hsmt-longcheer~915b2e5c-...
 *
 * # 只按关键字过滤 route（匹配 routeId / bigsscode / paramCode / segcode / processName）：
 *   ... node scripts/dump-central-control-lines.mjs --match=3h
 * ```
 *
 * 输出：
 *   ① `/routes` 目录（每条 route 的组织维度与 paramGroupCode）；
 *   ② 命中 route 的 `/snapshot` → `components.controlCenter.lines[]` **逐字段**打印
 *      （重点看 `sscode` 是不是线体编码、有没有多行同码、有没有一条码代表多台设备）；
 *   ③ `projectUphSummary[]`（项目参数信息表的数据源）；
 *   ④ `/factories/{bigsscode}/workshops?paramGroupCode=` → 车间 `paramCode` ↔ `segcode` 对照；
 *   ⑤ `/v1/kbn01/routes` 里这些 `sscode` 各有几条授权路由（线体看板侧消歧用）。
 *   同时落盘 `artifacts/central-control-lines/dump-<时间戳>.json`（不含口令/token）。
 */

import { mkdirSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'

const arg = (name, fallback = null) => {
  const hit = process.argv.find((v) => v.startsWith(`--${name}=`))
  return hit ? hit.slice(name.length + 3) : fallback
}

const BASE = (process.env.ACC_BASE || arg('base', 'http://127.0.0.1:8080')).replace(/\/$/, '')
/**
 * 后端路径前缀。联调文档里所有接口都写成 `/api/v1/...`（生产经 nginx 反代同源 /api），
 * 但本地直连后端时也可能不需要 `/api` —— 所以探测一下：按顺序试，第一个登录成功的就用它。
 * 最多 2 次尝试，不会把账号试锁。
 */
const API_PREFIX_CANDIDATES = [process.env.ACC_API_PREFIX ?? '/api', '']
let apiPrefix = API_PREFIX_CANDIDATES[0]
const USER = process.env.ACC_USER
const PASS = process.env.ACC_PASS
const ROUTE_ID = arg('routeId', '')
const MATCH = arg('match', '').toLowerCase()

if (!USER || !PASS) {
  console.error('缺少口令：请用环境变量 ACC_USER / ACC_PASS 提供（不要写进命令行历史）。')
  process.exit(2)
}

const unwrap = (json) => (json && typeof json === 'object' && 'data' in json ? json.data : json)

let token = ''
async function call(path) {
  const response = await fetch(`${BASE}${apiPrefix}${path}`, {
    headers: token ? { Authorization: `Bearer ${token}` } : {},
  })
  const text = await response.text()
  let json = null
  try {
    json = JSON.parse(text)
  } catch {
    /* 非 JSON */
  }
  return { status: response.status, json, text }
}

function hr(title) {
  console.log(`\n${'─'.repeat(78)}\n${title}\n${'─'.repeat(78)}`)
}

/**
 * 带退避重试的 GET。
 *
 * 中控快照在未预热时返回 **503 `DATA_WARMING_UP`**（触发后台预热），
 * 此时再请求会返回 **429 `REFRESH_QUEUE_BUSY`**（排队中）。两者都**不是缺陷**，
 * 现场看板自己也会退避重试（`useDashboardSnapshot` + `dashboardSnapshotStatus`），
 * 所以这里必须同口径等待，否则会把「预热」误读成「接口挂了」。
 */
async function callWithRetry(path, { attempts = 8, onAttempt } = {}) {
  let last = null
  for (let attempt = 1; attempt <= attempts; attempt += 1) {
    last = await call(path)
    if (last.status !== 503 && last.status !== 429) return last
    const code = last.json?.code ?? last.json?.data?.code ?? ''
    const waitMs = Math.min(15000, 4000 + attempt * 2000)
    if (onAttempt) onAttempt({ attempt, status: last.status, code, waitMs })
    await new Promise((done) => setTimeout(done, waitMs))
  }
  return last
}

async function main() {
  hr(`0) 登录 ${BASE}`)
  let loginResponse = null
  let loginJson = null
  for (const prefix of [...new Set(API_PREFIX_CANDIDATES)]) {
    loginResponse = await fetch(`${BASE}${prefix}/v1/auth/token`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ account: USER, password: PASS }),
    })
    loginJson = await loginResponse.json().catch(() => null)
    const data = unwrap(loginJson)
    token = data?.accessToken || data?.token || ''
    console.log(`  尝试前缀 "${prefix || '(无)'}" → http=${loginResponse.status}，token ${token ? '已获取' : '未获取'}`)
    if (token) {
      apiPrefix = prefix
      break
    }
  }
  if (!token) {
    console.error(
      `登录失败（账号 ${USER}）。最后一次响应：http=${loginResponse?.status} ` +
        JSON.stringify(loginJson).slice(0, 300),
    )
    process.exit(1)
  }
  console.log(`登录成功，使用前缀 "${apiPrefix || '(无)'}"（token 长度 ${token.length}）`)

  hr('1) /v1/dashboards/CONTROL_CENTER_GENERAL/routes')
  const routesResult = await call('/v1/dashboards/CONTROL_CENTER_GENERAL/routes')
  const routes = Array.isArray(unwrap(routesResult.json)) ? unwrap(routesResult.json) : []
  console.log(`http=${routesResult.status}，共 ${routes.length} 条 route`)
  for (const route of routes) {
    console.log(
      '  ' +
        JSON.stringify({
          routeId: route.routeId,
          factoryCode: route.factoryCode,
          bigsscode: route.bigsscode,
          paramGroupCode: route.paramGroupCode,
          paramCode: route.paramCode,
          segcode: route.segcode,
          processName: route.processName,
          oracleSourceSystemCode: route.oracleSourceSystemCode,
        }),
    )
  }

  const matched = routes.filter((route) => {
    if (ROUTE_ID) return String(route.routeId) === ROUTE_ID
    if (!MATCH) return true
    return [
      route.routeId,
      route.bigsscode,
      route.paramCode,
      route.segcode,
      route.processName,
      route.paramGroupCode,
      route.oracleSourceSystemCode,
    ]
      .map((v) => String(v ?? '').toLowerCase())
      .some((v) => v.includes(MATCH))
  })
  if (matched.length === 0) {
    console.error('\n没有命中任何 route。用 --routeId= 或 --match= 调整，或看上面目录里的值。')
    process.exit(1)
  }

  const kbn01Result = await call('/v1/kbn01/routes')
  const kbn01Routes = Array.isArray(unwrap(kbn01Result.json)) ? unwrap(kbn01Result.json) : []
  console.log(`\n(kbn01 /routes: http=${kbn01Result.status}，共 ${kbn01Routes.length} 条)`)

  const dump = { base: BASE, capturedAt: new Date().toISOString(), routes: [], kbn01RouteCount: kbn01Routes.length }

  for (const route of matched) {
    hr(`2) snapshot · ${route.routeId}`)
    const snapshotResult = await callWithRetry(
      `/v1/dashboards/CONTROL_CENTER_GENERAL/routes/${encodeURIComponent(String(route.routeId))}/snapshot`,
      {
        onAttempt: ({ attempt, status, code, waitMs }) =>
          console.log(`  第 ${attempt} 次：http=${status} ${code}（预热/排队，等 ${waitMs}ms 后重试）`),
      },
    )
    const snapshot = unwrap(snapshotResult.json)
    const root = snapshot?.components?.controlCenter ?? snapshot?.controlCenter ?? null
    console.log(`http=${snapshotResult.status}；components.controlCenter 键：${root ? Object.keys(root).join(', ') : '(缺)'}`)
    if (!root) {
      console.log('  ⚠️ 没有 components.controlCenter；原始返回前 600 字：', JSON.stringify(snapshot).slice(0, 600))
      dump.routes.push({ route, snapshotHttp: snapshotResult.status, raw: JSON.stringify(snapshot).slice(0, 4000) })
      continue
    }

    const lines = Array.isArray(root.lines) ? root.lines : []
    console.log(`\n  lines[] 共 ${lines.length} 条：`)
    const seen = new Map()
    for (const [index, line] of lines.entries()) {
      const code = String(line.sscode ?? line.lineCode ?? line.line ?? '')
      seen.set(code, (seen.get(code) ?? 0) + 1)
      console.log(`   [${String(index).padStart(2)}] ${JSON.stringify(line)}`)
    }
    const duplicated = [...seen.entries()].filter(([, count]) => count > 1)
    console.log(`\n  去重后 ${seen.size} 个不同 sscode` + (duplicated.length ? `　⚠️ 重复：${JSON.stringify(duplicated)}` : '　（无重复）'))

    const codes = [...seen.keys()].filter(Boolean)
    console.log('\n  每个 sscode 在 KBN-01 里的授权路由数（线体看板侧消歧用；0 = 该线体打不开线体看板）：')
    for (const code of codes) {
      const hits = kbn01Routes.filter((item) => String(item.sscode ?? '').toUpperCase() === code.toUpperCase())
      const byKanban = new Map()
      for (const hit of hits) byKanban.set(String(hit.kanbanType ?? ''), (byKanban.get(String(hit.kanbanType ?? '')) ?? 0) + 1)
      const orgs = [...new Set(hits.map((hit) => `${hit.factoryCode}/${hit.bigsscode}/${hit.segcode}`))]
      console.log(
        `    ${code.padEnd(8)} 路由 ${String(hits.length).padStart(2)} 条　kanbanType=${JSON.stringify([...byKanban.entries()])}` +
          (orgs.length ? `　组织=${JSON.stringify(orgs)}` : ''),
      )
    }

    const projects = Array.isArray(root.projectUphSummary) ? root.projectUphSummary : []
    console.log(`\n  projectUphSummary[] 共 ${projects.length} 条：${JSON.stringify(projects)}`)

    const workshopsResult = await call(
      `/v1/dashboards/CONTROL_CENTER_GENERAL/factories/${encodeURIComponent(String(route.bigsscode))}/workshops` +
        `?paramGroupCode=${encodeURIComponent(String(route.paramGroupCode ?? 'zkkbsscode_longcheer'))}`,
    )
    let workshopComparison = null
    const workshops = Array.isArray(unwrap(workshopsResult.json)) ? unwrap(workshopsResult.json) : []
    hr(`3) workshops · ${route.bigsscode}（paramGroupCode=${route.paramGroupCode}）`)
    console.log(`http=${workshopsResult.status}，共 ${workshops.length} 个车间`)
    for (const workshop of workshops) {
      console.log(
        '  ' +
          JSON.stringify({
            segcode: workshop.segcode,
            paramCode: workshop.paramCode,
            processName: workshop.processName,
            ssCodes: String(workshop.ssCodes ?? '').slice(0, 200),
          }),
      )
    }

    // ④ 决定性对照：本 route 对应车间的**权威线体清单** vs 快照实际下发的 sscode。
    //    这一栏直接回答「后端是少了线体，还是把多台并成了一条」。
    hr('4) 对照：车间权威线体清单（ssCodes） vs 快照 lines[] 实际下发')
    const scoped =
      workshops.find((item) => String(item.paramCode ?? '').trim() === String(route.paramCode ?? '').trim()) ??
      workshops.find((item) => String(item.segcode ?? '').trim() === String(route.segcode ?? '').trim()) ??
      (workshops.length === 1 ? workshops[0] : null)
    if (!scoped) {
      console.log('  未能唯一对应到一个车间（route.paramCode/segcode 与 discovery 都不等），请人工看上面两张清单。')
    } else {
      const declared = String(scoped.ssCodes ?? '')
        .split(',')
        .map((code) => code.trim())
        .filter(Boolean)
      const actual = [...seen.keys()].filter(Boolean)
      const declaredSet = new Set(declared.map((code) => code.toUpperCase()))
      const actualSet = new Set(actual.map((code) => code.toUpperCase()))
      const missing = declared.filter((code) => !actualSet.has(code.toUpperCase()))
      const extra = actual.filter((code) => !declaredSet.has(code.toUpperCase()))
      console.log(`  对应车间：segcode=${scoped.segcode} · paramCode=${scoped.paramCode} · processName=${scoped.processName}`)
      console.log(`  车间声明线体 ${declared.length} 条：${JSON.stringify(declared)}`)
      console.log(`  快照 lines[] ${lines.length} 行 / 去重 ${actual.length} 个 sscode：${JSON.stringify(actual)}`)
      console.log(`  车间有但快照里没有（${missing.length} 条）：${JSON.stringify(missing)}`)
      console.log(`  快照里有但车间清单里没有（${extra.length} 条）：${JSON.stringify(extra)}`)
      if (duplicated.length > 0) {
        console.log(`  ⚠️ 同码多行（${duplicated.length} 个）：${JSON.stringify(duplicated)}`)
      }
      workshopComparison = {
        scopedWorkshop: { segcode: scoped.segcode, paramCode: scoped.paramCode, processName: scoped.processName },
        declared,
        actual,
        missing,
        extra,
      }
    }

    dump.routes.push({
      route,
      snapshotHttp: snapshotResult.status,
      lineCount: lines.length,
      lines,
      distinctSscodes: [...seen.keys()],
      duplicatedSscodes: duplicated,
      projectUphSummary: projects,
      kbn01: codes.map((code) => ({
        sscode: code,
        routeCount: kbn01Routes.filter((item) => String(item.sscode ?? '').toUpperCase() === code.toUpperCase()).length,
      })),
      workshops,
      workshopComparison,
    })
  }

  const outDir = resolve(process.cwd(), 'artifacts', 'central-control-lines')
  mkdirSync(outDir, { recursive: true })
  const outFile = resolve(outDir, `dump-${new Date().toISOString().replace(/[:.]/g, '-')}.json`)
  writeFileSync(outFile, JSON.stringify(dump, null, 2))
  console.log(`\n已落盘：${outFile}`)
}

main().catch((error) => {
  console.error(error)
  process.exit(1)
})
