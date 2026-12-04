import { fetchReadyDashboardDirectory } from './dashboardDirectory'

export type CentralControlFactoryOption = {
  bigsscode: string
  routeId: string
  displayName: string
}

export type CentralControlWorkshopOption = {
  segcode: string
  paramCode: string
  processName: string
  ssCodes: string
}

/** C# 登录页 bigsscode 列表（配置工厂锚点 + C# 展示名）。 */
export async function fetchCentralControlFactories(): Promise<CentralControlFactoryOption[]> {
  const factories = await fetchReadyDashboardDirectory<CentralControlFactoryOption>(
    '/v1/dashboards/CONTROL_CENTER_GENERAL/factories',
  )
  return factories.filter((item) => item.displayName?.trim() && item.bigsscode?.trim())
}

/**
 * Oracle 车间发现（C# GetSegCodeByCode）。参数组继续区分通用与 HMI；门户代号也必须是
 * 当前看板的代号——后端按 URI 判定 portalCode 权限，不按参数组改变归属。
 */
export async function fetchCentralControlWorkshops(
  bigsscode: string,
  paramGroupCode = 'zkkbsscode_longcheer',
  portalCode: 'CONTROL_CENTER_GENERAL' | 'CONTROL_CENTER_HMI' = 'CONTROL_CENTER_GENERAL',
): Promise<CentralControlWorkshopOption[]> {
  const workshops = await fetchReadyDashboardDirectory<CentralControlWorkshopOption>(
    `/v1/dashboards/${portalCode}/factories/${encodeURIComponent(bigsscode)}/workshops?paramGroupCode=${encodeURIComponent(paramGroupCode)}`,
  )
  return workshops.filter((item) => item.paramCode?.trim())
}
