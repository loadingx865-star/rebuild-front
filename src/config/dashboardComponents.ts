import { defineAsyncComponent, h, type Component } from 'vue'
import { loadWithChunkRecovery } from '@/utils/chunkLoadRecovery'

export const DashboardLoadError = {
  render() {
    return h('div', {
      style: {
        display: 'flex',
        flexDirection: 'column',
        alignItems: 'center',
        justifyContent: 'center',
        height: '100%',
        color: '#B0C4D8',
        fontSize: '16px',
        gap: '12px',
      },
    }, [
      h('span', { style: { fontSize: '32px' } }, '⚠'),
      h('span', '看板加载失败'),
      h('span', { style: { fontSize: '12px', opacity: 0.6 } }, '请检查网络后刷新页面'),
    ])
  },
}

function asyncDashboard(loader: () => Promise<{ default: Component }>): Component {
  return defineAsyncComponent({
    // 发布后旧页面手里的 chunk 哈希会 404，这里先重试一次吸收局域网抖动，
    // 确认资源真的已消失后自动刷新页面（冷却保护见 chunkLoadRecovery）。
    loader: () => loadWithChunkRecovery(loader, 'dashboard-component'),
    errorComponent: DashboardLoadError as Component,
    delay: 200,
    // 单个看板 chunk 最大 600KB（ProductionProcessWIP / echarts），
    // 客户内网首次冷缓存时 10s 偏紧，会误报成「看板加载失败」。
    timeout: 30000,
  })
}

const pasteHeadUsageDashboardComponent = asyncDashboard(() => import('@/views/dashboard/PasteHeadUsageDashboard.vue'))
const smtPasteHeadUsageDashboardComponent = asyncDashboard(() => import('@/views/dashboard/SmtPasteHeadUsageDashboard.vue'))

export const dashboardComponentMap: Record<string, Component> = {
  'kbn01-integration': asyncDashboard(() => import('@/views/dashboard/Kbn01IntegrationDashboard.vue')),
  'smt-production': asyncDashboard(() => import('@/views/dashboard/SmtPatchDashboard.vue')),
  'motherboard-repair': asyncDashboard(() => import('@/views/dashboard/MotherboardRepairDashboard.vue')),
  'packaging-production': asyncDashboard(() => import('@/views/dashboard/PackagingProductionDashboard.vue')),
  'work-order-query': asyncDashboard(() => import('@/views/dashboard/WorkOrderQueryDashboard.vue')),
  'central-control': asyncDashboard(() => import('@/views/dashboard/CentralControlDashboard.vue')),
  'feeder-maintenance': asyncDashboard(() => import('@/views/dashboard/FeederMaintenanceDashboard.vue')),
  'smt-repair-workorder': asyncDashboard(() => import('@/views/dashboard/SMTRepairWorkOrderDashboard.vue')),
  'production-process-wip': asyncDashboard(() => import('@/views/dashboard/ProductionProcessWIPDashboard.vue')),
  'smt-material-deduction': asyncDashboard(() => import('@/views/dashboard/SMTMaterialDeductionDashboard.vue')),
  'stencil-status': asyncDashboard(() => import('@/views/dashboard/StencilStatusDashboard.vue')),
  'board-test-status': asyncDashboard(() => import('@/views/dashboard/BoardTestStatusDashboard.vue')),
  'key-personnel-attendance': asyncDashboard(() => import('@/views/dashboard/KeyPersonnelAttendanceDashboard.vue')),
  'assembly-work-order': asyncDashboard(() => import('@/views/dashboard/AssemblyWorkOrderQueryDashboard.vue')),
  'timely-exit-rate': asyncDashboard(() => import('@/views/dashboard/TimelyExitRateDashboard.vue')),
  'timely-repair-rate': asyncDashboard(() => import('@/views/dashboard/TimelyRepairRateDashboard.vue')),
  'paste-head-usage': pasteHeadUsageDashboardComponent,
  'smt-paste-head-usage': smtPasteHeadUsageDashboardComponent,
  'line-body': asyncDashboard(() => import('@/views/dashboard/LineBodyDashboard.vue')),
  'smt-production-wip': asyncDashboard(() => import('@/views/dashboard/SmtProductionWipDashboard.vue')),
  'equipment-maintenance': asyncDashboard(() => import('@/views/dashboard/EquipmentMaintenanceDashboard.vue')),
  'personnel-qualification': asyncDashboard(() => import('@/views/dashboard/PersonnelQualificationDashboard.vue')),
  'zero-defect': asyncDashboard(() => import('@/views/dashboard/ZeroDefectDashboard.vue')),
  // ── SMT 系 7 看板 (多条件动态渲染) ──
  'smt-patch': asyncDashboard(() => import('@/views/dashboard/SmtPatchDashboard.vue')),
  'board-test': asyncDashboard(() => import('@/views/dashboard/BoardTestDashboard.vue')),
  'pre-assembly': asyncDashboard(() => import('@/views/dashboard/PreAssemblyDashboard.vue')),
  'assembly': asyncDashboard(() => import('@/views/dashboard/AssemblyDashboard.vue')),
  'assembly-repair': asyncDashboard(() => import('@/views/dashboard/AssemblyRepairDashboard.vue')),
  'final-test': asyncDashboard(() => import('@/views/dashboard/FinalTestDashboard.vue')),
  'packaging': asyncDashboard(() => import('@/views/dashboard/PackagingDashboard.vue')),
}

