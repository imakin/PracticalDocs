# Test plan

Kept by the test track. It says what each test guards, how it drives the editor, what it can touch, and
whether it can fail; what the suite really did on the last full run; what is missing; and what to write
or fix first. Nothing in this file is a configuration value: ports, URLs and paths of one run belong to
that run only (adr/0006).

Words used below:

- **UI**: the test drives the editor the way a person does - mouse events at measured points, key
  events or `Input.insertText`, real dialogs, menus and file choosers. `Runtime.evaluate` only finds,
  scrolls and measures.
- **mixed**: the controls under test are driven for real, but the fixture or some steps go through
  `setContent`, editor commands or writes to editor objects.
- **magic**: the behaviour is reached through `setContent`, `editor.commands.*`, `chain()`, writes to
  `page.value` / `options.value` / `exportFile.value`, `openDocumentFile` with a hand-built snapshot,
  `saveContent()` called directly, or `element.click()` in the page instead of a mouse event. Rule 2 of
  the writer forbids all of these in a test.
- **http**: a node script that talks to a storage server; no browser, no editor.
- **node**: a node script with no browser and no server.

## 1. How the suite was run

Unit tests: `node --test tests/unit/` from `editor/`.

E2E tests: one at a time, on a private stack that nobody else uses, never the writer's Chrome, editor or
storage server:

- headless Chrome (`--headless=new`) with a fresh profile in a scratch folder, started with
  `--host-resolver-rules="MAP localhost ~NOTFOUND, MAP *.localhost ~NOTFOUND"`. The editor's default
  Server API URL is `http://localhost:3001/api/documents/save` (`src/components/toolbar/index.vue:263`),
  which may be the writer's real server; with that rule no test in this browser can reach it, so a
  test that forgets to pin the Server API URL fails its save instead of writing somewhere real. The
  stack itself uses `127.0.0.1` only. Checked: from a page in this browser `fetch('http://localhost:<vite>')`
  fails and `fetch('http://127.0.0.1:<vite>')` succeeds.
- Vite through a wrapper config that loads `editor/vite.config.js` and overrides `cacheDir` (scratch)
  and `server.hmr: false`, so a fix session's edits cannot reload a page in the middle of a test.
- Two storage servers, each a copy of `storage-server/*.js` and `package.json` in its own scratch folder
  with an empty `data/`. The server has no data-folder setting - its folder is the `data/` beside its own
  `server.js` (`storage-server/server.js:17`) - so a server started from `editor/storage-server` writes
  into the writer's data folder whatever `STORAGE_DATA_DIR` says. A copy is the only safe way.
- Ports from the OS (bind port 0). `STORAGE_URL` and `STORAGE_A_URL` name copy A, `STORAGE_B_URL` copy B,
  `STORAGE_DATA_DIR` copy A's `data/`, `TMPDIR` a scratch folder.
- For `pagination-geometry` and `pagination-pdf-parity` only, a copy of the repo's `tesis4` document
  folder was put into copy A before the test and removed after it (`PAGINATION_DOC=tesis4`), as the
  2026-11-06 session did. Those two tests break the rule that a test carries its own fixture (Debt 12);
  the copy keeps the writer's folder untouched.

Around every e2e test the runner recorded the exit code, the PASS/FAIL lines, the duration, the number of
page tabs before and after, a hash of the whole of the editor origin's localStorage before and after (read
from a page of the same origin that does not run the editor, so reading writes no defaults), and what
the two storage copies held afterwards.

## 2. Status from the runs of 2026-12-01

Unit: `node --test tests/unit/` - 225 of 225 pass, twice (16 files).

E2E: all 66 files, each at least once, on the private stack and on the working tree, which then held
the three uncommitted fixes of section 2a. First pass with headless Chrome's own 800x600 window;
every failure run again with a 1600x1000 window; then `markdown-block`, `column-divider` and
`cell-borders` three more times each and `columns-never-split-export` twice more, at 1600x1000. No run
lost the browser (no 1006 close). Every run left the tab count as it found it, except two where a
closing tab was still listed for a moment (section 5).

| Test | Result | Checks | Note |
|---|---|---|---|
| autosave-blank-guard | pass | 11/11 | |
| block-overrides | pass | 12/12 | |
| block-pagination | pass | 11/11 | |
| cell-borders | **red at 800x600**, pass at 1600x1000 (4 of 4) | 4/8, then 8/8 | no viewport pin; at 800px the floating contents covers the table (section 5) |
| code-block-language | **red** in a headless browser, see 2a | 13/18 | passes 18/18 with its tabs in the foreground |
| column-divider | **red at 800x600**, pass at 1600x1000 (4 of 4) | error, then 13/13 | no viewport pin; at 800px the "2 columns" entry is not found |
| columns-never-split-export | pass (3 of 3) | 8/8 | STATE's single failure not seen |
| cross-reference-styling | pass | 10/10 | |
| document-assets | pass | 17/17 | |
| document-assets-saveas | pass | 15/15 | |
| document-checksum | pass | 27/27 | |
| document-references | pass | JSON summary | red in STATE's 2026-09-01 notes, green now |
| document-stylesheet | pass | 26/26 | |
| floating-contents | pass | 40/40 | |
| layout-timing | pass | 6/6 | |
| list-marker-font | pass | 8/8 | |
| list-numbering | pass | 47/47 | |
| list-word-break | pass | 26/26 | |
| markdown-block | pass (4 of 4) | 71/71 | STATE's Case F flake not seen in 4 runs |
| markdown-block-styling | pass | 11/11 | |
| markdown-code | pass | 18/18 | |
| markdown-cross-reference | pass | 18/18 | |
| markdown-math-align | pass | 12/12 | |
| markdown-styles-persist | pass | 11/11 | |
| math-block-pagination | pass | 7/7 | |
| math-export-parity | pass | 7/7 | |
| math-invalid-latex | pass (4 of 4) | 30/30 | |
| page-break | pass | 13/13 | |
| page-number-persistence | **red** (2 of 2) | 6/7 | the test's own timing, see below |
| page-number-section | pass | 12/12 | |
| page-numbers-export | pass | 9/9 | |
| page-sections | pass | 23/23 | |
| page-sections-export | pass | 16/16 | |
| pagination-geometry | **red** (2 of 2) | 13/14 | the test's own geometry model, see below; on a copy of `tesis4` |
| pagination-pdf-parity | pass | 11/11 | on a copy of `tesis4` |
| pdf-bookmarks | pass | 21/21 | |
| profile-isolation | pass | 9/9 | |
| profile-margins | pass | 13/13 | |
| profile-save | pass | 10/10 | |
| profiles-dialog | pass | 7/7 | |
| profile-strip-layout | pass | 8/8 | |
| profile-switch | pass | 34/34 | |
| render-markdown | pass | JSON summary | |
| save-to-another-server | pass | 7/7 | left localStorage changed |
| save-without-host-handler | pass | 5/5 | left `practicaldocs:profiles` behind |
| second-server-save | pass | 23/23 | |
| sections-same-paper-export | pass | 11/11 | |
| server-url-history | pass | 16/16 | left the save mirror behind |
| sheet-drift | pass | 5/5 | |
| table-caption-removal | pass | 21/21 | |
| test-all-profiles-default-styling | pass | asserts only | cannot fail (section 3) |
| test-clean-state-load | pass | 9/9 | |
| test-comprehensive-e2e | pass | 46/46 | |
| test-e2e-full-workflow | pass | 17/17 | |
| test-full-profile-save-load | pass | asserts only | |
| test-keystroke-typing | pass | 1 assert | cannot fail |
| test-real-dom-element-rendering | pass | 14/14 | |
| test-real-server-save-load | pass | 20/20 | |
| test-save-load-styling | pass | 2 conditions | |
| test-snapshot-profiles-presence | pass | asserts only | |
| test-tesis2-profile-extraction | **red** (2 of 2) | first assert | asserts behaviour removed on purpose: `undefined == 'Noto Serif SC'` |
| text-case | pass | 11/11 | |
| toc-boundaries | pass | 17/17 | |
| toc-click | pass | 54/54 | |
| toc-multipage-export | pass | 7/7 | |
| toc-page-numbers | pass | 43/43 | |

**The two "known red" tests of STATE.md are both the test, not the app.** Each was checked with a
throwaway copy in the scratch folder that changed one thing:

- `page-number-persistence` "numbering is off before the file is opened": the test turns numbering off
  and looks 1.5 s later. Page folios are drawn by the pagination engine, whose debounce is 2000 ms
  (`RECOMPUTE_DELAY`, `src/extensions/pagination/index.js:53`). With the wait at 1500 ms the copy failed
  twice; at 2500, 4000 and 6000 ms it passed, all seven checks. The test should wait for the folios to
  go (poll, with a limit) rather than sleep.
- `pagination-geometry` "changing the bottom margin repaginates": identical at a 3, 6 and 10 s wait (1
  line in the band, 11 spacers), so not timing. The one offender is the first line of sheet 12. Measured
  against the drawn sheet, it starts 2.7 px **below** sheet 12's top-margin guide, inside the column. The
  test places columns at `sheet x (page height + gap)` from CSS variables: 1138.52 px a sheet, while the
  drawn sheets are 1138 px apart and the engine's sheet is 1122.10 px tall, so by sheet 12 the model's
  column top is 4 to 5 px off and a line at the very top of a late sheet reads as "in the band". This is
  not STATE's real bug 1 (a solve that gives up, 101 lines in the band), which did not show here. The
  test should measure against the drawn `.pdoc-page-sheet` guides or the engine's own sheets.
- The writer's `tesis4` folder was only copied, never opened in place: its `document.html` and
  `settings.json` hash the same before and after.

**STATE.md's flaky list did not flake here**: markdown-block 4 of 4, column-divider and cell-borders 4 of
4 at 1600x1000, columns-never-split-export 3 of 3. The two that failed did so only at 800x600 and pin no
viewport, which fits STATE's own warning about window width. Four runs prove little about a flake; the
proposal is `--repeat 10` before calling any of them fixed (section 7).

**Corrections to what reading alone suggested.** Two claims made from the source were wrong and are
not in this plan: that `pagination-pdf-parity` cannot pass because TDesign's prefix is `pdoc` (it passed:
dialogs from `components/modal.vue` still render as `.t-dialog`), and that the instance-level
localStorage freeze refuses nothing (it does refuse, measured in Chrome 158, see 4.1).

## 2a. Verification of the three fixes of 2026-12-01 (uncommitted at the time)

Asked by the coordinator for the writer: check the three fixes independently before anything is
committed. Both sides were run on the private stack: the fixed working tree, and the committed code
served by a second Vite whose plugin answers `git show HEAD:<path>` for the three fixed files (checked by
fetching each file from both servers: `katex:` against `katexOptions:`, the old and new code-block
attribute, "(Encrypted)" present only on the old side). The checkout was not touched.

