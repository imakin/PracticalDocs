/**
 * How long the pagination engine waits after the last change before it lays the pages out again.
 *
 * Two seconds unless the writer sets another. The writer asked for two seconds more than once, and
 * agents kept shipping something else (200ms, then "as long as the last solve took"), so the default is
 * theirs and stays. They then asked to be able to set it themselves, from the layout timing in the
 * status bar, to feel what the wait buys on a large document.
 *
 * Kept in milliseconds, a whole number of tenths of a second: the control shows seconds with one
 * decimal, so a stored value never carries a fraction the control cannot show. From 0 to 30 seconds, as
 * the writer chose. 0 means the pages are laid out again after every change; it is allowed because it
 * is the honest end of the scale to compare against.
 *
 * Stored per browser in localStorage, like the other editor settings. The engine reads it each time it
 * schedules a layout, so a new value applies to the next change with nothing else to keep in step.
 */
export const LAYOUT_DELAY_KEY = 'practicaldocs:layout-delay'
export const LAYOUT_DELAY_DEFAULT = 2000
export const LAYOUT_DELAY_MIN = 0
export const LAYOUT_DELAY_MAX = 30000

/** A value in milliseconds made valid: a number, on a tenth of a second, inside the range. */
export const clampLayoutDelay = (value) => {
  const number = typeof value === 'string' ? Number.parseFloat(value) : value
  if (typeof number !== 'number' || !Number.isFinite(number)) {
    return LAYOUT_DELAY_DEFAULT
  }
  const tenths = Math.round(number / 100) * 100
  return Math.min(LAYOUT_DELAY_MAX, Math.max(LAYOUT_DELAY_MIN, tenths))
}

/**
 * The wait this browser holds, or the default.
 *
 * localStorage can be missing or refuse access (a private window with storage blocked); the default
 * applies then rather than the engine stopping.
 */
export const layoutDelay = () => {
  try {
    const stored = globalThis.localStorage?.getItem(LAYOUT_DELAY_KEY)
    return stored === null || stored === undefined
      ? LAYOUT_DELAY_DEFAULT
      : clampLayoutDelay(stored)
  } catch {
    return LAYOUT_DELAY_DEFAULT
  }
}
