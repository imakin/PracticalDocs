/**
 * Every word the code asks for by name has an English translation.
 *
 * The editor shows its words through `t('group.name')`. A name with no entry in the locale file is not
 * an error anywhere: the interface shows the name itself. That is how the Page Settings dialog came to
 * read "base.cancel" and "base.confirm", a file over the size limit was refused with "file.limitSize",
 * and a PDF's preview button said "file.preview" - each found by chance, by a test or a sweep, long after
 * it was written.
 *
 * So every literal name given to `t()` anywhere in `src/` is looked up in `src/locales/en-US.json`, the
 * interface the writer uses. A name built at run time (a template string, a variable) cannot be read
 * here and is not checked. The other locales are not held to it: the Chinese file, the only other one
 * the app loads, lacks dozens of entries for features added in English only, which is a separate matter.
 */
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..')
const english = JSON.parse(fs.readFileSync(path.join(root, 'src', 'locales', 'en-US.json'), 'utf8'))

// `t('a.b')` or `t("a.b")`, not `.t(`, `at(` or `$t(`: the editor's own `t`.
const LITERAL = /(?<![\w$.])t\(\s*['"]([A-Za-z0-9_.-]+)['"]/g

const sourceFiles = (dir) =>
  fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name)
    if (entry.isDirectory()) return sourceFiles(full)
    return /\.(vue|js|ts)$/.test(entry.name) ? [full] : []
  })

const translated = (name) => {
  let node = english
  for (const part of name.split('.')) {
    if (node === null || typeof node !== 'object' || !(part in node)) return false
    node = node[part]
  }
  return typeof node === 'string'
}

const names = new Map()
for (const file of sourceFiles(path.join(root, 'src'))) {
  for (const match of fs.readFileSync(file, 'utf8').matchAll(LITERAL)) {
    const where = names.get(match[1]) || new Set()
    where.add(path.relative(root, file))
    names.set(match[1], where)
  }
}

test('the code asks for its words by name, and there are many', () => {
  assert.ok(names.size > 500, `${names.size} names found`)
})

test('every name the code asks for has an English word', () => {
  const missing = [...names.keys()].filter((name) => !translated(name)).sort()
  assert.deepEqual(
    missing.map((name) => `${name} (${[...names.get(name)].join(', ')})`),
    [],
    'names with no entry in src/locales/en-US.json',
  )
})
