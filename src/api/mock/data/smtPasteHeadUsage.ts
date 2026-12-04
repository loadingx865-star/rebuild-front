/** KBN-10 吸嘴看板 mock。 */
const UPDATED_AT = '2026-09-29T14:30:00+08:00'
/** 2026-10-17 后端契约：`/routes` 只返回部门级摘要。 */
export const SMT_SUCTION_NOZZLE_MOCK_DEPARTMENTS = [{
  factoryCode: 'LCT_MESSMT',
  displayName: '惠州SMT',
  departmentCode: 'SMT一车间',
  workshopName: 'SMT一车间',
}]
/** `/departments/{departmentCode}/routes` 的路由明细。 */
export const SMT_SUCTION_NOZZLE_MOCK_DEPARTMENT_ROUTES = [{
  routeId: 'MOCK_SMT_SUCTION_NOZZLE_USAGE_HZ',
  factoryCode: 'LCT_MESSMT',
  accountSet: 'LCT_MESSMT',
  factoryName: '惠州SMT',
  department: 'SMT一车间',
  departmentCode: 'SMT一车间',
  workshopName: 'SMT一车间',
  kanbanType: 'SMT_SUCTION_NOZZLE_USAGE',
  sourceSystemCode: '',
}]
export function buildSmtPasteHeadUsageMockSnapshot(): Record<string, unknown> {
  return { sourceUpdatedAt: UPDATED_AT, components: { suctionNozzleUsage: {
    sourceUpdatedAt: UPDATED_AT, departmentCode: '制造一部', departmentName: '惠州-制造-制造三部【二期】', normalUsingQty: 40, warningMaintainQty: 12, toMaintainQty: 2,
    specSummaries: [{ suctionSpecs: '0.4-WRMmm', onlineTotal: 215, normalUsingQty: 40, warningQty: 12, overdueQty: 2 }, { suctionSpecs: '1.8-10mm', onlineTotal: 47, normalUsingQty: 44, warningQty: 3, overdueQty: 0 }],
    stationStatuses: [{ sscode: '24S04', modules: [{ moduleCode: '1-01', status: 0 }, { moduleCode: '1-02', status: 1 }] }],
    details: [{ sscode: '24S04', moduleCode: '1-01', suctionSpecs: '0.4-WRMmm', uptime: '2026-09-29 08:00', nextUptime: '2026-10-01 08:00', remainingHours: 40 }],
  } } }
}
