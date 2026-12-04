#!/usr/bin/env node
/**
 * R83 验收门禁：在制工单查询看板-HMI 的**表格字号**（两个样式：组装 / 其他）。
 *
 * 用户 2026-10-12 原话：
 *   「在制工单查询看板-HMI：这个看板的表格字体在**不变动布局、不造成文字省略、不造成换行**的情况下，
 *     字体尽可能调大；注意这个看板有 2 个样式「组装」和「其他」，2 个样式中的所有表格字体都调大，
 *     注意**主体大小统一**。」
 *
 * 本门禁钉住的四件事（缺一不可）：
 *   ① **不省略 / 不换行**：每张表每个单元格的文字（单行）必须完整落在内容盒内
 *      （`文本宽 ≤ clientWidth - padding`，且渲染行数 = 1）。
 *   ② **主体大小统一**：4 个样式（组装/预组/包装/贴片）里，所有表格的**数据行**字号完全相同；
 *      表头同样各自统一（`--reference-table-body-font-size` / `--reference-table-header-font-size`）。
 *   ③ **尽可能大**：统一字号 +2px 必须让**至少一个样式**「溢出」（否则就是「白白少给字号」）。
 *      为什么以「瓶颈样式」为判据：字号是两个样式共用的单一值，只有最紧的那块板会先裁。
 *      这一步与 R66/R68 的做法一致：临时写变量 → 量 → 立刻还原。
 *   ④ **不变动布局**：字号/列宽之外，表宽 / 行高 / 列宽必须与基线一致（只有用户指定的列会变）。
 *   ⑤ **「文字前后净空一致」**（用户 2026-10-12 第二条）：包装样式的工单号/整机料号/机头料号/线体、
 *      组装样式的线体/工单号，组内各列（内容盒 − 最宽文字）必须相等（≤2px），且都不顶格。
 *
 * ⚠️ 与 R66/R72 同一教训：必须跑一次 **`--server=dist`（`node server.cjs` 服侍压缩构建）** ——
 *   `dashboard-refresh.css` 的 `:is()` 在构建时降级成 `:-webkit-any()`，特异性会变；
 *   只跑 dev 看不到用户环境（4180）的真实层叠。
 *
 * 数据来源：**真实后端**（默认测试机 `http://192.0.2.20:8080`，`ACC_PASS` 提供口令），
 * 4 个样式各取一条真有数据的路由；口令不入库（见 `agent.md` 凭据纪律）。
 *
 * 用法：
 *   ACC_PASS=<口令> node scripts/acceptance/r83-hmi-workorder-table-font.mjs \
 *     --out=artifacts/r83-hmi-font [--viewports=2k,fhd] [--server=dev|dist] [--port=5281] \
 *     [--mode=measure]   # measure = 只打印每格的「字号上限」与基线几何，供重新定字号用
 */

