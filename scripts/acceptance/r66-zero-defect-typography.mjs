#!/usr/bin/env node
/**
 * R66-3 验收门禁：零缺陷看板「字号层级 + 加粗 + 减少留白 + icon 前置」。
 *
 * 覆盖需求（用户 2026-09-29 第三轮口径，原文）：
 *   「上方有 icon 的 kpi 指标，将 icon 放到 标签名前，上方和中部的 KPI 图表，在空间允许的情况下
 *     尽可能加大字体，也一定程度加粗字体，减少留白，上方 2 个大容器和中间的小容器的间距也缩小；
 *     下方 3 个表格在空间允许的情况下也加大加粗，但是我们要保证完整显示。另外注意分辨率和版本的适配」
 *
 * 与 `r65-zero-defect-workorder.mjs` 的分工：
 *   · R65 脚本管**几何规则**（色块避让 / 首列让宽 / 无半格 / ≥4 行 / 环图尺寸）；
 *   · 本脚本管**排版契约**（icon 位置、字号、字重、留白、间距、**不截断不溢出**）。
 *   两者共用同一个 fixture（`r65-visual-fixture.mjs`）与非 Mock dev server，互不重复。
 *
 * ⚠️ 字号是**设计像素**（画布 2560×1440 固定 + transform 缩放）：四档视口必须**逐档相同**，
 *    所以断言值只写一份，跨档一致性单独再验一次。
 *
 * 用法：
 *   node scripts/acceptance/r66-zero-defect-typography.mjs \
 *     --out=artifacts/r66-typography [--viewports=2k,fhd,wxga,hd] [--vite-port=5238] [--fixture-port=8108]
 */

