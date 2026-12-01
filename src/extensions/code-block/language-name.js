import { common, createLowlight } from 'lowlight'

const lowlight = createLowlight(common)
const NAMES = lowlight.listLanguages()

// One lowlight per language, holding that language alone, made the first time it is asked for.
// Whichever of them knows a name is the language the name belongs to: lowlight resolves aliases and
// ignores case, but only says whether a name is known, not which language it is. Asking it this way
// keeps the aliases where they already are, in highlight.js's grammars, instead of in a second list
// here that would have to be kept in step with them.
const alone = new Map()
const ownerOf = (name) =>
  NAMES.find((candidate) => {
    if (!alone.has(candidate)) {
      alone.set(candidate, createLowlight({ [candidate]: common[candidate] }))
    }
    return alone.get(candidate).registered(name)
  })

/**
 * The language a writer named after a fence, as the code block stores it.
 *
 * The names lowlight files its languages under are the ones the code block's language picker offers
 * (`cpp`, `csharp`, `python`), so those are what is stored. A name the picker does not list is shown
 * in it as typed, matching none of its entries - measured: `js`, where the list has `javascript`.
 *
 * - A name of a language, in any case, or one of its aliases: that language. `C` is `c`, `c++` and
 *   `CPP` are `cpp`, `C#` is `csharp`, `js` is `javascript`.
 * - A name with a version after it, `python3`, `py3`, `ruby2`: the language without the version,
 *   when that is one.
 * - Anything else is kept as it was typed. Lowlight then guesses the highlighting, as it already did
 *   for a name it did not know.
 */
export const languageNameFor = (typed) => {
  if (!typed) {
    return undefined
  }
  const lower = typed.toLowerCase()
  if (NAMES.includes(lower)) {
    return lower
  }
  if (lowlight.registered(typed)) {
    return ownerOf(typed) ?? typed
  }
  const unversioned = typed.replace(/[\d.]+$/, '')
  if (unversioned && unversioned !== typed && lowlight.registered(unversioned)) {
    return ownerOf(unversioned) ?? unversioned
  }
  return typed
}
