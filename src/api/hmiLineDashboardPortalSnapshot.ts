import type { PortalPreviewSession } from '@/utils/portalPreviewSession'

const HMI_SCOPE_FIELDS = [
  'routeId', 'base', 'department', 'majorLine', 'workshop', 'processSection', 'line',
] as const
const HMI_PORTAL_CODES = new Set(['line_body', 'hmi_line_dashboard'])

function queryValues(source: Record<string, unknown> = {}): Record<string, string> {
  const values: Record<string, string> = {}
  for (const [key, raw] of Object.entries(source)) {
    const value = Array.isArray(raw) ? raw[0] : raw
    if (typeof value !== 'string' || !value.trim()) continue
    values[key] = value.trim()
  }
  return values
}

function hasScope(values: Record<string, string>): boolean {
  return HMI_SCOPE_FIELDS.some((key) => Boolean(values[key]))
}

/** Recover the confirmed HMI selection before the shared KBN-01D consumer runs. */
export function resolveHmiLineDashboardPreviewQuery(options: {
  routeQuery: Record<string, unknown>
  previewQuery?: Record<string, unknown>
  session?: PortalPreviewSession | null
}): Record<string, string> {
  const route = queryValues(options.routeQuery)
  const preview = queryValues(options.previewQuery)
  const session = options.session
  let values: Record<string, string>

  if (hasScope(route)) {
    // A direct link owns its full selection. Never pair its line with another
    // preview/session's opaque routeId, even when a line exists in two accounts.
    const display = { ...preview }
    for (const key of HMI_SCOPE_FIELDS) delete display[key]
    values = { ...display, ...route }
  } else if (hasScope(preview)) {
    values = { ...preview, ...route }
  } else if (session && HMI_PORTAL_CODES.has(session.confirmedDashboardCode)) {
    const saved = {
      ...queryValues(session.confirmedFilterValues),
      ...queryValues(session.confirmedPreviewQuery),
    }
    if (!saved.processSection || !saved.line) return {}
    values = { ...saved, ...preview, ...route }
  } else {
    return {}
  }

  // Missing selections stay missing; the page asks for filters instead of
  // silently querying the old demonstration line (SMT / 24S04).
  if (!values.processSection || !values.line) return { ...values, customer: '示例客户' }
  // Do not seed the legacy preview display defaults (出勤/标准/目标/每小时产出) here.
  // C# XMKB computes those cards from the source; seeding them into the URL would make
  // every HMI line show the same fixed values.
  return {
    ...values,
    customer: '示例客户',
  }
}