export const dashboardTitleMap: Record<string, string> = {
  'kbn01-integration': 'KBN-01D 接入状态',
  'smt-production': '贴片生产达成看板',
  'motherboard-repair': 'SMT主板维修看板',
  'packaging-production': '中控看板-HMI',
  'work-order-query': '在制工单查询看板',
  'central-control': '中控看板',
  'feeder-maintenance': 'Feeder保养预警看板',
  'smt-repair-workorder': 'SMT维修工单看板',
  'production-process-wip': '生产工序WIP看板（HMI）',
  'smt-material-deduction': 'SMT扣料看板',
  'stencil-status': '钢网状态看板',
  'board-test-status': '板测制程段测试状态监控看板',
  'key-personnel-attendance': '线体人员出勤看板',
  'assembly-work-order': '在制工单查询看板-HMI',
  'timely-exit-rate': '及时退机率',
  'timely-repair-rate': '12H维修及时率报表',
  'paste-head-usage': 'SMT吸嘴使用看板',
  'smt-paste-head-usage': 'SMT贴片头使用看板',
  'line-body': '线体看板-HMI',
  'smt-production-wip': '线体看板-WIP',
  'equipment-maintenance': '设备保养看板',
  'personnel-qualification': '人员资质看板',
  'zero-defect': '零缺陷看板',
  // ── SMT 系 7 看板 (多条件动态渲染) ──
  // 通用-线体看板的**看板内**标题统一为「XX生产达成看板」（0926 用户裁定，**SMT 不再保留前缀**，
  // 需求原文举例「选择贴片，看板名叫『贴片生产达成看板』」，且 09-24 复核为「未满足要求」）。
  // 取值必须与 `src/config/smtLayoutProfiles.ts` 的 `PROCESS_SECTION_TITLE_MAP` 保持一致。
  // ⚠️ 这 7 条**只服务看板内标题（#4）**与「按路径键查标题」的回落：2026-09-28 用户裁定后，
  //    线体族的 Portal chrome（#2 筛选面板 / #3 顶部）固定为**入口名**（「线体看板-通用」），
  //    不再跟制程段走 —— 见 `src/config/portalChromeTitle.ts` 与 `Portal.vue` 的 `currentDashboardTitle`。
  //    因此「顶部标题条 ≠ 看板内 h1」对线体族是**预期行为**，不是失同步。
  // 注意 `smt-production` 这个入口 key 在本表上方已有条目，此处不重复声明。
  'smt-patch': '贴片生产达成看板',
  'board-test': '板测生产达成看板',
  'pre-assembly': '预组段生产达成看板',
  'assembly': '组装生产达成看板',
  'assembly-repair': '组装生产达成看板(维修)',
  'final-test': '二测生产达成看板',
  'packaging': '包装生产达成看板',
}

export function getDashboardComponent(code: string): Component | undefined {
  return dashboardComponentMap[code]
}

export function getDashboardTitle(code: string): string {
  return dashboardTitleMap[code] || code
}
