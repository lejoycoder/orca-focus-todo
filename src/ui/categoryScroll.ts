// Pure horizontal scroll preservation for the category pill bar across header re-renders.
// Keeps the user's scroll position instead of resetting to 0, while nudging minimally when
// the active category pill (including its ▾ management trigger) or inline rename input falls
// outside the visible scroll viewport.

export interface CategoryScrollMetrics {
  prevScrollLeft: number
  clientWidth: number
  scrollWidth: number
  activeStart?: number
  activeEnd?: number
}

export interface CategoryBarElement {
  scrollLeft: number
  readonly clientWidth: number
  readonly scrollWidth: number
  getBoundingClientRect: () => { left: number; right: number }
  querySelector: (selector: string) => { getBoundingClientRect: () => { left: number; right: number } } | null
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(Math.max(value, min), max)
}

export function computeCategoryScrollLeft(metrics: CategoryScrollMetrics): number {
  const { prevScrollLeft, clientWidth, scrollWidth, activeStart, activeEnd } = metrics
  if (clientWidth <= 0) {
    return Math.max(0, prevScrollLeft)
  }
  const maxScroll = Math.max(0, scrollWidth - clientWidth)
  let next = clamp(prevScrollLeft, 0, maxScroll)
  if (activeStart === undefined || activeEnd === undefined) {
    return next
  }
  if (activeStart < next) {
    next = activeStart
  } else if (activeEnd > next + clientWidth) {
    next = activeEnd - clientWidth
  }
  return clamp(next, 0, maxScroll)
}

export function restoreCategoryBarScroll(bar: CategoryBarElement, prevScrollLeft: number): void {
  const clampedPrev = Math.max(0, prevScrollLeft)
  bar.scrollLeft = clampedPrev
  if (bar.clientWidth <= 0) {
    return
  }
  const active = bar.querySelector('.cat-pill.active, .cat-rename-input')
  if (!active) {
    return
  }
  const barRect = bar.getBoundingClientRect()
  const activeRect = active.getBoundingClientRect()
  const activeStart = activeRect.left - barRect.left + bar.scrollLeft
  const activeEnd = activeRect.right - barRect.left + bar.scrollLeft
  bar.scrollLeft = computeCategoryScrollLeft({
    prevScrollLeft: bar.scrollLeft,
    clientWidth: bar.clientWidth,
    scrollWidth: bar.scrollWidth,
    activeStart,
    activeEnd
  })
}