**Save Destination label** (`src/components/toolbar/index.vue:125`). A probe clicked the save status
button and both radios with the mouse and read what was drawn. Fixed side: the radios read
`practicaldocs-server`, `Local Storage`, `Google Drive (Coming Soon)`, and nothing in the popup mentions
encryption. Old side: `practicaldocs-server (Encrypted)`. On both sides choosing Local Storage hides the
two Server API URL fields, choosing the server brings them back, and `practicaldocs:save-target` follows.
Screenshots `tests/screenshots/test-track-save-destination-{fix,old}-popup.png`. The four tests that click
this radio find it with `/practicaldocs-server/`, which the new label still matches. The three radios are
drawn staggered, each indented differently, on both sides: older than this change.

**KaTeX options** (`src/extensions/index.js`). `@tiptap/extension-mathematics` 3.20.0 reads `katexOptions`
and passes it to `katex.render` (its `dist/index.js:126,140,291,302`); it has no `katex` option.
`math-invalid-latex`: fixed side 30/30 in four runs; old side 10 pass, 20 fail in two runs, every bad
formula drawn as its bare source in the text colour (`rgb(51, 51, 51)`) with the class
`inline-math-error` or `block-math-error`. The good formulas drew identical markup on both sides
(`524a56940e4a9bb8`, 108x17 px inline; `2e685762b86f4e34`, 553x26 px block). The changelog's note that the
error border never shows is right: the rule is `.tiptap-mathematics.inline-math-error`
(`src/assets/styles/editor.less:743,772`) and the box is `.tiptap-mathematics-render`.

**Code block language** (`src/extensions/code-block/index.js`). `code-block-language` as committed to the
working tree, in this private headless browser: fixed side 13 pass, 5 fail (two runs); old side 5 pass,
13 fail (two runs). The 5 failures on the fixed side are all Case C: the file never opened ("the file
opened" FAIL, and the page drew no frame for the screenshot within 20 s), because both tabs are opened
with `background: true`, which in headless Chrome draws no frames. A copy of the test changed only to
open both tabs in the foreground: fixed side 18/18 twice, old side 10 fail twice - the 10 the fix session
reported, with the already-saved python block passing on both sides as it should. In the background
runs, "a block whose language is only a class on its code opens as cpp" passed on the fixed side
although the file had not opened: the check found Case B's pasted block, which contains the same
`int main() { return 0; }`. Typed by a probe on both sides: ```` ```cpp ```` and Enter leaves a plain
paragraph, ```` ```cpp ```` and a space makes a cpp code block, as the changelog says.

Unit suite 225/225 on the fixed tree. oxlint: no finding in the five changed files (8 older findings
elsewhere in `src/`). The markdown and math tests of section 2 ran on the fixed tree (all three fixed
files were last changed before that run began).

Regressions run on the fixed tree for the label (the save popup) and the markdown path, all green:
render-markdown (passes, JSON summary), save-without-host-handler 5/5, second-server-save 23/23,
server-url-history 16/16, save-to-another-server 7/7, test-comprehensive-e2e 46/46,
test-real-dom-element-rendering 14/14. Three of them left localStorage different from how they found it,
as their code says they would: save-without-host-handler left `practicaldocs:profiles`,
server-url-history the save mirror (`document.content`, `document.json`, `document.snapshot`),
save-to-another-server a changed value of an existing key.

Verdicts given to the coordinator: the label and the KaTeX fix ready to commit; the code-block fix ready,
its test not yet (open both tabs in the foreground; give Case C's hand-written block text Case B does not
paste, and stop Case C when the file does not open; clear `practicaldocs:server-url-2` and pin to a
`.invalid` name; say before Case B that it replaces the clipboard, or restore the clipboard).

## 2b. The fixes on a real document, 2026-12-01 (a throwaway check, never a test)

Asked for by the writer: copy `tesis8ag` to `tesis-test-dokumen` and check that the uncommitted changes,
above all the label and KaTeX, do not make the editor worse on a real document.

**The copy.** `editor/storage-server/data/tesis-test-dokumen` is a copy of `tesis8ag` made with
`cp -a`; the sha256 of all 21 files of `tesis8ag` was the same before and after. In the copy only
`settings.json` was changed: `id`, `filename` and `title` from `tesis8ag` to `tesis-test-dokumen`, and the
matching line of `checksums.txt`, so `sha256sum -c checksums.txt` passes in the copy. `document.html`
does not name the document. Nothing else in the data folder was touched; `tesis8ag` is not to be used
again by any session (the writer is working in it).

**The method.** Three code trees in the scratch folder, none in the checkout: *old* is `git archive
HEAD`; *label+KaTeX* is `HEAD` plus only those two changed files; *new* is a snapshot of the whole working
tree at 16:39 (the three fixes, Capitalize, page numbering from 0, the floating contents room, the
columns keymap and the others then uncommitted). Each side ran on its own private stack
(`tests/stack.mjs`) with its own copy of `tesis-test-dokumen` in its own storage server, at 1600x1000, and
was driven by mouse and keyboard through the shared harness: the Server API URL typed into the save
popup, the document opened through the Open dialog, pagination left to settle, the page scrolled to the
end with the wheel, the popup checked, Save pressed, Export > PDF. The export document was printed on
the editor's own origin so its fonts resolve. Two rounds; the first had KaTeX's fonts refused by Vite
(`node_modules` linked from outside the extracted tree, now allowed in `tests/stack.mjs`), the second
drew with KaTeX's own fonts. Both rounds gave the same comparison.

**What was the same on all three sides**, in both rounds: 96 sheets and 95 folios; the solve settled,
93 breaks, 0 skipped; no line cut by a sheet foot and none in a gap; the same folio and the same first
line on every sheet; 139 formulas (129 inline, 45 inside markdown blocks), every one drawn by KaTeX, none
with an error, none as plain text, every one the same size on every side; in the export, the same 139
formulas at the same heights as on screen, the KaTeX fonts loaded, and a 96-page PDF whose every page
starts with its sheet's first line; no console error and nothing thrown; Save reported "saved to
practicaldocs-server successfully"; the saved `settings.json` equal to the source apart from `savedAt`.
Eleven pieces of text in a margin band on sheet 68 (table figures such as "0,07"), the same on every
side: older than any of these changes, not looked into.

**What differed:** the label, `practicaldocs-server (Encrypted)` on the old side and `practicaldocs-server`
on the other two, the rest of the popup's text identical; and on the new side only, the code block in a
markdown block, whose fence says `cpp`, drawn as cpp with highlighting (old: plaintext) and saved as
`<pre language="cpp">...<code class="language-cpp">` - the one line by which the saved `document.html`
differs from the source. On the old and label+KaTeX sides `document.html` was saved byte-identical to
the source.

**Verdicts given to the coordinator:** the label is safe on this document; KaTeX is safe on this
document, with the limit that it holds no unreadable formula, so on a real document the fix changes
nothing, and its effect on bad LaTeX rests on `math-invalid-latex`; the code-block fix gives this
document's code block the language its source names.

## 2c. Verification of the later fixes of 2026-12-01 (uncommitted at the time)

Each fix's own test was run twice on the working tree and once with only that fix's files served as
they are at `HEAD` (`tests/stack.mjs run --serve-old`), on private stacks at 1600x1000. Then the whole e2e
suite ran once on the working tree with every fix in it: 76 runs, 73 green; the three red are the
known ones of section 2 (`page-number-persistence` and `pagination-geometry`, the tests' own faults, and
`test-tesis2-profile-extraction`), and no run left a tab, a localStorage change or a stored document
behind. Unit: 250/250 on the working tree.

| Fix | Its test, fix / old | Unit | Verdict |
|---|---|---|---|
| Code block language (test reworked) | `code-block-language` 20/20 x2 / 10 fail x2 (its language checks) | - | ready; the test still leaves `server-url-2` and pins `127.0.0.1:9`; Case B's clipboard is the writer's call |
| Capitalize | `text-case` 22/22 x2 / 4 fail | 12/12 / 4 fail | ready |
| Page numbering from 0 | `page-number-start-zero` 25/25 x2 / 6 fail | 28, 35, 16 / 2, 4, 3 fail | ready; the other callers of `formatSingleNumber` only pass counts of 1 or more |
| Page Numbers help text wrap | `page-number-panel-wrap` 14/14 x2 / 2 fail | - | ready |
| Floating contents room | `floating-contents-room` 108/108 x2 / 24 fail | - | ready; the whole suite, page layout included, is green with it |
| Markdown shortcut on Enter | `markdown-shortcut-enter` 17/17 x2 / 9 fail | - | ready; on the old code all 9 failures are shortcuts, and Enter in the middle of a line, after a centred line, after a heading, three times in a code block and on empty lines in a column passes on both |
| "Saved at" once | `save-status-saved-at` 6/6 x2 / 3 fail | - | ready |
| Save Destination radios | `save-destination-radios` 20/20 x2 / 8 fail | - | ready |
| The saved time moves on | `save-status-time-moves-on` 8/8 x2 / 6 fail | - | ready; counted again with wrappers of the test track's own: fixed, 2 live intervals throughout and no animation-frame calls; old, intervals 3 to 43 after 20 clicks and 55 after two more saves, animation frames 183 a second, and the open popup's time stuck at "now" |
| `#` makes an empty heading | `empty-heading-typing` 9/9 x2 / 6 fail | - | ready (9 checks, not the 10 reported) |
| Fence language names | `code-fence-language-names` 11/11 x2 / 8 fail | - | ready; `js`, `ts`, `py`, `sh` are now stored as `javascript`, `typescript`, `python`, `bash` |
| Markdown code's last line | `markdown-code-last-line` 8/8 x2 / 6 fail | - | ready; the source reads back character for character on both sides (adr/0012) |
| Template help placeholders | `template-placeholder-help` 13/13 x2 / 7 fail | - | ready |
| Cross-reference targets | `cross-reference-targets` 13/13 x2 / 5 fail | `reference-targets` 8 in 250 | ready, with one note below |

Four more, judged each on its own tree: `HEAD` plus that fix's patch alone (the patches the
floating-contents session left in the shared notes folder, checked to reproduce the working tree's
`pagination/index.js` and `print.vue` exactly) against `HEAD`:

| Fix | Its test, fix / old | Verdict |
|---|---|---|
| A page break at the end draws its page at once | `sheet-after-last-break` 15/15 x2 / 5 fail | ready |
| A table row moves to the next sheet whole | `table-row-at-sheet-foot` 37/37 x2 / 15 fail | ready; on the real document it fixes Table 4.3 (below) and changes nothing else |
| New table cells start on "Table Text" | `table-text-profile` 24/24 x2 / 9 fail; unit 4/4 / the file fails to load | ready, with one note below |
| Open Document... from every tab | `open-dialog-every-tab` 34/34 x2 / 11 fail (`ribbon.vue`, `classic.vue` as at `HEAD`) | the fix is ready; the test is not yet |

