import { createRouter, createWebHistory, type RouteRecordRaw } from 'vue-router'
import { parseSsoHandoffHash } from '@/api/auth'
import { pinia, useAuthStore } from '@/store'
import { AUTH_SESSION_EXPIRED_EVENT, type AuthSessionExpiredDetail } from '@/store/auth'
import { getDashboardConfig } from '@/config/dashboards'
import { hasPermission } from '@/security/permission'
import { isDashboardApiMode } from '@/api/dashboardMode'
import { hasPasteHeadDirectQuery } from '@/api/kbn10UsageMapping'
import { getPasteHeadDashboardTypeConfig } from '@/api/pasteHeadUsage'
import { hasPortalDashboardQuery, isPortalEntry } from '@/config/portalEntries'

const PERMISSION_FILTER_ENABLED = false
const API_REQUIRED_QUERY: Record<string, string[]> = {
  // Feeder uses the canonical Portal dimensions. The opaque routeId is still
  // carried when the Portal opens a real dashboard directly.
  '/feeder-maintenance': ['base', 'department', 'workshop'],
  '/paste-head-usage': ['base', 'department'],
  '/smt-paste-head-usage': ['base', 'department'],
  '/stencil-status': ['base', 'accountSet'],
}
const DIRECT_DASHBOARD_META = {
  requiresAuth: true,
  directDashboard: true,
  canvasProfile: 'production-2k',
}

const PRODUCTION_2K_META = {
  ...DIRECT_DASHBOARD_META,
  canvasProfile: 'production-2k',
}

