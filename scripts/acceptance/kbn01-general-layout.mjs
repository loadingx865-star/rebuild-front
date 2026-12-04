#!/usr/bin/env node
/** Mock-only browser regression: general line alignment, module toggles and adaptive bars.
 * --base supports mock dev/production. Screenshots stay outside Git by default.
 */
import assert from 'node:assert/strict'
import { mkdirSync, writeFileSync } from 'node:fs'
import { resolveChromium, resolvePlaywright, VIEWPORTS } from './lib.mjs'
const arg = (key, fallback) =>
  process.argv.find((value) => value.startsWith(`--${key}=`))?.slice(key.length + 3) ?? fallback
const base = arg('base', 'http://127.0.0.1:5190')
const out = arg('out', '/tmp/kbn01-general-layout')
const scopes = arg('viewports', '2k,fhd,wxga,hd').split(',')
const cases = [
  ['SMT', '34S06'],
  ['SMT', '24S04'],
  ['TEST', '34T03'],
  ['预组段', '33GL4'],
  ['组装', '33FL7'],
  ['维修', '22F03'],
  ['二测', '23C06'],
  ['包装', '22P03'],
]
const selected =
  arg('cases', 'all') === 'all'
    ? cases
    : cases.filter(([processSection]) => arg('cases', '').split(',').includes(processSection))
mkdirSync(out, { recursive: true })
const browser = await resolvePlaywright().chromium.launch({
  executablePath: resolveChromium(),
})
const report = []
function probe() {
  const root = document.querySelector('.production-dashboard.standard-line')
  // fill 模式允许横纵非等比缩放；竖向对齐必须使用纵向比例（含截图的 1920×945）。
  const scale = root.getBoundingClientRect().height / root.offsetHeight
  const box = (selector) => {
    const el = root.querySelector(selector)
    if (!el) return null
    const r = el.getBoundingClientRect()
    return {
      top: r.top,
      bottom: r.bottom,
      height: r.height,
      clientHeight: el.clientHeight,
      scrollHeight: el.scrollHeight,
    }
  }
  const viewport = root.querySelector('.station-table-viewport')
  const vp = root.querySelector('.horizontal-scrolling-chart__viewport')
  return {
    scale,
    order: box('.order-panel'),
    hourly: box('.hourly-panel'),
    station: box('.station-panel'),
    table: box('.station-table-panel'),
    device: box('.device-panel'),
    right: box('.right-column'),
    left: box('.left-column'),
    point: box('.point-panel'),
    pointBody: box('.point-panel__body'),
    pointRow: box('.point-panel__body tr'),
    pointCount: root.querySelectorAll('.point-panel').length,
    leftPointCount: root.querySelectorAll('.left-column > .point-panel').length,
    rightPointCount: root.querySelectorAll('.right-column .point-panel').length,
    rightLast: box('.right-column > :last-child'),
    viewport: box('.station-table-viewport'),
    rows: [...viewport.querySelectorAll('tr')].map((el) => ({
      bottom: el.getBoundingClientRect().bottom,
    })),
    scroll: vp.scrollWidth - vp.clientWidth,
    fontSize: getComputedStyle(viewport.querySelector('td')).fontSize,
  }
}
function assertInspectionGeometry(data, visible = data.pointCount > 0) {
  assert.equal(data.pointCount, visible ? 1 : 0, '点检开关控制唯一一张点检表')
  assert.equal(data.leftPointCount, visible ? 1 : 0, '所有工段点检表必须位于左栏')
  assert.equal(data.rightPointCount, 0, '右栏不得渲染点检表')
  assert.ok(Math.abs(data.rightLast.bottom - data.right.bottom) <= 1, '右栏末个模块铺满，不保留点检占位')
  if (visible) {
    assert.ok(Math.abs(data.point.bottom - data.left.bottom) <= 1, '点检表必须贴齐左栏底部')
    assert.ok(Math.abs(data.pointRow.height - data.pointBody.height) <= 1, '点检单行撑满正文')
  }
}
function assertGeometry(data) {
  assertInspectionGeometry(data)
  assert.ok(Math.abs(data.hourly.bottom - data.order.bottom) <= 1, '小时图底部对齐工单')
  // 图二的统一基准：底部工序表170设计px、间隔12px；包装/二测不再额外扣点检区。
  assert.ok(Math.abs(data.station.bottom - (data.right.bottom - 182 * data.scale)) <= 1,
    '所有通用制程的工站图均须保留图二高度，不随点检位置改变')
  assert.ok(Math.abs(data.table.bottom - data.right.bottom) <= 1, '工序表铺满剩余高度')
  assert.equal(data.rows.length, 5, '保留表头和四行指标')
  assert.ok(data.rows.at(-1).bottom <= data.viewport.bottom + 1, '末行不得裁切')
  assert.ok(data.viewport.scrollHeight <= data.viewport.clientHeight + 1, '不得纵向溢出')
  assert.ok(parseFloat(data.fontSize) >= 18, '保留原字号')
}