- **The table row on `tesis-test-dokumen`**, old against `HEAD` plus this patch alone: the same 96 sheets,
  93 breaks, folios, 139 formulas and saved `document.html`; two sheets begin differently, 68 and 92,
  where a table row was cut. On `HEAD`, PDF page 67 prints row `sqzb2b_1` of Table 4.3 stretched across
  the page break with the page number "61" inside the table; with the patch the table ends above "61"
  and goes on at the top of page 68 with that row whole. The 11 table figures that sat in a margin band
  on sheet 68 on every earlier side are gone.
- **The working tree on the same document** adds two explained differences: sheets 70 to 77 begin one
  line earlier, because the code block just before them is one line shorter (the markdown code fix); and
  a document saved now gains the built-in "Table Text" profile, as a rule in `document.html`'s stylesheet
  and an entry in `settings.json`, the way every built-in profile is added. Its cells are not touched,
  so it looks the same, but the writer will see one more profile card on an old document.
- **The ribbon**, measured by the test track on both sides, tab by tab with the mouse: on all seven tabs
  and in the classic toolbar every group and every button has the same position and size, old and new.
- **`open-dialog-every-tab` before it is committed**: it saves `pdoc-open-dialog-every-tab` to
  `STORAGE_URL` and never deletes it; and on the old code, where its file name could not be set, its Save
  went out as `file-identifier`, a name the writer's own data folder holds. It should delete its document
  at the start and the end, and stop rather than save under any name but its own.

The whole suite ran once more on the working tree with all of these fixes in it: 83 runs, 80 green,
the same three known reds, and nothing left behind but `open-dialog-every-tab`'s own document. The tests
the new built-in profile could move (`profile-strip-layout`, `profile-switch`, `profiles-dialog`,
`toc-page-numbers`) and every pagination and PDF test pass. `tests/stack.mjs` now reports only the
documents a run itself added, so one test's leftover no longer shows on every run after it.

**The reworked tests, verified again (20:15 to 20:40).** Five code block tests now point the first
Server API URL at their own `.invalid` name and take the second away for the run, and
`open-dialog-every-tab` now deletes its document and saves under no name but its own:

| Test | Fix | Old code | Storage |
|---|---|---|---|
| `code-block-language` | 20/20 x2 | 10 fail | a decoy planted as the second URL received nothing, and came back as planted |
| `markdown-shortcut-enter` | 17/17 x2 | 9 fail | decoy planted as both URLs: nothing received, both back as planted, localStorage unchanged |
| `empty-heading-typing` | 9/9 x2 | 6 fail | the same |
| `code-fence-language-names` | 11/11 x2 | 8 fail | the same |
| `markdown-code-last-line` | 8/8 x2 | 6 fail | the same |
| `open-dialog-every-tab` | 35/35 x2 | 11 fail, nothing saved | its document gone after every run; stopped by Ctrl+C and by a kill right after its Save (the document checked to be on the server first), it was gone both times and its tab closed |

All six: ready to commit.

**What the Cross-reference dialog no longer offers** (checked against adr/0015, 0017, 0023 and 0031):
tables and pictures themselves, which no ADR numbers and whose references read as missing; headings
inside tables, which adr/0023 makes styled cells; and every paragraph without a label, list items and
empty lines included. That last group could be picked before and a reference to it read the paragraph's
text in title mode; no ADR promises it, but it is the one thing a writer could have used and cannot pick
now. References already in a document are untouched: the plan still records every block, and the new
filter is used only by the dialog's list. A cross-reference in markdown (adr/0031) is written by the
same dialog, so it offers the same targets.

**The runner and the harness.** The first test on a fresh `tests/stack.mjs` stack was reported once to
print `FAIL: the browser had 2 page tab(s) before and 1 after`. The runner closed its own tabs (the
warm-up load and each localStorage read) without waiting for them to leave the browser's list; it now
waits, and the harness takes its first tab count only once two reads agree. Not reproduced here before
the fix in four fresh stacks; not seen after it.

## 2d. P0 finished, and the four tests whose red was their own (2026-12-01, uncommitted)

**P0, the older browser tests.** One patch, applied the same way to each and asserting every pattern
it touched, to the 34 tests that pinned no Server API URL, plus `test-keystroke-typing` by hand and the
two save tests that still resized the window:
- both Server API URLs are among the keys put back, and right after the stored values are read the
  first points at `<test>.invalid` and the second is removed;
- Ctrl+C and the kill `timeout` sends run the test's own `finish` (tab closed, keys put back);
- the eight tests that deleted the profiles for the run and put them back unfrozen now freeze the
  restore like the others;
- the ten tests that resized the browser window (`Browser.setWindowBounds`, 1680x1050 at 0,0, never put
  back) pin a 1680x1050 viewport instead.

Proved on a private stack with a recording decoy server planted as both Server API URLs: all 37 passed
(none red, no note: no tab, localStorage or stored document left changed), the decoy received nothing,
both URLs came back as planted, and the window was 1600x1000 at 10,10 before and after the 37 runs. The
original `markdown-code` moved that window to 1680x1050 at 0,0 and left it there; the patched one left
the window exactly as it found it.

Still leaving the second Server API URL, and pointing the first at `127.0.0.1:9`: `floating-contents-room`,
`sheet-after-last-break`, `table-row-at-sheet-foot` and `table-text-profile`, all four new today and
owned by the floating-contents session, uncommitted. The five code block tests were reworked by their
session (2c).

**The four tests whose red or flakiness was their own fault.** Each was run before the change (red),
after it (green), and after it on a tree where the thing it guards was broken on purpose (red):

| Test | Change | Before | After | Broken on purpose |
|---|---|---|---|---|
| `page-number-persistence` | waits for the folios to go, up to 10 s, instead of 1.5 s against the 2 s debounce | 6/7 x2 | 7/7 x3 | 15 s debounce: 3 fail; page numbers dropped from the save: 4 fail |
| `pagination-geometry` | lines measured against the drawn sheets and their guides, not `n x (page height + gap)` | 13/14 | 14/14 x2 | the engine's column ignoring the bottom margin: 4 fail, 35 lines in the band |
| `cell-borders` | viewport pinned to 1600x1000 | 4/8 at 800x600 | 8/8 x2 at 800x600 | "No Borders" drawing every line: 2 fail |
| `column-divider` | viewport pinned to 1600x1000 | error at 800x600 | 13/13 x2 at 800x600 | a 30px gap between the columns: 3 fail |

One break tried first did not break anything, and the test rightly stayed green: making the page
geometry watcher in `page.vue` shallow, because the engine reads the margins from the page's CSS
variables itself. With these four changes no test of the suite is red for a fault of its own; the one
red left is `test-tesis2-profile-extraction`, whose removal is the writer's decision.

## 2e. P2 started: the gaps STATE.md records as debt (2026-12-01, uncommitted)

Three new tests, each shown able to fail by breaking, in a copy, exactly what it guards. No application
code was changed.

**`tests/unit/save-to-server.test.mjs`** (16 tests) loads `src/utils/save-to-server.js` unchanged, its
`@/` imports mapped to `src/` for Node, with `fetch` and `localStorage` replaced by stand-ins: every
request is recorded, and an address the test did not set up fails the way an unreachable one does, so
nothing reaches any server, the `localhost` default included. It covers the stored file name, the request
one save posts, the title's fallbacks, the default address, the browser copy, Google Drive refused, two
servers and their one message, the same address twice, either server failing, a failed save naming its
address, images the server could not store, `success: false`, a server with no checksum, and a picture
that exists only in the tab. 16/16. Seven breaks, each caught: the second server ignored (3 fail), no
suffix trimmed (2), nothing kept in the browser (1), a failed second server counted as success (2), the
stylesheet left out (1), the default address changed (1), a tab-only picture not refused (1).

**`tests/unit/storage-documents.test.mjs`** (12 tests) runs `storage-server/documents.js` in a folder of
its own under the system's temporary folder, removed after each test, never `storage-server/data`. It
covers the folder a save writes, `settings.json`, `checksums.txt` (every file but itself, as
`sha256sum -c` reads it), the checksum read on opening, a folder with no settings, unchanged pictures not
rewritten, a picture named without bytes kept or reported missing, unnamed pictures deleted, safe
picture names, no escape from the `assets` folder, removing only document folders, and the list newest
first. 12/12. Eight breaks, each caught: every picture rewritten (1 fail), unnamed pictures kept (1), a
picture name keeping its path (1), `markdownStyles` dropped (2), `checksums.txt` listing itself (1; the
test saves twice for this, as the first save has no `checksums.txt` to leave out), a missing picture not
reported (1), the list taking any folder (1), a folder that is not a document removed (1).

The unit suite: 278 of 278.

**`tests/e2e/cross-reference-round-trip.cdp.mjs`**, the regression test for `e809002` (old `fc67c4f`,
STATE.md's debt 5), on the shared harness, by mouse and keyboard only: three paragraphs typed into an
empty document, the middle one made Title 1 with the profile card, a reference to it inserted at the end
of the last one through Insert > Cross-reference; saved through the save popup to the stack's storage
server under its own name (`pdoc-test-cross-reference-round-trip`, removed before the run and on every
way out); New Document; the saved one opened through the Open dialog; then the first paragraph made
Title 1. Checked: before the save, a reference node pointing at the heading and wearing "BAB I"; the
stored HTML holds it as `<a data-type="cross-reference" href="#reference-...">`, the anchor the Link
mark's `a[href]` also matches; after opening, a reference node again, no text carrying a link mark, the
same target; after the new chapter, the heading "BAB II" and the reference "BAB II".

On the working tree, 19 of 19, five runs out of five. On a copy of the tree with only `priority: 100`
taken out of the reference's parse rule (the file has changed since `e809002`, so `--serve-old` of the
older file would test more than the one line), 0 of 3 green, each time the same four checks: after
opening, no reference node and no reference anchor, the words "BAB I" carrying a link to
`#reference-...` instead, and after the new chapter the heading "BAB II" with the sentence still
reading "Lihat BAB I". The fault STATE.md describes, measured by the writer's own route.

The first version of the test was red 5 of 5 on the working tree for a reason of its own: it removed the
app's message elements before reading the next message, and Vue threw when it next updated them (4.2).
It now only reads them.

**Two options added to the harness** for this test: `serverUrl`, which pins the first Server API URL to
the test's own throwaway server instead of `.invalid` (still removing the second), and `atExit(fn)`, a
clean-up step run first on every way out, with a 20 s limit, a throw or a time-out failing the run. The
self-check has a sixth case, a test that names its own server, and in every case checks that the
clean-up ran: 55/55.

