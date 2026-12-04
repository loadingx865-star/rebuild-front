/** KBN-11 Feeder 保养预警看板 mock。 */
const UPDATED_AT = '2026-09-29T14:30:00+08:00'
export const FEEDER_MAINTENANCE_MOCK_ROUTES = [{ routeId: 'MOCK_FEEDER_MAINTENANCE_HZ', factoryCode: 'LCT_MESSMT', bigsscode: 'LCT_MESSMT', displayName: '惠州-制造-制造三部【二期】', departmentName: '惠州-制造-制造三部【二期】', segName: 'SMT一车间', segcode: 'SMT01', sscode: '24S04' }]
export function buildFeederMaintenanceMockSnapshot(): Record<string, unknown> {
  return { sourceUpdatedAt: UPDATED_AT, components: { feederMaintenanceWarning: {
    sourceUpdatedAt: UPDATED_AT, viewSetId: 'MOCK_FEEDER_MAINTENANCE_HZ',
    feederStatus: [{ sscode: '24S04', normalQty: 86, alertQty: 12, overtimeQty: 3 }, { sscode: '24F03', normalQty: 74, alertQty: 8, overtimeQty: 1 }],
    feederSpec: [{ feederSpecCode: '8mm', totalQty: 120, onlineQty: 112, offlineQty: 8, alertQty: 12, overtimeQty: 3 }, { feederSpecCode: '12mm', totalQty: 80, onlineQty: 76, offlineQty: 4, alertQty: 8, overtimeQty: 1 }],
    feederAlart: [{ feederCode: 'FD-DEMO-001', sscode: '24S04', machineStationCode: '贴片机01', maintainDate: '2026-09-28', maintainUser: '演示维护员', remainingTimes: 2, remainingDays: 1 }],
    feederOverTime: [{ feederCode: 'FD-DEMO-002', sscode: '24F03', machineStationCode: '贴片机02', maintainDate: '2026-09-20', maintainUser: '演示维护员', remainingTimes: 0, remainingDays: -2 }],
  } } }
}