const routes: RouteRecordRaw[] = [
  {
    path: '/',
    redirect: '/dashboards',
  },
  {
    path: '/login',
    name: 'login',
    component: () => import('@/views/Login.vue'),
    meta: {
      requiresAuth: false,
    },
  },
  {
    path: '/403',
    name: 'forbidden',
    component: () => import('@/views/Forbidden.vue'),
    meta: {
      requiresAuth: false,
    },
  },
  {
    path: '/dashboards',
    name: 'dashboards',
    component: () => import('@/views/DashboardCatalog.vue'),
    meta: { requiresAuth: true },
  },
  {
    path: '/admin',
    name: 'admin',
    redirect: '/admin/catalog',
    meta: { requiresAuth: true },
  },
  {
    path: '/admin/catalog',
    name: 'admin-catalog',
    component: () => import('@/views/AdminCatalogPage.vue'),
    meta: { requiresAuth: true },
  },
  {
    path: '/admin/users',
    name: 'admin-users',
    component: () => import('@/views/AdminUsersPage.vue'),
    meta: { requiresAuth: true },
  },
  {
    path: '/admin/permissions',
    name: 'admin-permissions',
    component: () => import('@/views/AdminPermissionsPage.vue'),
    meta: { requiresAuth: true },
  },
  {
    path: '/admin/system',
    name: 'admin-system',
    component: () => import('@/views/AdminSystemPage.vue'),
    meta: { requiresAuth: true },
  },
  {
    path: '/portal',
    redirect: (to) => ({ path: '/dashboards', query: to.query, hash: to.hash }),
  },
  {
    path: '/kbn01-integration',
    name: 'kbn01-integration',
    component: () => import('@/views/dashboard/Kbn01IntegrationDashboard.vue'),
    meta: DIRECT_DASHBOARD_META,
  },
  {
    path: '/smt-production',
    name: 'smt-production',
    component: () => import('@/views/dashboard/SmtPatchDashboard.vue'),
    meta: PRODUCTION_2K_META,
  },
  {
    path: '/smt-production-wip',
    name: 'smt-production-wip',
    component: () => import('@/views/dashboard/SmtProductionWipDashboard.vue'),
    meta: PRODUCTION_2K_META,
  },
  {
    path: '/motherboard-repair',
    name: 'motherboard-repair',
    component: () => import('@/views/dashboard/MotherboardRepairDashboard.vue'),
    meta: DIRECT_DASHBOARD_META,
  },
  {
    path: '/packaging-production',
    name: 'packaging-production',
    component: () => import('@/views/dashboard/PackagingProductionDashboard.vue'),
    meta: DIRECT_DASHBOARD_META,
  },
  {
    path: '/work-order-query',
    name: 'work-order-query',
    component: () => import('@/views/dashboard/WorkOrderQueryDashboard.vue'),
    meta: DIRECT_DASHBOARD_META,
  },
  {
    path: '/central-control',
    name: 'central-control',
    component: () => import('@/views/dashboard/CentralControlDashboard.vue'),
    meta: DIRECT_DASHBOARD_META,
  },
  {
    path: '/feeder-maintenance',
    name: 'feeder-maintenance',
    component: () => import('@/views/dashboard/FeederMaintenanceDashboard.vue'),
    meta: DIRECT_DASHBOARD_META,
  },
  {
    path: '/smt-repair-workorder',
    name: 'smt-repair-workorder',
    component: () => import('@/views/dashboard/SMTRepairWorkOrderDashboard.vue'),
    meta: DIRECT_DASHBOARD_META,
  },
  {
    path: '/production-process-wip',
    name: 'production-process-wip',
    component: () => import('@/views/dashboard/ProductionProcessWIPDashboard.vue'),
    meta: DIRECT_DASHBOARD_META,
  },
  {
    path: '/smt-material-deduction',
    name: 'smt-material-deduction',
    component: () => import('@/views/dashboard/SMTMaterialDeductionDashboard.vue'),
    meta: DIRECT_DASHBOARD_META,
  },
  {
    path: '/stencil-status',
    name: 'stencil-status',
    component: () => import('@/views/dashboard/StencilStatusDashboard.vue'),
    meta: PRODUCTION_2K_META,
  },
  {
    path: '/board-test-status',
    name: 'board-test-status',
    component: () => import('@/views/dashboard/BoardTestStatusDashboard.vue'),
    meta: DIRECT_DASHBOARD_META,
  },
  {
    path: '/key-personnel-attendance',
    name: 'key-personnel-attendance',
    component: () => import('@/views/dashboard/KeyPersonnelAttendanceDashboard.vue'),
    meta: DIRECT_DASHBOARD_META,
  },
  {
    path: '/assembly-work-order',
    name: 'assembly-work-order',
    component: () => import('@/views/dashboard/AssemblyWorkOrderQueryDashboard.vue'),
    meta: DIRECT_DASHBOARD_META,
  },
  {
    /**
     * 工单WIP明细独立页面（2026-11-05：用户要求由看板浮层弹窗改为「点击跳转新页面展示」）。
     * 参数全部走 query：moCode / line / backPath + 看板同一套筛选（base、department、workshop…）。
     */
    path: '/work-order-wip-detail',
    name: 'work-order-wip-detail',
    component: () => import('@/views/dashboard/WorkOrderWipDetailPage.vue'),
    meta: DIRECT_DASHBOARD_META,
  },
  {
    path: '/timely-exit-rate',
    name: 'timely-exit-rate',
    component: () => import('@/views/dashboard/TimelyExitRateDashboard.vue'),
    meta: DIRECT_DASHBOARD_META,
  },
  {
    path: '/timely-repair-rate',
    name: 'timely-repair-rate',
    component: () => import('@/views/dashboard/TimelyRepairRateDashboard.vue'),
    meta: DIRECT_DASHBOARD_META,
  },
  {
    path: '/paste-head-usage',
    name: 'paste-head-usage',
    component: () => import('@/views/dashboard/PasteHeadUsageDashboard.vue'),
    meta: DIRECT_DASHBOARD_META,
  },
  {
    path: '/smt-paste-head-usage',
    name: 'smt-paste-head-usage',
    component: () => import('@/views/dashboard/SmtPasteHeadUsageDashboard.vue'),
    meta: DIRECT_DASHBOARD_META,
  },
  {
    path: '/line-body',
    name: 'line-body',
    component: () => import('@/views/dashboard/LineBodyDashboard.vue'),
    meta: DIRECT_DASHBOARD_META,
  },
  {
    path: '/equipment-maintenance',
    name: 'equipment-maintenance',
    component: () => import('@/views/dashboard/EquipmentMaintenanceDashboard.vue'),
    meta: DIRECT_DASHBOARD_META,
  },
  {
    path: '/personnel-qualification',
    name: 'personnel-qualification',
    component: () => import('@/views/dashboard/PersonnelQualificationDashboard.vue'),
    meta: DIRECT_DASHBOARD_META,
  },
  {
    path: '/zero-defect',
    name: 'zero-defect',
    component: () => import('@/views/dashboard/ZeroDefectDashboard.vue'),
    meta: DIRECT_DASHBOARD_META,
  },
  // ── SMT 系 7 看板 (多条件动态渲染, 直连路由) ──
  {
    path: '/smt-patch',
    name: 'smt-patch',
    component: () => import('@/views/dashboard/SmtPatchDashboard.vue'),
    meta: PRODUCTION_2K_META,
  },
  {
    path: '/board-test',
    name: 'board-test',
    component: () => import('@/views/dashboard/BoardTestDashboard.vue'),
    meta: PRODUCTION_2K_META,
  },
  {
    path: '/pre-assembly',
    name: 'pre-assembly',
    component: () => import('@/views/dashboard/PreAssemblyDashboard.vue'),
    meta: PRODUCTION_2K_META,
  },
  {
    path: '/assembly',
    name: 'assembly',
    component: () => import('@/views/dashboard/AssemblyDashboard.vue'),
    meta: PRODUCTION_2K_META,
  },
  {
    path: '/assembly-repair',
    name: 'assembly-repair',
    component: () => import('@/views/dashboard/AssemblyRepairDashboard.vue'),
    meta: PRODUCTION_2K_META,
  },
  {
    path: '/final-test',
    name: 'final-test',
    component: () => import('@/views/dashboard/FinalTestDashboard.vue'),
    meta: PRODUCTION_2K_META,
  },
  {
    path: '/packaging',
    name: 'packaging',
    component: () => import('@/views/dashboard/PackagingDashboard.vue'),
    meta: PRODUCTION_2K_META,
  },
  {
    path: '/:pathMatch(.*)*',
    redirect: '/dashboards',
  },
]

