#!/usr/bin/env node
/**
 * KBN-04「SMT扣料看板」表格几何验收（列宽 / 对齐 / 不裁切 / 不溢出）。
 *
 * 背景：用户提单「站位列所占空间调整减小，分配给料卷编号和下一料卷编号列；站位数据居中，
 * 料卷编号与下一料卷编号左对齐，表头标题居中」。本脚本把这几条变成可重复量化的断言。
 *
 * 用法：
 *   npm run dev:mock -- --port 5199            # 或对 dist 起服务
 *   node scripts/acceptance/kbn04-table-columns.mjs http://127.0.0.1:5199 --mock
 *   node scripts/acceptance/kbn04-table-columns.mjs http://127.0.0.1:4180 --route='KBN04_HZ_SMT_23S03_A'
 *
 * 断言（任一失败 → 退出码 1）：
 *   A. 六列都存在，表格未横向溢出容器（table.scrollWidth <= 表格自身设计宽 + 1）
 *   B. 站位列宽 < 料卷编号列宽 且 站位列窄于「原型比例」上限
 *   C. 站位列数据水平居中；料卷编号 / 下一料卷编号数据左对齐
 *   D. 六个表头标题水平居中
 *   E. 任一单元格文字（含注入的极值串）都不越出自身列（不裁切、不压邻列）
 *   F. 表头字号 / 正文字号未被列宽挤小（记录实测值，与基线比对）
 */
