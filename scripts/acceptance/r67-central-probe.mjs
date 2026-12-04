#!/usr/bin/env node
/**
 * R67 只读探针：把「中控看板 / 中控看板-HMI」这块用到的**真实后端事实**一次性拉出来
 * （账套 → 车间 discovery 的 `paramCode` / `segcode` / `processName`、KBN-03 路由、KBN-01 路由），
 * 用于回答：
 *   · 需求 8「车间名称与看板名称不一致」——车间下拉里到底有哪些 `paramCode`（含不含「生产达成看板」）；
 *   · 需求 6「双击贴片柱无法跳转」——某条 SMT 线体的 KBN-01 路由到底能不能唯一解析；
 *   · 需求 9「阈值颜色」——只有看板渲染值，需另跑 UI 探针。
 *
 * 口令**只从环境变量读**（ACC_USER / ACC_PASS），产物落 `artifacts/r67-probe/`。
 *
 * 用法：
 *   ACC_USER=admin ACC_PASS=*** node scripts/acceptance/r67-central-probe.mjs
 */

import { mkdirSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'

const BASE = (process.env.ACC_BASE || 'http://127.0.0.1:8080').replace(/\/$/, '')
const PREFIX = process.env.ACC_API_PREFIX ?? '/api'
const USER = process.env.ACC_USER
const PASS = process.env.ACC_PASS
if (!USER || !PASS) {
  console.error('缺少口令：请用环境变量 ACC_USER / ACC_PASS 提供。')
  process.exit(2)
}

const OUT = resolve(process.cwd(), 'artifacts/r67-probe')
mkdirSync(OUT, { recursive: true })

let token = ''
async function call(path) {
  const response = await fetch(`${BASE}${PREFIX}${path}`, {
    headers: {
      accept: 'application/json',
      'content-type': 'application/json',
      'x-requested-with': 'XMLHttpRequest',
      ...(token ? { authorization: `Bearer ${token}` } : {}),
    },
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

const unwrap = (json) => (json && typeof json === 'object' && 'data' in json ? json.data : json)

const login = await call('/v1/auth/token')
if (login.status !== 201 && login.status !== 200) {
  // 上面那次无 body 的 POST 只是探活；真正的登录带 body。
}
const authed = await fetch(`${BASE}${PREFIX}/v1/auth/token`, {
  method: 'POST',
  headers: { 'content-type': 'application/json', 'x-requested-with': 'XMLHttpRequest' },
  body: JSON.stringify({ account: USER, password: PASS }),
})
const loginJson = await authed.json()
token = loginJson.accessToken
if (!token) throw new Error(`登录失败：${JSON.stringify(loginJson).slice(0, 200)}`)

const report = { base: BASE, capturedAt: new Date().toISOString() }

const factories = await call('/v1/dashboards/CONTROL_CENTER_GENERAL/factories')
report.factories = unwrap(factories.json)

const GROUPS = ['zkkbsscode', 'zkkbsscode_longcheer']
report.workshops = {}
for (const item of report.factories ?? []) {
  const bigsscode = String(item.bigsscode || '').trim()
  if (!bigsscode) continue
  for (const group of GROUPS) {
    const res = await call(
      `/v1/dashboards/CONTROL_CENTER_GENERAL/factories/${encodeURIComponent(bigsscode)}/workshops?paramGroupCode=${group}`,
    )
    const rows = unwrap(res.json) ?? []
    if (!Array.isArray(rows) || rows.length === 0) continue
    report.workshops[`${bigsscode}::${group}`] = rows.map((row) => ({
      paramCode: row.paramCode,
      segcode: row.segcode,
      processName: row.processName,
      ssCodes: row.ssCodes,
    }))
  }
}

const ccRoutes = await call('/v1/dashboards/CONTROL_CENTER_GENERAL/routes')
report.centralControlRoutes = unwrap(ccRoutes.json)

const kbn01 = await call('/v1/kbn01/routes')
report.kbn01Routes = unwrap(kbn01.json)

writeFileSync(resolve(OUT, `probe-${new Date().toISOString().replace(/[:.]/g, '-')}.json`), JSON.stringify(report, null, 2))

// 控制台摘要
console.log(`账套（factories）：${(report.factories ?? []).length}`)
for (const item of report.factories ?? []) {
  console.log(`  · ${item.bigsscode}  ${item.displayName}`)
}
console.log('\n车间 discovery（paramCode / segcode / processName）：')
for (const [key, rows] of Object.entries(report.workshops)) {
  console.log(`  [${key}] ${rows.length} 条`)
  for (const row of rows) {
    console.log(`      · paramCode=${JSON.stringify(row.paramCode)} segcode=${JSON.stringify(row.segcode)} processName=${JSON.stringify(row.processName)} ssCodes=${String(row.ssCodes || '').slice(0, 60)}`)
  }
}
console.log(`\nKBN-03 路由：${Array.isArray(report.centralControlRoutes) ? report.centralControlRoutes.length : 'n/a'}`)
console.log(`KBN-01 路由：${Array.isArray(report.kbn01Routes) ? report.kbn01Routes.length : 'n/a'}`)
console.log(`\n产物：${OUT}`)
