const STORAGE_KEY = 'realtime-dashboard.portal-preview-session'

export interface PortalPreviewSession {
  currentDashboardCode: string
  currentFullscreenPath: string
  confirmedPreviewQuery: Record<string, string>
  confirmedFilterValues: Record<string, string>
  confirmedDashboardCode: string
  confirmedSelectedFields: string[]
}

/** Explicit line links must not inherit a previous board's routeId or filters. */
export function resolveLineBoardPreviewQuery(
  query: Record<string, unknown>,
  session: PortalPreviewSession | null,
): Record<string, string> {
  if (query.processSection && query.line) return {}
  return session?.confirmedPreviewQuery ?? {}
}

export function savePortalPreviewSession(session: PortalPreviewSession): void {
  try {
    sessionStorage.setItem(STORAGE_KEY, JSON.stringify(session))
  } catch {
    // sessionStorage may be unavailable in private mode or quota exceeded.
  }
}

export function readPortalPreviewSession(): PortalPreviewSession | null {
  try {
    const raw = sessionStorage.getItem(STORAGE_KEY)
    if (!raw) return null
    const parsed = JSON.parse(raw) as PortalPreviewSession
    if (!parsed?.currentDashboardCode || !parsed?.confirmedDashboardCode) return null
    return parsed
  } catch {
    return null
  }
}

export function clearPortalPreviewSession(): void {
  try {
    sessionStorage.removeItem(STORAGE_KEY)
  } catch {
    // ignore
  }
}

const DISPLAY_FULLSCREEN_REQUEST_KEY = 'realtime-dashboard.request-display-fullscreen'

export function markDisplayFullscreenRequest(): void {
  try {
    sessionStorage.setItem(DISPLAY_FULLSCREEN_REQUEST_KEY, '1')
  } catch {
    // ignore
  }
}

export function consumeDisplayFullscreenRequest(): boolean {
  try {
    const requested = sessionStorage.getItem(DISPLAY_FULLSCREEN_REQUEST_KEY) === '1'
    sessionStorage.removeItem(DISPLAY_FULLSCREEN_REQUEST_KEY)
    return requested
  } catch {
    return false
  }
}