## 2f. P2, second round: features a thesis uses that no test reached (2026-12-01, uncommitted)

Four new tests, each by mouse and keyboard only on the shared harness, each shown able to fail by
breaking in a copy of the editor what it guards. No application code was changed. The two that save
do it to the test's own storage server under a name of their own. A file chooser is the browser's own:
the tests answer it through the DevTools protocol's chooser interception, the moment it opens. The
chooser's input element is held only by the editor's closure, and a wait of a tenth of a second once
let it be collected before the answer came.

| Test | What it does | Working tree | Breaks caught |
|---|---|---|---|
| `figure-picture-caption` | Insert > Image with a PNG of its own; Caption refused off a picture and offered on it; the caption typed; a sentence under it given the Figure profile ("Figure 1.1"); saved, New Document, opened: the bytes on the server, a relative path, the picture, caption and number back | 20/20 | caption dropped (4 fail), a clicked picture not a figure (2), pictures not pointed back at their server on opening (1) |
| `table-operations` | a 3 x 3 table from the grid, typed with Tab; Insert Row Below, Insert Column After, Delete Column and Delete Row through their confirmation; two cells dragged across and merged; saved, opened, merge checked; Split Cell | 14/14 | row inserted above (4), Delete Row's confirmation deleting nothing (4), a merged cell read back unmerged (2) |
| `footnotes` | two footnotes from Insert > Footnote, the second in front of the first; order, list, hover text; saved, opened; the first taken out with Backspace | **8/14**, finding 2f.1 | with the one-line fix, 14/14; then numbers not renumbered (2), removal not noticed (2), references not read back (3). With capitalize-2's fix of 2f.1: 14/14, twice |
| `site-served-media` | Insert > Audio and Insert > Video with recordings of its own, Insert > File with a PDF, Tools > Mermaid; each file of the site's own copy asked for and answered with the right type; the document cleared, taking both players down; no request to another host | **9/22**, finding 2f.2 | with the files where the editor asks for them (a stand-in in the copy), all green; then the player's icons left at Plyr's CDN (3 fail, one of them the request to cdn.plyr.io), a wrong file-icon path (2). With capitalize-2's fix of 2f.2: 21/21, three times; without its `blankVideo: ''`, taking the players down asks cdn.plyr.io for a blank video twice (2 fail) |

Breaks that broke nothing, and the test rightly stayed green: an upload that keeps only a tab-local
address (the save rescues the bytes from the tab before it writes); removing the step that deletes an
orphaned footnote (the list is rebuilt from the references on every change); a stored footnote entry
not read back (each reference carries its footnote's text, and the list is rebuilt from it).

**2f.1 Every footnote begins as "[object PointerEvent]".** `src/components/menus/toolbar/insert/footnote.vue`
binds `@menu-click="editor?.commands.addFootnote"`; the menu button passes its click event on, and
`addFootnote(caption)` takes the event for the footnote's text. The new entry in the footnote list
reads "[object PointerEvent]", the reference's hover text with it, and what the writer types lands
inside it. Unchanged from upstream. Calling `addFootnote()` without the event fixes it (checked in a
copy: 14/14). Fixed by capitalize-2's `01-footnote-starts-empty`, uncommitted; no other menu button
passes its click event to a command (checked at HEAD: the three bare handlers that take a parameter are
selects, which pass the value chosen).

**2f.2 On the dev server the site's own copy is not where the editor asks for it.** `cdnUrl` is
`./editor-external`, which a page at `/practicaldocs/` resolves to `/practicaldocs/editor-external/`;
the dev middleware (`vite.config.js`) is mounted at `/editor-external` only. Every such request is
answered with Vite's 465-byte HTML page, 200 for a stylesheet or an icon, a failed load for a script
(checked with curl on a private stack). So on the dev server no audio or video gets its player
("Plyr is not defined"; the recording itself still loads), file icons are not drawn and Mermaid does
not load. The error the editor raises is in Chinese (`load-resource.js`). The built
site puts `editor-external/` beside `index.html` and should not be affected; not checked here. Fixed by
capitalize-2's `02-site-served-media`, uncommitted: the middleware mounted under the base, the About
dialog's licence link likewise (curl: `text/plain` instead of the licence wrapped as a module), and
`blankVideo: ''`, so taking a player down no longer fetches from cdn.plyr.io.

**2f.3 A flowchart picture is never drawn.** `renderFlowchartToImageSrc` in
`src/extensions/image/node-view.vue` calls `normalizeFlowchartContent` and `initFlowchartBaseConfig`,
which are defined nowhere: not in `src`, not in the auto-imports, not in upstream's own build. The
ReferenceError is swallowed by the `try {} catch {}` around it. No control makes a flowchart; one can
only arrive in an opened file. Found by reading, not run.

**2f.4 PlantUML cannot be drawn either**: the app configures no `plantUml.serverURL`, and the renderer
returns before anything when there is none. No control makes one. The image bubble's edit button names
`menus-toolbar-tools-plantuml` and `menus-toolbar-tools-flowchart`, components that do not exist.

## 2g. The perf set checked, and what checking it found (2026-12-02, committed `1aed166`..`53b0397`)

Each of perf-layout 01 to 16 was checked on clean copies of HEAD before it went in: its own test red
without it and green with it, then shown able to fail by breaking what it guards; then a scratch probe,
by mouse and keyboard on a copy of tesis-test-dokumen in a private stack, comparing everything the
patch could change against the code before it - sheets, breaks, page numbers, heading labels, both
contents lists, cross-references, every toolbar button's state at every caret position, list markers,
every block's section and inset, code markup, and the saved `document.html` - and the tests near it.
All sixteen were identical where they claimed to be and did what they claimed. The probes stay out of
the suite; what they found does not.

**Tests changed by it.** `pagination-pdf-parity` was red on the thesis, 10 of 97, for its own reasons: it
took the folio for a page's first line, read the screen after a fixed 7 s, gave lines to sheets by equal
steps (wrong after the first landscape section), read a formula's hidden MathML, and compared a caption
above a table or a chart at a page's top as running text. Now 97 of 97 on the thesis and 11 of 11 on
tesis4, red with the export's pagination step skipped. `layout-timing` asks for the working bar in a
painted frame, not only in the page: perf 05 made a solve too short for a 50 ms poll, and an observer in
the page passed a bar no frame ever showed. The harness pins Markdown mode and spell check on before the
editor loads, like the Server API URLs (options `markdownMode` and `spellcheck`), since perf 09 and 16
keep both per browser; `markdown-shortcut-enter` and `empty-heading-typing`, which carry their own
browser code, pin Markdown beside their URLs. Without it, a browser where the writer had turned either
off turned those tests red.

**New tests that came with the set**: spellcheck-toggle, toolbar-follows-caret, markdown-mode-switch,
contents-scroll, code-highlight-once, toolbar-popups-close, and the unit test heading-scope.

**Learnt about probes, which the tests already follow**: a click aimed while the page is being laid out
lands on another line, so a probe waits for the layout to stand before every click (two differences
between perf 10 and 11 were this and nothing else); a key event's code must not be a character's own
code (46 is Delete, 40 ArrowDown); and a click meant for "the page" must be checked to be the page - the
test track's own report that five popups did not close (withdrawn, section 5) clicked inside them.

## 3. What each test guards

`Pin` is what the test does with the two Server API URLs (`practicaldocs:server-url`,
`practicaldocs:server-url-2`): `.invalid` or `:9` (an address nobody answers), `own` (its own storage
server), `UI` (typed through the save popup as part of the test), `-` (not touched). `URL2` says whether
the second URL is cleared. A test that leaves the first URL alone saves to whatever the browser has (the
default is `localhost:3001`) when autosave fires 5 minutes after its first edit or when it saves; a test
that leaves the second URL alone also saves to the writer's second server, if they have set one.

### Pagination on screen

| Requirement | Unit | E2E | Drive |
|---|---|---|---|
| Every line of a real multi-page document lies inside a sheet's column; typing, undo and a margin change repaginate | - | pagination-geometry | magic, writer's document |
| Each drawn sheet sits where the engine solved it, no drift | - | sheet-drift | magic |
| A long list, a break inside it and a figure paginate to the end | - | block-pagination | magic |
| A display formula taller than a page does not stop pagination | - | math-block-pagination | UI |
| A row of columns is never cut by a page (screen and PDF) | - | columns-never-split-export | UI |
| A manual page break opens a sheet with one spacer and no blank sheet | - | page-break | magic |
| The status bar reports the layout time and a pending state, in a painted frame | - | layout-timing | mixed |
| A contents longer than a page paginates, also at 50% zoom | - | toc-boundaries | magic |
| The solver's own logic (deviation, first overflowing line, widows and orphans) | **none** | - | - |

### Sections, paper and margins

| Requirement | Unit | E2E | Drive |
|---|---|---|---|
| Sections resolve from breaks; orientation, size and margin inherit | page-sections | page-sections | mixed |
| Orientation menu turns only the section the caret is in | - | page-sections | mixed |
| Mixed portrait/landscape exports one PDF page per sheet on its own paper | - | page-sections-export | magic |
| Same paper, different margins: no named `@page`, no blank page | - | sections-same-paper-export | UI |
| Columns on a portrait page in a mixed document are that page's width | - | column-divider Case D | mixed |
| `sectionInsets` keeps line breaks equal on screen and in print | **none** | - | - |
| Margins and Size through the Page Settings dialog and the Size list on a one-section document: every sheet's paper and four margins, and after a save and an open | - | page-setup (test-track-7 01, uncommitted; **red** on the dialog's button labels, section 5); Orientation **none** | UI |

### Page numbers

| Requirement | Unit | E2E | Drive |
|---|---|---|---|
| Counting, restarts, formats, positions, templates | page-numbering | - | - |
| The Page Numbers panel shows section controls for a selected break and they move the folio | - | page-number-section | UI |
| Page-number settings survive save and open | document-file | page-number-persistence | UI |
| PDF folios match the screen (roman front matter, restart) | - | page-numbers-export | magic |
| A contents running onto a second page keeps every folio right | - | toc-multipage-export | UI |
| A restart on a break restarts the folio after it | - | page-break Case B/D | magic |
| A start of 0 | **wrong in the app** (section 5) | - | - |

### PDF export

| Requirement | Unit | E2E | Drive |
|---|---|---|---|
| Each sheet starts at the same line as its PDF page, on a real thesis (97 sheets) as on tesis4 | - | pagination-pdf-parity | magic, writer's document |
| At 80, 90, 110, 120, 130 per cent and auto width a document pages as at 100: the same breaks and sheets, no line outside a column | - | zoom-pages-like-100 | UI (status bar zoom buttons), writer's document |
| The pages do not depend on the way the zoom got there: 120 and back, Open Document... again, a document opened at 110 or 120 | - | zoom-route | UI (status bar zoom buttons), writer's document; the fault fixed by perf-layout 32 (2026-12-02): a list bullet placed from lengths read at the zoom and kept after it, which moved breaks |
| Formulas do not add a page to the export | - | math-export-parity | UI |
| PDF Bookmarks writes `/Outlines` and `/PageLabels`, refuses a mismatched PDF | pdf-outline | pdf-bookmarks | magic |
| The export goes through the product's own print path | - | **none**: every PDF test prints the print iframe's `srcdoc` itself with `Page.printToPDF` | - |

