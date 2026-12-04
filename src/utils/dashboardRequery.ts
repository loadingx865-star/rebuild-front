import type { InjectionKey } from 'vue'

export const DASHBOARD_REQUERY_KEY: InjectionKey<() => void> = Symbol('dashboard-requery')

export function dashboardQueryKey(path: string, query: Record<string, unknown>): string {
  return `${path}:${JSON.stringify(Object.entries(query)
    .filter(([key]) => key !== 'editDashboard')
    .sort(([left], [right]) => left.localeCompare(right)))}`
}
