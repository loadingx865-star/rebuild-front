/**
 * KBN-15 板测制程段测试状态监控看板 —— 0926 UAT 问题自测（问题级断言 + 自查报告）。
 *
 * 覆盖 0926《制造制造看板重构_问题_0926.xlsx》里 6 条板测问题：
 *   R1 样式布局与原型差异大        → 结构断言（左栏三段 + 主表 11 列 + 良率环内文字）
 *   R2 使用率变色未按帆软要求      → 射频头 <30 红 / 30–39 橙 / ≥40 绿；顶针 <5 绿 / 5–9 橙 / ≥10 红
 *   R3 空使用率显示为空            → 无射频头/顶针时渲染 `-` 且不着色
 *   R4 最新在右、开班不足 20 左对齐 → 20 格且空位只在左侧、最新在最右
 *   R5 照片显示不全 / 首尾行不全    → object-fit: contain 且整图可见；首行与可见末行不被裁切
 *   R6 工单编号两行                → white-space: normal，单元格无横向溢出
 *   R7 岗位资源/测试总数重叠        → 岗位资源 ellipsis + title 全称；相邻列不被挤压
 *
 * 用法：
 *   node scripts/acceptance/kbn15-issues.mjs <baseUrl> [--mode=明细版] [--mock]
 *   ACC_USER=admin ACC_PASS=*** node scripts/acceptance/kbn15-issues.mjs http://127.0.0.1:4180 \
 *     --route='KBN15_LCT_MESSMT~23T05'
 *
 * 退出码 0 = 全部通过；1 = 有失败项（失败项打印 [FAIL]）。
 */
import assert from 'node:assert/strict'
import { arg, baseUrl, launch, login, VIEWPORTS } from './lib.mjs'

const BASE = process.argv[2] ?? baseUrl()
const MODE = arg('mode', '明细版')
const MOCK = arg('mock', '') === 'true' || process.argv.includes('--mock')
const ROUTE = arg('route', 'hz~23T05')
const VIEWPORT_NAME = arg('viewport', '2k')
const account = process.env.ACC_USER ?? 'admin'
const password = process.env.ACC_PASS
if (!MOCK && !password) throw new Error('ACC_PASS 未设置（口令只从环境变量读取）')
if (!VIEWPORTS[VIEWPORT_NAME]) throw new Error(`未知视口 ${VIEWPORT_NAME}（可选 ${Object.keys(VIEWPORTS).join('/')}）`)

const { browser, page, state } = await launch({ viewport: VIEWPORTS[VIEWPORT_NAME] })
const failures = []
/** 断言包装：失败只记录，最后统一退出码（一次跑完拿到全部问题）。 */
function check(label, fn) {
  try {
    fn()
    console.log(`[PASS] ${label}`)
  } catch (error) {
    failures.push(`${label}: ${error.message}`)
    console.log(`[FAIL] ${label}: ${error.message}`)
  }
}