### Numbering profiles, references and captions

| Requirement | Unit | E2E | Drive |
|---|---|---|---|
| Heading, figure and table numbering per profile, templates, `{h1}` scopes | document-references | document-references | magic |
| The profile stylesheet and counters | profile-stylesheet | document-stylesheet | UI |
| Cross-reference text, renumbering, missing target | document-references | document-references, cross-reference-styling | magic |
| A cross-reference read back from markup stays a cross-reference (Link mark vs `a[data-type]`, fix `e809002`) | - | cross-reference-round-trip | UI |
| A cross-reference inside a markdown block | markdown | markdown-cross-reference | UI |
| Editing one profile changes only its own blocks | - | profile-isolation | UI (the Profiles dialog). The fault it found, fixed by capitalize-5/01 (2026-12-03): Save Profile wrote into the profile every field its form had filled from a block, so one paragraph centred by hand centred all the profile's paragraphs |
| A profile card moves a block between profiles, also a multi-block selection | active-profile | profile-switch | mixed |
| A profile's top and bottom margin reach the block; the Margin panel shows them | - | profile-margins | magic |
| A per-block override survives a sync | - | block-overrides | magic |
| The Profiles list, the edit dialog's one switch, and the switch reaching the page | - | profiles-dialog | UI |
| The profile strip scrolls inside its row, the popup lays cards 4 per row | - | profile-strip-layout | magic |
| A save carries every profile | - | profile-save | UI |
| A document opened in a browser holding other profiles is numbered with its own | - | profile-save | UI |
| A table carries no caption text | - | table-caption-removal | UI |
| Profile editing through the Profiles dialog's fields (font, size, template) | - | profile-save, for the Placement Template; font and size **none** | UI |

### Contents (table of contents)

| Requirement | Unit | E2E | Drive |
|---|---|---|---|
| Entries show the folio of the heading's sheet and the heading's number | toc-indent | toc-page-numbers | magic |
| Headings in tables stay out of the contents | - | toc-boundaries | magic |
| A click on a row puts the caret in the heading at any zoom | - | toc-click | UI |
| The floating contents beside the page | - | floating-contents | UI |
| A scroll leaves the heading store, the contents and the floating contents as they were | - | contents-scroll | UI |

### Lists

| Requirement | Unit | E2E | Drive |
|---|---|---|---|
| Continue and Reset numbering, Tab nesting, marker template | - | list-numbering | mixed |
| Whether a position is in a table, against the ancestor rule it replaced | heading-scope | - | - |
| List text wraps only between words | - | list-word-break | magic |
| The marker takes the item's font | - | list-marker-font | magic |
| `list-item/utils.js` numbering (roman, latin, start) | **none** | - | - |

### Markdown block

| Requirement | Unit | E2E | Drive |
|---|---|---|---|
| Keeps its source, renders real nodes, focus shows the source | markdown | markdown-block | magic (Case F flaky) |
| Its font survives source edits | - | markdown-block-styling | mixed |
| Code inside it has no chrome of its own | - | markdown-code | UI |
| Block Math alignment and margins | markdown-styles | markdown-math-align | UI |
| Markdown Styles travel with the document | markdown-styles | markdown-styles-persist | UI |
| The Markdown switch is kept across the reload it asks for; off, shorthand stays as typed | - | markdown-mode-switch | UI |
| Render Markdown and one undo | - | render-markdown | magic |
| Raw HTML in the source is escaped (`html: false`) | **none** (checked by hand: it is escaped) | - | - |

### Math and code

| Requirement | Unit | E2E | Drive |
|---|---|---|---|
| Bad LaTeX is drawn as KaTeX's error, good LaTeX as a formula | - | math-invalid-latex | UI |
| A code block keeps its fence language, from markdown, paste and file | - | code-block-language | UI |
| Code is highlighted by one plugin | - | code-highlight-once | UI |

### Tables

| Requirement | Unit | E2E | Drive |
|---|---|---|---|
| Cell Borders: none, top and bottom, all | - | cell-borders | UI |
| Column divider sits at the edge and drags | - | column-divider | mixed |
| Insert Table grid, Insert Row Below, Insert Column After, Delete Row and Column with their confirmation, Merge Cells by dragging, Split Cell; a merged cell after a save and an open | - | table-operations | UI |
| Header rows and columns, Fix Table, cell alignment and background through the Table tab | - | **none** | - |

### Saving, opening and the storage server

| Requirement | Unit | E2E | Drive |
|---|---|---|---|
| Autosave never posts a blank document | - | autosave-blank-guard | UI (the autosave interval is set in code: no control sets it) |
| Ctrl+S with no host handler; a failed save names the address | - | save-without-host-handler | UI |
| Two servers: both written, the second's failure reported | server-names | second-server-save | UI |
| Open from A, save to B carries the images | document-assets | save-to-another-server | UI |
| Server URL history | server-url-history | server-url-history | UI |
| The save status shows the sha256 of `document.html` | - | document-checksum | UI |
| Images are stored as bytes and come back | document-assets | document-assets, document-assets-saveas | magic |
| A profile-styled heading looks the same after file open, server save, reload, other browser | - | test-comprehensive-e2e, test-real-dom-element-rendering, document-stylesheet | UI |
| The server's folder layout, checksums, delete | format-html | test-real-server-save-load | http |
| Snapshot whitelist and round trip | document-file | - | - |
| `save-to-server.js` (file name, two-server save, messages) | save-to-server | - | - |
| `storage-server/documents.js` (asset pruning, `checksums.txt`) | storage-documents | - | - |
| New Document, Open from local file | - | test-comprehensive-e2e, document-checksum | UI |
| A change stays unsaved until a save writes it; a refused save is tried again by autosave; Open Document..., New Document and leaving the page ask while changes are unsaved | - | unsaved-changes | UI, but the autosave interval is set in code (4.2) |
| A file from this computer opened over unsaved changes asks first; a broken file changes nothing; the Local Storage destination is a save | document-file | local-file-open | UI (the file chooser answered through CDP) |
| With the classic toolbar: Save, Ctrl+S, Open Document..., New Document and a file from this computer, and their questions | - | classic-toolbar-save | UI |
| Closing the tab asks while there are unsaved changes or a save is under way, and only then | - | close-tab-unsaved | UI (the tab closed with `Page.close`, the question answered through CDP) |

### Other controls

| Requirement | Unit | E2E | Drive |
|---|---|---|---|
| UPPERCASE, lowercase, Capitalize in the bubble bar | text-case | text-case | magic |
| Browser zoom estimate | browser-zoom | - | - |
| A picture through Insert > Image and the file chooser, the Caption dialog (refused off a picture), a Figure-profile caption; bytes, caption and number after a save and an open | - | figure-picture-caption | UI |
| Footnotes from Insert > Footnote: reading order, renumbering, hover text, removal, a save and an open | - | footnotes (2f.1 fixed in `1aed166`) | UI |
| Audio and video players, file icons and Mermaid from the site's own copy; no request leaves the site | - | site-served-media (2f.2 fixed in `63775a6`) | UI |
| Flowchart and PlantUML pictures | - | **none**: no control makes one, and neither can be drawn (2f.3, 2f.4) | - |
| Search and Replace: find, step through, replace one and all, by its buttons | - | search-replace | UI |
| Undo and Redo by their buttons, one step at a time | - | undo-redo | UI |
| The spell check button switches the page's spell check, and the choice is kept per browser | - | spellcheck-toggle | UI |
| Bold and the other buttons follow the caret before the next frame; a popup closes on a click outside | - | toolbar-follows-caret | UI |
| Symbol, Chinese Date, Page Numbers, Watermark and Zoom close on a click outside and stay open on one inside | - | toolbar-popups-close | UI |
| Header/footer, watermark, export to HTML/image/text | - | **none** | - |

### Files in `tests/e2e/` that are not e2e tests

| File | What it really is |
|---|---|
| test-all-profiles-default-styling.mjs | node. Asserts 13 fields of a profile list it wrote itself; never asserts on what it computed. Cannot fail. |
| test-tesis2-profile-extraction.mjs | node. Asserts that `buildReferencePlan` copies block styling into profiles, behaviour removed on purpose (profile-isolation Case D asserts the opposite). |
| test-full-profile-save-load.mjs | node. A pass-through check of `createDocumentSnapshot`/`parseDocumentFile` on the styling model before adr/0007. |
| test-save-load-styling.mjs | node. Re-implements the file-name rule inline instead of importing `storedFilename`; the rest is the same pass-through. Defines the repo's `storage-server/data` as a path and never uses it. |
| test-snapshot-profiles-presence.mjs | node. Profiles passed into `createDocumentSnapshot` come back out. |
| test-e2e-full-workflow.mjs | http. An echo test of the server plus a stylesheet built by the same src function on both sides. |
| test-clean-state-load.mjs | http. Feeds the server's profiles straight into `buildReferencePlan`; the editor's open path never runs. What it means to test (a document opens with its own profiles, not the browser's) is now carried by `profile-save` through the real editor; removing the file is the writer's decision. |
| test-real-server-save-load.mjs | http. A sound contract test of the storage server's folder format. Belongs in a server test folder. |

## 4. Debts in the tests themselves

### 4.1 Tests that can still write to the writer's servers or change their browser

These matter only when a test runs in the writer's own browser, which the rules allow after asking. On
the private stack above none of them can reach anything real.

- **Fixed in five of six (P0, 2026-12-01, uncommitted): the second Server API URL left alone by tests
  that pin the first one.** `save-to-another-server`, `server-url-history` and `save-without-host-handler`
  press Save or Ctrl+S; with a second URL set in the browser, the committed versions posted their
  documents there and nothing deleted them. Measured with a decoy second server that records every
  request: the three committed versions sent it 4 documents (and two of them went red, as a second
  server changes the save message); the edited versions sent it nothing, passed, and left the second URL
  as they found it. `toc-click` and `floating-contents` could reach it only through autosave; they now
  clear it too and still pass (54/54, 40/40). The sixth, `code-block-language`, is being reworked by its
  own session. The same edit put back the keys these tests' own saves left behind
  (`practicaldocs:profiles`, `document.content`, `document.json`, `document.snapshot`,
  `practicaldocs:server-url-history`), and froze the restore in the two that did not freeze it.
- **No Server API URL pinned at all** in 34 browser tests: block-overrides, block-pagination, cell-borders,
  column-divider, columns-never-split-export, cross-reference-styling, layout-timing, list-marker-font,
  list-numbering, list-word-break, markdown-block, markdown-block-styling, markdown-code,
  markdown-cross-reference, markdown-math-align, math-block-pagination, math-export-parity, page-break,
  page-number-section, page-numbers-export, page-sections, page-sections-export, pdf-bookmarks,
  profile-margins, profiles-dialog, profile-strip-layout, profile-switch,
  sections-same-paper-export, sheet-drift, table-caption-removal, text-case,
  toc-boundaries, toc-multipage-export, toc-page-numbers. They rely on finishing inside the 5 minutes
  autosave waits; a hang, or a kill with no SIGINT handler, leaves a tab open that then autosaves its
  fixture as `file-identifier` - a name the writer's data folder already holds.
- **Ten tests resize the browser window** with `Browser.setWindowBounds` (1680x1050 at 0,0, un-maximized)
  and never put it back: columns-never-split-export, markdown-code, markdown-cross-reference,
  markdown-math-align, math-block-pagination, math-export-parity, save-to-another-server,
  save-without-host-handler, sections-same-paper-export, toc-multipage-export. In the writer's browser
  that is their own window.
- **Eight tests delete the writer's `practicaldocs:profiles` for the whole run** (to start from the
  default profiles) and put it back only on a normal finish, unfrozen, with no SIGINT handler:
  columns-never-split-export, markdown-code, markdown-cross-reference, markdown-math-align,
  math-block-pagination, math-export-parity, sections-same-paper-export, toc-multipage-export. A killed
  run loses the writer's profiles.
