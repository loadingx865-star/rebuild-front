/** KBN-02 工单在制查询看板 mock。 */
const UPDATED_AT = '2026-09-29T14:30:00+08:00'
export const WORK_ORDER_QUERY_MOCK_ROUTES = [{ routeId: 'MOCK_WORK_ORDER_WIP_GENERAL_HZ', factoryCode: 'LCT_MESSMT', bigsscode: 'LCT_MESSMT', department: '惠州-制造-制造三部【二期】', segcode: 'ASSEMBLY', segName: '组装一车间' }]

/**
 * 追加多页明细，方便在 Mock 模式下检查分页、项目柱图筛选和超期/预警颜色。
 * 所有行都保留源状态“生产中”，仅通过执行时长覆盖不同颜色场景。
 */
const EXTRA_ROWS = Array.from({ length: 24 }, (_, index) => {
  const projects = ['演示项目A', '演示项目B', '通用项目', '演示项目C', '演示项目D', '演示项目E']
  const lines = ['24S04', '24F03', '34S06', '45S02', '12P01', '14G02']
  const leaders = ['演示组长A', '演示组长B', '演示组长C', '演示组长D']
  const standardTime = [72, 60, 96, 48][index % 4]
  const elapsedHours = index % 5 === 0
    ? standardTime + 12
    : index % 5 === 1
      ? 52
      : index % 5 === 2
        ? 18
        : index % 5 === 3
          ? standardTime
          : 34
  const planQty = 800 + (index % 6) * 180
  const inputQty = planQty - 60 - (index % 5) * 25
  const completeQty = Math.max(0, inputQty - 80 - (index % 4) * 15)
  const outputQty = completeQty + (index % 3 === 0 ? 3 : 0)
  return {
    segCode: 'ASSEMBLY',
    segName: '组装一车间',
    processSection: '组装',
    sscode: lines[index % lines.length],
    matModel: projects[index % projects.length],
    mocode: `MOCK-WO-${String(index + 5).padStart(3, '0')}`,
    username: leaders[index % leaders.length],
    itemCode: `ITEM-DEMO-${String(index + 5).padStart(3, '0')}`,
    moPlanQty: planQty,
    moInputQty: inputQty,
    mesCompleteQty: completeQty,
    outputQty,
    moUninputQty: planQty - inputQty,
    wipQty: inputQty - outputQty,
    endQty: Math.max(0, completeQty - 20),
    mdate: '20261010',
    mtime: '080000',
    isProductionOnSun: '1',
    elapsedHours,
    standardTime,
    earlyWarningHours: 48,
    moStatus: '生产中',
    workOrderType: 'normal',
  }
})

export function buildWorkOrderQueryMockSnapshot(): Record<string, unknown> {
  return {
    sourceUpdatedAt: UPDATED_AT,
    generatedAt: UPDATED_AT,
    components: { workOrderWip: {
      sourceUpdatedAt: UPDATED_AT,
      segments: [{ segCode: 'ASSEMBLY', segName: '组装一车间' }],
      rows: [
        { segCode: 'ASSEMBLY', segName: '组装一车间', processSection: '组装', sscode: '24S04', matModel: '演示项目A', mocode: 'MOCK-WO-001', username: '演示操作员1', itemCode: 'ITEM-DEMO-001', moPlanQty: 1200, moInputQty: 860, mesCompleteQty: 320, outputQty: 318, moUninputQty: 340, wipQty: 542, endQty: 300, mdate: '20261010', mtime: '080000', isProductionOnSun: '1', elapsedHours: 6, standardTime: 8, earlyWarningHours: 4, moStatus: '在制', workOrderType: 'normal' },
        { segCode: 'ASSEMBLY', segName: '组装一车间', processSection: '组装', sscode: '24F03', matModel: '演示项目B', mocode: 'MOCK-WO-002', username: '演示操作员2', itemCode: 'ITEM-DEMO-002', moPlanQty: 900, moInputQty: 500, mesCompleteQty: 180, outputQty: 176, moUninputQty: 400, wipQty: 324, endQty: 170, mdate: '20261010', mtime: '080000', isProductionOnSun: '1', elapsedHours: 11, standardTime: 8, earlyWarningHours: 4, moStatus: '预警', workOrderType: 'normal' },
        { segCode: 'ASSEMBLY', segName: '组装一车间', processSection: '组装', sscode: '34S06', matModel: '通用项目', mocode: 'MOCK-WO-003', username: '演示操作员3', itemCode: 'ITEM-DEMO-003', moPlanQty: 700, moInputQty: 700, mesCompleteQty: 680, outputQty: 680, moUninputQty: 0, wipQty: 20, endQty: 680, mdate: '20261010', mtime: '080000', isProductionOnSun: '1', elapsedHours: 2, standardTime: 8, earlyWarningHours: 4, moStatus: '正常', workOrderType: 'normal' },
        { segCode: 'ASSEMBLY', segName: '组装一车间', processSection: '组装', sscode: '45S02', matModel: '演示项目C', mocode: 'MOCK-WO-004', username: '演示操作员4', itemCode: 'ITEM-DEMO-004', moPlanQty: 600, moInputQty: 260, mesCompleteQty: 80, outputQty: 75, moUninputQty: 340, wipQty: 185, endQty: 70, mdate: '20261010', mtime: '080000', isProductionOnSun: '1', elapsedHours: 70, standardTime: 0, earlyWarningHours: 4, moStatus: '在制', workOrderType: 'normal' },
        ...EXTRA_ROWS,
      ],
    } },
  }
}
