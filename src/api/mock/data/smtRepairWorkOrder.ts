/** KBN-17 SMT 维修工单看板 mock。 */
const UPDATED_AT = '2026-09-29T14:30:00+08:00'
export const SMT_REPAIR_WORK_ORDER_MOCK_ROUTES = [{ routeId: 'MOCK_SMT_REPAIR_WORK_ORDER_HZ', factoryCode: 'LCT_MESSMT', bigsscode: 'LCT_MESSMT', department: '惠州-制造-制造三部【二期】', segcode: 'TS', segName: '三部SMT维修车间' }]
export function buildSmtRepairWorkOrderMockSnapshot(): Record<string, unknown> {
  return { sourceUpdatedAt: UPDATED_AT, components: { smtRepairWorkOrder: {
    sourceUpdatedAt: UPDATED_AT, factoryCode: 'LCT_MESSMT', segcode: 'TS', headerContext: { segcode: 'TS' }, moQty: { smtRepairMoQty: 10 },
    projectOptions: { options: ['M381', 'P62'], selectedProjectCode: '' },
    dailyTrend: { labels: ['09/28', '09/29'], moQty: [12, 15], overTimeMoQty: [2, 3], repairCloseMoQty: [9, 12], closeRatePct: [90, 88.5], axis: { countMin: 0, countMax: 20, countInterval: 4, pctMin: 80, pctMax: 100, pctInterval: 4 } },
    moAge: { rows: [{ projectCode: 'ALL', projectCodeRaw: 'ALL', customProjectCode: 'ALL', moCode: 'ALL', totalWip: 18, wip0T12: 12, wip12T24: 3, wip24T72: 2, wip72T168: 1, wip168T: 0 }, { projectCode: 'M381(XM-M381)', projectCodeRaw: 'M381', customProjectCode: 'XM-M381', moCode: 'MO-DEMO-001', totalWip: 12, wip0T12: 8, wip12T24: 2, wip24T72: 1, wip72T168: 1, wip168T: 0 }] },
    snByMo: { 'MO-DEMO-001': [{ sn: 'SN-DEMO-001', inDate: '2026/09/29', userName: '演示操作员1', inTime: '2026/09/29 09:15:00' }] },
  } } }
}
