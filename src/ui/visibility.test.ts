import { assert, test } from 'orca/testing'
import { createVisibilityTracker, hasPanelLayoutSize, isPanelVisible } from './visibility.ts'

test('isPanelVisible requires document visible, non-zero viewport/layout size, and non-hidden intersection', () => {
  const visible = {
    visibilityState: 'visible',
    innerWidth: 320,
    innerHeight: 720,
    rootWidth: 320,
    rootHeight: 720,
    intersecting: true
  }
  assert.equal(isPanelVisible(visible), true)
  // Before IntersectionObserver has reported, null/undefined does not block visibility.
  assert.equal(isPanelVisible({ ...visible, intersecting: null }), true)
  assert.equal(isPanelVisible({ visibilityState: 'visible', innerWidth: 320, innerHeight: 720 }), true)

  // Document hidden -> not visible even if dimensions remain non-zero.
  assert.equal(isPanelVisible({ ...visible, visibilityState: 'hidden' }), false)

  // Under whenHidden: "keep", switching tabs can keep document.visibilityState === 'visible'
  // while collapsing the iframe viewport or root box to 0 (e.g. display: none / collapsed sidebar).
  assert.equal(isPanelVisible({ ...visible, innerWidth: 0, rootWidth: 0 }), false)
  assert.equal(isPanelVisible({ ...visible, innerHeight: 0, rootHeight: 0 }), false)
  assert.equal(isPanelVisible({ ...visible, innerWidth: 0, innerHeight: 0 }), false)
  assert.equal(isPanelVisible({ ...visible, rootWidth: 0 }), false)
  assert.equal(isPanelVisible({ ...visible, rootHeight: 0 }), false)

  // Clipped/offscreen iframe reported as non-intersecting -> not visible.
  assert.equal(isPanelVisible({ ...visible, intersecting: false }), false)

  // Recovering to non-zero dimensions and intersecting -> visible again.
  assert.equal(hasPanelLayoutSize({ innerWidth: 0, innerHeight: 720, rootWidth: 0, rootHeight: 720 }), false)
  assert.equal(hasPanelLayoutSize({ innerWidth: 300, innerHeight: 720, rootWidth: 300, rootHeight: 720 }), true)
  assert.equal(isPanelVisible({ ...visible, innerWidth: 300, rootWidth: 300, intersecting: true }), true)
})

test('createVisibilityTracker reports hide and restore transitions without duplicate reports', () => {
  const reported: boolean[] = []
  const tracker = createVisibilityTracker((visible) => reported.push(visible))

  const shown = {
    visibilityState: 'visible',
    innerWidth: 320,
    innerHeight: 720,
    rootWidth: 320,
    rootHeight: 720,
    intersecting: null as boolean | null
  }

  // Initial forced report.
  assert.deepEqual(tracker.update(shown, true), { visible: true, changed: true })
  assert.deepEqual(reported, [true])

  // Resizing while still visible does not emit duplicates.
  assert.deepEqual(tracker.update({ ...shown, innerWidth: 400, rootWidth: 400, intersecting: true }), {
    visible: true,
    changed: false
  })
  assert.deepEqual(reported, [true])

  // Switching to another right-sidebar tab hides the iframe (0x0) while document stays visible.
  assert.deepEqual(tracker.update({ ...shown, innerWidth: 0, innerHeight: 0, rootWidth: 0, rootHeight: 0 }), {
    visible: false,
    changed: true
  })
  assert.deepEqual(reported, [true, false])

  // Subsequent IntersectionObserver false callback while already hidden is deduplicated.
  assert.deepEqual(tracker.update({ ...shown, innerWidth: 0, innerHeight: 0, rootWidth: 0, rootHeight: 0, intersecting: false }), {
    visible: false,
    changed: false
  })
  assert.deepEqual(reported, [true, false])

  // Switching back to Focus Todo restores non-zero dimensions -> reports visible again.
  assert.deepEqual(tracker.update({ ...shown, innerWidth: 320, innerHeight: 720, rootWidth: 320, rootHeight: 720, intersecting: null }), {
    visible: true,
    changed: true
  })
  assert.deepEqual(reported, [true, false, true])

  // Unload/pagehide marks hidden once.
  assert.deepEqual(tracker.markHidden(), { visible: false, changed: true })
  assert.deepEqual(tracker.markHidden(), { visible: false, changed: false })
  assert.deepEqual(reported, [true, false, true, false])
})
