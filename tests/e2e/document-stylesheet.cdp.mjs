/**
 * A saved document carries its own stylesheet, and opening it again does not import that CSS as
 * document text.
 *
 * Profiles are no longer written into every block as an inline style; a block carries the profile's
 * class and the stored file carries the generated rules. That makes the file small and hand-editable,
 * and it renders on its own from the folder. The risk this guards is the mirror image: a stylesheet
 * that reaches the parser becomes a paragraph of CSS at the top of the writer's document.
 *
 * An earlier version built its document with `setContent`, caught the save request on its way out,
 * and for "loading it back" stripped the stylesheet itself and fed the rest to `setContent`: the one
 * step that has to keep the CSS out of the document, the Open path, never ran. Its old-format and
 * own-profile documents were also fed straight to the editor. This one does what the writer does, with
 * the mouse and the keyboard:
 *
 * - a chapter, a section, a sentence and a figure caption typed and given Title 1, Title 2, Normal
 *   (Text) and Figure with the profile cards; saved with the save popup's Save to the test's own storage server; the stored file
 *   read back from the server: the stylesheet first, the blocks wrapped and carrying classes, no inline
 *   profile style, no derived numbering attribute;
 * - New Document, and the saved document opened through the Open dialog: the text back, no CSS in it,
 *   each block's profile recovered from its class, the numbers recomputed. The caption is there because
 *   its profile is the one the editor cannot infer: a heading or a paragraph without a class is given
 *   the first profile of its kind, a caption only gets Figure back from its class;
 * - a document written in the old format (inline styles, derived attributes) and one that brings a
 *   profile of its own, each opened through the Open dialog: the old one migrated, as a save of it
 *   shows, and the new profile given its rule, its size and a card in the profile strip.
 *
 * The two documents of other shapes are the test's own fixtures: no build today writes the old format,
 * and a profile the browser has never seen is the point of the last one, so the test stores both on its
 * own server before opening them the way the writer would. All three documents have names of their own
 * and are removed before the run and on every way out; no other document is opened.
 *
 * Endpoints come from EDITOR_URL, CDP_URL and STORAGE_URL. Per adr/0006 there is no built-in fallback.
 */
import { openEditor, request, required, sleep } from './lib/harness.mjs'

const STORAGE = required('STORAGE_URL').replace(/\/$/, '')
const DOC = 'pdoc-test-document-stylesheet'
const LEGACY_DOC = 'pdoc-test-document-stylesheet-legacy'
const OWN_PROFILE_DOC = 'pdoc-test-document-stylesheet-own-profile'
const removeOwnDocuments = async () => {
  for (const name of [DOC, LEGACY_DOC, OWN_PROFILE_DOC]) await request('DELETE', `${STORAGE}/api/documents/${name}`).catch(() => null)
}

// A document in the old format: every block repeats its profile inline, an inner span repeats the
// font, and the derived numbering attributes are written out. None of it should survive the editor.
const LEGACY_HTML = [
  '<h1 data-reference-id="heading-legacy1" data-reference-number="I" data-reference-label="BAB I"',
  ' data-numbering-profile-id="profile-h1" data-number-style="roman-upper" data-number-template="BAB {number}"',
  ' style="margin-bottom: 4em; font-size: 14pt; font-weight: bold; line-height: 1.5; text-align: center;">',
  '<span style="font-size: 14pt;">PENDAHULUAN</span></h1>',
  '<p data-reference-id="paragraph-legacy1" data-numbering-profile-id="profile-paragraph"',
  ' style="text-indent: 2em; margin-bottom: 0.25em; font-family: &quot;Times New Roman&quot;; font-size: 12pt; text-align: justify;">',
  '<span style="font-family: &quot;Times New Roman&quot;; font-size: 12pt;">Kalimat lama.</span></p>',
].join('')
// The profiles those inline styles are the old form of. The migration strips an inline value only
// where it matches the block's profile, so the document carries them rather than trusting the browser.
const LEGACY_PROFILES = [
  {
    id: 'profile-h1', name: 'Title 1 (H1)', enabled: true, style: 'roman-upper',
    template: 'BAB {number}\n', targetType: 'heading', level: 1,
    fontFamily: '', fontSize: '14pt', fontWeight: 'bold', lineHeight: '1.5',
    marginBottom: '4em', indent: 0, textAlign: 'center',
  },
  {
    id: 'profile-paragraph', name: 'Normal (Text)', enabled: false, style: 'numeric',
    template: '', targetType: 'paragraph',
    fontFamily: 'Times New Roman', fontSize: '12pt', fontWeight: 'normal', lineHeight: '1.5',
    marginBottom: '0.25em', indent: 1, textAlign: 'justify',
  },
]
// A document with a profile of its own, which the browser has never seen.
const CUSTOM = {
  id: 'profile-custom-heading', name: 'Chapter Title', enabled: false, style: 'numeric',
  template: '', targetType: 'heading', level: 1, fontSize: '14pt', fontWeight: 'bold',
  lineHeight: '1.5', textAlign: 'center', indent: 0,
}
const OWN_PROFILE_HTML = '<h1 class="pdoc-profile-custom-heading">JUDUL BAB</h1><p>Isi.</p>'