import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { mkdirSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { resolveChromium, resolvePlaywright } from './lib.mjs'
import { startR65FixtureServer } from './r65-visual-fixture.mjs'

const arg = (name, fallback = null) => {
  const hit = process.argv.find((v) => v.startsWith(`--${name}=`))
  return hit ? hit.slice(name.length + 3) : fallback
}

const OUT = resolve(process.cwd(), arg('out', 'artifacts/r66-typography'))
const VITE_PORT = Number(arg('vite-port', '5238'))
const FIXTURE_PORT = Number(arg('fixture-port', '8108'))
/**
 * 🔴 R72：`--server=dist` 用 **`node server.cjs` 服侍构建产物**（用户 portal 的真实形态），
 * 而不是 `npx vite` dev server。为什么必须有：
 * `dashboard-refresh.css` 里那条全局表头规则用的 `:is()` 在**构建时被降级成 `:-webkit-any()`**
 * （lightningcss 为 Chrome 70 兼容），而后者**多算一个类**的特异性（(0,3,2) → (0,4,2)），
 * 于是它能压住组件里 “类数=4” 的旧选择器、却压不住 “类数=5” 的 —— dev 里三条都一样、构建里变成两条不一样。
 * 用户的 portal（4180）正是 `server.cjs` 服侍的 dist，所以只跑 dev 永远看不见。
 */
const SERVER_MODE = arg('server', 'dev') // dev | dist
const VIEWPORTS = {
  '2k': { width: 2560, height: 1440 },
  fhd: { width: 1920, height: 1080 },
  wxga: { width: 1366, height: 768 },
  hd: { width: 1280, height: 720 },
}
const SCOPES = (arg('viewports', '2k,fhd,wxga,hd') || '').split(',').filter(Boolean)
mkdirSync(OUT, { recursive: true })

/**
 * 期望值集中在此 —— 改字号时只改这一段（并与 `ZeroDefectDashboard.vue` 的 `--zd-upper-*` 令牌对照）。
 * 全部为**设计像素**（2560×1440 画布）。
 */
const EXPECT = {
  /** 8 个 KPI 格的 icon：尺寸与「必须在标签左侧同一行」。 */
  iconSize: 18,
  /** 概览卡（节拍 / 标准人力 / UPH / 标准工时）—— R66-3 从 19/25 提到 21/30。 */
  overview: { label: 21, value: 30, minUnit: 15, valueWeight: '800' },
  /** 上方 8 个 KPI 格 —— R66-3 从 14/25 提到 16/30（标签是小字、数值是大字，原型如此）。 */
  stat: { label: 16, value: 30, minUnit: 14, valueWeight: '800' },
  /** 中部「本段」带 —— R68：标签同号、数值同号（废止 R66 的 primary/secondary 双档字号）。 */
  shift: { label: 20, value: 30, minUnit: 15 },
  /** 最下方 3 张表 —— R66-3 从 19 提到 20，且表头 = 正文同号。 */
  detail: { body: 20, header: 20, minWeight: '600' },
  /** 时段表头（HH:MM）：左右各留的最小净空（与实现里的 `TIME_CELL_FONT_GUTTER` 同源）。R71：回到 2px。 */
  timeHeaderGutter: 2,
  /** R72：三张表时段表头的内边距必须都是这个值（构建产物里曾被全局规则抬到 10px）。 */
  timeHeaderPadding: 2,
  /**
   * R71（用户反馈「标题挤到一起 / 字体跟其他数字不一致」）：时段表头与**表内数字**的字距口径差上限（em）。
   * 实测 -0.15em 那种压缩会让字头与数字相差 0.13em（每字符 6.93px vs 11.6px）→ 报红。
   */
  maxLetterSpacingDeltaEm: 0.03,
  /** R71：相邻时段标签间隙下限（放软 —— 字号不再用人造压缩换空白，间隙由格宽自然决定）。 */
  minLabelGap: 4,
  /** R71：时段表头字号下限（= R65 基线 15px，不得再小）。 */
  timeHeaderMinFont: 15,
  /** 冻结列（业务列）表头左右各留的最小净空（用户第四轮「文字前后的空白一致」）。 */
  frozenHeaderGutter: 8,
  /** 「减少留白」后的间距契约（设计像素）。 */
  spacing: {
    /** 上段（KPI 带）与中段（本段带）之间的行距。 */
    upperBandGap: 4,
    bandGapMax: 6,
    section1: 8,
    kpiGrid: 8,
    overviewGrid: 10,
  },
}

const AUTH_SNAPSHOT = JSON.stringify({
  token: 'r66-fixture-token',
  tokenExpiresAt: new Date(Date.now() + 86_400_000).toISOString(),
  scopeSelected: true,
  activeScope: {},
  userProfile: {
    account: 'fixture',
    displayName: 'R66 Fixture',
    allowedScopes: { factories: [], workshops: [], lines: [], shifts: [] },
  },
})

/* ------------------------------------------------------------------ 页面探针 */

const ZD_TYPE_PROBE = () => {
  const root = document.querySelector('.tech-dashboard')
  const rt = root.getBoundingClientRect()
  // 画布是 2560×1440 + transform: scale —— 所有 rect 都要除掉缩放再算设计像素（本项目踩过多次）。
  const scale = root.offsetWidth > 0 ? rt.width / root.offsetWidth : 1
  const css = (el, prop) => (el ? getComputedStyle(el)[prop] : null)
  const num = (value) => (value === null || value === undefined ? null : +Number.parseFloat(value).toFixed(2))
  const font = (el) =>
    el ? { size: num(css(el, 'fontSize')), weight: css(el, 'fontWeight'), lineHeight: num(css(el, 'lineHeight')) } : null
  const textW = (el) => {
    if (!el) return null
    const range = document.createRange()
    range.selectNodeContents(el)
    return +(range.getBoundingClientRect().width / scale).toFixed(1)
  }
  /*
   * ⚠️ 文字类元素只比**宽度**（`scrollWidth > clientWidth`）：行高/半行差值会让 `scrollHeight` 偶发大 1–2px，
   *    用它判「截断」会假红（R66-3 踩过）。容器类另用 `clippedBox`（带 2px 容差）。
   */
  const clipped = (el) => (el ? el.scrollWidth > el.clientWidth + 1 : false)
  const clippedBox = (el) =>
    el ? el.scrollWidth > el.clientWidth + 2 || el.scrollHeight > el.clientHeight + 2 : false
  const gapOf = (el) => el ? { row: num(getComputedStyle(el).rowGap), col: num(getComputedStyle(el).columnGap) } : null

  /* 概览卡：标签 / 数值 / 单位 三件套（R66-3 加大加粗 + 收紧 padding）。 */
  const overviewCards = [...document.querySelectorAll('.overview-metric-card')].map((card) => {
    const label = card.querySelector('.overview-metric-card__label')
    const value = card.querySelector('.overview-metric-card__value')
    const unit = card.querySelector('.overview-metric-card__unit')
    const cr = card.getBoundingClientRect()
    const inner = (el) => {
      const r = el ? el.getBoundingClientRect() : null
      return r
        ? {
            outside: r.left < cr.left - 0.5 || r.right > cr.right + 0.5 || r.top < cr.top - 0.5 || r.bottom > cr.bottom + 0.5,
            overflowX: +((r.right - cr.right) / scale).toFixed(1),
          }
        : null
    }
    return {
      label: label ? label.textContent.trim() : null,
      labelFont: font(label),
      valueFont: font(value),
      unitFont: font(unit),
      labelEllipsized: clipped(label),
      labelClippedBox: clippedBox(label),
      labelTextWidth: textW(label),
      labelBoxWidth: label ? +(label.getBoundingClientRect().width / scale).toFixed(1) : null,
      labelOutsideCard: inner(label),
      valueOutsideCard: inner(value),
      padding: {
        top: num(css(card, 'paddingTop')),
        bottom: num(css(card, 'paddingBottom')),
        left: num(css(card, 'paddingLeft')),
      },
      clipped: clippedBox(card),
    }
  })

  /* 上方 8 格：icon 必须在标签**左侧同一行**，且值在上、标签在下。 */
  const statCells = [...document.querySelectorAll('.kpi-grid .dashboard-metric-cell')].map((cell) => {
    const icon = cell.querySelector('.dashboard-metric-cell__leading')
    const label = cell.querySelector('.dashboard-metric-cell__label')
    const metric = cell.querySelector('.dashboard-metric-cell__metric')
    const strong = metric ? metric.querySelector('strong') : null
    const iconRect = icon ? icon.getBoundingClientRect() : null
    const labelRect = label ? label.getBoundingClientRect() : null
    const content = cell.querySelector('.dashboard-metric-cell__content')
    return {
      label: label ? label.textContent.trim() : null,
      hasIcon: Boolean(icon),
      iconSize: iconRect
        ? { w: +(iconRect.width / scale).toFixed(1), h: +(iconRect.height / scale).toFixed(1) }
        : null,
      /* 「icon 放到标签名前」= 图标右沿不越过标签左沿，且两者纵向重叠（同一行）。 */
      iconBeforeLabel: Boolean(iconRect && labelRect) && iconRect.right / scale <= labelRect.left / scale + 1,
      iconSameRow: Boolean(iconRect && labelRect) &&
        iconRect.bottom / scale > labelRect.top / scale + 2 &&
        iconRect.top / scale < labelRect.bottom / scale - 2,
      /* 数值在标签**上方**（原型/蓝图：值大、标签小字在下）。 */
      valueAboveLabel: Boolean(metric && labelRect)
        ? metric.getBoundingClientRect().bottom / scale <= labelRect.top / scale + 1
        : null,
      labelFont: font(label),
      valueFont: font(strong || metric),
      unitFont: font(cell.querySelector('.dashboard-metric-cell__unit')),
      labelEllipsized: clipped(label),
      /* ⚠️ `__content` 在 R66-3 里是 `display: contents` → clientWidth/Height 恒为 0，用它判裁剪必然假红；
         改判**标签与数值本身**。 */
      contentEllipsized: clipped(label) || clipped(strong || metric),
      contentDisplay: content ? css(content, 'display') : null,
      clipped: clippedBox(cell),
    }
  })

  /* 中部「本段」带：标签统一小字、数值按 primary/secondary 分两档。 */
  const shiftCells = [...document.querySelectorAll('.shift-metric-cell')].map((cell) => {
    const label = cell.querySelector('.shift-metric-cell__label')
    const value = cell.querySelector('.shift-metric-cell__value strong')
    return {
      label: label ? label.textContent.trim() : null,
      tier: cell.classList.contains('primary') ? 'primary' : cell.classList.contains('secondary') ? 'secondary' : 'none',
      labelFont: font(label),
      valueFont: font(value),
      labelEllipsized: clipped(label),
      valueEllipsized: clipped(value),
      clipped: clippedBox(cell),
    }
  })

  /* 三张表：表头 = 正文同号 + 加粗 + **纵向不裁剪**（用户要求「保证完整显示」）。 */
  const tables = [...document.querySelectorAll('.section-2 .table-wrapper')].map((wrapper) => {
    const table = wrapper.querySelector('table.tech-table')
    const ths = [...table.querySelectorAll('thead tr:last-child th')]
    const isTimeTh = (th) => /^\d{1,2}:\d{2}$/.test(th.textContent.trim())
    const timeThs = ths.filter(isTimeTh)
    const timeTh = timeThs[0] || null
    const frozenTh = ths.find((th) => !isTimeTh(th)) || null
    const bodyTd = table.querySelector('tbody tr:not(.detail-table-pad-row) td:first-child')
    /*
     * ⚠️ 必须按**真实时段列序号**取数据格：不能写 `/^\d+$/` 去找「像数字的第一个格」——
     * 节拍表第 2 列「红灯次数」也是纯数字，会抽到冻结列上（R71 踩过：字距 em 量成 0）。
     */
    const firstTimeThIndex = timeThs.length > 0 ? ths.indexOf(timeThs[0]) : -1
    const timeTd = firstTimeThIndex < 0
      ? null
      : [...table.querySelectorAll('tbody tr:not(.detail-table-pad-row) td')].find((td) => {
          const parent = td.parentElement
          return parent ? [...parent.children].indexOf(td) === firstTimeThIndex : false
        }) || null
    const allBodyRows = [...table.querySelectorAll('tbody tr')]
    const dataRows = allBodyRows.filter((tr) => !tr.classList.contains('detail-table-pad-row'))
    const wrapperRect = wrapper.getBoundingClientRect()
    /*
     * 时段表头（HH:MM）契约（R68，用户第四轮：「时间列标题太大、切 5 分钟后越出格子」）：
     *  ① **不越格**：最宽时段标签的文字宽 + 2×2px 净空 ≤ 格宽；
     *  ② **尽可能大**：把 `--time-column-font-size` 临时 +1px 应该就放不下了（除非已经顶到正文号上限）；
     *  ③ 上限 = `--detail-font-size`（空间够就跟表头/正文同号）。
     * ①③ 是硬约束，② 证明「没有白白少给字号」。
     */
    const measureWidestTimeHeader = () => {
      let widest = 0
      let widestText = ''
      for (const th of timeThs) {
        const range = document.createRange()
        range.selectNodeContents(th)
        const w = range.getBoundingClientRect().width / scale
        if (w > widest) {
          widest = w
          widestText = th.textContent.trim()
        }
      }
      return { widest: +widest.toFixed(1), widestText }
    }
    const timeCellWidth = timeTh ? +(timeTh.getBoundingClientRect().width / scale).toFixed(1) : null
    const timeFontSize = timeTh ? Number.parseFloat(getComputedStyle(timeTh).fontSize) : null
    const timeAlign = timeTh ? getComputedStyle(timeTh).textAlign : null
    /*
     * R71：**字距口径**是否与表内数字一致（em 归一化后比较）。
     * 用户看到「时间列标题挤到一起 / 像另一种字体」就是因为表头被压到 `-0.15em`
     * （每字符 6.93px，而数字是 11.6px）。这条断言直接钉住这件事，与字号/字号写法无关。
     */
    const em = (el, prop) => {
      if (!el) return null
      const cs = getComputedStyle(el)
      const size = Number.parseFloat(cs.fontSize)
      const ls = cs[prop]
      const value = ls === 'normal' ? 0 : Number.parseFloat(ls)
      return size > 0 && Number.isFinite(value) ? +(value / size).toFixed(3) : null
    }
    const timeHeaderLetterEm = em(timeTh, 'letterSpacing')
    const timeBodyLetterEm = em(timeTd, 'letterSpacing')
    /*
     * R69（用户第五轮 #1）：「时间列第一列的背景颜色不对」——
     * 旧实现把最新时段列（表头最左列）整列标成 `threshold-cell-transparent`（无底色）。
     * fixture 的「节拍达成数」表**不提供任何维护格**，所以该表的时段数据格应当**一个透明格都没有**。
     * ⚠️ 时段列起始序号按**表头实测**（节拍/DT 表是第 5 列起、一次不良数表是第 4 列起），不要写死。
     */
    const firstTimeIdx = timeThs.length > 0 ? ths.indexOf(timeThs[0]) : -1
    const timeCells = firstTimeIdx < 0
      ? []
      : [...table.querySelectorAll('tbody tr:not(.detail-table-pad-row) td')].filter((td) => {
          const parent = td.parentElement
          return parent ? [...parent.children].indexOf(td) >= firstTimeIdx : false
        })
    const transparentTimeCells = timeCells.filter((td) =>
      td.classList.contains('threshold-cell-transparent'),
    ).length
    const atCurrent = measureWidestTimeHeader()
    /* 极限验证：临时 +1px，量完立即还原（都在同一个 JS 任务里，不会上屏）。 */
    let plusOne = null
    const prevVar = wrapper.style.getPropertyValue('--time-column-font-size')
    if (timeFontSize) {
      wrapper.style.setProperty('--time-column-font-size', `${timeFontSize + 1}px`)
      plusOne = { ...measureWidestTimeHeader(), font: timeFontSize + 1 }
      if (prevVar) wrapper.style.setProperty('--time-column-font-size', prevVar)
      else wrapper.style.removeProperty('--time-column-font-size')
    }
    /*
     * 安全网验证（R68）：**把 JS 写的那条变量拿掉**，看 CSS 回退值会不会把格子撑破。
     * 背景：R68 门禁意外证实过 —— HMR 把 `syncDetailTableLayout` 打断时，回退值 `--detail-font-size`(20px)
     * 会让 46px 方格里的「22:00」（45.5px）越出格子。回退值现已改成 15px，这里把它钉住。
     * ⚠️ `prevVar` 为空 = **JS 根本没介入**（此时当前字号就是回退值），同样要过这条。
     */
    let fallback = null
    if (prevVar) {
      wrapper.style.removeProperty('--time-column-font-size')
      const fallbackFont = timeTh ? Number.parseFloat(getComputedStyle(timeTh).fontSize) : null
      fallback = { font: fallbackFont, ...measureWidestTimeHeader() }
      wrapper.style.setProperty('--time-column-font-size', prevVar)
    } else {
      fallback = { font: timeFontSize, ...atCurrent }
    }
    /*
     * 「完整显示」的真判据 = **每一条数据行整体落在 wrapper 可视区内**（不是数 DOM 行数）。
     * wrapper 是 `overflow: auto` + sticky 表头，横向本来就滚动（时段列多），纵向不允许藏着行。
     */
    const rowState = (tr) => {
      const r = tr.getBoundingClientRect()
      if (r.top >= wrapperRect.top - 1 && r.bottom <= wrapperRect.bottom + 1) return 'visible'
      /* 整行落在可视区**下方** = 需要滚动才能看到（预期）；跨边界 = 被切成半行（不允许）。 */
      return r.top >= wrapperRect.bottom - 1 ? 'below' : 'partial'
    }
    const timeHeaderAlign = timeAlign
    /*
     * R72：**实测**时段表头的内边距 + 「文字 + 内边距是否放得进格子」。
     * 原来只按常量 `E.timeHeaderGutter` 推断「不越格」、没量真实 padding ——
     * 构建产物里那条全局规则把节拍/DT 表的 padding 抬成 10px 时，门禁仍按 2px 算，于是漏报（用户先发现）。
     */
    const timeHeaderPadL = timeTh ? +(Number.parseFloat(getComputedStyle(timeTh).paddingLeft) || 0).toFixed(1) : null
    const timeHeaderPadR = timeTh ? +(Number.parseFloat(getComputedStyle(timeTh).paddingRight) || 0).toFixed(1) : null
    const timeHeaderContentOverflow =
      timeCellWidth !== null && timeHeaderPadL !== null && timeHeaderPadR !== null
        ? +(atCurrent.widest + timeHeaderPadL + timeHeaderPadR - timeCellWidth).toFixed(1)
        : null
    return {
      headerFont: font(frozenTh),
      timeHeaderFont: font(timeTh),
      timeHeaderCount: timeThs.length,
      timeCellWidth,
      timeHeaderWidest: atCurrent.widest,
      timeHeaderWidestText: atCurrent.widestText,
      timeHeaderAlign,
      timeHeaderPadL,
      timeHeaderPadR,
      timeHeaderContentOverflow,
      timeHeaderLetterEm,
      timeBodyLetterEm,
      timeCellCount: timeCells.length,
      transparentTimeCells,
      timeHeaderPlusOne: plusOne,
      timeHeaderFallback: fallback,
      bodyFont: font(bodyTd),
      timeBodyFont: font(timeTd),
      /*
       * 纵向裁剪 = 有行看不见（用户明确要求「保证完整显示」）。
       * ⚠️ 数据行多于可视行槽时 wrapper 应该滚，这不算 bug；**被切成半行**才是 bug（同「半格」一类）。
       *    所以下面的断言看 `partialRows === 0` + `dataRowsFullyVisible >= 4`，
       *    `verticalClip` 只当信息记录。
       */
      verticalClip: wrapper.scrollHeight - wrapper.clientHeight,
      horizontalClip: wrapper.scrollWidth - wrapper.clientWidth,
      wrapperClientHeight: wrapper.clientHeight,
      wrapperScrollHeight: wrapper.scrollHeight,
      tableHeight: +table.getBoundingClientRect().height.toFixed(1),
      rowHeight: dataRows.length ? +(dataRows[0].getBoundingClientRect().height / scale).toFixed(1) : null,
      dataRowCount: dataRows.length,
      padRowCount: allBodyRows.length - dataRows.length,
      dataRowsFullyVisible: dataRows.filter((tr) => rowState(tr) === 'visible').length,
      dataRowsBelow: dataRows.filter((tr) => rowState(tr) === 'below').length,
      partialRows: dataRows.filter((tr) => rowState(tr) === 'partial').length,
      visibleBodyRows: allBodyRows.length,
      /*
       * **冻结列（业务列）**表头：
       * ⚠️ `scrollWidth > clientWidth` 在这里**不**等于「看得见被截」—— 表头是居中的，
       *    超出内容框的那几像素落在 `padding-inline` 里（实测 `节拍达成率` 20px 文字 103.5px / 单元格 132px），
       *    因此真正要判的是「**文字宽 ≤ 单元格宽**」= 不被切、也不越到邻格。
       * ⚠️ 这里只收**业务列**（时段列表头 HH:MM 另用 `timeHeader*` 字段与自己的契约）。
       */
      headers: ths
        .filter((th) => !isTimeTh(th))
        .map((th) => ({
          text: th.textContent.trim(),
          offsetWidth: th.offsetWidth,
          clientWidth: th.clientWidth,
          scrollWidth: th.scrollWidth,
          textWidth: +textW(th).toFixed(1),
          contentBoxOverflow: th.scrollWidth > th.clientWidth + 1,
          fitsCell: textW(th) <= th.offsetWidth - 2,
          /* R68：表头文字两侧净空（用户要求「文字前后的空白一致」）。 */
          gutter: +((th.offsetWidth - textW(th)) / 2).toFixed(1),
        })),
      frozenHeadersFit: ths.filter((th) => !isTimeTh(th)).every((th) => textW(th) <= th.offsetWidth - 2),
      headerEllipsized: ths.filter((th) => !isTimeTh(th)).some((th) => clipped(th)),
      timeHeaderScroll: timeTh ? timeTh.scrollWidth - timeTh.clientWidth : null,
      bodyEllipsized: [...table.querySelectorAll('tbody tr:not(.detail-table-pad-row) td')].some((td) =>
        clipped(td),
      ),
      tableFitsWrapperHeight: table.getBoundingClientRect().height <= wrapper.getBoundingClientRect().height + 1,
    }
  })

  /* 间距：上段 / 中段之间的实际行距（用户要求「缩小」）。 */
  const kpiBand = document.querySelector('.section-1-chart-row .kpi-grid')
  const shiftBand = document.querySelector('.section-1-chart-row .shift-metrics-panel, .section-1-chart-row .section-1-bottom')
  const chartRow = document.querySelector('.section-1-chart-row')
  /* ⚠️ `--zd-upper-band-gap` 定义在 `.main-content-upper`（不是根节点），要从那里读。 */
  const upper = document.querySelector('.main-content-upper')
  const gap = {
    upperBandGapVar: upper ? num(getComputedStyle(upper).getPropertyValue('--zd-upper-band-gap')) : null,
    rowGapOfChartRow: chartRow ? num(getComputedStyle(chartRow).rowGap) : null,
    section1: gapOf(chartRow),
    kpiGrid: gapOf(kpiBand),
    overviewGrid: gapOf(document.querySelector('.overview-metrics-grid')),
  }
  /*
   * 「上方 2 个大容器与中间小容器的间距」= **`section-1-chart-row` 的行间距**，
   * 量法是「第 2 行那个 grid 项（本段带）的 top − 第 1 行各项的 bottom 最大值」。
   * ⚠️ 不能用 `.kpi-grid` 的 bottom 量：它在外层面板的 12px 内边距里侧，量出来是「行距 + 面板内边距」（实测 17）。
   */
  const bandGap = (() => {
    if (!chartRow || !shiftBand) return null
    const shiftTop = shiftBand.getBoundingClientRect().top
    const row1Bottoms = [...chartRow.children]
      .map((el) => el.getBoundingClientRect())
      .filter((r) => r.top < shiftTop - 1 && r.height > 0)
      .map((r) => r.bottom)
    if (row1Bottoms.length === 0) return null
    const value = (shiftTop - Math.max(...row1Bottoms)) / scale
    return Number.isFinite(value) ? +value.toFixed(1) : null
  })()

  return {
    overviewCards,
    statCells,
    shiftCells,
    tables,
    gap: { ...gap, measuredUpperBandGap: bandGap, bandGap },
    rootScroll: { x: root.scrollWidth - root.clientWidth, y: root.scrollHeight - root.clientHeight },
    docScroll: {
      x: document.documentElement.scrollWidth - document.documentElement.clientWidth,
      y: document.documentElement.scrollHeight - document.documentElement.clientHeight,
    },
  }
}

/* ------------------------------------------------------------------ 断言框架 */

const report = {
  startedAt: new Date().toISOString(),
  expect: EXPECT,
  fixturePort: FIXTURE_PORT,
  vitePort: VITE_PORT,
  serverMode: SERVER_MODE,
  checks: [],
  scopes: {},
}
let failures = 0
const check = (scope, name, ok, detail) => {
  report.checks.push({ scope, name, ok: Boolean(ok), detail })
  if (!ok) failures += 1
  console.log(`${ok ? 'PASS' : 'FAIL'} ${scope} :: ${name}${ok ? '' : `  → ${JSON.stringify(detail)}`}`)
}

/** 四档共用的排版断言（同一份 EXPECT，保证「分辨率适配 = 四档逐档相同」）。 */
const assertTypography = (scope, zd) => {
  const E = EXPECT
  const overview = zd.overviewCards
  const stats = zd.statCells
  const shifts = zd.shiftCells
  const tables = zd.tables

  /* ---- A. icon 放到标签名前 ---- */
  check(
    scope,
    `R66-3A ${stats.length} 个 KPI 格的 icon 都在标签**左侧同一行**`,
    stats.length === 8 && stats.every((c) => c.hasIcon && c.iconBeforeLabel === true && c.iconSameRow === true),
    stats.map((c) => ({ label: c.label, iconBeforeLabel: c.iconBeforeLabel, iconSameRow: c.iconSameRow })),
  )
  check(
    scope,
    `R66-3A icon 尺寸 = ${E.iconSize}×${E.iconSize} 设计像素（未被 grid 拉伸）`,
    stats.every((c) => c.iconSize && Math.abs(c.iconSize.w - E.iconSize) <= 1 && Math.abs(c.iconSize.h - E.iconSize) <= 1),
    stats.map((c) => c.iconSize),
  )
  check(
    scope,
    'R66-3A 数值仍在标签**上方**（icon 前置没有打乱「值在上、标签在下」）',
    stats.every((c) => c.valueAboveLabel === true),
    stats.map((c) => ({ label: c.label, valueAboveLabel: c.valueAboveLabel })),
  )

  /* ---- B. 字号契约 ---- */
  check(
    scope,
    `R66-3B 概览卡字号 = 标签 ${E.overview.label} / 数值 ${E.overview.value}`,
    overview.length === 4 &&
      overview.every((c) => c.labelFont.size === E.overview.label && c.valueFont.size === E.overview.value),
    overview.map((c) => ({ label: c.label, labelFont: c.labelFont.size, valueFont: c.valueFont.size })),
  )
  check(
    scope,
    `R66-3B KPI 格字号 = 标签 ${E.stat.label}（小字）/ 数值 ${E.stat.value}（大字）`,
    stats.length === 8 &&
      stats.every((c) => c.labelFont.size === E.stat.label && c.valueFont.size === E.stat.value),
    stats.map((c) => ({ label: c.label, labelFont: c.labelFont.size, valueFont: c.valueFont.size })),
  )
  check(
    scope,
    `R66-3B 本段带标签一律 ${E.shift.label}px（同类型同号）`,
    shifts.length >= 12 && new Set(shifts.map((c) => c.labelFont.size)).size === 1 && shifts[0].labelFont.size === E.shift.label,
    [...new Set(shifts.map((c) => c.labelFont.size))],
  )
  check(
    scope,
    `R68 本段带**数值同号** = ${E.shift.value}px（废止 primary/secondary 双档）`,
    shifts.length >= 12 &&
      new Set(shifts.map((c) => c.valueFont.size)).size === 1 &&
      shifts[0].valueFont.size === E.shift.value,
    { sizes: [...new Set(shifts.map((c) => c.valueFont.size))], byTier: shifts.map((c) => `${c.tier}:${c.valueFont.size}`) },
  )
  check(
    scope,
    `R66-3B 三张表 表头 = 正文 = ${E.detail.body}px（同类型同号）`,
    tables.length === 3 &&
      tables.every((t) => t.headerFont.size === E.detail.header && t.bodyFont.size === E.detail.body),
    tables.map((t) => ({
      header: t.headerFont.size,
      body: t.bodyFont.size,
      timeHeader: t.timeHeaderFont.size,
      timeBody: t.timeBodyFont.size,
    })),
  )
  /*
   * R68（用户第四轮两条现场问题）——时段表头（HH:MM）：
   *  ① 「切 5 分钟后时间列标题超出格子」：最宽标签文字宽 + 2×净空 必须 ≤ 格宽（takt=5 / 10 同一张契约）；
   *  ② 「时间列标题字体太小」：不允许白白少给字号 —— +1px 必须就放不下了，除非已顶到正文号上限。
   */
  check(
    scope,
    `R68 时段表头不越格（文字宽 + ${E.timeHeaderGutter}×2 ≤ 格宽），takt=5/10 同一套规则`,
    tables.length === 3 &&
      tables.every(
        (t) =>
          t.timeHeaderCount > 0 &&
          t.timeCellWidth !== null &&
          t.timeHeaderWidest + E.timeHeaderGutter * 2 <= t.timeCellWidth + 1,
      ),
    tables.map((t) => ({
      widestText: t.timeHeaderWidestText,
      widest: t.timeHeaderWidest,
      cell: t.timeCellWidth,
      font: t.timeHeaderFont.size,
    })),
  )
  check(
    scope,
    `R68 时段表头字号「取最大」：+1px 应该就放不下（或已顶到正文号 ${E.detail.body}px 上限）`,
    tables.length === 3 &&
      tables.every(
        (t) =>
          t.timeHeaderFont.size <= E.detail.header &&
          t.timeHeaderFont.size >= 9 &&
          (t.timeHeaderFont.size >= E.detail.header ||
            (t.timeHeaderPlusOne !== null &&
              t.timeHeaderPlusOne.widest + E.timeHeaderGutter * 2 > t.timeCellWidth)),
      ),
    tables.map((t) => ({
      font: t.timeHeaderFont.size,
      plusOne: t.timeHeaderPlusOne ? t.timeHeaderPlusOne.widest : null,
      cell: t.timeCellWidth,
    })),
  )
  /*
   * R70（用户裁定 A）：**相邻标签间隙** ≥ `E.minLabelGap`px。
   * 这条断言与字号无关，专门钉「用字距换净空」这个意图 ——
   * 只把 `letter-spacing` 改回 `-0.08em`（或把净空下限降回 2px）都会让间隙从 11.3 掉到 5px 以下 → 报红。
   * 公式：标签从 2px 内边距开始 → 间隙 = 格宽 − 文字宽。
   */
  const gaps = (t) => +(t.timeCellWidth - t.timeHeaderWidest).toFixed(1)
  check(
    scope,
    `R71 时段表头字距与表内数字一致（em 差 ≤ ${E.maxLetterSpacingDeltaEm}）——不得用人造压缩换空白`,
    tables.length === 3 &&
      tables.every(
        (t) =>
          t.timeHeaderLetterEm !== null &&
          t.timeBodyLetterEm !== null &&
          Math.abs(t.timeHeaderLetterEm - t.timeBodyLetterEm) <= E.maxLetterSpacingDeltaEm,
      ),
    tables.map((t) => ({ header: t.timeHeaderLetterEm, body: t.timeBodyLetterEm })),
  )
  check(
    scope,
    `R70 相邻时段标签间隙 ≥ ${E.minLabelGap}px（实测 ${tables.length ? gaps(tables[0]) : '—'}px）`,
    tables.length === 3 && tables.every((t) => gaps(t) >= E.minLabelGap),
    tables.map((t) => ({ cell: t.timeCellWidth, text: t.timeHeaderWidest, gap: gaps(t) })),
  )
  check(
    scope,
    `R70 时段表头字号 ≥ ${E.timeHeaderMinFont}px（换净空不得以缩小字号为代价）`,
    tables.length === 3 && tables.every((t) => t.timeHeaderFont.size >= E.timeHeaderMinFont),
    tables.map((t) => t.timeHeaderFont.size),
  )
  check(
    scope,
    `R68 安全网：拿掉 JS 写的字号变量后，CSS 回退值也不得越格（回退 15px < 正文号 ${E.detail.body}px）`,
    tables.length === 3 &&
      tables.every(
        (t) =>
          t.timeHeaderFallback !== null &&
          t.timeHeaderFallback.font <= 15 &&
          t.timeHeaderFallback.widest + E.timeHeaderGutter * 2 <= t.timeCellWidth + 1,
      ),
    tables.map((t) => t.timeHeaderFallback),
  )
  check(
    scope,
    '时段表头居中（用户 2026-10-13 要求）',
    tables.length === 3 && tables.every((t) => t.timeHeaderAlign === 'center'),
    tables.map((t) => t.timeHeaderAlign),
  )
  /*
   * R72（用户「现在还是不一样呀」的真根因）：
   * ① **三张表时段表头内边距必须完全一致** —— 构建产物里 `dashboard-refresh.css` 那条全局规则的
   *    `:is()` 被降级成 `:-webkit-any()`（多算一个类），曾把节拍/DT 表的 padding 抬成 10px、
   *    而一次不良数表仍是 2px → 三张表看起来就不一样；
   * ② 同时断「文字宽 + 左右内边距 ≤ 格宽」这个**物理不变量**（不依赖任何常量假设）。
   */
  const padText = (t) => `${t.timeHeaderPadL}/${t.timeHeaderPadR}`
  check(
    scope,
    `R72 三表时段表头内边距一致（均为 ${E.timeHeaderPadding}px）`,
    tables.length === 3 &&
      tables.every((t) => t.timeHeaderPadL === E.timeHeaderPadding && t.timeHeaderPadR === E.timeHeaderPadding),
    tables.map((t) => padText(t)),
  )
  check(
    scope,
    'R72 时段表头「文字宽 + 左右内边距」放得进格子（实测内边距，不靠常量推断）',
    tables.length === 3 && tables.every((t) => t.timeHeaderContentOverflow !== null && t.timeHeaderContentOverflow <= 1),
    tables.map((t) => ({
      pad: padText(t),
      text: t.timeHeaderWidest,
      cell: t.timeCellWidth,
      overflow: t.timeHeaderContentOverflow,
    })),
  )
  /*
   * R69（用户第五轮 #1）：**不允许按列位整列透明**。
   * 「节拍达成数」表的 fixture 数据没有任何维护格（`maintainTime` 全 0）→ 它的时段数据格应该全部带阈值底色。
   * 旧实现会把最新时段列（表头最左列，source index = slotCount − 1）无条件标成维护格 → 该列 8 行全是透明，这条断言直接报红。
   */
  check(
    scope,
    'R69 时段数据格不得按列位整列透明（节拍表达成数表：零个透明格）',
    tables.length === 3 && tables[0].transparentTimeCells === 0 && tables[0].timeCellCount > 0,
    tables.map((t) => ({ transparent: t.transparentTimeCells, total: t.timeCellCount })),
  )
  check(
    scope,
    `R68 冻结列表头文字两侧净空 ≥ ${E.frozenHeaderGutter}px（「文字前后的空白一致」）且不截断`,
    tables.length === 3 &&
      tables.every((t) => t.frozenHeadersFit === true && t.headers.every((h) => h.gutter >= E.frozenHeaderGutter - 0.5)),
    tables.map((t) => t.headers.map((h) => `${h.text}:${h.gutter}`)),
  )

  /* ---- C. 加粗契约 ---- */
  check(
    scope,
    `R66-3C 概览卡/KPI 格数值加粗到 ${E.overview.valueWeight}，标签 ≥ 600`,
    overview.every((c) => c.valueFont.weight === E.overview.valueWeight && Number(c.labelFont.weight) >= 600) &&
      stats.every((c) => c.valueFont.weight === E.overview.valueWeight && Number(c.labelFont.weight) >= 600),
    {
      overviewValues: [...new Set(overview.map((c) => c.valueFont.weight))],
      overviewLabels: [...new Set(overview.map((c) => c.labelFont.weight))],
      statValues: [...new Set(stats.map((c) => c.valueFont.weight))],
      statLabels: [...new Set(stats.map((c) => c.labelFont.weight))],
    },
  )
  check(
    scope,
    `R66-3C 表格正文加粗到 ${E.detail.minWeight}，表头 ≥ 600`,
    tables.every((t) => Number(t.bodyFont.weight) >= Number(E.detail.minWeight) && Number(t.headerFont.weight) >= 600),
    tables.map((t) => ({ body: t.bodyFont.weight, header: t.headerFont.weight })),
  )

  /* ---- D. 减少留白 / 间距缩小 ---- */
  check(
    scope,
    `R66-3D 上段与中段行距 = ${E.spacing.upperBandGap}px（令牌），实测与令牌一致且 ≤ ${E.spacing.bandGapMax}px`,
    zd.gap.upperBandGapVar === E.spacing.upperBandGap &&
      zd.gap.rowGapOfChartRow === E.spacing.upperBandGap &&
      zd.gap.measuredUpperBandGap !== null &&
      Math.abs(zd.gap.measuredUpperBandGap - E.spacing.upperBandGap) <= 1 &&
      zd.gap.measuredUpperBandGap <= E.spacing.bandGapMax,
    { var: zd.gap.upperBandGapVar, rowGap: zd.gap.rowGapOfChartRow, measured: zd.gap.measuredUpperBandGap },
  )
  check(
    scope,
    `R66-3D 三栏横向 gap ${E.spacing.section1}（纵向 = ${E.spacing.upperBandGap}px，见上一条）/ KPI 格 ${E.spacing.kpiGrid} / 概览卡 ${E.spacing.overviewGrid}`,
    zd.gap.section1.col === E.spacing.section1 &&
      zd.gap.kpiGrid.row === E.spacing.kpiGrid &&
      zd.gap.kpiGrid.col === E.spacing.kpiGrid &&
      zd.gap.overviewGrid.row === E.spacing.overviewGrid,
    zd.gap,
  )

  /* ---- E. 完整显示：不截断、不溢出 ---- */
  check(
    scope,
    'R66-3E 概览卡文字不出卡、不截断、不裁剪',
    overview.every(
      (c) =>
        c.labelOutsideCard && c.labelOutsideCard.outside === false &&
        c.valueOutsideCard && c.valueOutsideCard.outside === false &&
        c.labelEllipsized === false &&
        c.labelClippedBox === false &&
        c.clipped === false &&
        c.labelTextWidth <= c.labelBoxWidth + 1,
    ),
    overview.map((c) => ({ label: c.label, ellipsized: c.labelEllipsized, clipped: c.clipped, text: c.labelTextWidth, box: c.labelBoxWidth })),
  )
  check(
    scope,
    'R66-3E 8 个 KPI 格内容不截断、不裁剪（加大字号后仍未溢出）',
    stats.every((c) => c.contentEllipsized === false && c.clipped === false && c.labelEllipsized === false),
    stats.filter((c) => c.contentEllipsized || c.clipped || c.labelEllipsized).map((c) => c.label),
  )
  check(
    scope,
    'R66-3E 本段带单元格不截断、不裁剪（标签 20px 仍放得下）',
    shifts.every((c) => c.clipped === false && c.labelEllipsized === false && c.valueEllipsized === false),
    shifts.filter((c) => c.clipped || c.labelEllipsized || c.valueEllipsized).map((c) => c.label),
  )
  check(
    scope,
    'R66-3E 三张表**完整显示**：无被切成半行 + 至少 4 行完整可见 + 表头/正文不截断',
    tables.length === 3 &&
      tables.every(
        (t) =>
          t.partialRows === 0 &&
          t.dataRowsFullyVisible >= 4 &&
          t.dataRowCount >= 4 &&
          t.frozenHeadersFit === true &&
          t.bodyEllipsized === false,
      ),
    tables.map((t) => ({
      dataRows: t.dataRowCount,
      fullyVisible: t.dataRowsFullyVisible,
      needScroll: t.dataRowsBelow,
      partialRows: t.partialRows,
      padRows: t.padRowCount,
      rowHeight: t.rowHeight,
      wrapperClient: t.wrapperClientHeight,
      verticalClip: t.verticalClip,
      horizontalClip: t.horizontalClip,
      frozenHeadersFit: t.frozenHeadersFit,
      frozenHeadersOverContentBox: t.headers.filter((h) => h.contentBoxOverflow).map((h) => h.text),
      timeHeaderScroll: t.timeHeaderScroll,
      timeHeaderScroll: t.timeHeaderScroll,
      bodyEllipsized: t.bodyEllipsized,
    })),
  )
  check(
    scope,
    'R66-3E 页面无整体滚动（加大字号后没有把画布撑破）',
    zd.rootScroll.x === 0 && zd.rootScroll.y === 0 && zd.docScroll.x === 0 && zd.docScroll.y === 0,
    { root: zd.rootScroll, doc: zd.docScroll },
  )
}

/* ------------------------------------------------------------------ 起服务 */

const fixture = await startR65FixtureServer(FIXTURE_PORT)
console.log(`[r66] fixture: ${fixture.url}`)
const vite = SERVER_MODE === 'dist'
  ? spawn('node', ['server.cjs'], {
      cwd: process.cwd(),
      /* `server.cjs` 把 /api 反代到 BACKEND_URL（默认真实后端）——这里指向 fixture，静态资源用刚构建的 dist。 */
      env: { ...process.env, PORT: String(VITE_PORT), BACKEND_URL: fixture.url, DIST_DIR: 'dist' },
      stdio: 'ignore',
    })
  : spawn(
      'npx',
      ['vite', '--port', String(VITE_PORT), '--strictPort', '--host', '127.0.0.1'],
      { cwd: process.cwd(), env: { ...process.env, VITE_DEV_PROXY_TARGET: fixture.url }, stdio: 'ignore' },
    )
console.log(`[r66] server: ${SERVER_MODE} @ ${VITE_PORT}`)
const BASE = `http://127.0.0.1:${VITE_PORT}`

try {
  const deadline = Date.now() + 60_000
  let ready = false
  while (Date.now() < deadline) {
    if (vite.exitCode !== null) throw new Error(`${SERVER_MODE} server 提前退出（code ${vite.exitCode}）`)
    try {
      /* dist 模式没有 /login 路由（SPA 回退），用首页探测。 */
      const response = await fetch(`${BASE}${SERVER_MODE === 'dist' ? '/' : '/login'}`)
      if (response.ok) {
        ready = true
        break
      }
    } catch {
      /* 还在启动 */
    }
    await new Promise((resolvePromise) => setTimeout(resolvePromise, 250))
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

      /*
       * 常规工序名：排版契约主场景。
       * ⚠️ takt 必须跑两档（R68）：`fetchZeroDefectSnapshot` 会校验快照粒度，后端按节拍返回不同粒度的时段，
       *    而时段列变多正是「节拍切 5 后时段表头越出格子」的现场。fixture 也会按 `?taktMinutes=` 换粒度。
       */
      for (const takt of [10, 5]) {
        await page.goto(`${BASE}/zero-defect?routeId=FIXTURE_ZD_SHORT&taktMinutes=${takt}`, { waitUntil: 'domcontentloaded' })
        await page.waitForSelector('.overview-metric-card', { timeout: 30_000 })
        await page.waitForTimeout(4000)
        const zd = await page.evaluate(ZD_TYPE_PROBE)
        report.scopes[`${scope}@takt${takt}`] = { zeroDefect: zd }
        await page.screenshot({ path: `${OUT}/${scope}-takt${takt}-zero-defect.png` })
        assertTypography(`${scope} takt=${takt}`, zd)
      }

      /* 超长工序名：字号加大后**更不能**被截断（护栏）。 */
      await page.goto(`${BASE}/zero-defect?routeId=FIXTURE_ZD_LONG`, { waitUntil: 'domcontentloaded' })
      await page.waitForSelector('.overview-metric-card', { timeout: 30_000 })
      await page.waitForTimeout(4000)
      const zdLong = await page.evaluate(ZD_TYPE_PROBE)
      report.scopes[`${scope}@long`] = { zeroDefectLong: zdLong }
      await page.screenshot({ path: `${OUT}/${scope}-zero-defect-long.png` })
      check(
        scope,
        'R66-3E 超长工序名下三张表仍完整显示（正文不截断、无纵向裁剪、≥4 行）',
        zdLong.tables.length === 3 &&
          zdLong.tables.every(
            (t) => t.bodyEllipsized === false && t.partialRows === 0 && t.dataRowsFullyVisible >= 4,
          ),
        zdLong.tables.map((t) => ({
          bodyEllipsized: t.bodyEllipsized,
          dataRows: t.dataRowCount,
          fullyVisible: t.dataRowsFullyVisible,
          partialRows: t.partialRows,
        })),
      )

      check(scope, `${scope} 无 console error / page error`, consoleErrors.length === 0 && pageErrors.length === 0, {
        consoleErrors: consoleErrors.slice(0, 3),
        pageErrors: pageErrors.slice(0, 3),
      })
      await context.close()
    }

    /* 跨档一致性：四档是同一张 2560×1440 画布的等比缩放 → **排版必须逐档完全相同**（「分辨率适配」）。 */
    const fields = [
      ['概览卡 标签/数值字号', (s) => s.zeroDefect.overviewCards.map((c) => `${c.labelFont.size}/${c.valueFont.size}`).join(',')],
      ['KPI 格 标签/数值字号', (s) => s.zeroDefect.statCells.map((c) => `${c.labelFont.size}/${c.valueFont.size}`).join(',')],
      ['本段带 标签/数值字号', (s) => s.zeroDefect.shiftCells.map((c) => `${c.labelFont.size}/${c.valueFont.size}`).join(',')],
      ['表格 表头/正文字号', (s) => s.zeroDefect.tables.map((t) => `${t.headerFont.size}/${t.bodyFont.size}`).join(',')],
      ['时段表头 字号/最宽文字/格宽', (s) => s.zeroDefect.tables.map((t) => `${t.timeHeaderFont.size}/${t.timeHeaderWidest}/${t.timeCellWidth}`).join(',')],
      ['时段表头 内边距', (s) => s.zeroDefect.tables.map((t) => `${t.timeHeaderPadL}/${t.timeHeaderPadR}`).join(',')],
      ['相邻时段标签间隙', (s) => s.zeroDefect.tables.map((t) => (t.timeCellWidth - t.timeHeaderWidest).toFixed(1)).join(',')],
      ['时段表头/数字 字距(em)', (s) => s.zeroDefect.tables.map((t) => `${t.timeHeaderLetterEm}/${t.timeBodyLetterEm}`).join(',')],
      ['时段表头对齐/透明格数', (s) => `${s.zeroDefect.tables[0].timeHeaderAlign}:${s.zeroDefect.tables.map((t) => t.transparentTimeCells).join(',')}`],
      ['时段表头 CSS 回退值', (s) => s.zeroDefect.tables.map((t) => (t.timeHeaderFallback ? `${t.timeHeaderFallback.font}/${t.timeHeaderFallback.widest}` : 'null')).join(',')],
      ['冻结列表头 净空', (s) => s.zeroDefect.tables.map((t) => t.headers.map((h) => h.gutter).join('/')).join(',')],
      ['icon 相对标签位置', (s) => s.zeroDefect.statCells.map((c) => `${c.iconBeforeLabel}/${c.iconSameRow}`).join(',')],
      ['上段与中段实测行距', (s) => s.zeroDefect.gap.measuredUpperBandGap],
      ['表格完整可见行数', (s) => s.zeroDefect.tables.map((t) => t.dataRowsFullyVisible).join(',')],
      ['表格数据行数/行高', (s) => s.zeroDefect.tables.map((t) => `${t.dataRowCount}@${t.rowHeight}`).join(',')],
    ]
    for (const takt of [10, 5]) {
      for (const [label, pick] of fields) {
        const keys = SCOPES.filter((scope) => report.scopes[`${scope}@takt${takt}`])
        const values = keys.map((scope) => pick(report.scopes[`${scope}@takt${takt}`]))
        check(
          'crossViewport',
          `takt=${takt} 四档视口「${label}」一致`,
          keys.length === SCOPES.length && new Set(values.map(String)).size === 1 && values.every((v) => v !== null && v !== undefined),
          { values },
        )
      }
    }
    /*
     * 跨节拍一致性（R68 核心回归）：时段列数从 55 变 110，但格宽/字号契约必须**一模一样**。
     * 旧 bug 正是这里不一致（takt=10 → 15px 放得下；takt=5 → 19px 越出格子）。
     */
    for (const scope of SCOPES) {
      const a = report.scopes[`${scope}@takt10`]
      const b = report.scopes[`${scope}@takt5`]
      if (!a || !b) continue
      const pickFont = (entry) => entry.zeroDefect.tables.map((t) => t.timeHeaderFont.size).join(',')
      const pickCell = (entry) => entry.zeroDefect.tables.map((t) => t.timeCellWidth).join(',')
      const pickFit = (entry) => entry.zeroDefect.tables.map((t) => `${t.timeHeaderWidest}+4<=${t.timeCellWidth}`).join(',')
      check(
        'crossTakt',
        `${scope}「时段表头字号」takt=5 与 takt=10 相同`,
        pickFont(a) === pickFont(b),
        { takt10: pickFont(a), takt5: pickFont(b) },
      )
      check('crossTakt', `${scope}「时段格宽」takt=5 与 takt=10 相同`, pickCell(a) === pickCell(b), {
        takt10: pickCell(a),
        takt5: pickCell(b),
      })
      check('crossTakt', `${scope}「时段表头不越格」takt=5 与 takt=10 一致`, pickFit(a) === pickFit(b), {
        takt10: pickFit(a),
        takt5: pickFit(b),
      })
      const timeCounts = {
        takt10: a.zeroDefect.tables.map((t) => t.timeHeaderCount).join(','),
        takt5: b.zeroDefect.tables.map((t) => t.timeHeaderCount).join(','),
      }
      check(
        'crossTakt',
        `${scope} 场景确实变了（takt=5 时段列数 > takt=10，否则这个回归是空的）`,
        Number(timeCounts.takt5.split(',')[0]) > Number(timeCounts.takt10.split(',')[0]),
        timeCounts,
      )
    }
  } finally {
    await browser.close()
  }
} catch (error) {
  console.error('验收中断：', error)
  failures += 1
} finally {
  vite.kill('SIGTERM')
  await once(vite, 'exit').catch(() => {})
  await new Promise((resolvePromise) => fixture.server.close(resolvePromise))
}

report.finishedAt = new Date().toISOString()
report.failures = failures
report.serverMode = SERVER_MODE
writeFileSync(`${OUT}/report.json`, JSON.stringify(report, null, 1))
console.log(`\n=== R66-3/R68 排版验收（${SERVER_MODE}）：${failures === 0 ? 'ALL PASS' : `${failures} FAILED`}（${OUT}/report.json）===`)
process.exit(failures === 0 ? 0 : 1)