- **Most tests restore only the keys they name.** Only 15 tests snapshot the whole of localStorage and put all of it back. A
  Save also rewrites `document.content`, `document.json`, `document.snapshot` and
  `practicaldocs:profiles`, and Save or Open writes `practicaldocs:server-url-history`;
  `server-url-history` and `save-to-another-server` press Save and do not put all of those back.
- **SIGINT** is handled by 9 tests only (document-checksum, floating-contents, math-invalid-latex,
  second-server-save, server-url-history, test-comprehensive-e2e, test-real-dom-element-rendering,
  toc-click, code-block-language). Elsewhere Ctrl+C leaves the tab open and whatever the test pinned
  pinned.
- `pdf-bookmarks` and `pagination-geometry` close every page tab that appeared during the run, which in
  the writer's browser includes tabs the writer opened meanwhile.
- `toc-boundaries` uses `printTargets` in `finish()` (line 150) before the `const` is declared (line
  204): any failure before line 204 throws in `finish()` and leaves its tab open.
- `toc-multipage-export`, `math-export-parity`, `columns-never-split-export` and
  `sections-same-paper-export` close their print tab only on the happy path, and leave PDFs under a
  fixed name in `TMPDIR`.

Checked and **not** a debt: the "freeze" most old tests use, `localStorage.setItem = (k, v) => ...` on the
instance, does refuse writes in Chrome 158. Measured in a separate headless Chrome: after the
assignment `localStorage.setItem('a', '1')` stored nothing, no junk key appeared, and
`localStorage.setItem !== Storage.prototype.setItem`. (A reading of the WebIDL spec said otherwise.)

### 4.2 Tests that drive by magic

**Since rewritten to drive the real controls** (2026-12-02): page-number-section, page-number-persistence,
markdown-styles-persist, table-caption-removal and cell-borders (the batch of that day); profile-save,
document-stylesheet and autosave-blank-guard (`cc73bff`, `ad8827b`, `5217f2a`); profiles-dialog
(`99e0887`: by hand on the harness, and with Save Profile broken the old version
stayed green). Of the list below, the Open dialog clicked with `element.click()`, the PDF tests'
own printing and the seven tests that remove the app's messages remain.

31 of the 66 files are **magic** and 8 **mixed** (section 3). The writer's rule 2 forbids it; the
2026-11-06 session made the three worst ones safe but did not change how they drive, as asked. The
ones whose magic hides the very thing they claim to test:

- `page-number-section`: says the controls are "reached the way a writer reaches them", then selects the
  break with `setNodeSelection` and changes every section setting with `setPageBreakSection`. A broken
  wire from the panel to the break stays green.
- `profiles-dialog`: "driven through real clicks", but every click is `element.click()`.
- `markdown-styles-persist`: the original bug was "the save never sent the markdown styles"; the test
  builds the save request itself (line 266), so that bug cannot turn it red.
- `table-caption-removal`: "saving and reopening" is `getHTML` fed to `setContent`; the real save and open
  never run.
- `cell-borders`: "saved and opened again" is the same `getHTML`/`setContent`.
- `profile-save` Case B writes a value into the live profile object and asserts the save carries it.
- `test-clean-state-load`: the editor's open path never runs.
- `page-number-persistence`, `document-stylesheet` Case B, `autosave-blank-guard`: hand-built snapshots
  through `openDocumentFile`, or the stylesheet stripped by the test itself, instead of the Open dialog.
- `pagination-geometry`, `pagination-pdf-parity`, `document-assets`, `document-assets-saveas`: the Open
  dialog is clicked with `element.click()`.
- Every PDF test prints the print iframe's `srcdoc` itself with `Page.printToPDF`; the product's own
  print call is never made. And they print it in an `about:blank` tab, where the stylesheets' font
  addresses, which start at the site's root, resolve to nothing: KaTeX's fonts are not loaded and every
  formula in those PDFs is drawn with a fallback font. Measured on the real document of 2b: in a tab on
  the editor's own origin the KaTeX fonts load; with them refused, 125 of 139 formulas had other sizes.
  The app's own print iframe resolves them, so these tests print something the writer never does.
- Seven tests take the app's own message elements out of the page before they read the next message
  (`[class*="message"]`, `el.remove()`): `document-checksum`, `second-server-save`,
  `save-to-another-server`, `save-without-host-handler`, `code-block-language`,
  `test-comprehensive-e2e`, `test-real-dom-element-rendering`. Those elements belong to Vue, and when it
  next updates one it patches into a parent that is gone. Found while writing
  `cross-reference-round-trip`, which copied the habit: it went red 5 of 5 on a correct editor with
  "Cannot read properties of null (reading 'insertBefore')" thrown in Vue's `processCommentNode` within
  a second of the Open dialog's row being clicked; with the messages only read, never removed, 5 of 5
  green. The seven pass today, but what they test is a page the writer never has, and an error they
  cause can hide one the app causes. Each wants the same change: note the messages on screen before
  the action and wait for a new one.

**Accepted exception: the autosave interval.** `autosave-blank-guard` and `unsaved-changes` shorten
autosave from five minutes to three seconds by writing to the editor's own options, which they reach
through Vue's internals (`__vueParentComponent`, then `provides.options` up the component chain). It is
not a UI action: no control in the editor sets the interval, and no setting the harness pins before the
page loads (as it pins the Server API URL) holds it. The coordinator accepted it for these two tests on
2026-12-02, with no app change for a pin; what the hook skips - autosave at its real interval - was
checked once by the test track, by hand on a private stack (verdict of capitalize-4/05). See 4.6.

### 4.3 Checks that cannot fail, or fail for the wrong reason

