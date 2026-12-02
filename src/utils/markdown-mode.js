/**
 * Markdown mode: whether typed shorthand - "- ", "# ", "**" and the rest - becomes formatting.
 *
 * `options.document.enableMarkdown` says whether the switch is offered at all, and that the mode starts
 * on. Where it is offered, the writer's choice is kept in this browser, per editor, the way the toolbar
 * mode is kept beside `options.toolbar.defaultMode`, and it wins once they have made it. The switch
 * reloads the page, because the editor reads the mode when it is made; the choice has to outlive that
 * reload, and it used to live in a copy of the document state that nothing kept.
 */
export const markdownModeKey = (options) =>
  `practicaldocs:${options?.editorKey || 'default'}:markdown`

/** Whether the mode is on in this browser: on unless the writer has turned it off here. */
export const storedMarkdownMode = (options) => {
  try {
    return (
      globalThis.localStorage?.getItem(markdownModeKey(options)) !== 'false'
    )
  } catch {
    return true
  }
}