const health = await request('GET', `${STORAGE}/api/health`).catch(() => null)
if (health?.status !== 200) {
  console.error(`FAIL: no storage server at ${STORAGE}.`)
  process.exit(1)
}
await removeOwnDocuments()

const t = await openEditor({ name: 'document-stylesheet', defaultProfiles: true, serverUrl: `${STORAGE}/api/documents/save` })
t.atExit(removeOwnDocuments)
const { evaluate, click, clickAt, type, key, check, byText } = t

// ---------------------------------------------------------------------------------------------
// Controls, found by the words on them the way the writer finds them.
// ---------------------------------------------------------------------------------------------
const button = (text) =>
  `[...document.querySelectorAll('button')].find((el) => el.offsetParent && el.textContent.trim() === ${JSON.stringify(text)})`
const ribbonTab = (name) => byText('.pdoc-ribbon-tabs-item', name)
const profileCard = (name) =>
  `[...document.querySelectorAll('.pdoc-heading-container .card')]` +
  `.find((el) => el.offsetParent && (el.textContent || '').trim().startsWith(${JSON.stringify(name)}))`
const STATUS = `[...document.querySelectorAll('button')].find((el) => el.offsetParent && /^(Unsaved|Saved)/.test((el.textContent || '').trim()))`
const FILE_NAME = `[...document.querySelectorAll('.pdoc-server-url-field')].find((el) => el.offsetParent && (el.querySelector('.pdoc-server-url-label')?.textContent || '').startsWith('File Name'))?.querySelector('input')`
const dialogButton = (header, text) => `(() => {
  const head = [...document.querySelectorAll('[class*="dialog__header"]')].find((el) => el.offsetParent && (el.textContent || '').includes(${JSON.stringify(header)}))
  let box = head
  const find = (el) => [...el.querySelectorAll('button')].find((b) => b.offsetParent && b.textContent.trim() === ${JSON.stringify(text)})
  while (box && !find(box)) box = box.parentElement
  return box ? find(box) : null
})()`
const rowButton = (name) => `(() => {
  const row = [...document.querySelectorAll('[class*="list-item"]')].find((el) => el.offsetParent && (el.textContent || '').includes(${JSON.stringify(name)}))
  return row ? [...row.querySelectorAll('button')].find((b) => b.textContent.trim() === 'Open Document') : null
})()`
const block = (text) =>
  `[...document.querySelectorAll('.pdoc-page-content p, .pdoc-page-content h1, .pdoc-page-content h2')].find((el) => (el.textContent || '').includes(${JSON.stringify(text)}))`

const until = async (expression, { tries = 40, every = 300 } = {}) => {
  for (let i = 0; i < tries; i += 1) {
    if (await evaluate(`!!(${expression})`)) return true
    await sleep(every)
  }
  return false
}
const messages = () => evaluate(`[...document.querySelectorAll('[class*="message"]')].filter((el) => el.offsetParent).map((el) => (el.textContent || '').trim()).filter(Boolean)`)
const newMessage = async (before) => {
  for (let i = 0; i < 40; i += 1) {
    await sleep(500)
    const text = (await messages()).find((m) => !before.includes(m) && !/saving/i.test(m))
    if (text) return text
  }
  return ''
}
const openStatusPopup = async () => {
  await click('the save status button', STATUS)
  await until(button('Open Document...'))
}
const saveAs = async (name) => {
  await openStatusPopup()
  const spot = await t.centreOf(FILE_NAME)
  await clickAt(spot.x, spot.y, { clickCount: 3 })
  await type(name)
  await sleep(300)
  const before = await messages()
  await click('Save', button('Save'))
  const said = await newMessage(before)
  await clickAt(1500, 600)
  await sleep(600)
  return said
}
const newDocument = async () => {
  await openStatusPopup()
  await click('New Document', button('New Document'))
  await sleep(600)
  await click('the confirmation', dialogButton('Create New Document?', 'New Document'))
  await sleep(1500)
}
const openFromServer = async (name, waitFor) => {
  await openStatusPopup()
  await click('Open Document...', button('Open Document...'))
  if (!(await until(rowButton(name), { tries: 30 }))) return false
  await click(`the row of ${name}`, rowButton(name))
  await sleep(900)
  if (await evaluate(`!!(${dialogButton('Replace the current document?', 'Open Document')})`)) {
    await click('the confirmation', dialogButton('Replace the current document?', 'Open Document'))
  }
  const opened = await until(waitFor)
  await t.waitForLayout()
  return opened
}
const storedHtml = async (name) => {
  const r = await request('GET', `${STORAGE}/api/documents/load?id=${name}`)
  return r.status === 200 ? JSON.parse(r.body).document?.html || '' : ''
}
const storeFixture = (name, html, profiles) =>
  request('POST', `${STORAGE}/api/documents/save`, JSON.stringify({ id: name, filename: name, title: name, html, profiles, pageSettings: null }))