- `pagination-geometry` "changing the bottom margin repaginates" (fixed by test-track-8, 2026-12-02):
  on the thesis copy it failed with 1360 lines in the band on a page that came out right. It changed
  the margin and measured after a fixed 3 s, but the engine waits 2 s before it solves and then
  solves again to confirm (adr 0027), and the last solve ended about 6.5 s after the change
  (perf-layout's diagnosis). On 6beebea the same test also failed two checks after opening, its fixed
  6 s wait being shorter than the opening. It now waits, after opening, typing, undo and each margin
  change, for a solve newer than the one before and then for three still reads a second apart.
  Waiting showed a second fault in the check: it measured lines against the sheets as drawn, which an
  engine that never solves again keeps drawing with the old margin, so it passed (0 lines in the band)
  on a copy whose page watcher no longer passes margin changes to the engine. It now also asks for the
  new solve and for sheets drawn with the new margin, and is red on that copy.
- `markdown-block` "the block carries no panel at all": counts `.pdoc-markdown-panel`, a class that
  exists nowhere in `src/` (grep), so the count is always 0.
- `markdown-block` "converting a block with no text is refused": passes when the contents block was
  never inserted.
- `page-sections-export` "the dialog no longer warns that the paper cannot change": looks for the text
  `more than one page size`, which exists nowhere in `src/` (grep).
- `page-break` Case C: the "re-solve" is `syncDocumentReferences?.()`, a references sync, so "still one
  spacer" holds whatever the engine does.
- `document-references`: the header promises undo and redo checks; `captionAfterUndo` and
  `captionAfterRedo` are the constant `null` and never asserted. The custom-profile check expects the
  same `BAB I` the default profile gives.
- `document-assets-saveas`: the two "no missing image" checks are `.every` over the captured save
  responses, true when no save happened; "re-reads no image" ignores whether the save ran.
- `toc-page-numbers`: the expected folios come from the same engine record the contents reads; the "no
  tree lines" checks count classes the flat list no longer has.
- `toc-boundaries` Case D is skipped with a NOTE when poppler is missing, and the run still passes.
- `sheet-drift` Case C compares the test's own rounding formula with the transform; it tests the window
  width, not the editor.
- `profile-strip-layout` "scrolling the strip moves it" sets `scrollLeft` in code, which moves the clipped
  box of the original bug as well.
- `text-case` "leaves the bold word bold" passes when any bold run exists anywhere.
- `list-word-break`'s control paragraph is not a positive control: nothing shows the measure can see a
  cut word.
- `math-block-pagination` computes the room each formula had and never asserts it.
- Unit: `profile-stylesheet.test.mjs:139` compares a call with itself; in `pdf-outline.test.mjs` "pointing
  at the right pages" and "lands on the last page" never read a `/Dest`; `document-assets.test.mjs`
  builds its expected URLs with the production `assetUrl()`.
- The six node and http files of section 3 that cannot fail or test something else than their name.

### 4.4 Fixtures that are not the test's own

STATE.md Debt 0: a test's fixture is every setting its assertion depends on. Still broken:

- `pagination-geometry` and `pagination-pdf-parity` open a stored document named by `PAGINATION_DOC`
  (Debt 12). `pagination-geometry` also needs the text `Latar Belakang` from it.
- Expected values that come from the browser's stored profiles, which these tests never reset:
  block-overrides (24px/48px from `profile-paragraph`), document-stylesheet Cases A-B (`BAB I\n`,
  `1.1`), page-numbers-export (5 pages, from filler x paragraph profile), toc-boundaries (`BAB III`),
  toc-page-numbers, cross-reference-styling (`BAB I`), profile-isolation, profile-margins,
  floating-contents (cards named `Title 1 (H1)`).
- Stored toolbar mode, locale and layout are pinned by no test. markdown-cross-reference,
  math-export-parity, page-number-section, profile-switch and toc-page-numbers need the ribbon;
  second-server-save and text-case need an English UI; pagination-geometry needs page layout.

### 4.5 Outdated text the tests lean on

- The Open dialog still prints `File: <name>.enc` (`open-json.vue:42`) although documents are plain
  folders since adr/0005. `document-assets`, `pagination-geometry` and `pagination-pdf-parity` find their
  row by `File:\s*(\S+?)\.enc`, so correcting the label turns them red; `document-assets-saveas` treats
  `.enc` as optional and survives.
- 43 tests snapshot or remove `practicaldocs:default:document`, a key the editor deletes on every
  load (`src/composables/state.js:5-14`); their comments about a "blank page" are outdated.
- Several tests look up `.t-dialog`. It works today - dialogs made by `components/modal.vue` still render
  with TDesign's own `t-` prefix although the editor sets `classPrefix: 'pdoc'`
  (`pagination-pdf-parity` found its dialog that way and passed) - but it breaks the day the dialog
  imports are unified. `.t-dropdown__item` in `render-markdown` matches nothing; it falls back to the
  element itself.

### 4.6 Known gaps in saving and opening

- **The autosave interval has no control.** Five minutes, from the editor's options; no control and no
  pinned setting change it, so a test that waits for autosave either waits five minutes or reaches into
  the options (the exception in 4.2). The real interval is not under any test.
- **A file on this computer.** Opening one over unsaved changes, its question, a broken file and the
  status after it are driven by `local-file-open` (test-track-8). Saving to one is not: the editor has no
  control for it - "Save to JSON" was dropped from the toolbar, and `saveDocumentFile` is reachable only
  through the editor's API - so no test through the UI can reach it. The Save Destination "Local
  Storage" saves into the browser, not a file; `local-file-open` drives that.
- **The classic toolbar.** Closed by `classic-toolbar-save` (test-track-8): with the classic toolbar,
  Save, Ctrl+S, Open Document... and New Document with their questions, a file from this computer, and
  Save with another classic menu shown.
- **Closing the tab.** Closed as far as a headless browser shows it, by `close-tab-unsaved`
  (test-track-8): tabs of the test's own are closed with CDP's `Page.close`, which runs the page's
  `beforeunload`; the "leave site?" question is seen as a CDP event and answered "stay" or "leave"
  through CDP. Not tested: closing the whole window, and the question as a window on screen.

### 4.7 Four test files with no script line (2026-12-03)

Four files in `tests/e2e/` had no `test:e2e:*` line in `package.json`, at HEAD or after the set, so no
suite run reached them. Each was run on 6beebea + commit-batch-next 01-28 + commit-batch-engine 01-09 on
a private stack, read, and set against the listed tests. Agreed with the coordinator and done in
test-track-10, after capitalize-5:

| file | was | done |
|---|---|---|
| `page-number-persistence` | green 9 of 9; drives the UI (Page Numbers panel, Save, reload, Open dialog); nothing else saves and reopens the page-number settings | **kept, given its script line** (02) |
| `profile-isolation` | green 9 of 9, but built its document with `setContent` and edited profiles with editor commands | **rewritten** to work through the Profiles dialog by mouse and keyboard, and **given its script line**: two profiles added, applied with Apply to Active Block, their font sizes changed from the Font Size list. Rewritten, it was red on its Case D: Save Profile wrote one block's own formatting into the profile - the form filled the profile's empty fields from a block, and saving kept them. Fixed by capitalize-5/01, which writes only the fields the writer changed; green with it, red without it and on a copy whose profile save catches every block of the same kind. Deleting a profile is no longer tested: the editor has no control for it (`deleteNumberingProfile` has no caller) |
| `test-keystroke-typing` | green, but never typed: it wrote the paragraph's `textContent` and fired a synthetic `input` event | **removed** (04); real typing is in `undo-redo`, `empty-heading-typing`, `markdown-shortcut-enter` and the save tests |
| `test-real-dom-element-rendering` | green 14 of 14; drives the UI (Open dialog, file chooser) | **kept, given its script line** (05): `test-comprehensive-e2e` makes all its heading checks but two - the font family and size of the heading's words drawn from their own `textStyle` mark, which no listed test checks on a heading |

## 5. What looked wrong in the app

Found while reading and running the tests. None of these is fixed; each wants the writer's word first.

- **After an unforced break the screen keeps a block's top margin, which print drops** (2026-12-02):
  `pagination-pdf-parity` on `tesis-tes` is red on "page 4 starts at the same line on screen and in
  the PDF", the same on 6beebea and with every perf patch since (output identical). perf-layout traced
  it to the engine, not the test: the screen keeps the top margin of a block after an unforced break,
  print drops it, and so the screen and the PDF start page 4 at different lines. A known engine
  difference, for the writer; the test is left as it is.
- **The Page Settings dialog's buttons read "base.cancel" and "base.confirm"** (2026-12-02): the dialog the
  Margins button and the Size list's Custom open (`src/components/page-options.vue`) labels its buttons
  `t('base.confirm')` and `t('base.cancel')`, and no locale has either key, so the writer sees the key
  names. Since `6af18f2`. `dialog.cancel` exists; there is no dialog-wide "Confirm". `page-setup` holds it.
- **Two page-break changes in a row take the editor off the page** (2026-12-02, at HEAD `207c296` and
  after the perf set). On a copy of the writer's thesis: a page break clicked (it is an atom, so the
  click selects it) and deleted or cut, then a page break put in anywhere, by the Page tab's Page Break
  button or by pasting; or one put in and then deleted. The page reports "Cannot read properties of
  undefined (reading 'destroy')" from ProseMirror's `ViewTreeUpdater.destroyBetween`, inside a dispatch
  made through Tiptap's `setMeta`, and no `.ProseMirror` is left: only the toolbar. One change alone is
  fine, and a fresh document with one page break does not do it. Removed with Backspace instead, the
  error is thrown and the editor survives. Moving a page break is exactly this. What autosave does
  afterwards was not looked at. Handed to a fix session; no test holds it yet.
- **The floating contents covers the page in a narrow window.** At 800x600 (the size of a headless
  browser, and of a small laptop window) its "No headings yet" panel and its toggle sit over the
  document's text area, over the right-hand column of a table: `cell-borders`' mouse drag across the
  table ended on the panel and selected one cell instead of four. Screenshot:
  `tests/screenshots/test-track-floating-contents-over-table-800px.png`. It is chrome inside the page,
  which the writer's first principle rules out; at desktop width it sits beside the sheet as intended.
- **A page-number start of 0 prints 1.** `computePageNumbers(2, { enabled: true, startAt: 0 })` gives the
  values 0 and 1 and the texts "1" and "1": two pages numbered 1. The cause is `formatSingleNumber(0)`,
  which falls back to 1 (`Number(value) || 1`). A section restart at 0 does the same. The unit test of the
  explicit 0 checks the value only, not the text. Whether a start of 0 should print 0, or be refused, is
  the writer's call; printing 1 twice is wrong either way. `/PageLabels` would also get a `/St` below 1,
  which PDF does not allow (not tried).
- **Capitalize capitalises after an apostrophe and after a digit**: "don't stop the 3rd" becomes "Don'T
  Stop The 3Rd" (`src/utils/text-case.js`, any non-letter starts a word).
- **The Open dialog says `File: <name>.enc`** for every document, although documents are plain folders
  with no `.enc` file since adr/0005 (`src/components/menus/toolbar/base/open-json.vue:42`). Already known;
  three tests depend on the wrong text (4.5).
- **Latent: the storage server's `formatHtml` splits a block tag at a `>` inside an attribute.**
  `formatHtml('<div data-type="block-math" data-latex="x > 0"></div>')` stores `data-latex="x >\n   0"`.
  Chrome 158 escapes `>` in attribute values when it serialises (checked: `x &gt; 0`), so the editor's
  own saves do not hit it today; a document written by another browser or by hand would have its
  attribute changed on the next save.

- **```` ```cpp ```` and Enter makes no code block**; ```` ```cpp ```` and a space does. Found by the
  code-block fix session and confirmed here by typing, before and after its fix: the columns extension
  binds Enter in every paragraph (`src/extensions/columns/keymap.js:96`) ahead of the code block's input
  rule.
- **`#` followed by a space or Enter makes an empty Title 1, and the words typed next land in a paragraph
  below it**; `##` works. Found by the session that fixed the markdown shortcuts on Enter; no owner yet.
- **A save message still says "encrypted"**: when a server answers a save with no message of its own,
  `save-to-server.js:151` shows "Document '...' encrypted & saved to practicaldocs-server successfully!",
  though documents are stored as plain folders since adr/0005. The storage server always sends its own
  message, so the writer does not see it today. The unit test leaves this text unpinned on purpose.
- **A save whose list of pictures is incomplete deletes the pictures it left out**
  (`storage-server/documents.js`): the folder keeps exactly the pictures the save names. That is how
  pruning is meant to work, but a client that sends a partial list loses pictures with no warning.
  `storage-documents` records it as the behaviour; whether it is wanted is the writer's call.
- **The Save Destination radios are drawn staggered**, each indented differently, before and after the
  label fix (`tests/screenshots/test-track-save-destination-{fix,old}-popup.png`). Cosmetic; cause not
  looked into.

Not app faults, but worth knowing:

- Withdrawn (2026-12-02): the test track reported that Symbol, Chinese Date, Page Numbers, Watermark and
  Zoom stay open when the page is clicked. Its probe clicked the first paragraph 30 px from its left
  edge, at (549, 237) at 1600x1000, which lies inside all five popups; they were right to stay open.
  Clicked outside their boxes they close, which `toolbar-popups-close` holds.
- The stylesheet strip on opening (`extractDocumentHtml` in `open-json.vue`) is a second guard:
  ProseMirror's parser ignores `<style>` elements itself, so with the strip removed no CSS reaches the
  document (`document-stylesheet`, run on a copy of HEAD).
- In the private headless browser, `document-assets-saveas` returned with one page tab more than it
  started with; a moment later the tab was gone. A tab closed with `Target.closeTarget` can still be
  listed for a short while, so a tab count taken immediately after a test can be one too high.

## 6. One shared private-stack runner