function assertStableCenter(data, reference) {
  assertGeometry(data)
  for (const key of ['hourly', 'station', 'table'])
    assert.ok(
      Math.abs(data[key].top - reference[key].top) <= 1 &&
        Math.abs(data[key].bottom - reference[key].bottom) <= 1,
      `${key}在数据加载或模块显隐时不得改变高度和位置`,
    )
}

async function assertEmptyStationLayout(page, reference) {
  for (const scenario of ['capacity-empty', 'a8-empty']) {
    await page.evaluate((scenario) => {
      const response = JSON.parse(JSON.stringify(window.layoutResponse))
      // 产能尚未返回，但良率表已有数据；以及 A8 整体为空，均须保留同一布局。
      response.regions.a8.capacityRows = []
      if (scenario === 'a8-empty') response.regions.a8.rows = []
      window.layoutRenderer.props.apiMode = true
      window.layoutRenderer.props.response = response
    }, scenario)
    for (const flags of [
      {},
      { showEsd: false },
      { showEnvironment: false },
      { showEsd: false, showEnvironment: false, showTop3: false, showDeploymentPoint: false },
    ]) {
      await page.evaluate((flags) => {
        window.layoutRenderer.props.routeContext = { ...window.layoutContext, ...flags }
      }, flags)
      await page.waitForTimeout(160)
      assert.equal(
        await page.locator('.standard-line .station-chart').getAttribute('data-station-count'),
        '0',
        `${scenario}必须实际渲染空工站图`,
      )
      assertStableCenter(await page.evaluate(probe), reference)
    }
  }
  await page.evaluate(() => {
    window.layoutRenderer.props.apiMode = false
    window.layoutRenderer.props.response = window.layoutResponse
    window.layoutRenderer.props.routeContext = window.layoutContext
  })
  await page.waitForTimeout(160)
  assertStableCenter(await page.evaluate(probe), reference)
}