// What the editor holds and shows. Read, never written.
const look = () => evaluate(`(() => {
  const nodes = []
  window.__ed?.state.doc.descendants((n) => {
    if (['heading', 'paragraph'].includes(n.type.name) && n.textContent) nodes.push({ type: n.type.name, text: n.textContent, profile: n.attrs.numberingProfileId })
  })
  const p = [...document.querySelectorAll('.pdoc-page-content p')].find((el) => el.textContent.trim())
  const cs = p ? getComputedStyle(p) : null
  return {
    text: window.__ed?.state.doc.textContent || '',
    nodes,
    numbers: [...document.querySelectorAll('.pdoc-page-content .pdoc-heading-number')].map((n) => n.innerText),
    paragraph: cs ? { fontSize: cs.fontSize, fontFamily: cs.fontFamily, textIndent: cs.textIndent, textAlign: cs.textAlign } : null,
  }
})()`)
const show = (x) => JSON.stringify(x)
const CSS_TEXT = /counter-reset|pdoc-count-|font-variant-numeric|\{\s*[a-z-]+\s*:/

// ---------------------------------------------------------------------------------------------
console.log('\nCase A: a saved document carries its stylesheet, and its blocks carry classes')

await click('the empty page', `document.querySelector('.ProseMirror p')`)
await type('PENDAHULUAN')
await key('Enter')
await type('Latar Belakang')
await key('Enter')
await type('Kalimat isi dokumen.')
await key('Enter')
await type('Diagram alir penelitian.')
await sleep(400)
await click('the Home tab of the ribbon', ribbonTab('Home'))
await sleep(300)
for (const [text, card] of [['PENDAHULUAN', 'Title 1 (H1)'], ['Latar Belakang', 'Title 2 (H2)'], ['Kalimat isi dokumen.', 'Normal'], ['Diagram alir penelitian.', 'Figure']]) {
  await click(`"${text}"`, block(text))
  await click(`the ${card} profile card`, profileCard(card))
  await sleep(700)
}
await t.waitForLayout()
const a0 = await look()
console.log(`          ${show(a0)}`)
const PROFILES = ['profile-h1', 'profile-h2', 'profile-paragraph', 'profile-figure']
const NUMBERS = ['BAB I\n', '1.1', 'Figure 1.1']
check('the four blocks carry the profiles chosen', JSON.stringify(a0.nodes.map((n) => n.profile)) === JSON.stringify(PROFILES), show(a0.nodes))
check('and the numbers they ask for', JSON.stringify(a0.numbers) === JSON.stringify(NUMBERS), show(a0.numbers))
const said = await saveAs(DOC)
check('the save reached the test\'s own server', said.includes(DOC), said)
const html = (await storedHtml(DOC)).trimStart()
check('the stored file begins with the generated stylesheet', /^<style data-pdoc-profiles>/.test(html), html.slice(0, 40))
check('the stylesheet defines the counters', html.includes('counter-reset'))
check('the blocks are wrapped in the scope element', /<div class="pdoc-document">/.test(html))
check('blocks carry their profile class', /<h1[^>]*class="[^"]*pdoc-profile-h1/.test(html) && /<p[^>]*class="[^"]*pdoc-profile-paragraph/.test(html))
check('no block carries an inline profile style', !/<(h1|h2|p)[^>]*\sstyle="/.test(html))
check('the derived numbering attributes are gone', !/data-reference-number|data-number-style|data-number-template|data-numbering-profile-id/.test(html))
check('the stable reference ids survive', /data-reference-id="/.test(html))

// ---------------------------------------------------------------------------------------------
console.log('\nCase B: opened again through the Open dialog, without the CSS as text')

await newDocument()
check('New Document leaves nothing', (await look()).text.trim() === '')
check('the saved document opens', await openFromServer(DOC, `document.querySelector('.pdoc-page-content h1 .pdoc-heading-number')`))
const b = await look()
console.log(`          ${show(b)}`)
check('the text is back', b.text.includes('PENDAHULUAN') && b.text.includes('Latar Belakang') && b.text.includes('Kalimat isi dokumen.'), show(b.text.slice(0, 80)))
check('no CSS was opened as document text', !CSS_TEXT.test(b.text) && b.nodes.length === 4, show(b.nodes))
check('each block\'s profile came back from its class, the caption\'s Figure too', JSON.stringify(b.nodes.map((n) => n.profile)) === JSON.stringify(PROFILES), show(b.nodes))
check('the numbers are recomputed', JSON.stringify(b.numbers) === JSON.stringify(NUMBERS), show(b.numbers))
await t.shoot('document-stylesheet-reopened.png')

// ---------------------------------------------------------------------------------------------
console.log('\nCase C: a document in the old format opens migrated')

check('the old-format document is on the test\'s own server', (await storeFixture(LEGACY_DOC, LEGACY_HTML, LEGACY_PROFILES)).status === 200)
await newDocument()
check('it opens through the Open dialog', await openFromServer(LEGACY_DOC, `document.querySelector('.pdoc-page-content h1')`))
const c = await look()
console.log(`          ${show(c)}`)
check('its text is untouched', c.text.includes('PENDAHULUAN') && c.text.includes('Kalimat lama.'), show(c.text))
check('the paragraph renders with its profile\'s font and indent',
  c.paragraph?.fontSize === '16px' && /Times New Roman/.test(c.paragraph?.fontFamily || '') && c.paragraph?.textIndent === '32px' && c.paragraph?.textAlign === 'justify',
  show(c.paragraph))
check('the number is recomputed from the profile, line break and all', JSON.stringify(c.numbers) === JSON.stringify(['BAB I\n']), show(c.numbers))
const resaved = await saveAs(LEGACY_DOC)
check('saved again', resaved.includes(LEGACY_DOC), resaved)
const migrated = await storedHtml(LEGACY_DOC)
check('the stored blocks carry no inline style', !/<(h1|p)[^>]*\sstyle="/.test(migrated), migrated.slice(0, 120))
check('the font is no longer repeated on an inner span', !/<span[^>]*style="[^"]*font/.test(migrated))
check('the derived numbering attributes are gone', !/data-reference-number|data-reference-label|data-number-style|data-number-template|data-numbering-profile-id/.test(migrated))
check('the profile classes replaced them', /class="pdoc-profile-h1"/.test(migrated) && /class="pdoc-profile-paragraph"/.test(migrated))
check('the stable reference ids survive', (migrated.match(/data-reference-id="(heading|paragraph)-legacy1"/g) || []).length === 2)

// ---------------------------------------------------------------------------------------------
console.log('\nCase D: a document that brings a profile of its own gets its rule, its size and its card')

check('the own-profile document is on the test\'s own server', (await storeFixture(OWN_PROFILE_DOC, OWN_PROFILE_HTML, [CUSTOM])).status === 200)
await newDocument()
check('it opens through the Open dialog', await openFromServer(OWN_PROFILE_DOC, `document.querySelector('.pdoc-page-content h1')`))
const d = await evaluate(`(() => {
  const sheet = document.querySelector('style[data-pdoc-profile-styles]')
  const rules = ((sheet ? sheet.textContent : '').match(/pdoc-profile-[a-z0-9-]+(?= \\{)/g) || [])
  const used = new Set()
  document.querySelectorAll('.ProseMirror [class*=pdoc-profile-]').forEach((n) => {
    const c = [...n.classList].find((x) => x.startsWith('pdoc-profile-'))
    if (c) used.add(c)
  })
  const heading = document.querySelector('.pdoc-page-content h1')
  return {
    rules,
    withoutRule: [...used].filter((c) => !rules.includes(c)),
    headingClass: heading ? [...heading.classList].find((c) => c.startsWith('pdoc-profile-')) : null,
    headingSize: heading ? getComputedStyle(heading).fontSize : null,
    cards: [...document.querySelectorAll('.pdoc-heading-container .card .title')].map((n) => (n.textContent || '').trim()),
  }
})()`)
console.log(`          ${show({ ...d, rules: d.rules.length })}`)
check('the document\'s own profile has a rule', d.rules.includes('pdoc-profile-custom-heading'), show(d.rules))
check('no block is left without a rule for its class', d.withoutRule.length === 0, show(d.withoutRule))
check('the heading carries that profile and renders at its 14pt', d.headingClass === 'pdoc-profile-custom-heading' && d.headingSize === '18.6667px', `${d.headingClass} ${d.headingSize}`)
check('and the profile strip offers its card without the dialog being opened', d.cards.includes('Chapter Title'), show(d.cards))
await t.shoot('document-stylesheet-own-profile.png')

await t.done('the stored document carries its own stylesheet, and it opens back without it as text.')
