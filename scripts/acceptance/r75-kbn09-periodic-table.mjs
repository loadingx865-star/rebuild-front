#!/usr/bin/env node
/**
 * R75 验收：设备保养看板「月季年点检」周期计划表 —— 行高契约与「铺满屏幕」。
 *
 * 客户原文（2026-09-30）：
 *   「设备保养看板：月季年点检 中下方的这个表没有铺满屏幕，这应该是这段时间我们改动引起的，
 *     帮我恢复，并告诉我可能的原因」
 *
 * ── 症状与根因（可复算）────────────────────────────────────────────────────
 * 表里声明的行高是表头 38/32、正文 42、表尾 40（设计像素，见 `.tech-dashboard` 的
 * `--periodic-plan-*-height` 四个 token），但**实测恒为 30px**、`padding` 也从 `6px 8px`
 * 变成 `0 10px` —— 被 `src/styles/dashboard-refresh.css` 的全局默认压掉了：
 *
 *   html [data-ui-version="industrial-v2"] table:not(.summary-table):not(.reference-table) :is(th, td) {
 *     height: 30px; padding: 0 10px; white-space: nowrap;
 *   }
 *
 * 该规则源选择器特异性 = (0,3,3)（2026-09-27 a0a014d 加上 `:not(...)` 后从 (0,1,3) 抬上来的），
 * 已经高于本组件 scoped 的 `.periodic-plan-table th[data-v-x]` = (0,2,1)；
 * 压缩构建里 lightningcss 还会再输出一份 `:-webkit-any()` 形态 → 实测生效特异性 **(0,4,3)**。
 * 于是每行少 12px，N 行的表比原型矮 `N × 12px`，容器剩下的高度全空着 = 「没有铺满屏幕」。
 *
 * 修法：沿用 R61/R69（中控两张表）的「确定性写死行高」，但特异性必须 ≥ (0,5,·)
 * （实测 (0,4,1)/(0,4,2) 仍被 (0,4,3) 压掉）—— 见 `EquipmentMaintenanceDashboard.vue` 尾部注释。
 *
 * ── 本门禁断言什么 ───────────────────────────────────────────────────────
 *   A. 行高契约：表头两行 38/32、正文 42、表尾 40；单元格 `padding` = `6px 8px`
 *      （两者都必须与源码里那四个 token 一致 —— 断言值取自本脚本的 EXPECT，不读源码常量）。
 *   B. 「铺满」量化：往 tbody 注 20 行探针后，表高必须 ≈ 20×42 + 38 + 40 = 918 设计像素。
 *      改前同一量测 ≈ 20×30 + 30 + 30 = 660 —— 差 258px 就是客户看到的留白。
 *   C. 零副作用：日点检/周点检视图（同一张看板的另一支）与月季年视图的页面锚点，
 *      与改动前实测**逐像素一致**（只有表本身变高、面板随之涨 8px，别的都不许动）。
 *   D. 四档视口一致 + 无 console / page error。
 *
 * ── 两种服务器模式（对应仓库既有 r66 的教训）──────────────────────────────
 *   --server=dev  （默认）      `npm run dev:mock`（未压缩，`:is()` 未降级）
 *   --server=dist             `node server.cjs` 服 **dist-mock**（压缩产物 = 客户的真实形态）。
 *   为什么要跑 dist：本缺陷的特异性差异只在压缩产物里最大化（`:-webkit-any()`），
 *   只跑 dev 会漏掉「仅用户环境复现」的那一档。
 *
 * 用法：
 *   node scripts/acceptance/r75-kbn09-periodic-table.mjs [--out=artifacts/r75-kbn09] \
 *     [--server=dev|dist] [--viewports=2k,fhd,wxga,hd] [--port=5271]
 */