try {
  if (MOCK) {
    await page.goto(`${BASE}/login`, { waitUntil: 'domcontentloaded' })
    await page.evaluate(() => window.localStorage.setItem('mioc-auth-snapshot', JSON.stringify({
      token: 'mock-token', scopeSelected: true, activeScope: {}, userProfile: { displayName: 'Mock', permissions: [] },
    })))
  } else {
    await login(page, BASE, account, password)
  }
  await page.goto(`${BASE}/board-test-status?routeId=${encodeURIComponent(ROUTE)}&mode=${encodeURIComponent(MODE)}`, {
    waitUntil: 'domcontentloaded',
    timeout: 60000,
  })
  await page.waitForFunction(() => !!document.querySelector('.tech-dashboard') || !!document.querySelector('.dashboard-error'), null, { timeout: 30000 }).catch(() => {})
  await page.waitForTimeout(3000)

  const metrics = await page.evaluate(() => {
    const rect = (el) => { if (!el) return null; const r = el.getBoundingClientRect(); return { x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.width), h: Math.round(r.height) } }
    const rows = [...document.querySelectorAll('.board-test-status-table tbody tr:not(.empty-row)')]
    const firstRow = rows[0]
    const table = document.querySelector('.board-test-status-table')
    const wrapper = table?.parentElement
    const squares = firstRow ? [...firstRow.querySelectorAll('.history-squares .square')] : []
    const squareClass = (node) => node.className.replace(/\bsquare\b/, '').trim()
    const modelCells = rows.map((row) => row.querySelector('td.model-name')).filter(Boolean)
    const processCells = rows.map((row) => row.querySelector('td:nth-child(5)')).filter(Boolean)
    const staffCards = [...document.querySelectorAll('.detail-staff-card')].map((card) => ({
      img: rect(card.querySelector('img')),
      natural: (() => {
        const img = card.querySelector('img')
        return img ? { w: img.naturalWidth, h: img.naturalHeight, complete: img.complete } : null
      })(),
      objectFit: (() => {
        const img = card.querySelector('img')
        return img ? getComputedStyle(img).objectFit : null
      })(),
      copyText: [...card.querySelectorAll('.detail-staff-copy > *')].map((n) => n.textContent.trim()),
    }))
    const modelClip = modelCells.map((cell) => {
      const style = getComputedStyle(cell)
      return {
        text: cell.textContent.trim(),
        clientWidth: cell.clientWidth,
        scrollWidth: cell.scrollWidth,
        ellipsis: style.textOverflow === 'ellipsis' && style.overflow === 'hidden',
        title: cell.getAttribute('title'),
      }
    })
    // 工序列必须容纳最长真实工序码（真实后端实测 DJCHECK=7 字符，标签宽 107px）。
    // Mock 只有 CAL/RFT/MBT/BOX，所以这里注入一个长工序码再量。
    const firstProcessTag = processCells[0]?.querySelector('.rft-tag')
    let injectedProcessTag = null
    if (firstProcessTag) {
      const original = firstProcessTag.textContent
      firstProcessTag.textContent = 'DJCHECK'
      injectedProcessTag = {
        text: 'DJCHECK',
        clientWidth: processCells[0].clientWidth,
        scrollWidth: processCells[0].scrollWidth,
      }
      firstProcessTag.textContent = original
    }
    return {
      href: location.href,
      table: rect(table),
      wrapper: rect(wrapper),
      tableWidth: table ? table.scrollWidth : 0,
      wrapperWidth: wrapper ? wrapper.clientWidth : 0,
      rowCount: rows.length,
      virtualRowHeight: rows[0] ? rows[0].getBoundingClientRect().height : 0,
      squareCount: squares.length,
      emptyIndexes: squares.map((node, index) => (squareClass(node).includes('square-empty') ? index : -1)).filter((index) => index >= 0),
      filledIndexes: squares.map((node, index) => (squareClass(node).includes('square-empty') ? -1 : index)).filter((index) => index >= 0),
      usage: rows.slice(0, 40).map((row) => {
        const cells = [...row.querySelectorAll('td')]
        const rf = cells[9]
        const thimble = cells[10]
        const ng = cells[7]?.querySelector('.failure-value')
        return {
          rf: rf ? { text: rf.textContent.trim(), cls: rf.className } : null,
          thimble: thimble ? { text: thimble.textContent.trim(), cls: thimble.className } : null,
          ng: ng ? { text: ng.textContent.trim(), cls: ng.className } : null,
        }
      }),
      orderCell: (() => {
        const cell = document.querySelector('.detail-orders-body-table tbody tr td.work-order-no')
        if (!cell) return null
        const style = getComputedStyle(cell)
        return { text: cell.textContent.trim(), whiteSpace: style.whiteSpace, clientWidth: cell.clientWidth, scrollWidth: cell.scrollWidth }
      })(),
      orderColumnAlign: (() => {
        const heads = [...document.querySelectorAll('.detail-orders-head-table thead th')]
        const cells = [...document.querySelectorAll('.detail-orders-body-table tbody tr:first-child td')]
        if (heads.length === 0 || heads.length !== cells.length) return null
        const drift = heads.map((th, index) => +(th.getBoundingClientRect().left - cells[index].getBoundingClientRect().left).toFixed(2))
        const scroll = document.querySelector('.detail-orders-body-scroll')
        return {
          labels: heads.map((th) => th.textContent.trim()),
          drift,
          maxDrift: Math.max(...drift.map(Math.abs)),
          scrollbar: scroll ? scroll.offsetWidth - scroll.clientWidth : null,
        }
      })(),
      /* 表头文字装不下时会把 `.detail-orders-table-wrap` 变成可横向滚动（还会吃掉高度、切行）。 */
      ordersWrapOverflowX: (() => {
        const wrap = document.querySelector('.detail-orders-table-wrap')
        return wrap ? wrap.scrollWidth - wrap.clientWidth : null
      })(),
      panelRect: rect(document.querySelector('.data-panel')),
      wrapperRect: rect(wrapper),
      wrapperScrollTop: wrapper ? wrapper.scrollTop : null,
      scrollPaddingTop: wrapper ? getComputedStyle(wrapper).scrollPaddingTop : null,
      theadRect: rect(document.querySelector('.board-test-status-table thead')),
      firstRowRect: rect(firstRow),
      lastVisibleRowRect: rows.length ? rect(rows[Math.min(rows.length, 20) - 1]) : null,
      gauges: [...document.querySelectorAll('.yield-gauge-card')].map((card) => ({
        canvas: rect(card.querySelector('canvas')),
        caption: card.querySelector('figcaption')?.textContent ?? null,
        captionCount: card.querySelectorAll('figcaption').length,
      })),
      gaugeLabelled: [...document.querySelectorAll('.yield-gauge-card')].length,
      staffCount: staffCards.length,
      staffCards,
      modelClip,
      processOverflow: processCells.map((cell) => ({ text: cell.textContent.trim(), clientWidth: cell.clientWidth, scrollWidth: cell.scrollWidth })),
      injectedProcessTag,
      docOverflowX: document.documentElement.scrollWidth - document.documentElement.clientWidth,
      headers: [...document.querySelectorAll('.board-test-status-table thead th')].map((th) => ({
        text: th.textContent.trim(), clientWidth: th.clientWidth, scrollWidth: th.scrollWidth,
      })),
      legend: document.querySelector('.table-legend')?.textContent.replace(/\s+/g, ' ').trim() ?? null,
      panelHeights: [...document.querySelectorAll('.detail-panel')].map((panel) => Math.round(panel.getBoundingClientRect().height)),
    }
  })

  // ── R1 结构（原型 04 明细版/简化版） ──────────────────────────────────────────
  check('R1 表面宽度 = 容器宽度（无横向溢出）', () => {
    assert.equal(metrics.tableWidth, metrics.wrapperWidth, `table=${metrics.tableWidth} wrapper=${metrics.wrapperWidth}`)
  })
  check('R1 11 列表头完整且不被裁切', () => {
    assert.equal(metrics.headers.length, 11)
    for (const header of metrics.headers) {
      assert.ok(header.scrollWidth <= header.clientWidth + 1, `表头「${header.text}」被裁切 ${header.scrollWidth}/${header.clientWidth}`)
    }
  })
  check('R1 图例三项齐全（通过/失败/最近二十次测试）', () => {
    assert.match(metrics.legend ?? '', /通过/)
    assert.match(metrics.legend ?? '', /失败/)
    assert.match(metrics.legend ?? '', /最近二十次测试/)
  })
  const isDetail = MODE === '明细版'
  check('R1 明细版三段左栏（产值分析/工单明细/当班人员）', () => {
    if (!isDetail) {
      assert.equal(metrics.panelHeights.length, 0, '简化版不应渲染左侧产值/工单/人员栏')
      return
    }
    assert.equal(metrics.panelHeights.length, 3, `明细版应有三段左栏，实际 ${metrics.panelHeights.length}`)
  })
  check('R1 良率环：名称与数值都在环内（无环下 figcaption）', () => {
    if (!isDetail) return
    assert.equal(metrics.gauges.length, 2)
    for (const gauge of metrics.gauges) {
      assert.equal(gauge.captionCount, 0, '良率环下不应再有 figcaption（原型把名称放在环内）')
      // 阈值按最小视口（hd = 0.5 倍画布）取值：2560 画布下 232px 环 → 116px 视觉高度。
      assert.ok(
        gauge.canvas && gauge.canvas.w >= 100 && gauge.canvas.h >= 100,
        `良率环画布过小 ${JSON.stringify(gauge.canvas)}`,
      )
    }
  })

  // ── R2/R3 使用率变色 + 空值 ────────────────────────────────────────────────
  /*
   * 用户 2026-09-28 裁定：射频头 / 顶针使用率（= 最新一次 SQTY ÷ FREQUENCY_STD，后端按当前日期算好，
   * 适配器已把 0–1 归一成 0–100）两列共用同一档：≥98 红 / 80–97.99 黄 / <80 不着色。
   */
  check('R2 射频头使用率分档（≥98 红 / 80–97.99 黄 / <80 不着色）', () => {
    let graded = 0
    for (const row of metrics.usage) {
      const value = Number.parseFloat(String(row.rf?.text ?? '').replace('%', ''))
      if (!Number.isFinite(value)) continue
      graded += 1
      const expected = value >= 98 ? 'usage-rate-critical' : value >= 80 ? 'usage-rate-warning' : ''
      assert.equal(row.rf.cls, expected, `${row.rf.text} → ${row.rf.cls}，期望 ${expected}`)
    }
    assert.ok(graded > 0, '样本里没有射频头使用率数据')
  })
  check('R2 顶针使用率分档（≥98 红 / 80–97.99 黄 / <80 不着色，与射频头同口径）', () => {
    let graded = 0
    for (const row of metrics.usage) {
      const value = Number.parseFloat(String(row.thimble?.text ?? '').replace('%', ''))
      if (!Number.isFinite(value)) continue
      graded += 1
      const expected = value >= 98 ? 'usage-rate-critical' : value >= 80 ? 'usage-rate-warning' : ''
      assert.equal(row.thimble.cls, expected, `${row.thimble.text} → ${row.thimble.cls}，期望 ${expected}`)
    }
    assert.ok(graded > 0, '样本里没有顶针使用率数据')
  })
  /* NG次数分档（用户 2026-09-28 裁定）：≥5 红 / 3–4 黄 / 其余不着色（0 走 is-zero 灰）。 */
  check('R2 NG次数分档（≥5 红 / 3–4 黄 / 其余不着色）', () => {
    let graded = 0
    for (const row of metrics.usage) {
      if (!row.ng) continue
      const value = Number.parseInt(String(row.ng.text).replace(/[^\d]/g, ''), 10)
      if (!Number.isFinite(value)) continue
      graded += 1
      const expected = value >= 5
        ? 'failure-value ng-count-critical'
        : value >= 3
          ? 'failure-value ng-count-warning'
          : value === 0
            ? 'failure-value is-zero'
            : 'failure-value'
      assert.equal(row.ng.cls, expected, `${row.ng.text} → ${row.ng.cls}，期望 ${expected}`)
    }
    assert.ok(graded > 0, '样本里没有 NG次数 数据')
  })
  check('R3 无射频头/顶针时渲染 "-" 且不着色', () => {
    const empty = metrics.usage.filter((row) => row.rf?.text === '-' || row.thimble?.text === '-')
    assert.ok(empty.length > 0, '样本里没有空使用率（无法验证 0926 的 "-" 约定）')
    for (const row of empty) {
      if (row.rf?.text === '-') assert.equal(row.rf.cls, '', '空射频头不应带颜色档位')
      if (row.thimble?.text === '-') assert.equal(row.thimble.cls, '', '空顶针不应带颜色档位')
    }
  })

  // ── R4 20 格状态灯 ────────────────────────────────────────────────────────
  check('R4 每行固定 20 格且空位只在左侧、最新在最右', () => {
    assert.equal(metrics.squareCount, 20, `状态灯格数 = ${metrics.squareCount}`)
    if (metrics.emptyIndexes.length && metrics.filledIndexes.length) {
      const lastEmpty = Math.max(...metrics.emptyIndexes)
      const firstFilled = Math.min(...metrics.filledIndexes)
      assert.ok(lastEmpty < firstFilled, `空位应全部在左侧（空 ${lastEmpty} / 实 ${firstFilled}）`)
      assert.equal(Math.max(...metrics.filledIndexes), 19, '最新一条应在最右（index 19）')
    }
  })

  // ── R5 照片 / 首尾行 ──────────────────────────────────────────────────────
  check('R5 人员照片完整显示（contain 且原图已加载）', () => {
    if (!isDetail) {
      assert.equal(metrics.staffCards.length, 0, '简化版不应渲染人员卡片')
      return
    }
    assert.ok(metrics.staffCards.length > 0, '明细版应渲染当班人员卡片')
    for (const card of metrics.staffCards) {
      if (!card.img) continue
      assert.equal(card.objectFit, 'contain', '人员照片必须 contain（0926 第 4 条：照片显示不全）')
      assert.ok(card.natural && card.natural.complete && card.natural.w > 0, '人员照片未加载完成，无法判断是否完整显示')
    }
  })
  check('R5 首行不被粘性表头盖住（scroll-snap 不吸附到半行）', () => {
    /*
     * 0926 第 4 条「首、尾行显示不全」的真根因：简化版没传 targetBodyRowCount 时，
     * row-snap 用视觉像素写 `--detail-table-scroll-padding-top`，浏览器按错误的
     * scroll-padding 吸附 → `.table-wrapper` 停在 scrollTop 15/28/29（FHD/WXGA/HD 实测），
     * 首行被 thead 盖掉一半。所以必须断言「首行顶边 ≥ 表头底边」，不能只比面板。
     */
    assert.ok(metrics.firstRowRect, '没有数据行')
    assert.ok(metrics.theadRect, '没有表头')
    assert.ok(
      metrics.firstRowRect.y >= metrics.theadRect.y + metrics.theadRect.h - 1,
      `首行顶边 ${metrics.firstRowRect.y} 低于表头底边 ${metrics.theadRect.y + metrics.theadRect.h}`,
    )
    assert.equal(Math.round(metrics.wrapperScrollTop), 0, `表格容器不应被吸附到半行（scrollTop=${metrics.wrapperScrollTop}）`)
  })
  check('R5 末行不超出表格容器底部（不被裁一半）', () => {
    if (!metrics.lastVisibleRowRect || !metrics.wrapperRect) return
    assert.ok(
      metrics.lastVisibleRowRect.y + metrics.lastVisibleRowRect.h <= metrics.wrapperRect.y + metrics.wrapperRect.h + 1,
      `第 20 行底部 ${metrics.lastVisibleRowRect.y + metrics.lastVisibleRowRect.h} 超出容器底部 ${metrics.wrapperRect.y + metrics.wrapperRect.h}`,
    )
  })

  // ── R6 工单编号两行 ───────────────────────────────────────────────────────
  if (metrics.orderCell) {
    check('R6 工单编号可折行且不撑破单元格', () => {
      assert.equal(metrics.orderCell.whiteSpace, 'normal', '工单编号必须允许换行（全局 th/td nowrap 需被覆盖）')
      assert.ok(
        metrics.orderCell.scrollWidth <= metrics.orderCell.clientWidth + 1,
        `工单编号横向溢出 ${metrics.orderCell.scrollWidth}/${metrics.orderCell.clientWidth}`,
      )
    })
  }

  // ── R8 工单明细：表头列与数据列对齐（表体自带纵向滚动条，不得吃掉表头宽度） ──
  if (metrics.orderColumnAlign) {
    check('R8 工单明细表头列与数据列逐列对齐', () => {
      assert.ok(
        metrics.orderColumnAlign.maxDrift <= 1,
        `表头/数据列错位：${metrics.orderColumnAlign.labels.join('/')} → 最大偏移 ${metrics.orderColumnAlign.maxDrift}px`
          + `（表体滚动条 ${metrics.orderColumnAlign.scrollbar}px，drift=${JSON.stringify(metrics.orderColumnAlign.drift)}）`,
      )
    })
    check('R8 工单明细面板不出现横向滚动（表头文字必须装得下）', () => {
      assert.ok(
        metrics.ordersWrapOverflowX != null && metrics.ordersWrapOverflowX <= 1,
        `表头溢出 ${metrics.ordersWrapOverflowX}px：表头=${metrics.orderColumnAlign.labels.join('/')}`
          + '（列宽改小/表头文案改长前先按实测文字宽重算）',
      )
    })
  }

  // ── R7 岗位资源 / 相邻列不重叠 ─────────────────────────────────────────────
  /*
   * 岗位资源列改用与「测试状态(2H内最近20次)」同一套浮层（2026-09-28 用户要求），
   * 不再是原生 title；这里真悬停一次，把浮层文本与格子文本对上。
   */
  const modelTooltip = await (async () => {
    const cells = page.locator('.board-test-status-table td.model-name')
    if ((await cells.count()) === 0) return null
    const cell = cells.first()
    const expected = ((await cell.textContent()) ?? '').trim()
    await cell.hover()
    await page.waitForTimeout(250)
    const tip = page.locator('.history-tooltip')
    if ((await tip.count()) === 0) return { expected, text: null, wide: false }
    return {
      expected,
      text: ((await tip.first().textContent()) ?? '').replace(/\s+/g, ' ').trim(),
      wide: ((await tip.first().getAttribute('class')) ?? '').includes('is-wide-label'),
    }
  })()

  check('R7 岗位资源列超长走省略号 + 同款浮层给出全称', () => {
    for (const cell of metrics.modelClip) {
      if (cell.scrollWidth > cell.clientWidth) {
        assert.ok(cell.ellipsis, `「${cell.text}」被裁切但没有省略号`)
      }
    }
    assert.ok(modelTooltip, '没有岗位资源单元格样本')
    assert.ok(modelTooltip.text, '悬停岗位资源格没有出现浮层（.history-tooltip）')
    assert.ok(modelTooltip.wide, '岗位资源浮层缺少 is-wide-label（「岗位资源」4 字标签列会折行）')
    assert.ok(
      modelTooltip.text.includes(modelTooltip.expected),
      `浮层未给出完整岗位资源：期望包含「${modelTooltip.expected}」，实际「${modelTooltip.text}」`,
    )
    assert.ok(
      !metrics.modelClip.some((cell) => cell.title),
      '岗位资源格不应再有原生 title（会与浮层双重提示）',
    )
  })
  check('R7 工序列标签不溢出到相邻列（注入长工序码 DJCHECK 实测）', () => {
    assert.ok(metrics.injectedProcessTag, '没有可注入的工序列样本')
    assert.ok(
      metrics.injectedProcessTag.scrollWidth <= metrics.injectedProcessTag.clientWidth + 1,
      `工序「DJCHECK」溢出 ${metrics.injectedProcessTag.scrollWidth}/${metrics.injectedProcessTag.clientWidth}`,
    )
    for (const cell of metrics.processOverflow) {
      assert.ok(cell.scrollWidth <= cell.clientWidth + 1, `工序「${cell.text}」溢出 ${cell.scrollWidth}/${cell.clientWidth}`)
    }
  })
  check('R7 页面无横向滚动', () => {
    assert.equal(metrics.docOverflowX, 0)
  })

  const consoleErrors = state.consoleErrors.filter((text) => !/503|429|personnel-photos/.test(text))
  check('无 console 错误（503 预热 / 头像 404 除外）', () => {
    assert.equal(consoleErrors.length, 0, consoleErrors.slice(0, 3).join(' | '))
  })

  console.log(`\n模式=${MODE} 路由=${ROUTE} 行数=${metrics.rowCount} 视口=${VIEWPORT_NAME}`)
  console.log(`失败项 ${failures.length} 个`)
  if (failures.length) {
    for (const failure of failures) console.log(`  - ${failure}`)
  }
  process.exitCode = failures.length ? 1 : 0
} finally {
  await browser.close().catch(() => {})
}
