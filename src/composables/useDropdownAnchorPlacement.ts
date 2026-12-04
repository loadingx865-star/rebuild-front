export type DropdownPlacement = 'down' | 'up'

export interface DropdownAnchorMetrics {
  placement: DropdownPlacement
  maxHeight: number
}

const DEFAULT_MAX_HEIGHT = 240
const DROPDOWN_GAP = 4

export function measureDropdownAnchorPlacement(
  controlEl: HTMLElement,
  preferredMaxHeight = DEFAULT_MAX_HEIGHT,
): DropdownAnchorMetrics {
  const rect = controlEl.getBoundingClientRect()
  let limitBottom = window.innerHeight - DROPDOWN_GAP
  let limitTop = DROPDOWN_GAP

  const scrollRoot = controlEl.closest('.panel-content')
  if (scrollRoot instanceof HTMLElement) {
    const scrollRect = scrollRoot.getBoundingClientRect()
    limitBottom = Math.min(limitBottom, scrollRect.bottom)
    limitTop = Math.max(limitTop, scrollRect.top)
  }

  const panel = controlEl.closest('.filter-panel')
  const footer = panel?.querySelector('.panel-footer')
  if (footer instanceof HTMLElement) {
    limitBottom = Math.min(limitBottom, footer.getBoundingClientRect().top)
  }

  const spaceBelow = Math.max(0, limitBottom - rect.bottom - DROPDOWN_GAP)
  const spaceAbove = Math.max(0, rect.top - limitTop - DROPDOWN_GAP)

  const placement: DropdownPlacement =
    spaceBelow >= spaceAbove ? 'down' : 'up'

  const available = placement === 'down' ? spaceBelow : spaceAbove

  return {
    placement,
    maxHeight: Math.min(preferredMaxHeight, available || preferredMaxHeight),
  }
}

export function bindDropdownAnchorListeners(
  controlEl: HTMLElement,
  sync: () => void,
): () => void {
  const scrollRoot = controlEl.closest('.panel-content')
  window.addEventListener('resize', sync)
  scrollRoot?.addEventListener('scroll', sync, { passive: true })

  return () => {
    window.removeEventListener('resize', sync)
    scrollRoot?.removeEventListener('scroll', sync)
  }
}