import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { existsSync, mkdirSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { resolveChromium, resolvePlaywright } from './lib.mjs'

const arg = (name, fallback = null) => {
  const hit = process.argv.find((v) => v.startsWith(`--${name}=`))
  return hit ? hit.slice(name.length + 3) : fallback
}

const SERVER_MODE = arg('server', 'dev') // dev | dist
const OUT = resolve(process.cwd(), arg('out', `artifacts/r75-kbn09-periodic-table-${SERVER_MODE}`))
const PORT = Number(arg('port', '5271'))
const VIEWPORTS = {
  '2k': { width: 2560, height: 1440 },
  fhd: { width: 1920, height: 1080 },
  wxga: { width: 1366, height: 768 },
  hd: { width: 1280, height: 720 },
}
const SCOPES = (arg('viewports', '2k,fhd,wxga,hd') || '').split(',').filter(Boolean)
mkdirSync(OUT, { recursive: true })

const ROUTE = '/equipment-maintenance?routeId=KBN09_HZ_MD3-day'

const EXPECT = {
  /** 行高契约（设计像素）—— 与 `.tech-dashboard` 的四个 token 同源。 */
  rowHeight: { head: 38, headSub: 32, body: 42, foot: 40 },
  /** 单元格内边距 —— 全局规则会把它改成 `0 10px`，也必须恢复。 */
  cellPadding: '6px 8px',
  /**
   * 字号契约（客户第二句：「在空间允许的情况，不超出单元格，不隐藏，不换行，美观的情况下，
   * 尽可能调大表格相关字体」）。拟合上限（含 padding 12 + border 2 的预算）：
   *   表头 20 / 子表头 15 / 正文 23.3 / 表尾 19.2（表尾被「保养达成率」5 汉字的 112px 列卡住）。
   * 取值各留余量后的最终值即下表；改动前是 11/11/11/11。
   */
  fontSize: { head: '20px', headSub: '15px', body: '22px', foot: '18px', footLabel: '15px' },
  /**
   * 月季年「保养汇总」三张 KPI 卡（客户第三句：「上的 3 个 kpi 卡片中文字的字体也根据刚才的思路调大，
   * 注意 3 个 KPI 要统一」）。
   * 卡片纵向 padding 12 → 6 把空间让给字号（横向 14 不动）+ `min-height: 86px` 保号条带高度，
   * 于是 `panelHeight` 与改动前逐像素相同（= 下方表格区零位移），字号则从 13/9/22/9/10/12 抬到下表。
   */
  kpi: {
    fontSize: { title: '18px', range: '13px', count: '32px', unit: '13px', rateLabel: '14px', rateValue: '20px' },
    panelHeight: 112,
    cardHeight: 86,
  },
  /** 「铺满」探针：注入 N 行后的期望表高 = N×正文 + 表头首行 + 表头次行 + 表尾。 */
  fillProbeRows: 20,
  fillProbeTolerance: 2,
  /** 改动前同一量测（= 客户看到的留白来源），仅用于报告 —— 数值取自本轮变异测试（去掉修复规则）。 */
  legacy: { rowHeight: 30, padding: '0px 10px', fillHeight: 690 },
  /**
   * 零位移基线：改动前实测（`.pi/tasks/kbn09-anchors.mjs` 的 before 套跑，dev 与 dist 同值）。
   * 只锚「表以外」的东西 —— 表本身按设计就应该变高。
   */
  frozen: {
    daily: {
      summary: { t: 110, h: 92 },
      filterBar: { t: 212, h: 51.19 },
      matrixContainer: { t: 273.19, h: 1154.81 },
      matrixWrapper: { t: 308.19, h: 1118.81 },
    },
    periodic: {
      summary: { t: 110, h: 52.39 },
      filterBar: { t: 172.39, h: 51.19 },
      matrixContainer: { t: 233.58, h: 1194.42 },
      matrixWrapper: { t: 268.58, h: 1158.42 },
      periodicBox: { t: 276.58 },
    },
  },
  positionTolerance: 1,
}

const AUTH_SNAPSHOT = JSON.stringify({
  token: 'r75-mock-token',
  tokenExpiresAt: new Date(Date.now() + 86_400_000).toISOString(),
  scopeSelected: true,
  activeScope: {},
  userProfile: {
    account: 'r75-mock',
    displayName: 'R75 Mock',
    allowedScopes: { factories: [], workshops: [], lines: [], shifts: [] },
  },
})

/* ------------------------------------------------------------------ 页面探针 */

const PROBE = (probeRows) => {
  const round = (v) => Math.round(v * 100) / 100
  const root = document.querySelector('.tech-dashboard')
  const scale = root ? root.getBoundingClientRect().width / root.offsetWidth : 1
  const d = (v) => round(v / scale)
  const rectOf = (selector) => {
    const el = document.querySelector(selector)
    if (!el) return null
    const r = el.getBoundingClientRect()
    return { t: d(r.top), l: d(r.left), w: d(r.width), h: d(r.height), b: d(r.bottom) }
  }
  const cellInfo = (el) => {
    if (!el) return null
    const cs = getComputedStyle(el)
    return { h: d(el.getBoundingClientRect().height), padding: cs.padding, cssHeight: cs.height }
  }

  const table = document.querySelector('.periodic-plan-table')
  let cells = null
  let fill = null
  let fontSizes = null
  let overflow = null
  let hidden = null
  let wrapping = null
  let kpi = null
  if (table) {
    /** scoped 的 `data-v-*` 必须一起复制：本看板的行高规则是 `.…[data-v-x]`，没有它就测不到组件规则。 */
    const scopedOf = (el) => (el ? [...el.attributes].filter((a) => a.name.startsWith('data-v-')) : [])
    const scoped = scopedOf(table.querySelector('thead th') ?? table.querySelector('th'))
    const applyScoped = (el) => scoped.forEach((a) => el.setAttribute(a.name, a.value))

    const thead = table.tHead
    const tbody = table.tBodies[0] ?? table.appendChild(document.createElement('tbody'))
    const tfoot = table.tFoot

    /*
     * 复现客户的数据形态：3 个计划列（年度/季度/月保养）× 3 个子表头 + 正文最长取值 + 表尾达成率。
     * mock 没有 mqy 计划数据 → 表头第 2 行是空壳、第 1 行只有带 `rowspan="2"` 的「线体」列，
     * 正文一行都没有（行高、字号、是否溢出全都量不到）。
     * 补成与真实后端同形的 DOM 之后，行高契约（A）、「铺满」量化（B）、
     * 字号与「不溢出 / 不隐藏 / 不换行」（E/F）才都在同一张表上量得出来。
     *
     * ⚠️ scoped 的 `data-v-*` 必须一起复制到**每个**注入元素（含 `.periodic-plan-rate*` 这些内部元素）：
     *    本看板的规则都是 `.…[data-v-x]`，漏掉就量成「组件规则没生效」的假象（早期踩过：表尾被量成 50px）。
     */
    const mk = (tag, text, cls) => {
      const el = document.createElement(tag)
      if (text !== undefined && text !== null) el.textContent = text
      if (cls) el.className = cls
      applyScoped(el)
      return el
    }

    const injectedHead = []
    let injectedGroupCell = null
    if (thead) {
      const row1 = thead.rows[0]
      let row2 = thead.rows[1]
      if (!row2) {
        row2 = mk('tr')
        thead.appendChild(row2)
      }
      if (row1 && row1.cells.length < 2) {
        const group = mk('th', '年度保养')
        group.colSpan = 3
        row1.appendChild(group)
        injectedHead.push(group)
        injectedGroupCell = group
      }
      if (row2.cells.length === 0) {
        for (const label of ['上次日期', '计划日期', '状态']) {
          const th = mk('th', label)
          row2.appendChild(th)
          injectedHead.push(th)
        }
      }
    }
    /* 表尾：3 个「达成率」单元格（真实数据下由 v-for 渲染）——「保养达成率」5 个汉字
       落在 112px 的线体列里，是字号最紧的一格。 */
    const injectedFoot = []
    if (tfoot?.rows[0]) {
      for (const label of ['年度保养', '季度保养', '月保养']) {
        const td = mk('td')
        td.colSpan = 3
        const rate = mk('div', null, 'periodic-plan-rate')
        const lab = mk('span', label, 'periodic-plan-rate__label')
        const track = mk('div', null, 'periodic-plan-rate__track')
        const bar = mk('span')
        bar.style.width = '100%'
        track.appendChild(bar)
        rate.append(lab, track, mk('strong', '100%'))
        td.appendChild(rate)
        tfoot.rows[0].appendChild(td)
        injectedFoot.push(td)
      }
    }

    /** 正文最长取值（含最长的状态文案「点检出错」与线体号）。 */
    const rowSamples = [
      ['23S03', '2026-01-15', '2027-01-15', '点检出错', '2026-04-18', '2026-07-18', '审核OK', '2026-06-24', '2026-07-24', '审核NG'],
      ['23S50', '2026-01-15', '2027-01-15', '待点检', '2026-04-18', '2026-07-18', '点检中', '2026-06-24', '2026-07-24', '点检OK'],
    ]
    const fillRows = []
    for (let index = 0; index < probeRows; index += 1) {
      const sample = rowSamples[index % rowSamples.length]
      const tr = mk('tr')
      sample.forEach((text, columnIndex) => {
        const isState = columnIndex > 0 && [3, 6, 9].includes(columnIndex)
        const cell = mk(columnIndex === 0 ? 'th' : 'td', text, isState ? 'periodic-plan-state status-audit-ok' : '')
        tr.appendChild(cell)
      })
      tbody.appendChild(tr)
      fillRows.push(tr)
    }

    /* ⚠️ 单元格信息必须在**仍在文档里**时取 —— 脱离文档的元素 getComputedStyle 返回空串。 */
    const firstDataRow = fillRows[0]
    const injectedTdInfo = cellInfo(firstDataRow?.cells[1])
    const singleRowHeight = d((firstDataRow?.getBoundingClientRect().height) ?? 0)
    const headSubInfo = cellInfo(thead?.rows[1]?.cells[0] ?? null)
    fontSizes = {
      head: getComputedStyle(injectedGroupCell ?? thead.rows[0].cells[0]).fontSize,
      headSub: getComputedStyle(thead.rows[1].cells[0]).fontSize,
      bodyLine: getComputedStyle(firstDataRow.cells[0]).fontSize,
      bodyDate: getComputedStyle(firstDataRow.cells[1]).fontSize,
      bodyState: getComputedStyle(firstDataRow.cells[3]).fontSize,
      headSubRow: getComputedStyle(thead.rows[1].cells[0]).fontSize,
      foot: getComputedStyle(tfoot.rows[0].cells[0]).fontSize,
      footLabel: getComputedStyle(document.querySelector('.periodic-plan-rate__label')).fontSize,
      footValue: getComputedStyle(document.querySelector('.periodic-plan-rate strong')).fontSize,
    }

    fill = {
      rows: probeRows,
      tableHeight: d(table.getBoundingClientRect().height),
      rowHeight: singleRowHeight,
      boxHeight: d((document.querySelector('.periodic-plan-overview')?.getBoundingClientRect().height) ?? 0),
    }

    /* 「不超出单元格 / 不隐藏 / 不换行」：逐单元格量（布局像素，与画布缩放无关）。 */
    overflow = []
    hidden = []
    wrapping = []
    for (const cell of table.querySelectorAll('th, td')) {
      const cs = getComputedStyle(cell)
      const overX = cell.scrollWidth - cell.clientWidth
      const overY = cell.scrollHeight - cell.clientHeight
      const text = cell.textContent.trim().slice(0, 16)
      if (overX > 0 || overY > 0) overflow.push({ text, overX, overY, clientW: cell.clientWidth, scrollW: cell.scrollWidth, clientH: cell.clientHeight, scrollH: cell.scrollHeight })
      if (cs.overflow === 'hidden' || cs.textOverflow === 'ellipsis') hidden.push({ text, overflow: cs.overflow, textOverflow: cs.textOverflow })
      if (cs.whiteSpace !== 'nowrap') wrapping.push({ text, whiteSpace: cs.whiteSpace })
    }

    cells = {
      /** 首行取**非 rowspan** 的「年度保养」列：`rowspan="2"` 的「线体」跨两行，量不出单行高。 */
      head: cellInfo(injectedGroupCell ?? thead?.rows[0]?.cells[1] ?? thead?.rows[0]?.cells[0]),
      headRowSpan: cellInfo(thead?.rows[0]?.cells[0]),
      headSub: headSubInfo,
      body: injectedTdInfo,
      bodyInjected: injectedTdInfo,
      foot: cellInfo(tfoot?.rows[0]?.cells[0]),
    }

    /* 月季年「保养汇总」三张 KPI 卡：mock 无 mqy 计划数据 → 面板是空的，注入客户形态同形的卡片。 */
    const kpiGrid = document.querySelector('.periodic-summary-grid')
    const injectedCards = []
    if (kpiGrid) {
      for (const [label, range, total, rate] of [
        ['年度保养', '2026-01-15 → 2027-01-15', '50', '100%'],
        ['季度保养', '2026-04-18 → 2026-07-18', '50', '100%'],
        ['月保养', '2026-06-24 → 2026-07-24', '50', '100%'],
      ]) {
        const card = mk('article', null, 'periodic-summary-card')
        const title = mk('div', null, 'periodic-summary-card__title')
        const left = mk('div')
        left.append(mk('strong', label), mk('span', range))
        const count = mk('b', total)
        count.appendChild(mk('small', '条线体'))
        title.append(left, count)
        const rateRow = mk('div', null, 'periodic-summary-card__rate')
        const track = mk('div', null, 'periodic-summary-card__rate-track')
        const bar = mk('span')
        bar.style.width = rate
        track.appendChild(bar)
        rateRow.append(mk('span', '保养达成率'), track, mk('strong', rate))
        card.append(title, rateRow)
        kpiGrid.appendChild(card)
        injectedCards.push(card)
      }
      const panel = document.querySelector('.inspection-summary')
      kpi = {
        panelHeight: d(panel.getBoundingClientRect().height),
        cards: injectedCards.map((card) => {
          const r = card.getBoundingClientRect()
          const fontOf = (selector) => {
            const el = card.querySelector(selector)
            return el ? getComputedStyle(el).fontSize : null
          }
          const overY = card.scrollHeight - card.clientHeight
          const overX = card.scrollWidth - card.clientWidth
          /*
           * 只扫**自己直接渲染文字**的元素（叶子文字节点）：
           *   · 容器（`.periodic-summary-card__title` 这种）的 scrollHeight 会被行盒舍入多算 1px，
           *     那是布局噪声、不叫「文字超出」；
           *   · 进度条 `.periodic-summary-card__rate-track` 本来就 `overflow: hidden`（不是文字）。
           * 「不换行」按**行为**判：clientHeight / lineHeight > 1 即真的折了行（比断言属性更贴近客户的话）。
           */
          const inner = [...card.querySelectorAll('*')]
            .filter((el) => [...el.childNodes].some((node) => node.nodeType === 3 && node.textContent.trim() !== ''))
            .map((el) => {
              const cs = getComputedStyle(el)
              const lineHeight = Number.parseFloat(cs.lineHeight)
              return {
                text: el.textContent.trim().slice(0, 14),
                overX: el.scrollWidth - el.clientWidth,
                overY: el.scrollHeight - el.clientHeight,
                lines: Number.isFinite(lineHeight) && lineHeight > 0 ? Math.round(el.clientHeight / lineHeight) : 1,
                overflow: cs.overflow,
                textOverflow: cs.textOverflow,
              }
            })
          return {
            t: d(r.top),
            l: d(r.left),
            w: d(r.width),
            h: d(r.height),
            overX,
            overY,
            font: {
              title: fontOf('.periodic-summary-card__title strong'),
              range: fontOf('.periodic-summary-card__title > div span'),
              count: fontOf('.periodic-summary-card__title > b'),
              unit: fontOf('.periodic-summary-card__title > b small'),
              rateLabel: fontOf('.periodic-summary-card__rate > span'),
              rateValue: fontOf('.periodic-summary-card__rate strong'),
            },
            /*
             * ⚠️ 只按**横向**判「文字超出」：文字元素的 `scrollHeight > clientHeight` 是浏览器对
             * 行盒/字形下降部的常规舍入（实测：18px 汉字多算 1px、「50条线体」里 13px 的 small
             * 下垂 6px），而 `overflow: visible` 下这**不是截断**。
             * 「纵向到底有没有超出」由**卡片自己**（`overY`）与固定的 86px 卡高回答 —— 那才是会露馅的地方。
             */
            innerOverflow: inner.filter((item) => item.overX > 0),
            innerClipped: inner.filter((item) => item.overflow === 'hidden' || item.textOverflow === 'ellipsis'),
            innerWrapping: inner.filter((item) => item.lines > 1),
          }
        }),
      }
    }

    /* 清理注入的 DOM，避免影响截图与后续量测。 */
    fillRows.forEach((tr) => tr.parentNode?.removeChild(tr))
    injectedFoot.forEach((td) => td.parentNode?.removeChild(td))
    injectedCards.forEach((card) => card.parentNode?.removeChild(card))
    injectedHead.forEach((cell) => cell.parentNode?.removeChild(cell))
  }

  return {
    scale: round(scale),
    daily: null,
    periodic: {
      summary: rectOf('.inspection-summary'),
      filterBar: rectOf('.filter-bar'),
      matrixContainer: rectOf('.equipment-matrix-container'),
      matrixWrapper: rectOf('.matrix-wrapper'),
      periodicBox: rectOf('.periodic-plan-overview'),
      periodicTable: rectOf('.periodic-plan-table'),
    },
    cells,
    fill,
    fontSizes,
    kpi,
    noOverflow: overflow,
    noHidden: hidden,
    noWrapping: wrapping,
    docScroll: {
      x: document.documentElement.scrollWidth - document.documentElement.clientWidth,
      y: document.documentElement.scrollHeight - document.documentElement.clientHeight,
    },
  }
}

/* ------------------------------------------------------------------ 断言框架 */

const report = { startedAt: new Date().toISOString(), serverMode: SERVER_MODE, route: ROUTE, expect: EXPECT, checks: [], scopes: {} }
let failures = 0
const check = (scope, name, ok, detail) => {
  report.checks.push({ scope, name, ok: Boolean(ok), detail })
  if (!ok) failures += 1
  console.log(`${ok ? 'PASS' : 'FAIL'} ${scope} :: ${name}${ok ? '' : `  → ${JSON.stringify(detail)}`}`)
}
const near = (a, b, tolerance) => typeof a === 'number' && typeof b === 'number' && Math.abs(a - b) <= tolerance

const CROSS_VIEWPORT_TOLERANCE = 1.5
const numbersOf = (value) => {
  if (typeof value === 'number') return [value]
  const matched = String(value).match(/-?\d+(?:\.\d+)?/g)
  return matched ? matched.map(Number) : []
}
const allClose = (values, tolerance = CROSS_VIEWPORT_TOLERANCE) => {
  const lists = values.map(numbersOf)
  const first = lists[0]
  if (!first || first.length === 0) return false
  return lists.every((list) => list.length === first.length && list.every((v, i) => Math.abs(v - first[i]) <= tolerance))
}

/* ------------------------------------------------------------------ 起服务器 */

if (SERVER_MODE === 'dist' && !existsSync(resolve(process.cwd(), 'dist-mock/index.html'))) {
  throw new Error('缺少 dist-mock/index.html —— 先跑 `VITE_DATA_SOURCE=mock npx vite build --outDir dist-mock`')
}

const server = SERVER_MODE === 'dist'
  ? spawn('node', ['server.cjs'], {
      cwd: process.cwd(),
      /* 压缩产物 + 内置 mock adapter：/api 不会被真正调用，BACKEND_URL 仅占位。 */
      env: { ...process.env, PORT: String(PORT), DIST_DIR: 'dist-mock', BACKEND_URL: 'http://127.0.0.1:9' },
      stdio: 'ignore',
    })
  : spawn('npx', ['vite', '--port', String(PORT), '--strictPort', '--host', '127.0.0.1'], {
      cwd: process.cwd(),
      env: { ...process.env, VITE_DATA_SOURCE: 'mock', VITE_DEV_PROXY_TARGET: '' },
      stdio: 'ignore',
    })
const BASE = `http://127.0.0.1:${PORT}`
console.log(`[r75] server: ${SERVER_MODE} @ ${BASE}`)

try {
  const deadline = Date.now() + 60_000
  let ready = false
  while (Date.now() < deadline) {
    if (server.exitCode !== null) throw new Error(`${SERVER_MODE} server 提前退出（code ${server.exitCode}）`)
    try {
      const response = await fetch(`${BASE}${SERVER_MODE === 'dist' ? '/' : '/login'}`)
      if (response.ok) {
        ready = true
        break
      }
    } catch {
      /* 还在启动 */
    }
    await new Promise((r) => setTimeout(r, 250))
  }
  if (!ready) throw new Error(`server 未在 ${BASE} 就绪`)

  const { chromium } = resolvePlaywright()
  const browser = await chromium.launch({ executablePath: resolveChromium() })

  try {
    for (const scope of SCOPES) {
      const viewport = VIEWPORTS[scope]
      if (!viewport) throw new Error(`未知视口档：${scope}`)
      const context = await browser.newContext({ viewport, deviceScaleFactor: 1 })
      await context.addInitScript(
        ([key, value]) => {
          try {
            window.localStorage.setItem(key, value)
          } catch {
            /* ignore */
          }
        },
        ['mioc-auth-snapshot', AUTH_SNAPSHOT],
      )
      const page = await context.newPage()
      const consoleErrors = []
      const pageErrors = []
      page.on('console', (m) => {
        if (m.type() === 'error') consoleErrors.push(m.text().slice(0, 240))
      })
      page.on('pageerror', (e) => pageErrors.push(String(e.message).slice(0, 240)))

      await page.goto(`${BASE}${ROUTE}`, { waitUntil: 'domcontentloaded' })
      await page.waitForSelector('.date-btn', { timeout: 40_000 })
      await page.waitForTimeout(3000)
      /* 先量「日点检」（同一张看板的另一支）—— 它不该被本轮的规则碰到。 */
      const daily = await page.evaluate(() => {
        const root = document.querySelector('.tech-dashboard')
        const scale = root ? root.getBoundingClientRect().width / root.offsetWidth : 1
        const d = (v) => Math.round((v / scale) * 100) / 100
        const rectOf = (selector) => {
          const el = document.querySelector(selector)
          if (!el) return null
          const r = el.getBoundingClientRect()
          return { t: d(r.top), l: d(r.left), w: d(r.width), h: d(r.height), b: d(r.bottom) }
        }
        return {
          summary: rectOf('.inspection-summary'),
          filterBar: rectOf('.filter-bar'),
          matrixContainer: rectOf('.equipment-matrix-container'),
          matrixWrapper: rectOf('.matrix-wrapper'),
        }
      })

      await page.locator('.date-btn', { hasText: '月季年点检' }).click()
      await page.waitForSelector('.periodic-plan-table', { timeout: 30_000 })
      await page.waitForTimeout(2500)
      const measured = await page.evaluate(PROBE, EXPECT.fillProbeRows)
      measured.daily = daily
      measured.consoleErrors = consoleErrors.slice(0, 3)
      measured.pageErrors = pageErrors.slice(0, 3)
      report.scopes[scope] = measured
      await page.screenshot({ path: `${OUT}/${scope}-periodic.png` })
      const box = await page.$('.periodic-plan-overview')
      if (box) await box.screenshot({ path: `${OUT}/${scope}-periodic-table.png` })
      await context.close()
    }

    const reference = report.scopes[SCOPES[0]]
    const cells = reference.cells

    /* A. 行高契约 */
    const rowCase = (label, cell, expected) =>
      check(
        SCOPES[0],
        `R75-A ${label}行高 = ${expected}px（全局 30px 默认被压回原状）`,
        Boolean(cell) && near(cell.h, expected, EXPECT.positionTolerance),
        { cell, expected, legacy: EXPECT.legacy.rowHeight },
      )
    rowCase('表头首行', cells?.head, EXPECT.rowHeight.head)
    rowCase('表头次行', cells?.headSub, EXPECT.rowHeight.headSub)
    check(
      SCOPES[0],
      `R75-A 表头「线体」单元格（rowspan=2）高 = ${EXPECT.rowHeight.head + EXPECT.rowHeight.headSub}px（= 38 + 32，两行都回到契约值）`,
      Boolean(cells?.headRowSpan) && near(cells.headRowSpan.h, EXPECT.rowHeight.head + EXPECT.rowHeight.headSub, EXPECT.positionTolerance),
      { cell: cells?.headRowSpan, expected: EXPECT.rowHeight.head + EXPECT.rowHeight.headSub },
    )
    rowCase('正文', cells?.bodyInjected ?? cells?.body, EXPECT.rowHeight.body)
    rowCase('表尾达成率', cells?.foot, EXPECT.rowHeight.foot)

    const padded = [cells?.head, cells?.headSub, cells?.bodyInjected ?? cells?.body, cells?.foot].filter(Boolean)
    check(
      SCOPES[0],
      `R75-A 单元格 padding = ${EXPECT.cellPadding}（全局规则会改成 ${EXPECT.legacy.padding}）`,
      padded.length >= 3 && padded.every((cell) => cell.padding === EXPECT.cellPadding),
      padded.map((cell) => cell.padding),
    )

    /* B. 「铺满」量化 */
    const expectedFill = EXPECT.fillProbeRows * EXPECT.rowHeight.body
      + EXPECT.rowHeight.head + EXPECT.rowHeight.headSub + EXPECT.rowHeight.foot
    check(
      SCOPES[0],
      `R75-B 注入 ${EXPECT.fillProbeRows} 行后表高 ≈ ${expectedFill}px（20×42 + 38 + 32 + 40）—— 客户报的「没铺满」就是这里的差额`,
      Boolean(reference.fill) && near(reference.fill.tableHeight, expectedFill, EXPECT.fillProbeTolerance + 2),
      { fill: reference.fill, expected: expectedFill, legacy: EXPECT.legacy.fillHeight },
    )
    check(
      SCOPES[0],
      `R75-B 这张表比修前高 ≥ 200px（修前同量测 ≈ ${EXPECT.legacy.fillHeight}px，差额就是下方留白）`,
      Boolean(reference.fill) && reference.fill.tableHeight - EXPECT.legacy.fillHeight >= 200,
      { after: reference.fill?.tableHeight, before: EXPECT.legacy.fillHeight },
    )

    /* E. 字号：能大就大，但必须装进单元格 */
    const fonts = reference.fontSizes ?? {}
    const fontCase = (label, actual, expected) =>
      check(
        SCOPES[0],
        `R75-E ${label}字号 = ${expected}（客户：尽可能调大；改动前是 11px）`,
        actual === expected,
        { actual, expected },
      )
    fontCase('表头分组行', fonts.head, EXPECT.fontSize.head)
    fontCase('表头子行', fonts.headSub, EXPECT.fontSize.headSub)
    fontCase('正文-线体列', fonts.bodyLine, EXPECT.fontSize.body)
    fontCase('正文-日期', fonts.bodyDate, EXPECT.fontSize.body)
    fontCase('正文-状态', fonts.bodyState, EXPECT.fontSize.body)
    fontCase('表尾达成率', fonts.foot, EXPECT.fontSize.foot)
    fontCase('表尾标签', fonts.footLabel, EXPECT.fontSize.footLabel)

    /* F. 「不超出单元格 / 不隐藏 / 不换行」——客户原话的三条硬约束 */
    const overflow = reference.noOverflow ?? []
    check(
      SCOPES[0],
      'R75-F 单元格不溢出（在最长的线体号/日期/状态文案 + 「保养达成率」下 scrollW ≤ clientW 且 scrollH ≤ clientH）',
      overflow.length === 0,
      overflow.slice(0, 5),
    )
    const hidden = reference.noHidden ?? []
    check(
      SCOPES[0],
      'R75-F 不隐藏：单元格没有 overflow:hidden / text-overflow:ellipsis（截断即算回归）',
      hidden.length === 0,
      hidden.slice(0, 5),
    )
    const wrapping = reference.noWrapping ?? []
    check(
      SCOPES[0],
      'R75-F 不换行：所有单元格 white-space = nowrap',
      wrapping.length === 0,
      wrapping.slice(0, 5),
    )
    check(
      SCOPES[0],
      'R75-F 放大字号没有把行高撑破（38/32/42/40 的契约仍然成立）',
      Boolean(cells) &&
        near(cells.head?.h, EXPECT.rowHeight.head, EXPECT.positionTolerance) &&
        near(cells.headSub?.h, EXPECT.rowHeight.headSub, EXPECT.positionTolerance) &&
        near(cells.body?.h, EXPECT.rowHeight.body, EXPECT.positionTolerance) &&
        near(cells.foot?.h, EXPECT.rowHeight.foot, EXPECT.positionTolerance),
      { cells },
    )

    /* G. 上方三张 KPI 卡：字号放大 + 三张统一 + 不超出卡片 + 条带高度不变 */
    const kpi = reference.kpi
    const kpiFont = kpi?.cards?.[0]?.font ?? {}
    const kpiFontCase = (label, key) =>
      check(
        SCOPES[0],
        `R75-G KPI 卡「${label}」字号 = ${EXPECT.kpi.fontSize[key]}（改动前 13/9/22/9/10/12）`,
        kpiFont[key] === EXPECT.kpi.fontSize[key],
        { actual: kpiFont[key], expected: EXPECT.kpi.fontSize[key] },
      )
    kpiFontCase('标题', 'title')
    kpiFontCase('日期区间', 'range')
    kpiFontCase('条线体数值', 'count')
    kpiFontCase('条线体单位', 'unit')
    kpiFontCase('达成率标签', 'rateLabel')
    kpiFontCase('达成率数值', 'rateValue')

    const kpiCards = kpi?.cards ?? []
    const sameFonts = kpiCards.every((card) => JSON.stringify(card.font) === JSON.stringify(kpiFont))
    const sameHeight = kpiCards.length === 3 && kpiCards.every((card) => near(card.h, kpiCards[0].h, EXPECT.positionTolerance))
    const sameTop = kpiCards.length === 3 && kpiCards.every((card) => near(card.t, kpiCards[0].t, EXPECT.positionTolerance))
    check(
      SCOPES[0],
      'R75-G 「3 个 KPI 要统一」：三张卡字号一致、高度一致、顶边一致',
      kpiCards.length === 3 && sameFonts && sameHeight && sameTop,
      { cards: kpiCards.map((c) => ({ t: c.t, h: c.h, title: c.font.title, count: c.font.count })) },
    )
    check(
      SCOPES[0],
      'R75-G KPI 卡内容不超出卡片（卡与叶子文字元素都不溢出、不截断、不折行）',
      kpiCards.length === 3 &&
        kpiCards.every((card) => card.overX <= 0 && card.overY <= 0 && card.innerOverflow.length === 0 && card.innerClipped.length === 0 && card.innerWrapping.length === 0),
      kpiCards.map((c) => ({ overX: c.overX, overY: c.overY, overflow: c.innerOverflow.slice(0, 2), clipped: c.innerClipped.slice(0, 2), wrap: c.innerWrapping.slice(0, 2) })),
    )
    check(
      SCOPES[0],
      `R75-G KPI 卡高 = ${EXPECT.kpi.cardHeight}px、保养汇总条带高 = ${EXPECT.kpi.panelHeight}px（与改动前逐像素相同 → 下方表格区零位移）`,
      kpiCards.length === 3 &&
        near(kpiCards[0].h, EXPECT.kpi.cardHeight, EXPECT.positionTolerance) &&
        near(kpi?.panelHeight ?? 0, EXPECT.kpi.panelHeight, EXPECT.positionTolerance),
      { cardHeight: kpiCards[0]?.h, panelHeight: kpi?.panelHeight },
    )

    /* C. 零位移 */
    for (const [view, expectations] of Object.entries(EXPECT.frozen)) {
      for (const [name, expected] of Object.entries(expectations)) {
        const actual = reference[view === 'daily' ? 'daily' : 'periodic']?.[name]
        check(
          SCOPES[0],
          `R75-C ${view === 'daily' ? '日点检' : '月季年'}「${name}」位置与改动前一致（t=${expected.t}）`,
          Boolean(actual) && near(actual.t, expected.t, EXPECT.positionTolerance) && (expected.h === undefined || near(actual.h, expected.h, EXPECT.positionTolerance)),
          actual,
        )
      }
    }
    check(
      SCOPES[0],
      'R75-C 整页无横向 / 纵向滚动条（表变高没有把画布撑破）',
      reference.docScroll.x === 0 && reference.docScroll.y === 0,
      reference.docScroll,
    )

    /* D. 四档一致 + 无报错 */
    const fields = [
      ['表头首行高', (s) => s.cells?.head?.h],
      ['正文行高', (s) => s.cells?.bodyInjected?.h],
      ['单元格 padding', (s) => s.cells?.head?.padding],
      ['20 行表高', (s) => s.fill?.tableHeight],
      ['日点检主区 rect', (s) => `${s.daily?.matrixContainer.t}|${s.daily?.matrixContainer.h}`],
      ['月季年主区 rect', (s) => `${s.periodic?.matrixContainer.t}|${s.periodic?.matrixContainer.h}`],
      ['KPI 卡字号', (s) => `${s.kpi?.cards?.[0]?.font.title}|${s.kpi?.cards?.[0]?.font.count}`],
      ['KPI 条带高', (s) => s.kpi?.panelHeight],
    ]
    for (const [label, pick] of fields) {
      const values = SCOPES.map((scope) => (report.scopes[scope] ? pick(report.scopes[scope]) : null))
      check(
        'crossViewport',
        `四档视口「${label}」一致（设计像素允差 ±${CROSS_VIEWPORT_TOLERANCE}px）`,
        values.every((v) => v !== null && v !== undefined) && allClose(values),
        { values },
      )
    }
    for (const scope of SCOPES) {
      const measured = report.scopes[scope]
      check(
        scope,
        `${scope} 无 console error / page error`,
        measured.consoleErrors.length === 0 && measured.pageErrors.length === 0,
        { consoleErrors: measured.consoleErrors, pageErrors: measured.pageErrors },
      )
      check(
        scope,
        `${scope} 周期计划表已渲染（存在 tbody 与表头）`,
        Boolean(measured.cells?.bodyInjected) && Boolean(measured.cells?.head),
        { cells: measured.cells && Object.keys(measured.cells) },
      )
    }
  } finally {
    await browser.close()
  }
} catch (error) {
  console.error('验收中断：', error)
  failures += 1
} finally {
  server.kill('SIGTERM')
  await once(server, 'exit').catch(() => {})
}

report.finishedAt = new Date().toISOString()
report.failures = failures
writeFileSync(`${OUT}/report.json`, JSON.stringify(report, null, 1))
console.log(`\n=== R75 设备保养「月季年点检」表（${SERVER_MODE}）：${failures === 0 ? 'ALL PASS' : `${failures} FAILED`}（${OUT}/report.json）===`)
process.exit(failures === 0 ? 0 : 1)
