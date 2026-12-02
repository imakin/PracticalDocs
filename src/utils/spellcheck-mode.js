/**
 * Spell check: whether the browser marks misspelt words in the page.
 *
 * `options.document.enableSpellcheck` says whether the status bar button is offered at all, and that
 * spell check starts on. Where it is offered, the writer's choice is kept in this browser, per editor,
 * as the Markdown switch's is (`markdown-mode.js`), and it wins once they have made it: kept only in
 * the open page, a choice to turn it off was undone by every reload. `false` hides the button and
 * leaves the page unchecked, whatever a browser holds.
 */
export const spellcheckKey = (options) =>
  `practicaldocs:${options?.editorKey || 'default'}:spellcheck`
