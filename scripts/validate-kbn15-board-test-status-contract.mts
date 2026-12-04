import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import type { AxiosRequestConfig, InternalAxiosRequestConfig } from 'axios'
import { httpClient } from '../src/utils/request.ts'
import { clearDashboardSnapshotCache, type DashboardApiError } from '../src/api/dashboardSnapshots.ts'
import { fetchBoardTestStatusSnapshot } from '../src/api/legacyDashboardSnapshots.ts'
import { resolveDashboardSnapshotPhase } from '../src/utils/dashboardSnapshotStatus.ts'
import {
  clearKbn15BoardTestCatalog,
  clearKbn15LineRouteIdCache,
  fetchBoardTestStatusFilterOptions,
  getBoardTestStatusLineRouteId,
  loadBoardTestStatusCascadeOptions,
  cascadeBoardTestStatusFilterOptions,
  resolveBoardTestStatusProcessOptions,
  resolveBoardTestStatusPositionResourceOptions,
  resolveBoardTestStatusRouteId,
} from '../src/api/kbn15BoardTestPortal.ts'

const snapshot = {
  sourceUpdatedAt: '2026-09-07T08:00:00+08:00',
  components: {
    productionSummary: {
      values: {
        rows: [{
          lineId: 'HZ-TEST-01', inputQtyPerHour: 120, outputQtyPerHour: 110,
          outputTargetPerHour: 128, targetHour: 1024, differenceValue: -18,
          totalPlanHours: 8, avgInputQty: 15, avgOutputQty: 14,
        }, {
          lineId: 'HZ-TEST-02', inputQtyPerHour: 999, outputQtyPerHour: 998,
          outputTargetPerHour: 997, targetHour: 996, differenceValue: -1,
          totalPlanHours: 8, avgInputQty: 124, avgOutputQty: 123,
        }],
      },
    },
    yieldRate: {
      values: {
        rows: [
          { firstPassYieldLabel: '一次良率', finalYieldLabel: '最终良率', baseName: '惠州', departmentName: '制造三部', workshop: '测试车间', processSection: 'PY', lineCode: 'HZ-TEST-01', siteName: 'PY', projectCode: 'P1', customerModel: 'M123', workingDate: 20260906, shiftDescription: '白班', shiftType: 'D', fpyActual: 0.985, fpyTarget: 0.98, pyActual: 0.99, pyTarget: 0.985 },
          { line: 'HZ-TEST-01', siteName: 'PY', projectCode: 'P2', customerModel: 'M124', workingDate: 20260906, shiftType: 'D', fpyActual: 0.975, fpyTarget: 0.98, pyActual: 0.98, pyTarget: 0.985 },
          { line: 'HZ-TEST-02', siteName: 'PY', projectCode: 'P3', fpyActual: 0.1, fpyTarget: 0.2, pyActual: 0.3, pyTarget: 0.4 },
        ],
        FPY_ACTUAL: 0.9123,
        PY_ACTUAL: 0.9567,
      },
    },
    workOrderStatus: {
      values: {
        rows: [{
          baseName: '惠州', mfgDeptName: '制造三部', shopFloorName: '测试车间', processSectionName: 'PY', prodLineCode: 'HZ-TEST-01', model: 'M123', workingDay: 20260906, shiftDescription: '白班', shiftType: 'D', workOrderCode: 'MO-001',
          inputQty: 300, outputQty: 280, openedQty: 500, completedQty: 260, remainingQty: 240,
        }, {
          prodLineCode: 'HZ-TEST-02', model: 'M999', workOrderCode: 'MO-OTHER',
          inputQty: 1, outputQty: 2, openedQty: 3, completedQty: 4, remainingQty: 5,
        }],
      },
    },
    personnel: {
      values: {
        rows: [
          { prodLineCode: 'HZ-TEST-01', leaderName: '组长甲', leaderPhone: '00000000000', meName: 'ME乙' },
          { prodLineCode: 'HZ-TEST-02', leaderName: '不应显示' },
        ],
      },
    },
    consumables: {
      values: {
        rows: [{
          resourceCode: 'RF-FEDERATED',
          operation: 'CAL',
          rfHeadUseRate: 33,
          thimbleUseRate: 44,
        }],
      },
    },
    stationStatus: {
      values: {
        rows: [{
          bigLine: '制造三部', workshop: '测试车间', prodLineCode: 'HZ-TEST-01', resourceCode: 'RF-01', operation: 'PY',
          totalTestQty: 1000, totalPassQty: 990, totalNgQty: 10,
          testQty: 30, passQty: 28, ngQty: 2, rfHeadUsageRate: 0.25, thimbleUsageRate: 0.5,
        }, {
          bigLine: '制造三部', workshop: '测试车间', prodLineCode: 'HZ-TEST-01', resourceCode: 'RF-SQL5', operation: 'CAL',
          线体: 'HZ-TEST-01', 岗位资源: 'RF-SQL5', 工序: 'CAL',
          总测试数量: 12, 总通过数量: 11, 总NG数量: 1,
          测试数量: 5, 通过数量: 4, NG数量: 1,
          射频头使用率: 0.33, 顶针使用率: 0.44,
        }, {
          bigLine: '制造三部', workshop: '测试车间', prodLineCode: 'HZ-TEST-01', resourceCode: 'RF-FEDERATED', operation: 'CAL',
          totalTestQty: 10, totalPassQty: 9, totalNgQty: 1,
          testQty: 4, passQty: 3, ngQty: 1,
        }, {
          bigLine: '制造三部', workshop: '测试车间', prodLineCode: 'HZ-TEST-01', resourceCode: 'RF-MERGE', operation: 'PY',
          totalTestQty: 20, totalPassQty: 19, totalNgQty: 1,
          testQty: 20, passQty: 19, ngQty: 1,
          nearData: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 1],
          nearRcardData: Array.from({ length: 20 }, (_, index) => (
            index === 19 ? 'SN:SN-NG 资源:RF-MERGE 状态:NG' : `SN:SN-${index} 资源:RF-MERGE 状态:GOOD`
          )),
        }, {
          prodLineCode: 'HZ-TEST-02', resourceCode: 'RF-OTHER', operation: 'PY',
          totalTestQty: 1, totalPassQty: 1, totalNgQty: 0,
          testQty: 1, passQty: 1, ngQty: 0,
        }, {
          // New account-wide KBN-15 rows must never use the legacy no-line fallback.
          resourceCode: 'RF-MISSING-LINE', operation: 'PY',
          totalTestQty: 7, totalPassQty: 6, totalNgQty: 1,
          testQty: 2, passQty: 1, ngQty: 1,
        }],
      },
    },
    details: {
      values: {
        rows: [
          { prodLineCode: 'HZ-TEST-01', resourceCode: 'RF-01', operation: 'PY', sn: 'SN-NG', rn: 1, actionResult: 1, statusText: 'SN:SN-NG 资源:RF-01 状态:NG' },
          { prodLineCode: 'HZ-TEST-01', resourceCode: 'RF-01', operation: 'PY', sn: 'SN-GOOD', rn: 2, actionResult: 0, statusText: 'SN:SN-GOOD 资源:RF-01 状态:GOOD' },
          { prodLineCode: 'HZ-TEST-01', resourceCode: 'RF-MERGE', operation: 'PY', sn: 'SN-NG', rn: 1, actionResult: 1, statusText: 'SN:SN-NG 资源:RF-MERGE 状态:NG' },
          { prodLineCode: 'HZ-TEST-02', resourceCode: 'RF-OTHER', operation: 'PY', sn: 'SN-OTHER', rn: 1, actionResult: 1, statusText: 'SN:SN-OTHER 资源:RF-OTHER 状态:NG' },
        ],
      },
    },
  },
}