Every session that ran e2e tests today wrote its own wrapper config, its own storage copies and its own
watch script, and each learned the same lessons again. One script in the repo ends that:
`editor/tests/stack.mjs`, plain node, no new dependency (it uses `ws` and `vite`, both already
installed). **Written 2026-12-01 as P0 (uncommitted)**; its own header is the manual. What it does
beyond the design below: an `env` command prints a running stack's environment again; `up` loads the
editor once before handing the stack over, because a fresh browser's first editor load writes the
editor's default settings, which would otherwise read as the first test's leftovers; `run` with a stack
of its own stops the processes at the end but keeps `<root>/logs` and `<root>/results.jsonl`, and `down`
removes the folder; the Chrome program is `google-chrome` unless `CHROME_BIN` names another. Checked
on this laptop: `up` in about 3 s, `run --repeat 2` of two tests, `--serve-old HEAD:src/extensions/index.js`
(math-invalid-latex red with the same 20 checks as on the old code, twice), `down`, and no process left.

**`node tests/stack.mjs up [--window 1600x1000]`** starts a private stack and prints its environment as
`export` lines (also written to `<root>/stack.env`, where `<root>` is a fresh folder from `mkdtemp` under
the system temp folder, or `--root <dir>`):

- Ports from the OS (bind port 0), never a conventional one, never written into a repo file.
- Chrome: `--headless=new`, a fresh profile and crash folder under `<root>`, the window size asked for
  (`--window-size` plus a larger `--ozone-override-screen-size`; without them headless Chrome is 800x600,
  and every test that pins no viewport behaves differently there - see `cell-borders` in section 2),
  and `--host-resolver-rules="MAP localhost ~NOTFOUND, MAP *.localhost ~NOTFOUND"`, so the editor's
  default Server API URL can never be reached from the test browser. Chrome is started without the
  tests' `TMPDIR`: a fresh Chrome given the scratch `TMPDIR` aborted at start twice today.
- Vite through its JS API with `configFile: vite.config.js` and inline overrides (`cacheDir` under
  `<root>`, `server.hmr: false`, `host: 127.0.0.1`, `port`, `strictPort`, no `open`), run with the working
  directory set to `editor/` because the config resolves paths from `process.cwd()`. No wrapper file.
- Storage A and B: copies of `storage-server/*.js` and `package.json` under `<root>`, each with an empty
  `data/`, started with `PORT`. Never `editor/storage-server` itself, whose `data/` is the writer's.
- `CDP_URL`, `EDITOR_URL`, `STORAGE_URL` (= A), `STORAGE_A_URL`, `STORAGE_B_URL`, `STORAGE_DATA_DIR`
  (= A's `data/`), `TMPDIR` (under `<root>`).

**`node tests/stack.mjs run <test>... [--repeat N] [--keep]`** brings the stack up if it is not, runs the
tests one at a time with a timeout each, and prints one line per run: exit code, PASS and FAIL counts,
duration, page tabs before and after (counted after a short wait, since a closed tab takes a moment to
leave `/json/list`), whether the whole of localStorage hashes the same before and after (read from a
non-editor page of the editor's origin, so reading it writes no defaults), and what storage A and B
hold afterwards. A test whose exit code is 0 but which printed a FAIL line, or the reverse, is flagged.
The exit code is kept in a variable the moment the test ends: a log line like
`echo "$(date +%T) exit=$?"` prints the exit code of `date`, which is how three of today's probe results
first read as passes.
`--repeat N` is how a flaky test is chased: N runs, a count of each failing check. The stack goes down
at the end unless `--keep`.

**`node tests/stack.mjs down`** stops what `up` started, by the process ids it recorded, and removes
`<root>`. It never looks for processes by port or by name.

Two options the fix sessions needed today:

- `--serve-old <rev>:<path>` serves `git show <rev>:<path>` in place of the working-tree file, through a
  Vite plugin in the same process, so the "before" side of a fix can be run without touching the shared
  checkout.
- `--fixture <name>=<folder>` copies a document folder into storage A before the run. Only for the two
  tests of Debt 12 until they build their own documents.

Lines for the coordinator to add to `package.json` (not added by the test track):

```
"test:unit": "node --test tests/unit/",
"test:stack": "node tests/stack.mjs"
```

What it must never do: attach to a browser it did not start, open the writer's documents, use
`editor/storage-server/data`, or reuse a process because it answers on some port.

## 7. What to do first

A proposal for the writer to choose from. P0 was started on 2026-12-01 when the writer asked for the
sessions to work rather than wait; items 1 to 3 are written and checked, uncommitted. Item 5 of P1 and
the first half of item 8 are done (2d). P2 was started the same day with items 10 and 11 (2e); the rest
waits for the writer's choice.

**P0 - make every test safe to run in any browser.** Cheap, and it removes the only ways a test can
still touch the writer's work.

1. *Clear the second Server API URL* in the six tests of 4.1 that pin only the first one. One line each,
   and the three that press Save stop posting probes to a second server the writer may have set.
2. *One shared harness module* for the browser tests, `tests/e2e/lib/harness.mjs`, built from what the
   three model tests do (math-invalid-latex, document-checksum, code-block-language): required env with
   no fallback; a foreground tab, closed on every exit path (finish, throw, unhandled rejection, SIGINT,
   SIGTERM, socket loss) with a timeout on each call and an HTTP `/json/close` fallback; the viewport
   pinned before anything else; the whole of localStorage read first and put back with writes frozen;
   both Server API URLs pinned to `<test>.invalid` before the first edit; the toolbar mode, locale and
   layout pinned so expectations do not depend on the browser; dialogs accepted; page errors collected;
   a tab count that fails the run when it does not come back; `check()` and one RESULT line. Then move
   the tests onto it one by one, which also removes `Browser.setWindowBounds` and the deleted profiles.
   **Written** (`tests/e2e/lib/harness.mjs`). It puts localStorage back only after the test's editor
   tabs are closed, from a page of the editor's origin that does not run the editor, then reads it back
   and fails the run on any difference: with no editor running, nothing can write over the restore, so
   no freeze is needed. `tests/e2e/harness-self-check.cdp.mjs` proves it on every way out - a pass, a
   failed check, a throw, Ctrl+C, the kill `timeout` sends - by looking from outside at the exit code,
   the browser's tabs and the whole of localStorage, a planted marker and a planted second Server API URL
   included: 41/41, three runs. Run against a copy of the harness with the SIGTERM handler and the
   restore removed, it went red in all five cases (9 checks), so it can fail. **One test uses the harness
   so far**, the new `cross-reference-round-trip` (2e, which also added `serverUrl` and `atExit`; the
   self-check is 55/55 with them): moving the older tests onto it is the next step, one test at a time,
   each run before and after.
3. *The shared private-stack runner* of section 6. **Written** (`tests/stack.mjs`).

**P1 - make the suite tell the truth.**

4. *Remove the files that cannot fail* (section 3, last table): test-all-profiles-default-styling,
   test-tesis2-profile-extraction, test-full-profile-save-load, test-save-load-styling,
   test-snapshot-profiles-presence, test-keystroke-typing, test-e2e-full-workflow. Move
   test-real-server-save-load to a server test folder run against a copied server. Fold what
   test-clean-state-load means to test (a document opens with its own profiles, not the browser's) into
   a UI test - test-comprehensive-e2e Test 5 already does most of it. Deleting a test is the writer's
   decision.
5. *Fix the two "known red" tests, whose faults are now found* (section 2):
   `page-number-persistence` waits for the folios to go instead of sleeping 1.5 s;
   `pagination-geometry` measures lines against the drawn sheet guides instead of a one-stride model.
   Then neither is red, and STATE.md's two "older failures" can be struck.
6. *Make `code-block-language` reliable before it is committed* (section 2a): tabs in the foreground,
   Case C's hand-written block with text of its own and a stop when the file does not open,
   `practicaldocs:server-url-2` cleared and a `.invalid` address, the clipboard said or restored.
7. *Fix the checks of 4.3* that cannot fail, each in the test it belongs to.
8. *Pin the viewport in `cell-borders` and `column-divider`* (they fail at 800x600 and pass at
   1600x1000), then chase STATE.md's flaky list with `stack.mjs run --repeat 10`: markdown-block Case F,
   column-divider, cell-borders, columns-never-split-export. None flaked in today's 3 to 4 runs each,
   which is not yet evidence. A flaky test is worse than none.
9. *Give `pagination-geometry` and `pagination-pdf-parity` their own fixture* (Debt 12), built by typing,
   and open it through the Open dialog with the mouse.

**P2 - close the gaps.**

10. *A regression test for the Link mark vs cross-reference parse fix* (`e809002`): insert a reference
   through Insert > Cross-reference, save to the test's own server, New Document, open it again through
   the Open dialog, add a chapter in front by typing, and see the reference renumber. Run it once against
   the old line with `--serve-old` to see it go red. **Written** (`cross-reference-round-trip`, 2e); the
   red run used a copy of the tree with only the priority taken out, as the file has changed since.
11. *Unit tests for the save path*, with `fetch` and `localStorage` stubbed: `storedFilename`,
   `saveDocumentToServer` with one and two servers and each failure message; and
   `storage-server/documents.js` against a temporary folder (asset pruning, `checksums.txt`, an asset
   rewritten only when its bytes change). **Written** (`save-to-server`, `storage-documents`, 2e).
12. *Unit tests for the untested pure helpers*: `heading-scope.js`, `sectionInsets`,
    `withBuiltInProfiles`, `getCrossReferenceText` with a label ending in a newline, `list-item/utils.js`
    numbering, `markdownSignature`; and `html: false` in `renderMarkdown`. Two of them would be red today
    and need the writer's decision first: a start of 0 (section 5) and `formatHtml` with `>` in an
    attribute.
13. *Rewrite the magic tests to drive the real controls*, starting where the magic hides the
    requirement (4.2): page-number-section and page-number-persistence (the Page Numbers panel, Save,
    the Open dialog), markdown-styles-persist (the real Save), table-caption-removal and cell-borders (a
    real save and open), profile-save (the Profiles dialog), profiles-dialog (mouse clicks). **Written**
    for all eight (4.2); profiles-dialog is `99e0887`. Left: the Open dialog clicked
    with `element.click()` in four tests, the PDF tests' own printing, and the seven tests that remove
    the app's messages.
14. *Smoke tests for what moved off the CDN* (STATE.md item 3): audio and video, flowchart, PlantUML,
    mermaid and the file icons are served but were never run. **Written** for audio, video, file icons
    and Mermaid (`site-served-media`, 2f), and red on the dev server for an app reason (2f.2, fixed in
    `63775a6`); flowchart and PlantUML cannot be reached or drawn (2f.3, 2f.4).
15. *Tests for features a thesis uses that nothing covers*: footnotes, the caption dialog, images through
    the Insert tab, table insert/merge/split, the Margins and Size dialogs on a one-section document,
    search and replace, undo and redo by their buttons. **Written** for footnotes, the caption dialog,
    pictures through the Insert tab and the table operations (2f), and search and replace and undo and
    redo (`3032b20`, `2946ef8`), and the Margins and Size dialogs on a one-section document (`page-setup`,
    test-track-7 01, uncommitted; red on the dialog's button labels until they are words).