import { existsSync, mkdirSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { arg, baseUrl, launch, login, VIEWPORTS } from './lib.mjs'

const BASE = process.argv[2] ?? baseUrl()
const MOCK = arg('mock', '') === 'true' || process.argv.includes('--mock')
const ROUTE = arg('route', 'KBN04_HZ_SMT_23S03_A')
const VIEWPORT_NAME = arg('viewport', '2k')
const OUT = resolve(arg('out', 'artifacts/kbn04-table-columns'))
const account = process.env.ACC_USER ?? 'admin'
const password = process.env.ACC_PASS
if (!MOCK && !password) throw new Error('ACC_PASS 未设置（口令只从环境变量读取）')
if (!VIEWPORTS[VIEWPORT_NAME]) throw new Error(`未知视口 ${VIEWPORT_NAME}（可选 ${Object.keys(VIEWPORTS).join('/')}）`)

/** 站位列必须容得下的最坏串（真实数据为「NN-N」5 字符，留 1 字符余量）。 */
const STATION_STRESS = arg('station', '125-10A')
/** 料卷编号列必须容得下的最坏串（真实数据 18–19 位）。 */
const REEL_STRESS = arg('reel', '101178258580F01000688')
/**
 * `--stress-data`：把表格 DOM 的文字换成真实后端才有的极值（19 位料卷串、6–7 字符站位），
 * 再跑同一套断言 + 出图。Mock 的 `REEL-177000` / `03-01` 太短，只靠探针串量宽度
 * 盖不住「真实数据下排版是否仍成立」。不改 Mock 数据，避免波及其他契约测试。
 */
const STRESS_DATA = arg('stress-data', '') === 'true' || process.argv.includes('--stress-data')

const failures = []
function check(label, fn) {
  try {
    fn()
    console.log(`[PASS] ${label}`)
  } catch (error) {
    failures.push(`${label}: ${error.message}`)
    console.log(`[FAIL] ${label}: ${error.message}`)
  }
}

const { browser, page, state } = await launch({ viewport: VIEWPORTS[VIEWPORT_NAME] })

try {
  if (MOCK) {
    await page.goto(`${BASE}/login`, { waitUntil: 'domcontentloaded' })
    await page.evaluate(() => window.localStorage.setItem('mioc-auth-snapshot', JSON.stringify({
      token: 'mock-token', scopeSelected: true, activeScope: {}, userProfile: { displayName: 'Mock', permissions: [] },
    })))
  } else {
    await login(page, BASE, account, password)
  }

  await page.goto(`${BASE}/smt-material-deduction?routeId=${encodeURIComponent(ROUTE)}`, {
    waitUntil: 'domcontentloaded',
    timeout: 60000,
  })
  await page.waitForFunction(
    () => !!document.querySelector('.material-deduction-table tbody tr:not(.empty-row)')
      || !!document.querySelector('.dashboard-error'),
    null,
    { timeout: 60000 },
  ).catch(() => {})
  await page.waitForTimeout(3000)

  if (STRESS_DATA) {
    const injected = await page.evaluate(({ stationText, reelText }) => {
      const rows = [...document.querySelectorAll('.material-deduction-table tbody tr:not(.empty-row)')]
      rows.forEach((row, index) => {
        const station = row.children[0]
        const reel = row.querySelector('td.reel-no')
        const nextReel = row.querySelector('td.next-reel-no')
        if (station) station.textContent = index % 3 === 0 ? stationText : '125-10'
        if (reel) reel.textContent = reelText
        if (nextReel) nextReel.textContent = reelText
      })
      return rows.length
    }, { stationText: STATION_STRESS, reelText: REEL_STRESS })
    console.log(`[stress-data] 已把 ${injected} 行换成极值串（站位 ${STATION_STRESS} / 料卷 ${REEL_STRESS}）`)
    await page.waitForTimeout(600)
  }

  const metrics = await page.evaluate(({ stationStress, reelStress }) => {
    const table = document.querySelector('.material-deduction-table')
    const wrapper = table?.closest('.table-wrapper') ?? table?.parentElement
    const ths = table ? [...table.querySelectorAll('thead th')] : []
    const firstRow = table?.querySelector('tbody tr:not(.empty-row)')
    const tds = firstRow ? [...firstRow.children] : []
    const cols = table ? [...table.querySelectorAll('colgroup col')] : []

    /**
     * 两套长度单位（agent.md 的硬教训）：
     *  - `offsetWidth / clientWidth / scrollWidth / offsetTop` 已经是**布局 px**，不受祖先 transform 影响；
     *  - `getBoundingClientRect()` 是**屏幕 px**，必须 ÷ 缩放比才回到布局 px。
     * 混用会在非设计分辨率上把宽度算成 2 倍/1.33 倍，这里统一在 rect 侧换算。
     */
    const scale = table && table.offsetWidth > 0 ? table.getBoundingClientRect().width / table.offsetWidth : 1
    const L = (value) => +(value / scale).toFixed(2)
    const rect = (el) => {
      if (!el) return null
      const r = el.getBoundingClientRect()
      return { x: L(r.x), y: L(r.y), w: L(r.width), h: L(r.height) }
    }

    /** 文本「墨迹」盒（layout px）——比 scrollWidth 更能反映是否压到邻列。 */
    function ink(el) {
      if (!el) return null
      const range = document.createRange()
      range.selectNodeContents(el)
      const box = range.getBoundingClientRect()
      return { left: L(box.left), right: L(box.right), w: L(box.width) }
    }

    /** 用与目标单元格完全相同的计算样式量一段文本的宽度（body 不在缩放画布内 → 探针 rect 即布局 px）。 */
    function measure(text, el) {
      if (!el) return null
      const probe = document.createElement('span')
      const style = getComputedStyle(el)
      const props = [
        'fontFamily', 'fontSize', 'fontWeight', 'fontStyle', 'letterSpacing',
        'fontVariantNumeric', 'textTransform', 'fontStretch', 'fontFeatureSettings',
      ]
      probe.style.cssText = 'position:absolute;left:-9999px;top:0;white-space:nowrap;visibility:hidden'
      for (const prop of props) probe.style[prop] = style[prop]
      probe.textContent = text
      document.body.appendChild(probe)
      const width = probe.getBoundingClientRect().width
      probe.remove()
      return +width.toFixed(2)
    }

    /** 单元格内容盒（layout px）：clientWidth 已排除边框，再扣掉左右内边距。 */
    function contentBox(el) {
      if (!el) return null
      const style = getComputedStyle(el)
      const padLeft = parseFloat(style.paddingLeft) || 0
      const padRight = parseFloat(style.paddingRight) || 0
      return { padLeft, padRight, inner: el.clientWidth - padLeft - padRight }
    }

    const headerLabels = ['站位', '料卷编号', '料卷剩余数量', '下一料卷数量', '剩余时间', '下一料卷编号']

    const columns = ths.map((th, index) => {
      const td = tds[index] ?? null
      const thBox = rect(th)
      const tdBox = rect(td)
      const thStyle = getComputedStyle(th)
      const tdStyle = td ? getComputedStyle(td) : null
      const thInk = ink(th)
      const tdInk = ink(td)
      const thContent = contentBox(th)
      const tdContent = contentBox(td)
      return {
        index,
        header: th.textContent.trim(),
        colWidth: cols[index] ? L(cols[index].getBoundingClientRect().width) : null,
        th: thBox,
        td: tdBox,
        thWidth: th.offsetWidth,
        tdWidth: td ? td.offsetWidth : 0,
        thTextAlign: thStyle.textAlign,
        tdTextAlign: tdStyle ? tdStyle.textAlign : null,
        thFontSize: parseFloat(thStyle.fontSize),
        tdFontSize: tdStyle ? parseFloat(tdStyle.fontSize) : null,
        thInk,
        tdInk,
        thLeftInkGap: thInk && thBox && thContent ? +(thInk.left - (thBox.x + thContent.padLeft)).toFixed(2) : null,
        thCenterDelta: thInk && thBox ? +((thInk.left + thInk.right) / 2 - (thBox.x + thBox.w / 2)).toFixed(2) : null,
        tdCenterDelta: tdInk && tdBox ? +((tdInk.left + tdInk.right) / 2 - (tdBox.x + tdBox.w / 2)).toFixed(2) : null,
        tdLeftInkGap: tdInk && tdBox ? +(tdInk.left - (tdBox.x + tdContent.padLeft)).toFixed(2) : null,
        tdRightInkGap: tdInk && tdBox
          ? +((tdBox.x + tdBox.w - tdContent.padRight) - tdInk.right).toFixed(2)
          : null,
        thInkOverflowRight: thInk && thContent
          ? +(thInk.right - (thBox.x + thBox.w - thContent.padRight)).toFixed(2)
          : null,
        tdInkOverflowRight: tdInk && tdContent
          ? +(tdInk.right - (tdBox.x + tdBox.w - tdContent.padRight)).toFixed(2)
          : null,
        thText: th.textContent.trim(),
        tdText: td ? td.textContent.trim() : '',
        tdOverflow: tdStyle ? tdStyle.overflow : null,
        thOverflow: thStyle.overflow,
        tdPaddingLeft: tdContent ? tdContent.padLeft : null,
      }
    })

    // 极值注入：用列内当前最长文本 + 人工极值，检查目标列是否放得下。
    const stationCell = tds[0] ?? null
    const reelCell = tds[1] ?? null
    const nextReelCell = tds[5] ?? null
    const stress = {
      station: {
        text: stationStress,
        ink: measure(stationStress, stationCell),
        inner: contentBox(stationCell)?.inner ?? null,
      },
      reel: {
        text: reelStress,
        ink: measure(reelStress, reelCell),
        inner: contentBox(reelCell)?.inner ?? null,
      },
      nextReel: {
        text: reelStress,
        ink: measure(reelStress, nextReelCell),
        inner: contentBox(nextReelCell)?.inner ?? null,
      },
      longestStationInData: (() => {
        const texts = [...(table?.querySelectorAll('tbody tr:not(.empty-row) td:first-child') ?? [])]
          .map((cell) => cell.textContent.trim())
        return texts.reduce((best, text) => (text.length > best.length ? text : best), '')
      })(),
      longestReelInData: (() => {
        const texts = [...(table?.querySelectorAll('tbody tr:not(.empty-row) td.reel-no') ?? [])]
          .map((cell) => cell.textContent.trim())
        return texts.reduce((best, text) => (text.length > best.length ? text : best), '')
      })(),
    }

    return {
      href: location.href,
      expectedHeaders: headerLabels,
      scale: +scale.toFixed(4),
      table: rect(table),
      tableLayoutWidth: table ? table.offsetWidth : null,
      tableScrollWidth: table ? table.scrollWidth : null,
      wrapperLayoutWidth: wrapper ? wrapper.clientWidth : null,
      wrapperLayoutHeight: wrapper ? wrapper.clientHeight : null,
      wrapperScrollWidth: wrapper ? wrapper.scrollWidth : null,
      wrapperScrollHeight: wrapper ? wrapper.scrollHeight : null,
      rowCount: table ? table.querySelectorAll('tbody tr:not(.empty-row)').length : 0,
      bodyRowHeight: table
        ? L(table.querySelector('tbody tr:not(.empty-row)')?.getBoundingClientRect().height ?? 0)
        : null,
      columns,
      stress,
      rowColorSample: firstRow ? firstRow.getAttribute('data-row-tone') : null,
      cssVars: table ? {
        rowHeight: getComputedStyle(table).getPropertyValue('--material-deduction-row-height').trim(),
        fontSize: getComputedStyle(table).getPropertyValue('--material-deduction-font-size').trim(),
        headerFontSize: getComputedStyle(table).getPropertyValue('--material-deduction-header-font-size').trim(),
        headerHeight: getComputedStyle(table).getPropertyValue('--material-deduction-header-height').trim(),
      } : null,
    }
  }, { stationStress: STATION_STRESS, reelStress: REEL_STRESS })
  metrics.stressDataInjected = STRESS_DATA

  if (!existsSync(OUT)) mkdirSync(OUT, { recursive: true })
  const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19)
  const suffix = STRESS_DATA ? '-stress-data' : ''
  const outFile = resolve(OUT, `kbn04-columns-${VIEWPORT_NAME}${suffix}-${stamp}.json`)
  writeFileSync(outFile, `${JSON.stringify({ metrics, consoleErrors: state.consoleErrors, pageErrors: state.pageErrors }, null, 2)}\n`)

  console.log(JSON.stringify({
    viewport: VIEWPORT_NAME,
    scale: metrics.scale,
    tableLayoutWidth: metrics.tableLayoutWidth,
    wrapperLayoutWidth: metrics.wrapperLayoutWidth,
    cssVars: metrics.cssVars,
    rowCount: metrics.rowCount,
    columns: metrics.columns.map((c) => ({
      header: c.header,
      width: c.tdWidth,
      thTextAlign: c.thTextAlign,
      tdTextAlign: c.tdTextAlign,
      thFontSize: c.thFontSize,
      tdFontSize: c.tdFontSize,
      tdText: c.tdText,
      tdCenterDelta: c.tdCenterDelta,
      tdLeftInkGap: c.tdLeftInkGap,
      tdInkOverflowRight: c.tdInkOverflowRight,
    })),
    stress: metrics.stress,
  }, null, 2))
  console.log(`\n[artifact] ${outFile}`)

  const find = (header) => metrics.columns.find((column) => column.header === header)

  check('A1 六列表头齐全且顺序不变', () => {
    const actual = metrics.columns.map((column) => column.header)
    if (actual.length !== 6) throw new Error(`列数 ${actual.length} ≠ 6`)
    for (let i = 0; i < metrics.expectedHeaders.length; i += 1) {
      if (actual[i] !== metrics.expectedHeaders[i]) {
        throw new Error(`第 ${i + 1} 列是「${actual[i]}」，期望「${metrics.expectedHeaders[i]}」`)
      }
    }
  })

  check('A2 表格不横向溢出容器且无第 7 列', () => {
    if (!metrics.table) throw new Error('未找到 .material-deduction-table')
    if (metrics.tableScrollWidth > metrics.tableLayoutWidth + 1) {
      throw new Error(`table.scrollWidth ${metrics.tableScrollWidth} > offsetWidth ${metrics.tableLayoutWidth}`)
    }
  })

  check('B1 站位列已收窄且明显窄于两个料卷编号列', () => {
    const station = find('站位')
    const reel = find('料卷编号')
    const nextReel = find('下一料卷编号')
    if (!station || !reel || !nextReel) throw new Error('缺列')
    if (!(station.tdWidth < reel.tdWidth)) {
      throw new Error(`站位 ${station.tdWidth} 未小于 料卷编号 ${reel.tdWidth}`)
    }
    if (!(station.tdWidth < nextReel.tdWidth)) {
      throw new Error(`站位 ${station.tdWidth} 未小于 下一料卷编号 ${nextReel.tdWidth}`)
    }
  })

  check('B2 站位列宽度 ≤ 原型比例上限（2560 画布 300px）', () => {
    const station = find('站位')
    if (!station) throw new Error('缺列')
    if (station.tdWidth > 300) throw new Error(`站位列 ${station.tdWidth}px > 300px`)
  })

  check('B3 两个料卷编号列都被加宽到 ≥ 750px（原型参考 827px）', () => {
    for (const name of ['料卷编号', '下一料卷编号']) {
      const column = find(name)
      if (!column) throw new Error(`缺列 ${name}`)
      if (column.tdWidth < 750 || column.tdWidth > 900) {
        throw new Error(`${name} ${column.tdWidth}px 不在 [750,900]（改前为 668px）`)
      }
    }
  })

  check('B4 三个窄列表宽与改前一致（保护表头 37px 字号上限）', () => {
    // 「料卷剩余数量」「下一料卷数量」各 150/1500，「剩余时间」120/1500：
    // 六列 colgroup 之和必须保持 1500，否则这两列的 6 汉字表头会裁字（回退 0924 R20）。
    const expectations = [
      ['料卷剩余数量', 248, 253],
      ['下一料卷数量', 248, 253],
      ['剩余时间', 198, 203],
    ]
    for (const [name, min, max] of expectations) {
      const column = find(name)
      if (!column) throw new Error(`缺列 ${name}`)
      if (column.tdWidth < min || column.tdWidth > max) {
        throw new Error(`${name} ${column.tdWidth}px 超出 [${min},${max}]（列宽被改动）`)
      }
    }
  })

  check('C1 站位列数据水平居中', () => {
    const station = find('站位')
    if (!station) throw new Error('缺列')
    if (station.tdTextAlign !== 'center') throw new Error(`text-align = ${station.tdTextAlign}`)
    if (Math.abs(station.tdCenterDelta) > 4) {
      throw new Error(`文本中心与列中心偏差 ${station.tdCenterDelta}px > 4px`)
    }
  })

  check('C2 料卷编号 / 下一料卷编号数据左对齐（贴左内边距）', () => {
    for (const name of ['料卷编号', '下一料卷编号']) {
      const column = find(name)
      if (!column) throw new Error(`缺列 ${name}`)
      if (column.tdTextAlign !== 'left' && column.tdTextAlign !== 'start') {
        throw new Error(`${name} text-align = ${column.tdTextAlign}`)
      }
      if (!(column.tdLeftInkGap >= -0.5 && column.tdLeftInkGap <= 4)) {
        throw new Error(`${name} 文本左缘距左内边距 ${column.tdLeftInkGap}px，期望 0~4（数字侧边距）`)
      }
    }
  })

  check('D1 六个表头标题全部水平居中', () => {
    for (const column of metrics.columns) {
      if (column.thTextAlign !== 'center') {
        throw new Error(`表头「${column.header}」text-align = ${column.thTextAlign}`)
      }
      if (Math.abs(column.thCenterDelta) > 2.5) {
        throw new Error(`表头「${column.header}」中心偏差 ${column.thCenterDelta}px > 2.5px`)
      }
    }
  })

  check('E1 所有可见单元格文字不越出自身列（不裁切、不压邻列）', () => {
    for (const column of metrics.columns) {
      if (column.thInkOverflowRight !== null && column.thInkOverflowRight > 0.5) {
        throw new Error(`表头「${column.header}」右溢出 ${column.thInkOverflowRight}px`)
      }
      if (column.tdInkOverflowRight !== null && column.tdInkOverflowRight > 0.5) {
        throw new Error(`数据「${column.header}=${column.tdText}」右溢出 ${column.tdInkOverflowRight}px`)
      }
    }
  })

  check('E2 站位列容得下极值站位串（不裁切）', () => {
    const { station } = metrics.stress
    if (station.ink === null || station.inner === null) throw new Error('测量失败')
    if (station.ink > station.inner) {
      throw new Error(`「${station.text}」需 ${station.ink}px > 可用 ${station.inner}px`)
    }
  })

  check('E3 两个料卷编号列容得下极值料卷串（19 位）', () => {
    const { reel, nextReel } = metrics.stress
    if (!reel.inner || !nextReel.inner) throw new Error('测量失败')
    if (reel.ink > reel.inner) throw new Error(`料卷编号「${reel.text}」需 ${reel.ink}px > 可用 ${reel.inner}px`)
    if (nextReel.ink > nextReel.inner) {
      throw new Error(`下一料卷编号「${nextReel.text}」需 ${nextReel.ink}px > 可用 ${nextReel.inner}px`)
    }
  })

  check('F1 表头/正文字号未被列宽挤小（表头 ≥ 37px，正文 ≥ 36px）', () => {
    const header = metrics.columns[0]?.thFontSize ?? 0
    const body = metrics.columns[0]?.tdFontSize ?? 0
    if (header < 37) throw new Error(`表头字号 ${header}px < 37px`)
    if (body < 36) throw new Error(`正文字号 ${body}px < 36px`)
  })

  check('F2 至少 13 行数据存在（首屏可视区域由布局固定为 13 行，超出后滚动）', () => {
    if (metrics.rowCount < 13) throw new Error(`数据行 ${metrics.rowCount} < 13（Mock 应 ≥ 13）`)
  })

  check('G1 无控制台错误 / 页面异常', () => {
    if (state.pageErrors.length) throw new Error(`pageerror: ${state.pageErrors[0]}`)
    const real = state.consoleErrors.filter((text) => !/favicon|ERR_CONNECTION|Failed to load resource/i.test(text))
    if (real.length) throw new Error(`console.error: ${real[0]}`)
  })
} finally {
  await page.screenshot({ path: resolve(OUT, `kbn04-table-${VIEWPORT_NAME}${STRESS_DATA ? '-stress-data' : ''}.png`), fullPage: false }).catch(() => {})
  await browser.close()
}

if (failures.length) {
  console.log(`\nKBN-04 表格几何验收 ${failures.length} 项失败`)
  process.exitCode = 1
} else {
  console.log('\nKBN-04 表格几何验收全部通过')
}
