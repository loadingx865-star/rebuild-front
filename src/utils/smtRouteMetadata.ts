import type { Kbn01RouteOption } from '@/types/kbn01'

export function normalizeKbn01RouteValue(value: string | null | undefined): string {
  return String(value ?? '').trim().toUpperCase()
}

export function normalizeKbn01Route(route: Kbn01RouteOption): Kbn01RouteOption {
  const raw = route as Kbn01RouteOption & Record<string, unknown>
  const segDesc =
    typeof route.segDesc === 'string' && route.segDesc.trim()
      ? route.segDesc.trim()
      : [raw.seg_desc, raw.segdesc, raw.segName, raw.segname, raw.workshopName]
          .map((value) => (typeof value === 'string' ? value.trim() : ''))
          .find(Boolean) || ''

  return {
    ...route,
    segDesc: segDesc || route.segDesc,
    sscode: normalizeKbn01RouteValue(route.sscode),
    kanbanType: normalizeKbn01RouteValue(route.kanbanType),
  }
}

export function normalizeKbn01Routes(routes: readonly Kbn01RouteOption[]): Kbn01RouteOption[] {
  return routes.map(normalizeKbn01Route)
}

export function findUniqueKbn01Route(
  routes: readonly Kbn01RouteOption[],
  sscode: string | null | undefined,
  kanbanType: string | null | undefined,
): Kbn01RouteOption | null {
  const expectedSscode = normalizeKbn01RouteValue(sscode)
  const expectedKanbanType = normalizeKbn01RouteValue(kanbanType)
  const matches = routes
    .map(normalizeKbn01Route)
    .filter((route) => route.sscode === expectedSscode && route.kanbanType === expectedKanbanType)
  return matches.length === 1 ? matches[0] : null
}
