export interface PanelVisibilitySignals {
  /** document.visibilityState */
  visibilityState: string
  /** Viewport width (window.innerWidth). */
  innerWidth: number
  /** Viewport height (window.innerHeight). */
  innerHeight: number
  /** Layout box width of the root element (e.g. documentElement.getBoundingClientRect().width), if measured. */
  rootWidth?: number
  /** Layout box height of the root element (e.g. documentElement.getBoundingClientRect().height), if measured. */
  rootHeight?: number
  /** Latest IntersectionObserver result for the root element, if available. */
  intersecting?: boolean | null
}

/** True when the panel viewport and root element both have non-zero layout dimensions. */
export function hasPanelLayoutSize(
  signals: Pick<PanelVisibilitySignals, 'innerWidth' | 'innerHeight' | 'rootWidth' | 'rootHeight'>
): boolean {
  if (!(signals.innerWidth > 0 && signals.innerHeight > 0)) {
    return false
  }
  if (signals.rootWidth !== undefined && !(signals.rootWidth > 0)) {
    return false
  }
  if (signals.rootHeight !== undefined && !(signals.rootHeight > 0)) {
    return false
  }
  return true
}

/**
 * Determines whether the panel iframe is actually visible to the user.
 * Under `whenHidden: "keep"`, Chromium often keeps `document.visibilityState === "visible"`
 * even when the host hides an inactive tab with `display: none` or collapses the sidebar to 0x0.
 */
export function isPanelVisible(signals: PanelVisibilitySignals): boolean {
  if (signals.visibilityState !== 'visible') {
    return false
  }
  if (!hasPanelLayoutSize(signals)) {
    return false
  }
  if (signals.intersecting === false) {
    return false
  }
  return true
}

export interface VisibilityUpdate {
  visible: boolean
  changed: boolean
}

export interface VisibilityTracker {
  update: (signals: PanelVisibilitySignals, force?: boolean) => VisibilityUpdate
  markHidden: () => VisibilityUpdate
}

/** Deduplicates panel visibility transitions before reporting them to the worker. */
export function createVisibilityTracker(onReport: (visible: boolean) => void): VisibilityTracker {
  let last: boolean | null = null
  const emit = (visible: boolean, force = false): VisibilityUpdate => {
    const changed = last !== visible
    if (!force && !changed) {
      return { visible, changed: false }
    }
    last = visible
    onReport(visible)
    return { visible, changed }
  }
  return {
    update: (signals, force = false) => emit(isPanelVisible(signals), force),
    markHidden: () => emit(false)
  }
}
