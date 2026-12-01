import { formatTimeAgoIntl, useNow } from '@vueuse/core'
import { computed, effectScope } from 'vue'

import { useI18n } from '@/composables/i18n'

// How long ago a time was, in words - "2 seconds ago" - kept true while it is on screen.
//
// This is called from a template, so it runs on every redraw. It used to make a new `useTimeAgoIntl`
// each time, and each of those started a 30 s timer that nothing ever stopped: two more timers every
// time the toolbar was drawn, and the words moved on only when one of them fired, in 30 s steps.
//
// Now there is one clock, started the first time a time is shown, that ticks once a second for as long
// as the page is open: the words count seconds, so a second is the step they need. The words for one
// time are worked out from that clock in one computed, made the first time that time is shown and kept,
// so a redraw makes nothing new, and whatever shows the words is drawn again only when they change.

let now = null
const clock = () => {
  if (!now) {
    // Detached: the clock belongs to no component, so no component going away stops it.
    now = effectScope(true).run(() => useNow({ interval: 1000 }))
  }
  return now
}

// The words for the last few times shown. One save is one time, shown in two places; a few more
// cover a change of language and the saves just before.
const KEEP = 8
const words = new Map()

export const timeAgo = (date) => {
  const { locale } = useI18n()
  const from = new Date(date)
  const language = locale.value
  const key = `${from.getTime()} ${language}`
  let text = words.get(key)
  if (!text) {
    const current = clock()
    text = computed(() =>
      formatTimeAgoIntl(from, { locale: language }, current.value).replace(/"/gi, ''),
    )
    words.set(key, text)
    if (words.size > KEEP) {
      words.delete(words.keys().next().value)
    }
  }
  return text.value
}