async function assertChartScenarios(page, screenshotPrefix) {
  const reference = await page.evaluate(probe)
  // Force the API rendering branch so 0–7 stations are never padded by mock-only demo rows.
  for (const count of [0, 1, 3, 8, 12]) {
    await page.evaluate((count) => {
      const response = JSON.parse(JSON.stringify(window.layoutResponse))
      response.regions.a8.rows = Array.from({ length: count }, (_, index) => ({
        ...window.layoutResponse.regions.a8.rows[
          index % window.layoutResponse.regions.a8.rows.length
        ],
        station: `工站${index + 1}`,
      }))
      response.regions.a8.capacityRows = response.regions.a8.rows
      window.layoutRenderer.props.apiMode = true
      window.layoutRenderer.props.response = response
    }, count)
    await page.waitForTimeout(160)
    assertStableCenter(await page.evaluate(probe), reference)
    const data = await page.evaluate(() => {
      const chart = document.querySelector('.standard-line .horizontal-scrolling-chart')
      const viewport = chart.querySelector('.horizontal-scrolling-chart__viewport')
      const axis = chart.querySelector('.horizontal-scrolling-chart__axis')
      const table = document.querySelector('.standard-line .station-table-viewport')
      const cell = table.querySelector('th')
      const initialCellLeft = cell.getBoundingClientRect().left
      const initialAxisLeft = axis.getBoundingClientRect().left
      viewport.scrollLeft = viewport.scrollWidth
      table.scrollLeft = table.scrollWidth
      return {
        count: Number(chart.dataset.itemCount),
        ratio:
          chart.querySelector('.horizontal-scrolling-chart__canvas').clientWidth /
          viewport.clientWidth,
        chartScroll: viewport.scrollLeft,
        tableScroll: table.scrollLeft,
        axisShift: axis.getBoundingClientRect().left - initialAxisLeft,
        frozenShift: cell.getBoundingClientRect().left - initialCellLeft,
      }
    })
    assert.equal(data.count, count, '工站数量必须完整保留')
    assert.ok(Math.abs(data.ratio - Math.max(1, count / 8)) < 0.01, '1–8站铺满，超8站按比例撑宽')
    assert.equal(data.axisShift, 0, '横滚时纵轴必须固定')
    if (count > 8) {
      assert.ok(data.chartScroll > 0 && data.tableScroll > 0, '图表和工序表可原生横滚')
      assert.ok(Math.abs(data.frozenShift) <= 1, '横滚后工序首列冻结')
    } else assert.equal(data.chartScroll, 0, '少量工站不得撑宽视口')
    await page.screenshot({
      path: `${screenshotPrefix}-stations-${count}.png`,
    })
  }
  for (const [hours, target] of [
    [1, 8],
    [3, 500],
    [12, 8],
  ]) {
    await page.evaluate(
      ({ hours, target }) => {
        const response = JSON.parse(JSON.stringify(window.layoutResponse))
        response.regions.a7.points = ['DAY', 'NIGHT'].flatMap((shift) =>
          Array.from({ length: hours }, (_, index) => ({
            hour: `${String(index + 8).padStart(2, '0')}:00`,
            businessHour: index + 8,
            shift,
            input: 8,
            output: 6,
            target,
          })),
        )
        window.layoutRenderer.props.response = response
      },
      { hours, target },
    )
    await page.waitForTimeout(160)
    const option = await page.evaluate(() => {
      const option = window.layoutComponent('.standard-line .hourly-panel .base-chart').props.option
      return {
        count: option.xAxis.data.length,
        max: option.yAxis.max,
        types: option.series.map((series) => series.type),
        target: option.series[2].data,
      }
    })
    assert.equal(option.count, hours, '小时数据不得截断')
    assert.ok(option.max >= Math.max(8, target), '纵轴包含投入、产出和目标峰值')
    assert.deepEqual(option.types, ['bar', 'bar', 'line'], '保留双柱和目标线')
    assert.deepEqual(option.target, Array(hours).fill(target))
    await page.screenshot({
      path: `${screenshotPrefix}-hours-${hours}-target-${target}.png`,
    })
  }
  await page.evaluate(() => {
    window.layoutRenderer.props.apiMode = false
    window.layoutRenderer.props.response = window.layoutResponse
  })
}
try {
  for (const scope of scopes) {
    const context = await browser.newContext({ viewport: VIEWPORTS[scope] })
    await context.addInitScript(() =>
      localStorage.setItem(
        'mioc-auth-snapshot',
        JSON.stringify({
          token: 'general-layout-mock',
          scopeSelected: true,
          activeScope: {},
          userProfile: {
            account: 'general-layout-mock',
            displayName: 'Mock',
            allowedScopes: {
              factories: [],
              workshops: [],
              lines: [],
              shifts: [],
            },
          },
        }),
      ),
    )
    const page = await context.newPage(),
      errors = []
    page.on('pageerror', (error) => errors.push(error.message))
    let esd, referenceStation
    for (const [processSection, line] of selected) {
      await page.goto(
        `${base}/assembly?processSection=${encodeURIComponent(processSection)}&line=${line}${processSection === '维修' ? '&customer=示例客户' : ''}`,
      )
      await page.waitForSelector('.standard-line .station-table-panel tbody td')
      await page.waitForTimeout(200)
      // Production Vue omits DOM devtools back-pointers; its mounted vnode tree is available.
      await page.evaluate(() => {
        window.layoutComponent = (selector) => {
          const target = document.querySelector(selector)
          const seen = new Set()
          const walk = (node, owner = null) => {
            if (!node || typeof node !== 'object' || seen.has(node)) return null
            seen.add(node)
            for (const child of [
              node.component?.subTree,
              node.suspense?.activeBranch,
              ...(Array.isArray(node.children) ? node.children : []),
            ]) {
              const found = walk(child, node.component ?? owner)
              if (found) return found
            }
            return node.el === target ? node.component ?? owner : null
          }
          return walk(document.querySelector('#app')._vnode)
        }
      })
      if (!esd)
        esd = await page.evaluate(
          () => window.layoutComponent('.standard-line').props.response.regions.a10.esdMatrix,
        )
      // Isolated browser props exercise complete modules without touching source/API data.
      await page.evaluate((esd) => {
        const instance = window.layoutComponent('.standard-line')
        window.layoutRenderer = instance
        window.layoutContext = {
          ...instance.props.routeContext,
          showEsd: true,
          showEnvironment: true,
          showTop3: true,
          showDeploymentPoint: true,
        }
        instance.props.routeContext = window.layoutContext
        const response = JSON.parse(JSON.stringify(instance.props.response))
        response.regions.a10 = {
          variant: 'FULL',
          esdMatrix: esd,
          temperature: 25,
          humidity: 48,
        }
        window.layoutResponse = response
        instance.props.response = response
      }, esd)
      await page.waitForTimeout(200)
      const full = await page.evaluate(probe)
      assertGeometry(full)
      assertInspectionGeometry(full, true)
      if (!referenceStation) referenceStation = full.station
      assert.ok(Math.abs(full.station.top - referenceStation.top) <= 1
        && Math.abs(full.station.bottom - referenceStation.bottom) <= 1,
      '切换制程后工站图必须保持相同高度和位置')
      await page.screenshot({ path: `${out}/${scope}-${line}-full.png` })
      for (const flags of [
        { showEsd: false },
        { showEnvironment: false },
        {
          showEsd: false,
          showEnvironment: false,
          showTop3: false,
          showDeploymentPoint: false,
        },
      ]) {
        await page.evaluate((flags) => {
          window.layoutRenderer.props.routeContext = {
            ...window.layoutContext,
            ...flags,
          }
        }, flags)
        await page.waitForTimeout(80)
        const hidden = await page.evaluate(probe)
        assertInspectionGeometry(hidden, flags.showDeploymentPoint !== false)
        for (const key of ['hourly', 'station', 'table'])
          assert.ok(
            Math.abs(hidden[key].top - full[key].top) <= 1 &&
              Math.abs(hidden[key].bottom - full[key].bottom) <= 1,
            `${key}随右栏开关移动`,
          )
      }
      await page.evaluate(() => {
        window.layoutRenderer.props.routeContext = window.layoutContext
      })
      await page.waitForTimeout(120)
      await assertEmptyStationLayout(page, full)
      if (arg('mutations', '0') === '1' && scope === scopes[0]
        && (line === selected[0][1] || ['包装', '二测'].includes(processSection))) {
        for (const content of [
          '.standard-line .center-column{grid-template-rows:410px 430px minmax(278px,1fr)!important}',
          '.standard-line .center-column{grid-template-rows:584px minmax(0,1fr) 352px!important}',
          'table-row-height-mutation',
        ]) {
          const style =
            content === 'table-row-height-mutation' ? null : await page.addStyleTag({ content })
          if (content === 'table-row-height-mutation') {
            await page.evaluate(() =>
              document
                .querySelectorAll('.standard-line .station-table-panel .fixed-station-matrix td')
                .forEach((td) => td.style.setProperty('height', '50px', 'important')),
            )
          }
          await page.waitForTimeout(120)
          const broken = await page.evaluate(probe)
          assert.throws(() => assertGeometry(broken), undefined, `布局突变必须报红: ${content}`)
          process.stdout.write(`PASS ${scope} ${line}: 已拒绝布局突变 ${content}\n`)
          if (style) await style.evaluate((el) => el.remove())
          if (content === 'table-row-height-mutation') {
            await page.evaluate(() =>
              document
                .querySelectorAll('.standard-line .station-table-panel .fixed-station-matrix td')
                .forEach((td) => td.style.removeProperty('height')),
            )
          }
        }
        assertGeometry(await page.evaluate(probe))
      }
      if (arg('chart-scenarios', '0') === '1' && line === selected[0][1]) {
        await assertChartScenarios(page, `${out}/${scope}-${line}`)
        process.stdout.write(
          `PASS ${scope} ${line}: 0/1/3/8/12站、冻结列、固定纵轴、1/3/12小时及高目标\n`,
        )
      }
      report.push({ scope, process: processSection, line, full })
      process.stdout.write(`PASS ${scope} ${line}: 小时图对齐、工站图统一高度、四行完整、隐藏稳定、空数据及加载恢复高度稳定\n`)
    }
    assert.deepEqual(errors, [], '页面不得产生错误')
    await context.close()
  }
} finally {
  await browser.close()
  writeFileSync(`${out}/report.json`, JSON.stringify(report, null, 2))
}
