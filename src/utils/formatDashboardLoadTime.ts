export const SHANGHAI_TIME_ZONE = 'Asia/Shanghai'

function parseDashboardLoadInstant(value: string | null | undefined): Date | null {
  if (!value) return null
  const parsed = Date.parse(value)
  if (!Number.isFinite(parsed)) return null
  return new Date(parsed)
}

export function formatDashboardLoadDate(value: string | null | undefined): string {
  const date = parseDashboardLoadInstant(value)
  if (!date) return '—'

  const datePart = date.toLocaleDateString('zh-CN', {
    timeZone: SHANGHAI_TIME_ZONE,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  })
  const weekday = new Intl.DateTimeFormat('zh-CN', {
    timeZone: SHANGHAI_TIME_ZONE,
    weekday: 'long',
  }).format(date)
  return `${datePart} ${weekday}`
}

export function formatDashboardLoadTime(value: string | null | undefined): string {
  const date = parseDashboardLoadInstant(value)
  if (!date) return value && !Number.isFinite(Date.parse(value)) ? value : '—'

  return date.toLocaleTimeString('zh-CN', {
    timeZone: SHANGHAI_TIME_ZONE,
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
  })
}

export function splitDashboardLoadDateLabel(label: string): { date: string; weekday: string } {
  if (label === '—') return { date: '—', weekday: '' }

  const lastSpace = label.lastIndexOf(' ')
  if (lastSpace > 0 && label.slice(lastSpace + 1).startsWith('星期')) {
    return { date: label.slice(0, lastSpace), weekday: label.slice(lastSpace + 1) }
  }

  return { date: label, weekday: '' }
}
