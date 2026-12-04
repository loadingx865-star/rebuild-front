/** KBN-10 贴片头看板 mock。 */
const UPDATED_AT = '2026-09-29T14:30:00+08:00'
export const PASTE_HEAD_USAGE_MOCK_ROUTES = [{ routeId: 'MOCK_SMT_PASTE_HEAD_USAGE_HZ', factoryCode: 'LCT_MESSMT', bigsscode: 'LCT_MESSMT', departmentCode: 'SMT一车间', department: 'SMT一车间' }]
export function buildPasteHeadUsageMockSnapshot(): Record<string, unknown> {
  return { sourceUpdatedAt: UPDATED_AT, components: { pasteHeadUsage: {
    sourceUpdatedAt: UPDATED_AT, departmentCode: '制造一部', departmentName: '惠州-制造-制造三部【二期】', normalUsingQty: 43, warningMaintainQty: 9, toMaintainQty: 3,
    summaries: [
      { modelCode: 'H04SF', totalCount: 1, onlineCount: 0, offlineCount: 1, warningCount: 0, overdueCount: 0 },
      { modelCode: 'H04', totalCount: 1, onlineCount: 0, offlineCount: 1, warningCount: 0, overdueCount: 0 },
      { modelCode: 'H04S', totalCount: 1, onlineCount: 1, offlineCount: 0, warningCount: 0, overdueCount: 0 },
      { modelCode: 'H04SF', totalCount: 40, onlineCount: 28, offlineCount: 12, warningCount: 0, overdueCount: 0 },
      { modelCode: 'H08', totalCount: 15, onlineCount: 5, offlineCount: 10, warningCount: 0, overdueCount: 0 },
      { modelCode: 'H12HS', totalCount: 18, onlineCount: 13, offlineCount: 5, warningCount: 0, overdueCount: 0 },
      { modelCode: 'H24', totalCount: 19, onlineCount: 2, offlineCount: 17, warningCount: 1, overdueCount: 0 },
      { modelCode: 'H24G', totalCount: 24, onlineCount: 16, offlineCount: 8, warningCount: 0, overdueCount: 0 },
      { modelCode: 'H24S', totalCount: 143, onlineCount: 101, offlineCount: 42, warningCount: 0, overdueCount: 1 },
      { modelCode: 'V12', totalCount: 27, onlineCount: 17, offlineCount: 10, warningCount: 0, overdueCount: 0 },
      { modelCode: '保养专用', totalCount: 1, onlineCount: 0, offlineCount: 1, warningCount: 0, overdueCount: 0 },
      { modelCode: 'H04SF-2', totalCount: 6, onlineCount: 4, offlineCount: 2, warningCount: 0, overdueCount: 0 },
      { modelCode: 'H08S', totalCount: 9, onlineCount: 6, offlineCount: 3, warningCount: 0, overdueCount: 0 },
      { modelCode: 'H12', totalCount: 12, onlineCount: 8, offlineCount: 4, warningCount: 0, overdueCount: 0 },
      { modelCode: 'H12G', totalCount: 7, onlineCount: 5, offlineCount: 2, warningCount: 0, overdueCount: 0 },
      { modelCode: 'H16', totalCount: 5, onlineCount: 3, offlineCount: 2, warningCount: 0, overdueCount: 0 },
      { modelCode: 'H20', totalCount: 11, onlineCount: 7, offlineCount: 4, warningCount: 1, overdueCount: 0 },
      { modelCode: 'H24HS', totalCount: 8, onlineCount: 6, offlineCount: 2, warningCount: 0, overdueCount: 0 },
      { modelCode: 'H32', totalCount: 4, onlineCount: 2, offlineCount: 2, warningCount: 0, overdueCount: 0 },
      { modelCode: 'V08', totalCount: 3, onlineCount: 2, offlineCount: 1, warningCount: 0, overdueCount: 0 },
      { modelCode: 'V12S', totalCount: 14, onlineCount: 9, offlineCount: 5, warningCount: 0, overdueCount: 0 },
      { modelCode: 'V16', totalCount: 2, onlineCount: 1, offlineCount: 1, warningCount: 0, overdueCount: 0 },
    ],
    stationStatuses: [{ sscode: '24S04', modules: [{ moduleCode: '1', status: 0 }, { moduleCode: '2', status: 1 }, { moduleCode: '3', status: 2 }] }],
    details: [{ sscode: '24S04', moduleCode: '1', modelCode: 'H24S', pasteCode: 'PH-DEMO-001', maintainDate: '2026-09-25', maintainer: '演示维护员', nextMaintainDate: '2026-10-25', remainingDays: 26 }, { sscode: '24S04', moduleCode: '2', modelCode: 'H24S', pasteCode: 'PH-DEMO-002', maintainDate: '2026-09-20', maintainer: '演示维护员', nextMaintainDate: '2026-09-30', remainingDays: 1 }],
  } } }
}
