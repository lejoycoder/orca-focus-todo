import { assert, test } from 'orca/testing'
import {
  computeCategoryScrollLeft,
  restoreCategoryBarScroll,
  type CategoryBarElement
} from './categoryScroll.ts'

test('computeCategoryScrollLeft preserves scrollLeft when active pill + manage button fit in viewport', () => {
  // 380px panel scrolled to right end (1083); active pill [1300, 1410] fits within [1083, 1439].
  assert.equal(
    computeCategoryScrollLeft({
      prevScrollLeft: 1083,
      clientWidth: 356,
      scrollWidth: 1463,
      activeStart: 1300,
      activeEnd: 1410
    }),
    1083
  )
})

test('computeCategoryScrollLeft scrolls minimally right when newly added ▾ pushes active pill past right edge', () => {
  // Active pill grew to include ▾ and now ends at 1455 > 1083 + 356 (1439).
  assert.equal(
    computeCategoryScrollLeft({
      prevScrollLeft: 1083,
      clientWidth: 356,
      scrollWidth: 1483,
      activeStart: 1340,
      activeEnd: 1455
    }),
    1099
  )
})

test('computeCategoryScrollLeft scrolls minimally left when active pill starts before viewport', () => {
  // User switched to 全部 (at [0, 74]) while bar was scrolled to 1083.
  assert.equal(
    computeCategoryScrollLeft({
      prevScrollLeft: 1083,
      clientWidth: 356,
      scrollWidth: 1483,
      activeStart: 0,
      activeEnd: 74
    }),
    0
  )

  // Active pill at [420, 510] starts left of prevScrollLeft (500).
  assert.equal(
    computeCategoryScrollLeft({
      prevScrollLeft: 500,
      clientWidth: 356,
      scrollWidth: 1483,
      activeStart: 420,
      activeEnd: 510
    }),
    420
  )
})

test('computeCategoryScrollLeft clamps prevScrollLeft when content shrinks and handles zero-width bars', () => {
  assert.equal(
    computeCategoryScrollLeft({
      prevScrollLeft: 900,
      clientWidth: 356,
      scrollWidth: 500
    }),
    144
  )
  assert.equal(
    computeCategoryScrollLeft({
      prevScrollLeft: 300,
      clientWidth: 356,
      scrollWidth: 300,
      activeStart: 10,
      activeEnd: 90
    }),
    0
  )
})

test('restoreCategoryBarScroll restores scrollLeft across header rerender and keeps active pill + ▾ visible', () => {
  function fakeBar(options: {
    clientWidth: number
    scrollWidth: number
    barLeft: number
    activeContentStart: number
    activeContentEnd: number
  }): CategoryBarElement {
    let scroll = 0
    const maxScroll = Math.max(0, options.scrollWidth - options.clientWidth)
    return {
      get scrollLeft() {
        return scroll
      },
      set scrollLeft(value: number) {
        scroll = Math.min(Math.max(0, value), maxScroll)
      },
      clientWidth: options.clientWidth,
      scrollWidth: options.scrollWidth,
      getBoundingClientRect: () => ({ left: options.barLeft, right: options.barLeft + options.clientWidth }),
      querySelector: () => ({
        getBoundingClientRect: () => ({
          left: options.barLeft + options.activeContentStart - scroll,
          right: options.barLeft + options.activeContentEnd - scroll
        })
      })
    }
  }

  // Reproduces PR #7 Blocker 2: scrolled to 1083, clicked trailing category; active pill + ▾ ends at 1450.
  const bar = fakeBar({
    clientWidth: 356,
    scrollWidth: 1480,
    barLeft: 14,
    activeContentStart: 1330,
    activeContentEnd: 1450
  })
  // Fresh DOM starts at scrollLeft = 0; restore brings active pill + ▾ completely into view without resetting to 0.
  assert.equal(bar.scrollLeft, 0)
  restoreCategoryBarScroll(bar, 1083)
  assert.equal(bar.scrollLeft, 1094)
  assert.ok(bar.scrollLeft <= 1330 && bar.scrollLeft + bar.clientWidth >= 1450)

  // Re-rendering again while active pill is already visible keeps scrollLeft completely steady.
  const bar2 = fakeBar({
    clientWidth: 356,
    scrollWidth: 1480,
    barLeft: 14,
    activeContentStart: 1330,
    activeContentEnd: 1450
  })
  restoreCategoryBarScroll(bar2, 1094)
  assert.equal(bar2.scrollLeft, 1094)
})