const legacySnapshot = {
  components: {
    stationStatus: {
      values: {
        rows: [{ resCode: 'LEGACY-RF', opCode: 'PY', testQty: 12, firstQty: 10, ngQty: 2, nearData: [0, 1], nearRcardData: ['LEGACY-GOOD', 'LEGACY-NG'] }],
      },
    },
    consumables: { values: { rows: [{ resCode: 'LEGACY-RF', rfHeadUseRate: 25, thimbleUseRate: 50 }] } },
    hourlyOutput: { values: { hours: [], inputCountsTotal: 12, outputCountsTotal: 10, totalTarget: 16 } },
    passRate: { values: { rows: [{ mocode: 'LEGACY-MO', moplanQty: 20, inputCounts: 12, outputCounts: 10, overCounts: 8 }] } },
    yieldRate: { values: { firstPassYield: 0.9, finalYield: 0.95 } },
    personnel: { values: { rows: [{ role: '组长', name: '旧合同人员', phone: '00000000000' }] } },
  },
}

const previousAdapter = httpClient.defaults.adapter
httpClient.defaults.adapter = async (config: AxiosRequestConfig) => ({
  data: String(config.url).includes('legacy') ? legacySnapshot : snapshot,
  status: 200,
  statusText: 'OK',
  headers: {},
  config: config as InternalAxiosRequestConfig,
})