const router = createRouter({
  history: createWebHistory(import.meta.env.BASE_URL),
  routes,
})

if (typeof window !== 'undefined') {
  window.addEventListener(AUTH_SESSION_EXPIRED_EVENT, ((event: Event) => {
    const detail = (event as CustomEvent<AuthSessionExpiredDetail | undefined>).detail
    const currentPath = router.currentRoute.value.fullPath
    const redirect = detail?.redirect && !detail.redirect.startsWith('/login')
      ? detail.redirect
      : currentPath === '/login'
        ? '/dashboards'
        : currentPath

    if (router.currentRoute.value.path === '/login') {
      return
    }

    void router.replace({
      path: '/login',
      query: {
        redirect,
        reason: detail?.errorCode === 'SESSION_IDLE_EXPIRED' ? 'session-idle-expired' : 'session-expired',
      },
    })
  }) as EventListener)
}

router.beforeEach((to) => {
  const authStore = useAuthStore(pinia)
  authStore.initialize()

  const isLoggedIn = authStore.isLoggedIn
  const requiresAuth = Boolean(to.meta.requiresAuth)
  const isDirectDashboard = Boolean(to.meta.directDashboard)

  // SSO 回调落在 /login#sso_token=... 时，即使本地残留旧会话也必须放行，
  // 由 Login 页消费 fragment 后按自身逻辑跳转；否则守卫会先重定向到
  // /dashboards 并丢掉交接参数。
  const hasSsoHandoff = to.path === '/login' && parseSsoHandoffHash(to.hash) !== null
  if (to.path === '/login' && isLoggedIn && !hasSsoHandoff) {
    return '/dashboards'
  }

  if (requiresAuth && !isLoggedIn) {
    return `/login?redirect=${encodeURIComponent(to.fullPath)}`
  }

  if (isDirectDashboard) {
    // Older filter confirmations changed only dashboardType. Restore those URLs
    // to the matching view, while leaving an open filter dialog on its current page.
    if (!to.query.editDashboard && (to.path === '/paste-head-usage' || to.path === '/smt-paste-head-usage')) {
      const dashboardType = getPasteHeadDashboardTypeConfig(to.query.dashboardType)
      if (dashboardType && dashboardType.routePath !== to.path) {
        return { path: dashboardType.routePath, query: to.query, hash: to.hash, replace: true }
      }
    }
    // A direct dashboard opens its query dialog with this marker before the
    // opaque routeId exists. Allow that first visit; confirmation replaces the
    // marker with the real query contract.
    if (typeof to.query.editDashboard === 'string' && isPortalEntry(to.query.editDashboard)) return true
    if (isDashboardApiMode() && !hasPortalDashboardQuery(to.path, to.query)) {
      return '/dashboards'
    }
    if (to.path === '/paste-head-usage' || to.path === '/smt-paste-head-usage') {
      if (isDashboardApiMode() && !hasPasteHeadDirectQuery(to.query)) {
        return '/dashboards'
      }
      return true
    }
    const requiredQuery = API_REQUIRED_QUERY[to.path]
    if (isDashboardApiMode() && requiredQuery?.some((key) => {
      const value = to.query[key]
      return typeof value !== 'string' || value.trim() === ''
    })) {
      return '/dashboards'
    }
    return true
  }

  if (PERMISSION_FILTER_ENABLED && requiresAuth) {
    const dashboardCode = to.path.replace(/^\//, '').replace(/-/g, '_')
    const config = getDashboardConfig(dashboardCode)
    if (config?.permissionKey && !hasPermission(config.permissionKey)) {
      return '/403'
    }
  }

  return true
})

export default router