import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { mkdirSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { resolve } from 'node:path'

const require = createRequire(import.meta.url)
const CHROME = process.env.PW_CHROME || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'

const arg = (name, fallback = null) => {
  const hit = process.argv.find((value) => value.startsWith(`--${name}=`))
  return hit ? hit.slice(name.length + 3) : fallback
}

const OUT = resolve(process.cwd(), arg('out', 'artifacts/r83-hmi-font'))
const MODE = arg('mode', 'assert') // measure | assert
const SERVER_MODE = arg('server', 'dev') // dev | dist
const PORT = Number(arg('port', '5281'))
const BACKEND = (arg('backend', process.env.KBN13_BACKEND ?? 'http://192.0.2.20:8080') || '').replace(/\/$/, '')
const PASS = process.env.ACC_PASS
const VIEWPORTS = {
  '2k': { width: 2560, height: 1440 },
  fhd: { width: 1920, height: 1080 },
}
const SCOPES = (arg('viewports', '2k,fhd') || '').split(',').map((v) => v.trim()).filter(Boolean)
/** `--boards=assembly,packaging`：只跑指定样式（迭代调字号/列宽时用，默认全跑）。 */
const BOARD_FILTER = (arg('boards', '') || '').split(',').map((v) => v.trim()).filter(Boolean)
mkdirSync(OUT, { recursive: true })
if (!PASS) {
  console.error('缺少 ACC_PASS（真实后端口令，不入库）')
  process.exit(2)
}

/* --------------------------------------------------------------- 期望值 */

/**
 * 期望字号（设计像素）。改字号只改这一段。
 * 依据见 `memory.md` R83：4 个样式里最紧的格子决定统一值（表头瓶颈是包装「MES完工数」6% 列；
 * 数据行瓶颈是包装「关单节点(3天)」19 位时间戳与组装「外观1/2」5% 列）。
 */
const EXPECT = {
  /** 表头统一字号（`--reference-table-header-font-size`）。 */
  headerFont: 25,
  /** 数据行统一字号（`--reference-table-body-font-size`）。 */
  bodyFont: 32,
  /** 允许的溢出（px）：0.5 = 吸收亚像素取整；正数即「文字被裁」。 */
  maxOverflowPx: 0.5,
  /**
   * 「尽可能大」的证伪步长：字号 +2px 必须**明显溢出**（> `maxOverflowPx`）。
   * 为什么是 2 而不是 1：实测顶格值是小数（包装「关单节点(3天)」33.2px、表头 26.03px），
   * 本实现**故意留 ~1px 安全余量**防跨平台字体度量差，所以 +1 可能刚好仍不裁 —— +2 就必须裁。
   */
  maximalBumpPx: 2,
  /** 字号跨视口必须完全一致（画布是 2560×1440 + transform 缩放）。 */
  fontTolerancePx: 0,
  /** 「不变动布局」：表宽 / 列宽 / 行高相对基线的容差（设计像素）。 */
  layoutTolerancePx: 0.6,
  /**
   * 「文字前后净空一致」（用户 2026-10-12 第二条）：只有这些列参与重分，
   * 组内各列「内容盒 − 最宽文字」必须相等；组内百分比之和不变 ⇒ 其它列一律不得动。
   */
  gutterGroups: {
    assembly: { label: '组装样式：线体 / 工单号', columns: ['线体', '工单号'] },
    packaging: { label: '包装样式：工单号 / 整机料号 / 机头料号 / 线体', columns: ['工单号', '整机料号', '机头料号', '线体'] },
  },
  /** 组内净空差上限（px）：列宽百分比是两位小数，量化后允许 <1px 的残差。 */
  gutterTolerancePx: 2,
  /** 组内每列必须留的最小净空（px）：>0 才不会裁字。 */
  minGutterPx: 2,
  /**
   * 改前基线（2026-10-12 真实后端 `--mode=measure` 实测，字号/列宽改动不得动其他栅格）。
   * `null` = 还没量（此时跳过④，其余断言照跑）。
   */
  layout: {
    assembly: {
      detailWidth: 1677.02,
      detailRowHeight: 55.476190476190474,
      detailColWidths: [251.25, 120.27, 365.48, 117.25, 134, 83.75, 134, 83.75, 134, 251.27],
      summaryColWidths: [180.17, 139.22, 171.98, 163.8, 163.81],
    },
    packaging: {
      detailWidth: 2525,
      detailRowHeight: 56.80952380952381,
      detailColWidths: [249.8, 380.69, 291.52, 291.52, 135.39, 149.88, 149.88, 149.88, 149.88, 262.28, 312.31],
    },
    preassembly: {
      detailWidth: 2525,
      detailRowHeight: 56.27272727272727,
      detailColWidths: [302.75, 580.28, 428.91, 176.61, 201.83, 227.06, 227.06, 151.38, 227.13],
    },
    smt: {
      detailWidth: 2525,
      detailRowHeight: 56.27272727272727,
      detailColWidths: [252.3, 529.83, 353.22, 176.61, 176.61, 176.61, 201.83, 176.61, 126.14, 126.14, 227.11],
    },
  },
}

/* ------------------------------------------------------- 真实数据路由 */

/**
 * 4 个样式各一条「改动前实测有数据」的真实路由（2026-10-12 在 `192.0.2.20:8080` 上实测行数）。
 * ⚠️ 换厂区/路由要同步更新 `rowsAtLeast`，否则门禁会拿空表量字号（失败开放）。
 */
const BOARDS = [
  {
    key: 'assembly',
    label: '组装',
    expectVariant: 'assembly',
    expectRowsAtLeast: 10,
    query: {
      base: '惠州',
      department: '惠州-制造-制造一部【三期】',
      workshop: '3号楼二楼',
      processSection: '组装',
      bigsscode: '3号楼二楼生产达成看板（组装）',
      SSCODE: '32F1,32F2,32F3,32F4,32F5,32F6,32F7,32F8,32F9,32F10,32F11,32F12,32F13,32F14,32F15,32F16,32F17,32F18,32F19,32F20,32F21,32F22,32F23,32F24,32F25,32F26,32F27,32G1C,32G1L,32G1R,32G2C,32G2R,32G2L',
      process: '组装',
      routeId: 'KBN13_LCT_MES3HZB_ASSEMBLY',
    },
  },
  {
    key: 'packaging',
    label: '包装',
    expectVariant: 'packaging',
    expectRowsAtLeast: 5,
    query: {
      base: '惠州',
      department: '惠州-制造-制造一部【三期】',
      workshop: '3号楼二楼',
      processSection: '包装',
      bigsscode: '3号楼二楼生产达成看板（包装）',
      SSCODE: '32P1,32P2,32P3,32P4,32P5,32P6,32P7,32P8,32P9,32P10,32P11,32P12,32P13,32P14,32P15,32P16,32P17,32P18,32P19,32P20,32P21,32P22,32P23,32P24,32P25,32P26,32P27,32P1T,32P2T,32P3T,32P4T',
      process: '包装',
      routeId: 'KBN13_LCT_MES3HZB_PACKAGING',
    },
  },
  {
    key: 'preassembly',
    label: '预组',
    expectVariant: 'preassembly',
    expectRowsAtLeast: 2,
    query: {
      base: '惠州',
      department: '惠州-制造-制造一部【三期】',
      workshop: '3号楼二楼',
      processSection: '预组',
      bigsscode: '3号楼二楼生产达成看板（预组）',
      SSCODE: '32G1,32G2,32G3,32G4,32G5,32G6,32G7,32G8,32G9,32G10,32G11,32G12,32G13,32G14,32G15,32G16,32G17,32G18,32G19,32G20,32G21,32G22,32G23,32G24,32G25,32G26,32G27',
      process: '预组',
      routeId: 'KBN13_LCT_MES3HZB_PRE_ASSEMBLY',
    },
  },
  {
    key: 'smt',
    label: '贴片',
    expectVariant: 'smt',
    expectRowsAtLeast: 5,
    query: {
      base: '惠州',
      department: '惠州-制造-制造三部',
      workshop: '3号楼四楼',
      processSection: '贴片',
      bigsscode: '3号楼四楼生产达成看板（贴片）',
      SSCODE: '34S01,34S02,34S03,34S04,34S05,34S06,34S07,34S08,34S09,34S10',
      process: '贴片',
      routeId: 'KBN13_LCT_MES3HSMT_SMT',
    },
  },
]

/* --------------------------------------------------------- 页面探针 */

const PROBE = () => {
  const root = document.querySelector('.reference-work-order-dashboard')
  const scale = root && root.offsetWidth > 0 ? root.getBoundingClientRect().width / root.offsetWidth : 1
  const num = (value) => (value === null || value === undefined ? null : +Number.parseFloat(value).toFixed(2))
  const textWidth = (el) => {
    const range = document.createRange()
    range.selectNodeContents(el)
    return +(range.getBoundingClientRect().width / scale).toFixed(2)
  }
  const isPadRow = (tr) =>
    tr.classList.contains('detail-table-pad-row')
    || tr.classList.contains('summary-empty-row')
    || tr.classList.contains('empty-row')

  const cellInfo = (el, index) => {
    const cs = getComputedStyle(el)
    const padL = Number.parseFloat(cs.paddingLeft) || 0
    const padR = Number.parseFloat(cs.paddingRight) || 0
    const avail = el.clientWidth - padL - padR
    const width = textWidth(el)
    return {
      index,
      text: (el.textContent || '').trim().slice(0, 32),
      font: num(cs.fontSize),
      weight: cs.fontWeight,
      whiteSpace: cs.whiteSpace,
      colWidth: num(el.getBoundingClientRect().width / scale),
      height: num(el.getBoundingClientRect().height / scale),
      avail: num(avail),
      textWidth: width,
      lines: el.getClientRects().length,
      overflow: +(width - avail).toFixed(2),
      // 「这一格还能把字号放到多少」：字号与文本宽近似线性（nowrap 单行）。
      maxFont: width > 0 ? +((Number.parseFloat(cs.fontSize) * avail) / width).toFixed(2) : null,
    }
  }

  const tables = []
  for (const table of document.querySelectorAll('table.summary-table, table.reference-table')) {
    const bodyRows = [...table.querySelectorAll('tbody tr')].filter((tr) => !isPadRow(tr))
    const firstBodyRow = bodyRows[0] ?? null
    /*
     * ① 判「不省略」必须看**每一行**，不能只看首行：装/包的字段宽度不是行内最宽的那个，
     * 只看首行会放走真实数据里的裁切（实测包装第 6 行料号 `95103439M08BR` 比首行宽 1.3px）。
     */
    let worstBodyCell = null
    /* 每一列在**全部数据行**里的最宽文字（用于反推「等净空」列宽，见 R83 后段）。 */
    const columnMaxText = new Map()
    bodyRows.forEach((tr, rowIndex) => {
      [...tr.querySelectorAll('td')].forEach((td, columnIndex) => {
        const info = cellInfo(td, rowIndex)
        const current = columnMaxText.get(columnIndex)
        if (!current || info.textWidth > current.textWidth) {
          columnMaxText.set(columnIndex, { text: info.text, textWidth: info.textWidth, avail: info.avail })
        }
        if (!worstBodyCell || info.overflow > worstBodyCell.overflow) {
          worstBodyCell = { row: rowIndex, text: info.text, overflow: info.overflow, table: table.className }
        }
      })
    })
    tables.push({
      kind: table.classList.contains('summary-table') ? 'summary' : 'detail',
      className: table.className,
      width: num(table.getBoundingClientRect().width / scale),
      colWidths: [...table.querySelectorAll('colgroup col')].map((col) => num(col.getBoundingClientRect().width / scale)),
      headers: [...table.querySelectorAll('thead th')].map((el, index) => cellInfo(el, index)),
      body: firstBodyRow ? [...firstBodyRow.querySelectorAll('td')].map((el, index) => cellInfo(el, index)) : [],
      dataRowCount: bodyRows.length,
      /* 全表所有数据行里最宽的一格（含行号与文字，便于定位）。 */
      worstBodyCell,
      /* 逐列：数据行最宽文字 / 表头文字（含各自的内容盒宽与净空）。 */
      columns: [...(table.querySelectorAll('thead tr th') || [])].map((th, index) => {
        const header = cellInfo(th, index)
        const widest = columnMaxText.get(index) ?? null
        return {
          index,
          label: header.text,
          headerTextWidth: header.textWidth,
          avail: header.avail,
          maxBodyText: widest ? widest.text : null,
          maxBodyTextWidth: widest ? widest.textWidth : 0,
          // 净空 = 内容盒 − 最宽文字（数据行与表头取更紧的那个）
          gutter: +(header.avail - Math.max(header.textWidth, widest ? widest.textWidth : 0)).toFixed(2),
        }
      }),
    })
  }

  const detail = document.querySelector('.reference-table')
  const area = document.querySelector('.reference-table-area')
  return {
    scale,
    variant: detail
      ? detail.classList.contains('assembly-detail-table')
        ? 'assembly'
        : detail.classList.contains('preassembly-detail-table')
          ? 'preassembly'
          : detail.classList.contains('packaging-detail-table')
            ? 'packaging'
            : 'smt'
      : null,
    pagination: (document.querySelector('.reference-pagination span') || {}).textContent?.trim() ?? null,
    detailRowHeightVar: area ? area.style.getPropertyValue('--reference-table-row-height') : null,
    headerFontVar: root ? getComputedStyle(root).getPropertyValue('--reference-table-header-font-size').trim() : null,
    bodyFontVar: root ? getComputedStyle(root).getPropertyValue('--reference-table-body-font-size').trim() : null,
    tables,
  }
}

/**
 * 把指定字号变量 +delta px（临时，量完立刻还原），返回最坏溢出量。
 * ⚠️ 必须**自包含**：`page.evaluate` 只序列化传入的那个函数，外部 helper 在浏览器里是 undefined。
 */
const BUMP = ({ delta, tokens }) => {
  const root = document.querySelector('.reference-work-order-dashboard')
  if (!root) return null
  const scale = root.offsetWidth > 0 ? root.getBoundingClientRect().width / root.offsetWidth : 1
  const overflowOf = (el) => {
    const cs = getComputedStyle(el)
    const avail = el.clientWidth - (Number.parseFloat(cs.paddingLeft) || 0) - (Number.parseFloat(cs.paddingRight) || 0)
    const range = document.createRange()
    range.selectNodeContents(el)
    return +((range.getBoundingClientRect().width / scale) - avail).toFixed(2)
  }
  const measureWorst = () => {
    const worst = { header: 0, body: 0, headerCell: null, bodyCell: null }
    for (const table of document.querySelectorAll('table.summary-table, table.reference-table')) {
      for (const th of table.querySelectorAll('thead th')) {
        const value = overflowOf(th)
        if (value > worst.header) { worst.header = value; worst.headerCell = `${table.className} | ${(th.textContent || '').trim()}` }
      }
      for (const td of table.querySelectorAll('tbody tr:not(.detail-table-pad-row):not(.summary-empty-row):not(.empty-row) td')) {
        const value = overflowOf(td)
        if (value > worst.body) { worst.body = value; worst.bodyCell = `${table.className} | ${(td.textContent || '').trim()}` }
      }
    }
    return worst
  }
  const before = measureWorst()
  const bumped = {}
  for (const token of tokens) {
    const current = Number.parseFloat(getComputedStyle(root).getPropertyValue(token))
    if (!Number.isFinite(current)) continue
    root.style.setProperty(token, `${current + delta}px`)
    bumped[token] = current + delta
  }
  const after = measureWorst()
  for (const token of tokens) root.style.removeProperty(token)
  return { delta, bumped, before, after }
}

/* --------------------------------------------------------------- 跑起来 */

const report = {
  startedAt: new Date().toISOString(),
  backend: BACKEND,
  expect: EXPECT,
  mode: MODE,
  serverMode: SERVER_MODE,
  scopes: {},
  checks: [],
}
let failures = 0
const check = (scope, name, ok, detail) => {
  report.checks.push({ scope, name, ok: Boolean(ok), detail })
  if (!ok) failures += 1
  console.log(`${ok ? 'PASS' : 'FAIL'} ${scope} :: ${name}${ok ? '' : `  → ${JSON.stringify(detail)}`}`)
}

const appUrl = (board) => {
  const params = new URLSearchParams()
  for (const [key, value] of Object.entries(board.query)) params.set(key, value)
  return `/assembly-work-order?${params.toString()}`
}

const server = SERVER_MODE === 'dist'
  ? spawn('node', ['server.cjs'], {
      cwd: process.cwd(),
      env: { ...process.env, PORT: String(PORT), DIST_DIR: 'dist', BACKEND_URL: BACKEND },
      stdio: 'ignore',
    })
  : spawn('npx', ['vite', '--port', String(PORT), '--strictPort', '--host', '127.0.0.1'], {
      cwd: process.cwd(),
      env: { ...process.env, VITE_DEV_PROXY_TARGET: BACKEND },
      stdio: 'ignore',
    })
const BASE = `http://127.0.0.1:${PORT}`
console.log(`[r83] server: ${SERVER_MODE} @ ${BASE} → ${BACKEND}`)

const { chromium } = require('/Users/developer/dev/_tools/node_modules/playwright')

try {
  const deadline = Date.now() + 90_000
  let ready = false
  while (Date.now() < deadline) {
    if (server.exitCode !== null) throw new Error(`${SERVER_MODE} server 提前退出（code ${server.exitCode}）`)
    try {
      if ((await fetch(`${BASE}${SERVER_MODE === 'dist' ? '/' : '/login'}`)).ok) { ready = true; break }
    } catch { /* 还在启动 */ }
    await new Promise((r) => setTimeout(r, 250))
  }
  if (!ready) throw new Error(`${SERVER_MODE} server 未就绪：${BASE}`)

  const tokenResponse = await fetch(`${BACKEND}/api/v1/auth/token`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ account: 'admin', password: PASS }),
  })
  if (!tokenResponse.ok) throw new Error(`登录取 token 失败：${tokenResponse.status}`)
  const token = await tokenResponse.json()
  const authSnapshot = JSON.stringify({
    token: token.accessToken,
    tokenExpiresAt: new Date(Date.now() + 86_400_000).toISOString(),
    scopeSelected: true,
    activeScope: {},
    userProfile: {
      account: 'admin',
      displayName: token.displayName || 'admin',
      allowedScopes: { factories: [], workshops: [], lines: [], shifts: [] },
    },
  })

  const browser = await chromium.launch({ executablePath: CHROME })
  const globalErrors = []

  for (const scope of SCOPES) {
    const viewport = VIEWPORTS[scope]
    if (!viewport) throw new Error(`未知视口档：${scope}`)
    report.scopes[scope] = {}

    for (const board of BOARDS) {
      if (BOARD_FILTER.length > 0 && !BOARD_FILTER.includes(board.key)) continue
      // 每块板一个全新 context：避免同 route 不同 query 之间的快照/状态串档。
      const context = await browser.newContext({ viewport, deviceScaleFactor: 1 })
      await context.addInitScript(
        ([key, value]) => { try { window.localStorage.setItem(key, value) } catch { /* ignore */ } },
        ['mioc-auth-snapshot', authSnapshot],
      )
      const page = await context.newPage()
      const errors = []
      page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text().slice(0, 200)) })
      page.on('pageerror', (e) => errors.push(String(e.message).slice(0, 200)))

      let probe = null
      for (let attempt = 0; attempt < 4 && !probe; attempt += 1) {
        await page.goto(`${BASE}${appUrl(board)}`, { waitUntil: 'domcontentloaded' })
        await page.waitForSelector('.reference-table', { timeout: 90_000 })
        // 等数据落表（快照可能先到空表，再被刷新补上）。分页文案里的条数是唯一可信信号。
        await page
          .waitForFunction(
            (min) => {
              const text = (document.querySelector('.reference-pagination span') || {}).textContent || ''
              const match = text.match(/共\s*(\d+)\s*条/)
              return Boolean(match) && Number(match[1]) >= min
            },
            board.expectRowsAtLeast,
            { timeout: 60_000 },
          )
          .catch(() => { })
        await page.waitForTimeout(2500)
        const sample = await page.evaluate(PROBE)
        const rows = Number(((sample.pagination || '').match(/共\s*(\d+)\s*条/) || [])[1] ?? 0)
        if (rows >= board.expectRowsAtLeast) probe = sample
        else await page.reload({ waitUntil: 'domcontentloaded' })
      }

      if (!probe) {
        check(scope, `[${board.key}] ${board.label} 取到真实数据（≥ ${board.expectRowsAtLeast} 行）`, false, { pagination: null })
        await context.close()
        continue
      }
      report.scopes[scope][board.key] = { probe, errors }
      await page.screenshot({ path: `${OUT}/${scope}-${board.key}.png` })

      const rows = Number((probe.pagination.match(/共\s*(\d+)\s*条/) || [])[1] ?? 0)
      check(scope, `[${board.key}] ${board.label} 取到真实数据（≥ ${board.expectRowsAtLeast} 行）`, rows >= board.expectRowsAtLeast, {
        pagination: probe.pagination,
      })
      check(scope, `[${board.key}] 样式判定 = ${board.expectVariant}`, probe.variant === board.expectVariant, { variant: probe.variant })

      if (MODE === 'measure') {
        console.log(`\n--- [${scope}][${board.key}] variant=${probe.variant} rows=${rows} tableWidth=${probe.tables.find((t) => t.kind === 'detail').width}`)
        for (const table of probe.tables) {
          const worstHeader = [...table.headers].filter((c) => c.maxFont).sort((a, b) => a.maxFont - b.maxFont)[0]
          const worstBody = [...table.body].filter((c) => c.maxFont).sort((a, b) => a.maxFont - b.maxFont)[0]
          console.log(`   ${table.kind} ${table.className} rows=${table.dataRowCount} colWidths=[${table.colWidths.join(', ')}]`)
          if (worstHeader) console.log(`     表头瓶颈 [${worstHeader.index}] "${worstHeader.text}" font=${worstHeader.font} avail=${worstHeader.avail} text=${worstHeader.textWidth} maxFont=${worstHeader.maxFont}`)
          if (worstBody) console.log(`     数据瓶颈 [${worstBody.index}] "${worstBody.text}" font=${worstBody.font} avail=${worstBody.avail} text=${worstBody.textWidth} maxFont=${worstBody.maxFont}`)
          console.log(`     表头 caps: ${table.headers.map((c) => `${c.index}:${c.maxFont}`).join(' | ')}`)
          console.log(`     数据 caps: ${table.body.map((c) => `${c.index}:${c.maxFont}`).join(' | ')}`)
          console.log(`     逐列净空: ${table.columns.map((c) => `${c.index}:${c.label}=${c.gutter}(宽${c.avail} 文${Math.max(c.headerTextWidth, c.maxBodyTextWidth)})`).join(' | ')}`)
        }
        await context.close()
        continue
      }

      /* ① 不省略 / 不换行（表头 + 首行 + **全表所有数据行**最宽格） */
      const overflowing = []
      for (const table of probe.tables) {
        for (const cell of [...table.headers, ...table.body]) {
          if (cell.whiteSpace !== 'nowrap') overflowing.push({ ...cell, reason: 'white-space!=nowrap', table: table.className })
          if (cell.lines > 1) overflowing.push({ ...cell, reason: 'wrapped', table: table.className })
          if (cell.overflow > EXPECT.maxOverflowPx) overflowing.push({ ...cell, reason: 'clipped', table: table.className })
        }
        if (table.worstBodyCell && table.worstBodyCell.overflow > EXPECT.maxOverflowPx) {
          overflowing.push({ ...table.worstBodyCell, reason: 'clipped(any-row)' })
        }
      }
      check(scope, `[${board.key}] 表头/数据格全部单行完整显示（0 溢出）`, overflowing.length === 0, overflowing.slice(0, 6))

      /* ② 主体大小统一 */
      const headerFonts = []
      const bodyFonts = []
      for (const table of probe.tables) {
        for (const cell of table.headers) headerFonts.push(cell.font)
        for (const cell of table.body) bodyFonts.push(cell.font)
      }
      const unique = (values) => [...new Set(values.map((v) => Number(v).toFixed(2)))]
      check(
        scope,
        `[${board.key}] 表头字号统一 = ${EXPECT.headerFont}px`,
        unique(headerFonts).length === 1 && Number(unique(headerFonts)[0]) === EXPECT.headerFont,
        { headerFonts: unique(headerFonts) },
      )
      check(
        scope,
        `[${board.key}] 数据行字号统一 = ${EXPECT.bodyFont}px`,
        bodyFonts.length > 0 && unique(bodyFonts).length === 1 && Number(unique(bodyFonts)[0]) === EXPECT.bodyFont,
        { bodyFonts: unique(bodyFonts) },
      )

      /* ③ 尽可能大：+2px 必须明显溢出 —— **在全局（4 个样式）上判**：
         字号是统一值，由最紧的那一块板决定，其余板天然有余量；逐板断言必溢出是错的。 */
      const bumpBody = await page.evaluate(BUMP, { delta: EXPECT.maximalBumpPx, tokens: ['--reference-table-body-font-size'] })
      const bumpHeader = await page.evaluate(BUMP, { delta: EXPECT.maximalBumpPx, tokens: ['--reference-table-header-font-size'] })
      report.scopes[scope][board.key].bump = { body: bumpBody, header: bumpHeader }

      check(scope, `[${board.key}] 无 console / page error`, errors.length === 0, errors.slice(0, 3))

      /* ⑤ 「文字前后净空一致」：只有指定列参与，组内净空必须相等且都不顶格。 */
      const gutterGroup = EXPECT.gutterGroups[board.key]
      if (gutterGroup) {
        const detail = probe.tables.find((table) => table.kind === 'detail')
        const picked = gutterGroup.columns.map((label) => {
          const column = detail?.columns.find((item) => item.label === label)
          return column
            ? {
                label,
                avail: column.avail,
                textWidth: +Math.max(column.headerTextWidth, column.maxBodyTextWidth).toFixed(2),
                widest: column.maxBodyText,
                gutter: column.gutter,
              }
            : { label, missing: true }
        })
        const gutters = picked.map((item) => item.gutter)
        const present = picked.every((item) => typeof item.gutter === 'number')
        const spread = present ? +(Math.max(...gutters) - Math.min(...gutters)).toFixed(2) : null
        check(
          scope,
          `[${board.key}] ${gutterGroup.label} 组内「文字前后净空」一致（≤ ${EXPECT.gutterTolerancePx}px）`,
          present && spread <= EXPECT.gutterTolerancePx,
          { spread, columns: picked },
        )
        check(
          scope,
          `[${board.key}] ${gutterGroup.label} 每列净空 ≥ ${EXPECT.minGutterPx}px（不顶格/不裁字）`,
          present && Math.min(...gutters) >= EXPECT.minGutterPx,
          { minGutter: present ? Math.min(...gutters) : null },
        )
      }
      globalErrors.push(...errors)
      await context.close()
    }
  }

  /* ③（全局）尽可能大：统一字号由最紧的那块板决定 —— +Npx 必须让**至少一个样式**溢出，
     否则就是「白白少给字号」。同时报告到底是哪一块板哪一格在卡（可审计）。 */
  for (const scope of SCOPES) {
    for (const metric of [{ label: '表头', field: 'header' }, { label: '数据行', field: 'body' }]) {
      const measured = BOARDS
        .map((board) => ({ board: board.key, bump: report.scopes[scope]?.[board.key]?.bump?.[metric.field] }))
        .filter((item) => item.bump)
        .map((item) => ({
          board: item.board,
          before: item.bump.before[metric.field],
          after: item.bump.after[metric.field],
          cell: item.bump.after[`${metric.field}Cell`],
        }))
      const worst = measured.reduce((acc, cur) => (acc === null || cur.after > acc.after ? cur : acc), null)
      check(
        scope,
        `统一${metric.label}字号已顶格（瓶颈样式 +${EXPECT.maximalBumpPx}px 必溢出）`,
        worst !== null && worst.after > EXPECT.maxOverflowPx,
        { bindingBoard: worst?.board, beforeOverflow: worst?.before, afterOverflow: worst?.after, cell: worst?.cell, perBoard: measured },
      )
    }
  }

  /* 跨视口：字号是设计像素，必须逐档一致 */
  for (const board of BOARDS) {
    const values = SCOPES.map((scope) => {
      const entry = report.scopes[scope]?.[board.key]
      return entry ? Number(entry.probe.bodyFontVar?.replace('px', '')) : null
    })
    const present = values.every((v) => typeof v === 'number' && Number.isFinite(v))
    const spread = present ? Math.max(...values) - Math.min(...values) : null
    check('crossViewport', `[${board.key}] 字号四档一致`, present && spread <= EXPECT.fontTolerancePx, { values })
  }

      /* ④ 不变动布局：表宽 / 列宽 / 行高必须等于改前基线（字号只影响文字，不改栅格） */
  const baseline = report.scopes[SCOPES[0]] ?? {}
  for (const board of BOARDS) {
    const entry = baseline[board.key]
    const expected = EXPECT.layout?.[board.key]
    if (!entry || !expected) continue
    const detail = entry.probe.tables.find((table) => table.kind === 'detail')
    check(
      SCOPES[0],
      `[${board.key}] 明细表宽 = 基线 ${expected.detailWidth}px`,
      detail && Math.abs(detail.width - expected.detailWidth) <= EXPECT.layoutTolerancePx,
      { width: detail?.width },
    )
    const detailRowHeight = Number.parseFloat(entry.probe.detailRowHeightVar || '')
    check(
      SCOPES[0],
      `[${board.key}] 明细行高 = 基线 ${expected.detailRowHeight}px`,
      Math.abs(detailRowHeight - expected.detailRowHeight) <= EXPECT.layoutTolerancePx,
      { detailRowHeight },
    )
    const sameWidths = (actual, wanted) =>
      Array.isArray(wanted) && actual.length === wanted.length
        && actual.every((value, index) => Math.abs(value - wanted[index]) <= 1)
    check(
      SCOPES[0],
      `[${board.key}] 明细列宽 = 基线`,
      detail && sameWidths(detail.colWidths, expected.detailColWidths),
      { colWidths: detail?.colWidths, expected: expected.detailColWidths },
    )
    const summaryTable = entry.probe.tables.find((table) => table.kind === 'summary')
    if (expected.summaryColWidths) {
      check(
        SCOPES[0],
        `[${board.key}] 汇总列宽 = 基线`,
        summaryTable && sameWidths(summaryTable.colWidths, expected.summaryColWidths),
        { colWidths: summaryTable?.colWidths, expected: expected.summaryColWidths },
      )
    }
  }
} catch (error) {
  console.error('验收中断：', error)
  failures += 1
  report.error = String(error && error.message ? error.message : error)
} finally {
  server.kill('SIGTERM')
  await once(server, 'exit').catch(() => { })
}

report.finishedAt = new Date().toISOString()
report.failures = failures
writeFileSync(`${OUT}/report.json`, JSON.stringify(report, null, 1))
if (MODE === 'measure') {
  const layout = {}
  for (const board of BOARDS) {
    const entry = report.scopes[SCOPES[0]]?.[board.key]
    if (!entry) continue
    const detail = entry.probe.tables.find((table) => table.kind === 'detail')
    const summary = entry.probe.tables.find((table) => table.kind === 'summary')
    layout[board.key] = {
      detailWidth: detail?.width ?? null,
      detailRowHeight: Number.parseFloat(entry.probe.detailRowHeightVar || '') || null,
      detailColWidths: detail?.colWidths ?? null,
      ...(summary ? { summaryColWidths: summary.colWidths } : {}),
    }
  }
  console.log('\n// 复制到 EXPECT.layout：')
  console.log(JSON.stringify(layout, null, 2))
}
console.log(`\n=== R83 在制工单查询看板-HMI 表格字号门禁（${SERVER_MODE}）：${failures === 0 ? 'ALL PASS' : `${failures} FAILED`}（${OUT}/report.json）===`)
process.exit(failures === 0 ? 0 : 1)