try {
  clearDashboardSnapshotCache('BOARD_TEST_STATUS_MONITOR')
  const response = await fetchBoardTestStatusSnapshot({ routeId: 'LCT_MES~HZ-TEST-01', line: 'HZ-TEST-02' }, { bypassCache: true })
  assert.equal(response.error, null)
  assert.ok(response.data)
  const data = response.data!
  assert.deepEqual(data.productionSummary[0], {
    line: 'HZ-TEST-01', inputQtyPerHour: 120, outputQtyPerHour: 110,
    outputTargetPerHour: 128, targetHour: 1024, differenceValue: -18,
    totalPlanHours: 8, avgInputQty: 15, avgOutputQty: 14,
  })
  assert.deepEqual(data.yieldRateRows[0], {
    firstPassYieldLabel: '一次良率', finalYieldLabel: '最终良率', baseName: '惠州', departmentName: '制造三部', workshop: '测试车间', processSection: 'PY', line: 'HZ-TEST-01', site: 'PY', customerModel: 'M123', projectCode: 'P1', workingDate: '20260906', shiftDescription: '白班', shiftType: 'D', firstPassYield: 98.5, firstPassTarget: 98,
    finalYield: 99, finalTarget: 98.5,
  })
  assert.equal(data.yieldRateRows.length, 2, 'same line/site but distinct projects must be retained')
  assert.deepEqual(data.detailWorkOrders[0], {
    baseName: '惠州', mfgDeptName: '制造三部', shopFloorName: '测试车间', processSectionName: 'PY', line: 'HZ-TEST-01', model: 'M123', workingDay: '20260906', shiftDescription: '白班', shiftType: 'D', workOrderNo: 'MO-001', openedCount: 500,
    input: 300, output: 280, completed: 260, remaining: 240,
  })
  assert.equal(data.detailStaff.length, 2)
  assert.deepEqual(data.detailStaff.map((row) => row.role), ['组长', 'ME'])
  assert.ok(data.detailStaff.every((row) => row.line === 'HZ-TEST-01'))
  assert.ok(data.detailWorkOrders.every((row) => row.line === 'HZ-TEST-01'))
  assert.ok(
    !data.testStatusData.some((row) => row.model === 'RF-MISSING-LINE'),
    'new KBN-15 station rows without prodLineCode must not bypass trusted-route filtering',
  )
  assert.ok(data.testStatusData.every((row) => row.line === 'HZ-TEST-01'))
  assert.deepEqual(data.testStatusData[0] && { bigLine: data.testStatusData[0].bigLine, workshop: data.testStatusData[0].workshop }, { bigLine: '制造三部', workshop: '测试车间' })
  assert.equal(data.testStatusData[0]?.testCount, 1000)
  assert.equal(data.testStatusData[0]?.recentTestCount, 30)
  assert.equal(data.testStatusData[0]?.yield, 25)
  assert.equal(data.testStatusData[0]?.defectRate, 50)
  const sql5Row = data.testStatusData.find((row) => row.model === 'RF-SQL5')
  assert.ok(sql5Row, 'SQL5 Chinese consumable fields must map into station status')
  assert.equal(sql5Row?.yield, 33)
  assert.equal(sql5Row?.defectRate, 44)
  const federatedRow = data.testStatusData.find((row) => row.model === 'RF-FEDERATED')
  assert.ok(federatedRow, 'consumables federated row must map into station status')
  assert.equal(federatedRow?.yield, 33)
  assert.equal(federatedRow?.defectRate, 44)
  assert.deepEqual(data.testStatusData[0]?.testHistory.map((row) => [row.sn, row.pass]), [['SN-GOOD', true], ['SN-NG', false]])
  const mergeRow = data.testStatusData.find((row) => row.model === 'RF-MERGE')
  assert.ok(mergeRow, 'SQL5 nearData must merge with SQL6 details for history squares')
  assert.equal(mergeRow?.testHistory.length, 20, 'history must retain up to 20 merged squares')
  assert.equal(mergeRow?.testHistory.filter((entry) => !entry.pass).length, 1)
  assert.deepEqual(data.recentSnDetails.map((row) => [row.serialNumber, row.rn, row.statusText]), [
    ['SN-GOOD', 2, 'SN:SN-GOOD 资源:RF-01 状态:GOOD'],
    ['SN-NG', 1, 'SN:SN-NG 资源:RF-01 状态:NG'],
    ['SN-NG', 1, 'SN:SN-NG 资源:RF-MERGE 状态:NG'],
  ])

  const originalYieldRows = snapshot.components.yieldRate.values.rows
  snapshot.components.yieldRate.values.rows = [originalYieldRows[2]!]
  clearDashboardSnapshotCache('BOARD_TEST_STATUS_MONITOR')
  const missingSelectedLineYield = await fetchBoardTestStatusSnapshot(
    { routeId: 'LCT_MES~HZ-TEST-01' },
    { bypassCache: true },
  )
  assert.equal(missingSelectedLineYield.error, null)
  assert.equal(missingSelectedLineYield.data?.yieldRateRows.length, 0)
  assert.equal(
    missingSelectedLineYield.data?.detailOverview.firstPassYield,
    null,
    'line-scoped yield rows must not fall back to another line or account-wide scalar FPY',
  )
  assert.equal(
    missingSelectedLineYield.data?.detailOverview.finalYield,
    null,
    'line-scoped yield rows must not fall back to another line or account-wide scalar PY',
  )
  snapshot.components.yieldRate.values.rows = originalYieldRows
  clearDashboardSnapshotCache('BOARD_TEST_STATUS_MONITOR')

  const dashboardSource = readFileSync(new URL('../src/views/dashboard/BoardTestStatusDashboard.vue', import.meta.url), 'utf8')
  assert.match(dashboardSource, /v-if="isDetailMode && recentSnDetails\.length > 0"/)
  assert.match(dashboardSource, /aria-label="最近20条SN明细"/)
  for (const heading of ['大线', '车间', '线体', '工序', '岗位资源', 'SN', 'RN', 'ACTIONRESULT', '状态文本']) {
    assert.match(dashboardSource, new RegExp(`>${heading}<`), `SN detail table must render ${heading}`)
  }
  assert.doesNotMatch(dashboardSource, /class="yield-rate-table"/)
  assert.doesNotMatch(dashboardSource, /SQL 2 完整字段/)
  assert.match(dashboardSource, /yieldRateRows\.value\.find/)
  const detailRowSnapSource = readFileSync(new URL('../src/composables/useDetailTableRowSnap.ts', import.meta.url), 'utf8')
  assert.match(detailRowSnapSource, /classList\.contains\('value-analysis-panel'\)/)
  assert.match(detailRowSnapSource, /classList\.contains\('detail-staff-panel'\)/)
  /*
   * 最后一列表头是「剩余」不是「剩余数量」：22px 字号下「剩余数量」实宽 91px + 内边距 = 97px，
   * 而该列按用户给定的 15.4% 只有 79.3px → 会溢出 18px 并把面板变成可横向滚动
   * （Chrome70/Windows 经典滚动条再吃掉 17px 高度、切掉第 3 行）。用户 2026-09-28 裁定缩文案。
   * 若有人把这里改回「剩余数量」，必须先按 91px 重新分配列宽。
   */
  for (const heading of ['工单', '开立数', '投入', '产出', '完工', '剩余']) {
    assert.match(dashboardSource, new RegExp(`>${heading}<`), `SQL 3 table must render ${heading}`)
  }
  assert.doesNotMatch(dashboardSource, />剩余数量</, '「剩余数量」列放不下：要改回必须先重新分配列宽')
  for (const heading of ['岗位资源', '测试总数', '通过总数', 'NG总数', '工序', '测试数量', '通过次数', 'NG次数', '测试状态', '射频头使用率', '顶针使用率']) {
    assert.match(dashboardSource, new RegExp(`>${heading.replace(/[()]/g, '\\$&')}<`), `SQL 5 table must render ${heading}`)
  }
  assert.doesNotMatch(dashboardSource, /production-summary-card/)
  assert.doesNotMatch(dashboardSource, /MESBI班次投入产出汇总/)
  assert.match(dashboardSource, /formatUsageRate\(item\.yield\)/)
  assert.match(dashboardSource, /formatUsageRate\(item\.defectRate\)/)
  assert.match(dashboardSource, /value\.toFixed\(2\)/)
  /*
   * 这两个负向断言必须**失败关闭**：之前用 `?.[1] || ''` 取值，一旦选择器被改名，
   * 提取结果为 ''，`doesNotMatch('', /ellipsis/)` 恒真 → 断言静默失效。
   * 现在先断言选择器存在，再断言其规则体内没有 ellipsis。
   */
  const staffCopyCss = dashboardSource.match(/\.detail-staff-copy span\s*\{([^}]*)}/)?.[1]
  const staffPhoneCss = dashboardSource.match(/\.detail-staff-copy small\s*\{([^}]*)}/)?.[1]
  assert.ok(staffCopyCss != null, '必须匹配到 .detail-staff-copy span 规则（选择器改名则本断言失败）')
  assert.ok(staffPhoneCss != null, '必须匹配到 .detail-staff-copy small 规则（选择器改名则本断言失败）')
  assert.doesNotMatch(staffCopyCss, /text-overflow\s*:\s*ellipsis/)
  assert.doesNotMatch(staffPhoneCss, /text-overflow\s*:\s*ellipsis/)
  assert.doesNotMatch(dashboardSource, /class="detail-personnel-table"/)
  assert.doesNotMatch(dashboardSource, /SQL 4 每线完整字段/)
  const detailStaffCardSource = dashboardSource.match(/class="detail-staff-card"[\s\S]*?<\/article>/)?.[0] || ''
  // 原型 04 明细版：卡片横向，「组长/姓名/电话」在左、人像在右（蓝图实现同序）。
  assert.ok(detailStaffCardSource.indexOf('<div class="detail-staff-copy">') < detailStaffCardSource.indexOf('<PersonnelPhotoImage'))
  assert.match(dashboardSource, /\.detail-staff-card\s*\{[\s\S]*?grid-template-columns:\s*minmax\(0, 1fr\) 128px/)
  // 2026-09-28 用户裁定：工单明细固定看 5 行（含折行），空间由下方头像区让出 →
  // 产值分析定住不缩，第三行吃剩余空间（不再是 2fr:3fr，否则产值分析也跟着缩）。
  assert.match(dashboardSource, /grid-template-rows:\s*minmax\(0, var\(--detail-value-panel-height\)\) var\(--detail-orders-panel-height\) minmax\(0, 1fr\)/)
  assert.match(dashboardSource, /--detail-orders-visible-body-rows:\s*5/)
  assert.match(dashboardSource, /--detail-orders-body-viewport-height:\s*302px/)
  assert.match(dashboardSource, /grid-template-columns:\s*repeat\(2, minmax\(0, 1fr\)\)/)
  assert.match(dashboardSource, /grid-template-rows:\s*repeat\(2, minmax\(0, 1fr\)\)/)
  assert.match(dashboardSource, /data-dashboard="board-test-status"/)
  assert.match(dashboardSource, /:data-display-mode="dashboardMode"/)
  assert.match(dashboardSource, /CustomEvent\('dashboard:content-height'/)
  assert.match(dashboardSource, /content\.offsetTop \+ content\.scrollHeight/)
  assert.match(dashboardSource, /scope: props\.contentHeightScope/)
  assert.match(dashboardSource, /onActivated\(activateDetailContentReporter\)/)
  assert.match(dashboardSource, /onDeactivated\(\(\) => \{[\s\S]*releaseStatusTableRowLayout\(\)/)
  assert.match(dashboardSource, /gaugeDisplayYield/)
  assert.match(dashboardSource, /value == null \? 0 : value/)
  assert.ok(
    dashboardSource.includes("formatter: value == null ? '--' : `${displayValue}%`"),
    'missing line-scoped yield must render as unavailable instead of a fabricated 100%',
  )
  assert.match(dashboardSource, /board-test-status-table/)
  assert.match(dashboardSource, /col-recent-test/)
  assert.match(dashboardSource, /layoutHistorySquares/)
  assert.match(dashboardSource, /firstDataSlot = HISTORY_SQUARE_COUNT - items\.length/)
  assert.match(dashboardSource, /slots\[firstDataSlot \+ index\] = test/)
  /*
   * 色块尺寸必须**绑定到对应选择器的规则体**（`[^}]*?` 不能跨 `}`）：
   * 原先只做全文 `assert.match`，把两个模式的块对调、或写在别的规则里也照样通过 → 空转。
   */
  assert.match(
    dashboardSource,
    /\.main-content \.board-test-status-table \{[^}]*?--history-square-size:\s*22px;[^}]*?--history-square-track-width:\s*497px;/,
    '明细版色块 22px / 轨道 497px 必须写在 .main-content .board-test-status-table 规则体内',
  )
  /* 简化版（无左栏）色块比明细版大：原型实测 39px / 节距 44.4px → 30px / 676px 画布。 */
  assert.match(
    dashboardSource,
    /\.main-content:not\(\.is-detail-mode\) \.board-test-status-table \{[^}]*?--history-square-size:\s*30px;[^}]*?--history-square-track-width:\s*676px;/,
    '简化版色块 30px / 轨道 676px 必须写在 .main-content:not(.is-detail-mode) 规则体内',
  )
  assert.match(
    dashboardSource,
    /\.main-content \.board-test-status-table \.square-empty\s*\{[\s\S]*?opacity:\s*1;[\s\S]*?background:[\s\S]*?border-color:/,
    'empty history slots must remain visible as neutral squares',
  )
  assert.match(dashboardSource, /history-tooltip-line/)
  assert.match(dashboardSource, /historyTooltipTeleportTarget/)
  /* 良率环：数值与名称都在环内（原型 04），不再在环下重复一层 figcaption。 */
  assert.doesNotMatch(dashboardSource, /<figcaption>一次良率<\/figcaption>/)
  assert.match(dashboardSource, /createYieldGaugeOption\(resolvedFirstPassYield\.value, '一次良率'\)/)
  assert.match(dashboardSource, /createYieldGaugeOption\(resolvedFinalYield\.value, '最终良率'\)/)
  /*
   * 使用率分档（用户 2026-09-28 裁定）：射频头 / 顶针两列共用同一档，>=98 红 / >=80 黄 / <80 不着色。
   * 阈值即 0.98 / 0.8（适配器已把 0–1 归一成 0–100）。2026-09-26 曾按原型取色改成 40/30 与 10/5，本次改回。
   */
  assert.match(dashboardSource, /getUsageRateClass\(item\.yield\)/)
  assert.match(dashboardSource, /getUsageRateClass\(item\.defectRate\)/)
  assert.match(dashboardSource, /value >= 98\) return 'usage-rate-critical'/)
  assert.match(dashboardSource, /value >= 80\) return 'usage-rate-warning'/)
  assert.doesNotMatch(dashboardSource, /getThimbleRateClass\(/)
  assert.doesNotMatch(dashboardSource, /return 'usage-rate-good'/)
  /* NG次数分档（用户 2026-09-28 裁定）：≥5 红 / 3–4 黄 / 其余不着色（0 仍走 is-zero 灰）。 */
  assert.match(dashboardSource, /getNgCountClass\(item\.recentFail \?\? item\.testFail\)/)
  assert.match(dashboardSource, /value >= 5\) return 'ng-count-critical'/)
  assert.match(dashboardSource, /value >= 3\) return 'ng-count-warning'/)
  /* 0926 第 5 条：工单编号必须能折两行（全局 th/td nowrap 优先级更高，需 !important）。 */
  assert.match(
    dashboardSource,
    /td\.work-order-no\s*\{[\s\S]*?white-space:\s*normal !important;[\s\S]*?overflow-wrap:\s*anywhere !important;/,
    'long work-order numbers must wrap inside the cell',
  )
  /* 主表表面宽度必须恰好等于容器，否则最右侧「顶针使用率」会被裁掉。 */
  assert.match(
    dashboardSource,
    /\.main-content \.board-test-status-table \{[^}]*?width:\s*100%;[^}]*?table-layout:\s*fixed;/,
  )
  assert.doesNotMatch(
    dashboardSource,
    /\.main-content \.board-test-status-table \{[^}]*?width:\s*max-content;/,
    'status table must not exceed the panel width',
  )
  assert.match(dashboardSource, /data-detail-row-snap="managed"/)
  assert.match(dashboardSource, /class="detail-orders-table-stack"/)
  assert.match(dashboardSource, /class="detail-orders-body-scroll"\s+data-fixed-body-rows="true"/)
  assert.match(dashboardSource, /--detail-orders-visible-body-rows:\s*5/)
  assert.match(dashboardSource, /--detail-orders-body-viewport-height:\s*302px/)
  assert.match(dashboardSource, /--detail-orders-table-viewport-height:\s*332px/)
  assert.match(dashboardSource, /--detail-orders-clip-guard:\s*4px/)
  assert.match(dashboardSource, /\.detail-orders-table-wrap\s*\{[\s\S]*?overflow-x:\s*auto;[\s\S]*?overflow-y:\s*hidden/)
  assert.match(dashboardSource, /\.detail-orders-body-scroll\s*\{[\s\S]*?height:\s*var\(--detail-orders-body-viewport-height\);[\s\S]*?overflow-y:\s*auto;[\s\S]*?scroll-snap-type:\s*y mandatory;[\s\S]*?overscroll-behavior-y:\s*contain/)
  assert.match(dashboardSource, /\.detail-orders-table tbody tr\s*\{[\s\S]*?scroll-snap-align:\s*start/)
  /*
   * 工单明细的表头/表体是两张表：只有表体带纵向滚动条，那截滚动条会吃掉表体自己的可用宽度。
   * 不把它从表头宽度里扣掉，`34% + 5×13.2%` 就按各自的宽度换算 → 从第 2 列起逐列左移，
   * 2026-09-28 实测最右列（剩余数量）偏 13.03px（真 CSS + 真 DOM 复现）。
   * 若把 min-width 那条断言删掉，`min-width: 100%` 会把 width 顶回整条 stack 宽，修复失效。
   */
  assert.match(dashboardSource, /ref="detailOrdersPanelRef"/)
  assert.match(dashboardSource, /function syncDetailOrdersHeadGutter\(\)/)
  assert.match(dashboardSource, /syncDetailOrdersHeadGutter\(\)/)
  assert.match(dashboardSource, /bodyScroll\.offsetWidth\s*-\s*bodyScroll\.clientWidth/)
  assert.match(dashboardSource, /--detail-orders-head-gutter/)
  {
    const headTableRule = dashboardSource.match(/\.tech-dashboard\[data-dashboard='board-test-status'\] \.detail-orders-table\.detail-orders-head-table\s*\{([^}]*)\}/)?.[1] ?? ''
    assert.ok(
      headTableRule,
      '工单明细表头必须用 `.tech-dashboard[data-dashboard=...] .detail-orders-table.detail-orders-head-table` '
        + '（全局 `html [data-ui-version] :is(...,table){width:100%}` 特异性 (0,2,1) 会压掉 (0,2,0)）',
    )
    assert.match(headTableRule, /width:\s*calc\(100%\s*-\s*var\(--detail-orders-head-gutter,\s*0px\)\)/)
    assert.match(headTableRule, /min-width:\s*calc\(100%\s*-\s*var\(--detail-orders-head-gutter,\s*0px\)\)/)
  }

  /*
   * 2026-09-28 用户裁定：工单 30% / 开立数 15% / 投入·产出·完工 各 13.2% / 剩余数量 15.4%，
   * 合计 100%。工单号反正要折行，收窄工单列把宽度让给「开立数」（5 位数原来只有 68px）。
   */
  assert.equal(
    (dashboardSource.match(/class="detail-orders-col-count detail-orders-col-opened"/g) ?? []).length,
    2,
    '表头与表体的 colgroup 都要把「开立数」列标成 detail-orders-col-opened',
  )
  assert.equal(
    (dashboardSource.match(/class="detail-orders-col-count detail-orders-col-remaining"/g) ?? []).length,
    2,
    '表头与表体的 colgroup 都要把「剩余数量」列标成 detail-orders-col-remaining',
  )
  assert.match(dashboardSource, /col\.detail-orders-col-work-order[\s\S]{0,200}?width:\s*30%/)
  assert.ok(
    dashboardSource.indexOf('col.detail-orders-col-opened') > dashboardSource.indexOf('col.detail-orders-col-count'),
    '开立数列宽必须写在 col-count 规则之后（同特异性靠源序覆盖）',
  )
  assert.ok(
    dashboardSource.indexOf('col.detail-orders-col-remaining') > dashboardSource.indexOf('col.detail-orders-col-count'),
    '剩余数量列宽必须写在 col-count 规则之后（同特异性靠源序覆盖）',
  )
  assert.match(dashboardSource, /col\.detail-orders-col-opened[\s\S]{0,220}?width:\s*15%/)
  assert.match(dashboardSource, /col\.detail-orders-col-remaining[\s\S]{0,220}?width:\s*15\.4%/)

  /*
   * 岗位资源列改用与「测试状态(2H内最近20次)」同一套浮层（用户 2026-09-28 要求），
   * 不再用原生 title（否则双提示），并且「岗位资源」4 个汉字的标签列要放宽。
   */
  assert.match(dashboardSource, /@mouseenter="showModelTooltip\(\$event, item\)"/)
  assert.match(dashboardSource, /const showModelTooltip = \(event: MouseEvent, item: TestStatusItem\)/)
  assert.doesNotMatch(dashboardSource, /:title="item\.model"/, '岗位资源格不能保留原生 title')
  assert.match(dashboardSource, /v-for="line in historyTooltip\.lines"/)
  assert.match(dashboardSource, new RegExp("'is-wide-label': historyTooltip\\.labelWidth === 'wide'"))
  assert.match(dashboardSource, /\.history-tooltip\.is-wide-label \.history-tooltip-line\s*\{[^}]*?grid-template-columns:/)
  assert.match(dashboardSource, /placeDashboardTooltip\(target, \[\{ label: '岗位资源', value: item\.model \}\], 'wide'\)/)
  assert.match(dashboardSource, /--detail-orders-visible-body-rows:\s*5/)
  assert.match(dashboardSource, /--detail-orders-body-row-height:\s*60px/)
  assert.match(dashboardSource, /height:\s*var\(--detail-orders-panel-height\)/)
  assert.match(dashboardSource, /BOARD_TEST_STATUS_VISIBLE_BODY_ROWS = 20/)
  /*
   * 两个模式都必须传 targetBodyRowCount：简化版曾经不传，于是 row-snap 走「用视觉像素
   * 量表头高、却写成布局像素 scroll-padding」的分支，浏览器 scroll-snap 把表格容器
   * 停在 scrollTop 29（HD），首行被粘性表头盖住一半（0926 第 4 条）。
   * 断言绑到 `attachDetailTableRowSnap` 的选项对象上，并禁止条件写法（`? ... : undefined`、
   * `isDetailMode.value &&`），否则「改回按模式传」能逆序绕过旧的顺序型负向断言。
   */
  const rowSnapOptions = dashboardSource.match(/attachDetailTableRowSnap\(wrap, \{([\s\S]*?)\n  \}\)/)?.[1]
  assert.ok(rowSnapOptions != null, '必须匹配到 attachDetailTableRowSnap(wrap, { … }) 的选项对象')
  assert.match(
    rowSnapOptions,
    /targetBodyRowCount:\s*BOARD_TEST_STATUS_VISIBLE_BODY_ROWS,/,
    '两个模式都必须走固定 20 行的行高分支',
  )
  assert.doesNotMatch(
    rowSnapOptions,
    /targetBodyRowCount:[^,\n]*[?:]/,
    'targetBodyRowCount 不允许写成条件表达式',
  )
  assert.doesNotMatch(
    rowSnapOptions,
    /isDetailMode/,
    'row-snap 选项不得再依赖看板模式',
  )
  assert.match(dashboardSource, /--board-test-status-row-height/)
  /*
   * 预热预算 ↔ 界面放弃阈值必须同值（2026-09-28：两者都不传时传输层 60 次、界面 30 次，
   * 界面 ~60s 就报「加载失败」而后台仍在重试，即用户看到的「等很久最后加载失败」）。
   */
  const maxWarmingRetries = dashboardSource.match(/maxWarmingRetries:\s*(\d+)/)?.[1]
  const warmingGiveUpRetries = dashboardSource.match(/warmingGiveUpRetries:\s*(\d+)/)?.[1]
  assert.ok(maxWarmingRetries != null, '板测必须显式声明 maxWarmingRetries（不能吃默认 60）')
  assert.ok(warmingGiveUpRetries != null, '板测必须显式声明 warmingGiveUpRetries（不能吃默认 30）')
  assert.equal(
    warmingGiveUpRetries,
    maxWarmingRetries,
    '界面放弃阈值必须与传输层预热次数同值，否则界面会比后台早放弃',
  )
  assert.ok(Number(maxWarmingRetries) >= 150, `预热次数 ${maxWarmingRetries} 过低，冷组合实测要 32s~90s+`)
  /*
   * 行为级断言（不是字符串断言）：用真实的状态机验证「界面何时从准备中变报错」。
   * 2026-10-22 用户口径：后端没有新数据时不要弹失败横幅。预热/排队等可重试状态
   * 无论重试次数或预算是否耗尽，都保持 warming；旧数据继续显示，正常轮询继续请求。
   */
  const warming503 = { code: 'DATA_WARMING_UP', status: 503, message: 'warming' } as unknown as DashboardApiError
  const warmingBase = {
    enabled: true,
    loading: false,
    hasData: false,
    hasRows: false,
    error: warming503,
    lastHttpStatus: 503,
  }
  assert.equal(
    resolveDashboardSnapshotPhase({ ...warmingBase, warmingRetryCount: 40 }),
    'warming',
    '预热期间必须继续显示数据准备中',
  )
  assert.equal(
    resolveDashboardSnapshotPhase({ ...warmingBase, warmingRetryCount: 60 }),
    'warming',
    '达到默认重试次数后仍保持数据准备中，不弹失败横幅',
  )
  assert.equal(
    resolveDashboardSnapshotPhase({ ...warmingBase, warmingRetryCount: 140, warmingGiveUpRetries: Number(warmingGiveUpRetries) }),
    'warming',
    '板测在传输层预算内必须一直显示「数据准备中」',
  )
  assert.equal(
    resolveDashboardSnapshotPhase({
      ...warmingBase,
      warmingRetryCount: Number(warmingGiveUpRetries),
      warmingGiveUpRetries: Number(warmingGiveUpRetries),
      retryExhausted: true,
    }),
    'warming',
    '预算耗尽后仍静默等待，由后续正常轮询继续请求新数据',
  )
  assert.match(dashboardSource, /pointer:\s*\{\s*show:\s*false/)
  assert.match(dashboardSource, /processTagClass\(item\.rft\)/)
  assert.match(dashboardSource, /detailStaff,/)
  for (const component of ['yieldRate', 'personnel', 'details']) {
    assert.match(
      dashboardSource,
      new RegExp(`data-kbn15-component-state="${component}"`),
      `KBN-15 ${component} must have an explicit no-record state`,
    )
  }

  const portalSource = readFileSync(new URL('../src/views/Portal.vue', import.meta.url), 'utf8')
  assert.match(portalSource, /BOARD_TEST_DETAIL_MIN_CANVAS_HEIGHT = 1440/)
  assert.match(portalSource, /dashboard:content-height/)
  assert.match(portalSource, /isBoardTestDetailPreview/)
  assert.match(portalSource, /designHeight: Math\.max\(BOARD_TEST_DETAIL_MIN_CANVAS_HEIGHT, boardTestDetailContentHeight\.value\)/)
  assert.match(portalSource, /is-board-test-detail/)
  assert.match(portalSource, /detail\.scope !== dashboardRenderKey\.value/)
  assert.match(portalSource, /:content-height-scope="dashboardRenderKey"/)

  const legacy = await fetchBoardTestStatusSnapshot({ routeId: 'LCT_MES~legacy' }, { bypassCache: true })
  assert.equal(legacy.error, null)
  assert.ok(legacy.data)
  assert.equal(legacy.data!.productionSummary.length, 0)
  assert.equal(legacy.data!.testStatusData[0]?.testCount, 12)
  assert.deepEqual(legacy.data!.testStatusData[0]?.testHistory.map((row) => [row.sn, row.pass]), [['LEGACY-GOOD', true], ['LEGACY-NG', false]])
  assert.equal(legacy.data!.detailWorkOrders[0]?.remaining, 12)
  assert.equal(legacy.data!.detailStaff[0]?.role, '组长')
  console.log('ok - KBN-15 multi-line contract filters by trusted route and retains full yield/SN detail fields')
} finally {
  httpClient.defaults.adapter = previousAdapter
  clearDashboardSnapshotCache('BOARD_TEST_STATUS_MONITOR')
}

/*
 * 账套选项（2026-09-27 修复）
 *
 * 背景：本看板账套走 `GET /factories`，而该后端**不下发 `sourceSystemCode`**（实测 2026-09-27：11/11 条
 * 只有 `bigsscode`/`routeId`/`displayName`/`factoryCode`），`displayName` 是旧短名（「惠州制造三部」）
 * → 会被 Portal 的账套可见性收口（只放行客户表 12 统称）**整批挡下**，下拉为空。
 * 修法：按 `bigsscode` 复用全仓既有口径（`accountSetLabelFromFactoryCode`）；
 * 并挡掉表外代号 `LCT_MESNC`（组包库，旧别名表把它写成「南昌-制造-制造三部」→ 假统称）。
 */
{
  const previous = httpClient.defaults.adapter
  const modes = [
    { factoryCode: 'HZ', displayName: '惠州' },
    { factoryCode: 'NC', displayName: '南昌' },
  ]
  const factoriesByCode: Record<string, unknown[]> = {
    HZ: [
      { bigsscode: 'LCT_MESSMT', routeId: 'KBN15_LCT_MESSMT', displayName: '惠州SMT', factoryCode: 'HZ' },
      { bigsscode: 'LCT_MES01', routeId: 'KBN15_LCT_MES01', displayName: '惠州制造一部', factoryCode: 'HZ' },
    ],
    NC: [
      { bigsscode: 'LCT_MESNCSMT', routeId: 'KBN15_LCT_MESNCSMT', displayName: '南昌SMT', factoryCode: 'NC' },
      { bigsscode: 'oracle-nc-xm-mesncmistb', routeId: 'KBN15_NC_XM', displayName: '南昌制造三部', factoryCode: 'NC' },
      // 组包库（表外）：必须不下发，且不得变成「南昌-制造-制造三部」的假统称
      { bigsscode: 'LCT_MESNC', routeId: 'KBN15_LCT_MESNC', displayName: '南昌组包', factoryCode: 'NC' },
    ],
  }
  const bigLines: Record<string, unknown[]> = {
    LCT_MESNCSMT: [{ paramCode: 'A', paramAlias: '南昌一部大线' }],
    'oracle-nc-xm-mesncmistb': [{ paramCode: 'B', paramAlias: '南昌三部大线' }],
    LCT_MESNC: [{ paramCode: 'Z', paramAlias: '组包大线' }],
  }
  httpClient.defaults.adapter = async (config: AxiosRequestConfig) => {
    const url = String(config.url)
    const ok = (data: unknown) => ({ data, status: 200, statusText: 'OK', headers: {}, config: config as InternalAxiosRequestConfig })
    if (url.includes('/modes')) return ok(modes)
    const factoryMatch = url.match(/\/factories\?factoryCode=([^&]+)/)
    if (factoryMatch) return ok(factoriesByCode[decodeURIComponent(factoryMatch[1])] ?? [])
    const bigLineMatch = url.match(/\/factories\/([^/?]+)\/big-lines/)
    if (bigLineMatch) return ok(bigLines[decodeURIComponent(bigLineMatch[1])] ?? [])
    return ok([])
  }
  try {
    clearKbn15BoardTestCatalog()
    const baseOptions = await fetchBoardTestStatusFilterOptions()
    assert.deepEqual(baseOptions.base, ['惠州', '南昌'])

    const hz = await loadBoardTestStatusCascadeOptions('base', { base: '惠州' })
    assert.deepEqual(hz.department, ['惠州-制造-制造三部【二期】', '惠州-制造-制造一部【二期4楼】'])

    const nc = await loadBoardTestStatusCascadeOptions('base', { base: '南昌' })
    assert.deepEqual(nc.department, ['南昌-制造-制造一部', '南昌-制造-制造三部'])
    // 旧短名（displayName）不得当下拉选项（会被可见性收口挡下，等于空下拉）
    assert.equal((nc.department ?? []).some((value) => value === '南昌SMT' || value === '南昌组包'), false)

    // 选中统称 → 必须匹配回**真**的南昌三部工厂（而不是组包库）
    const byCanonical = await loadBoardTestStatusCascadeOptions('department', { base: '南昌', department: '南昌-制造-制造三部' })
    assert.deepEqual(byCanonical.majorLine, ['南昌三部大线'])
    // 历史链接：旧短名仍要能解析（选项不下发 ≠ 不能解析）
    const byLegacy = await loadBoardTestStatusCascadeOptions('department', { base: '南昌', department: '南昌组包' })
    assert.deepEqual(byLegacy.majorLine, ['组包大线'])

    console.log('ok - KBN-15 account set options come from /factories bigsscode as canonical labels (out-of-catalog group-pack hidden)')
  } finally {
    httpClient.defaults.adapter = previous
    clearKbn15BoardTestCatalog()
  }
}

/*
 * 岗位资源 / 工序（`/lines/{sscode}/station-filters`）冷作用域
 *
 * 2026-10-22 起后端把筛选目录改为本地元数据 + 后台同步、按线体按需同步站别选项：
 * 某线体 30min 未被访问时，第一次请求只能返回 `200 [] + X-Kanban-Filter-State: SYNCING`
 * （旧版共享事实后端是 `202 DATA_WARMING_UP`），几秒后后台才写入选项。
 * 如果级联用即时读（`fetchDashboardDirectory`），这次空结果会被当成最终答案，
 * Portal 的「岗位资源」「工序」两个下拉框一直是空的 → 现场表现为这两个筛选无法使用。
 * `fetchReadyDashboardDirectory` 会在 SYNCING/202 空结果上等待需求同步，本用例锁定该行为。
 */
{
  const previous = httpClient.defaults.adapter
  const modes = [{ factoryCode: 'HZ', displayName: '惠州' }]
  const factories = [{
    bigsscode: 'LCT_MESSMT', routeId: 'KBN15_LCT_MESSMT', displayName: '惠州SMT',
    factoryCode: 'HZ', sourceSystemCode: 'MES_ORACLE_HZ_SMT',
  }]
  const bigLines = [{ paramCode: 'P1', paramAlias: '制造三部' }]
  const workshops = [{ segcode: 'TE2', segdesc: '三部SMT测试车间' }]
  const lines = [{ sscode: '23T02', routeId: 'KBN15_LCT_MESSMT~23T02' }]
  const stationOptions = [
    { resCode: '23T02U1_CAL01', opCode: 'CAL', sourceSystemCode: 'MES_ORACLE_HZ_SMT' },
    { resCode: '23T02U1_RFT101', opCode: 'RFT1', sourceSystemCode: 'MES_ORACLE_HZ_SMT' },
  ]
  let stationCalls = 0
  httpClient.defaults.adapter = async (config: AxiosRequestConfig) => {
    const url = String(config.url)
    const ok = (data: unknown, headers: Record<string, string> = {}) => ({
      data, status: 200, statusText: 'OK', headers, config: config as InternalAxiosRequestConfig,
    })
    if (url.includes('/modes')) return ok(modes)
    if (url.includes('/factories?factoryCode=')) return ok(factories)
    if (url.endsWith('/big-lines')) return ok(bigLines)
    if (url.endsWith('/workshops')) return ok(workshops)
    if (url.endsWith('/lines')) return ok(lines)
    if (url.endsWith('/station-filters')) {
      stationCalls += 1
      return stationCalls === 1
        ? ok([], { 'X-Kanban-Filter-State': 'SYNCING', 'Retry-After': '1' })
        : ok(stationOptions, { 'X-Kanban-Filter-State': 'FRESH' })
    }
    return ok([])
  }
  try {
    clearKbn15BoardTestCatalog()
    await fetchBoardTestStatusFilterOptions()
    const values = { base: '惠州', department: 'LCT_MESSMT', majorLine: '制造三部', workshop: 'TE2', line: '23T02' }
    await loadBoardTestStatusCascadeOptions('base', values)
    await loadBoardTestStatusCascadeOptions('department', values)
    await loadBoardTestStatusCascadeOptions('majorLine', values)
    await loadBoardTestStatusCascadeOptions('workshop', values)
    const station = await loadBoardTestStatusCascadeOptions('line', values)
    assert.equal(stationCalls, 2, 'SYNCING 空结果必须等需求同步后重读一次')
    assert.deepEqual(station.positionResource, ['23T02U1_CAL01', '23T02U1_RFT101'])
    assert.deepEqual(station.process, ['CAL', 'RFT1'])
    const multiResources = { ...values, positionResource: '23T02U1_CAL01,23T02U1_RFT101' }
    const multiProcesses = { ...values, process: 'CAL,RFT1' }
    assert.deepEqual(resolveBoardTestStatusProcessOptions(multiResources), ['CAL', 'RFT1'])
    assert.deepEqual(resolveBoardTestStatusPositionResourceOptions(multiProcesses), station.positionResource)
    assert.deepEqual(cascadeBoardTestStatusFilterOptions(multiResources).process, ['CAL', 'RFT1'])
    assert.deepEqual(cascadeBoardTestStatusFilterOptions(multiProcesses).positionResource, station.positionResource)
    assert.deepEqual(await loadBoardTestStatusCascadeOptions('positionResource', multiResources), { process: ['CAL', 'RFT1'] })
    assert.deepEqual(await loadBoardTestStatusCascadeOptions('process', multiProcesses), { positionResource: station.positionResource })
    assert.deepEqual(resolveBoardTestStatusProcessOptions({ ...values, positionResource: '23T02U1_CAL01' }), ['CAL'])
    assert.deepEqual(resolveBoardTestStatusPositionResourceOptions({ ...values, process: 'RFT1' }), ['23T02U1_RFT101'])
    console.log('ok - KBN-15 station filters wait for the on-demand sync instead of freezing an empty SYNCING list')
  } finally {
    httpClient.defaults.adapter = previous
    clearKbn15BoardTestCatalog()
  }
}

/*
 * 岗位资源 / 工序必须**默认可选**。
 *
 * FilterPanel 没有字段勾选开关（`selectedFields` 在选看板时由 `defaultSelected` 一次性生成），
 * 因此 `defaultSelected: false` 等于控件永久禁用 —— 现场表现为这两个筛选框点不开、选不了。
 * 选填应靠「值为空即不进查询」实现，而不是禁用控件。
 */
{
  const portalSource = readFileSync(new URL('../src/views/Portal.vue', import.meta.url), 'utf8')
  const boardTestFields = portalSource.match(/board_test_status:\s*\[([\s\S]*?)\n {2}\],/)
  assert.ok(boardTestFields, 'Portal 必须存在 board_test_status 字段配置')
  for (const key of ['positionResource', 'process']) {
    const field = boardTestFields![1].match(new RegExp(`key: '${key}',[\\s\\S]*?defaultSelected: (true|false)`))
    assert.ok(field, `board_test_status 必须配置 ${key}`)
    assert.equal(field![1], 'true', `${key} 必须默认启用（FilterPanel 不再提供字段勾选开关）`)
  }
  console.log('ok - KBN-15 positionResource/process stay selectable in the filter panel')
}

/*
 * 岗位资源/工序是同层配对，不是顺序链。改一方时不能先由通用 descendants
 * 清理把另一方的兼容旧值清掉，否则后续配对判断永远看不到它。
 */
{
  const portalSource = readFileSync(new URL('../src/views/Portal.vue', import.meta.url), 'utf8')
  assert.match(
    portalSource,
    /if \(key !== 'positionResource' && key !== 'process'\) \{\s*clearRealCascadeDescendants\(dashboardCode, key\)/,
    'KBN-15 配对字段必须绕过通用下游清理，保留兼容的 sibling 值',
  )
  console.log('ok - KBN-15 pair fields bypass the generic descendant clear so a compatible sibling survives')
}

/*
 * 线体 routeId 复用与 /routes 跳过。
 *
 * `/lines` 已经下发每条线体的路由 id。确认时如果当前选择链（基地/账套/制造部/车间 + 线体）
 * 能唯一解析出线体级 routeId，就不该再拉全量 `/routes`（400KB+）。该索引必须：
 * - 不随 `clearKbn15BoardTestCatalog()`（手动重试）清空；
 * - 随 auth 会话切换清空，且按完整选择链隔离，避免同名线体跨账套误配；
 * - 只接受线体级 `~`；未知、工厂级、歧义一律 null。
 */
{
  const previous = httpClient.defaults.adapter
  const modes = [{ factoryCode: 'HZ', displayName: '惠州' }]
  const factories = [{
    bigsscode: 'LCT_MESSMT', routeId: 'KBN15_LCT_MESSMT', displayName: '惠州SMT',
    factoryCode: 'HZ', sourceSystemCode: 'MES_ORACLE_HZ_SMT',
  }]
  const bigLines = [{ paramCode: 'P1', paramAlias: '制造三部' }]
  const workshops = [
    { segcode: 'TE2', segdesc: '测试二车间' },
    { segcode: 'TE3', segdesc: '测试三车间' },
    { segcode: 'TE4', segdesc: '测试四车间' },
  ]
  const linesByWorkshop: Record<string, unknown[]> = {
    TE2: [
      { sscode: '23T02', routeId: 'KBN15_LCT_MESSMT~23T02' },
      // 工厂级 id 不是线体路由；不能作为确认目标，也不应写入索引。
      { sscode: '23T09', routeId: 'KBN15_LCT_MESSMT' },
    ],
    TE3: [{ sscode: '23T02', routeId: 'KBN15_LCT_MES01~23T02' }],
    TE4: [
      { sscode: '23T05', routeId: 'KBN15_LCT_MESSMT~23T05' },
      { sscode: '23T05', routeId: 'KBN15_LCT_MES01~23T05' },
    ],
  }
  httpClient.defaults.adapter = async (config: AxiosRequestConfig) => {
    const url = String(config.url)
    const ok = (data: unknown) => ({
      data, status: 200, statusText: 'OK', headers: {}, config: config as InternalAxiosRequestConfig,
    })
    if (url.includes('/modes')) return ok(modes)
    if (url.includes('/factories?factoryCode=')) return ok(factories)
    if (url.endsWith('/big-lines')) return ok(bigLines)
    if (url.endsWith('/workshops')) return ok(workshops)
    const linesMatch = url.match(/\/workshops\/([^/?]+)\/lines$/)
    if (linesMatch) return ok(linesByWorkshop[decodeURIComponent(linesMatch[1]!)] ?? [])
    return ok([])
  }
  const valuesFor = (workshop: string) => ({
    base: '惠州', department: 'LCT_MESSMT', majorLine: '制造三部', workshop,
  })
  async function loadChain(workshop: string): Promise<Record<string, string>> {
    const values = valuesFor(workshop)
    await fetchBoardTestStatusFilterOptions()
    await loadBoardTestStatusCascadeOptions('base', values)
    await loadBoardTestStatusCascadeOptions('department', values)
    await loadBoardTestStatusCascadeOptions('majorLine', values)
    await loadBoardTestStatusCascadeOptions('workshop', values)
    return values
  }
  try {
    clearKbn15BoardTestCatalog()
    clearKbn15LineRouteIdCache()
    const te2 = await loadChain('TE2')
    assert.equal(getBoardTestStatusLineRouteId({ ...te2, line: '23T02' }), 'KBN15_LCT_MESSMT~23T02')
    assert.equal(getBoardTestStatusLineRouteId({ ...te2, line: '23T09' }), null, '工厂级 routeId 不是线体路由')
    assert.equal(getBoardTestStatusLineRouteId({ ...te2, line: 'NOT-A-LINE' }), null)
    assert.equal(getBoardTestStatusLineRouteId({ ...te2, routeId: 'KBN15_LCT_MESSMT', line: '23T02' }), null)

    // 手动重试清空级联目录后，选择值还在屏幕上；确认仍应能从 `/lines` 索引取到 routeId。
    clearKbn15BoardTestCatalog()
    assert.equal(resolveBoardTestStatusRouteId({ ...te2, line: '23T02' }), 'KBN15_LCT_MESSMT~23T02')
    console.log('ok - KBN-15 line routeId survives a catalog retry and skips the /routes reread')

    const te3 = await loadChain('TE3')
    assert.equal(resolveBoardTestStatusRouteId({ ...te3, line: '23T02' }), 'KBN15_LCT_MES01~23T02')
    assert.equal(
      resolveBoardTestStatusRouteId({ ...te2, line: '23T02' }),
      'KBN15_LCT_MESSMT~23T02',
      '同名线体必须按完整选择链隔离，不能串到另一个账套',
    )
    console.log('ok - KBN-15 line routeId index is scoped by the full visible chain')

    const te4 = await loadChain('TE4')
    clearKbn15BoardTestCatalog()
    assert.equal(
      getBoardTestStatusLineRouteId({ ...te4, line: '23T05' }),
      null,
      '同链同名线体出现两个 routeId 时必须保持未解析',
    )
    clearKbn15LineRouteIdCache()
    assert.equal(getBoardTestStatusLineRouteId({ ...te2, line: '23T02' }), null)
    console.log('ok - KBN-15 line routeId index rejects ambiguous lines and clears with the auth session')
  } finally {
    httpClient.defaults.adapter = previous
    clearKbn15BoardTestCatalog()
    clearKbn15LineRouteIdCache()
  }
}

/*
 * Portal 确认路径的跳过条件：只有 KBN-15 且当前线体已有可信 routeId 时才跳过 `/routes`；
 * 无 routeId 时仍走原兜底，并只请求线体解析需要的字段投影。
 */
{
  const portalSource = readFileSync(new URL('../src/views/Portal.vue', import.meta.url), 'utf8')
  assert.match(
    portalSource,
    /targetCode === BOARD_TEST_STATUS_DASHBOARD_CODE\s*\n\s*&& getBoardTestStatusLineRouteId\(filterValues\.value\)/,
    'KBN-15 确认前必须复用已知线体 routeId 并跳过 /routes',
  )
  assert.match(
    portalSource,
    /ensureDashboardRouteCatalog\(\s*targetCode,\s*false,\s*targetCode === BOARD_TEST_STATUS_DASHBOARD_CODE\s*\n\s*\? \{ fields: KBN15_ROUTE_RESOLUTION_FIELDS \}/,
    'KBN-15 /routes 兜底必须使用线体解析字段投影',
  )
  console.log('ok - Portal skips KBN-15 /routes when the line routeId is known and uses a field projection otherwise')
}
