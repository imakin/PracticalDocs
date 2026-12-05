#!/usr/bin/env node
/**
 * Imports a Word (.docx, .doc) or OpenDocument (.odt) file as a PracticalDocs document folder.
 *
 *   node tools/import/cli.mjs <file> --data <dir>   [--name <name>] [--title <title>] [--replace] [--json]
 *   node tools/import/cli.mjs <file> --server <url> [--name <name>] [--title <title>] [--replace] [--json]
 *
 * Exactly one of --data (a storage server's data folder, written with the server's own code) or
 * --server (a running server, saved through its API) is required; neither has a default. The name
 * and the title agree as the editor's own save makes them agree (`nameAndTitle`), so the first Save
 * of the opened document writes back to its own folder. An existing
 * document of the same name is refused unless --replace is given. What the import dropped or changed
 * is printed; --json prints the whole result as JSON instead.
 *
 * Exit codes: 0 written, 1 refused or failed with nothing written, 2 wrong usage.
 */
import path from 'node:path'

import { ImportError, importDocument } from './index.mjs'
import { MissingSofficeError } from './soffice.mjs'
import { SaveError, nameAndTitle, saveToData, saveToServer } from './write.mjs'

const USAGE = `Usage:
  node tools/import/cli.mjs <file> --data <dir>   [--name <name>] [--title <title>] [--replace] [--json]
  node tools/import/cli.mjs <file> --server <url> [--name <name>] [--title <title>] [--replace] [--json]

Imports a .docx, .doc or .odt file as a document folder.
  --data <dir>     a storage server's data folder, written with the server's own code
  --server <url>   a running storage server, saved through its API
  --name <name>    the document's name; its title is then the same
  --title <title>  the document's title (default: the file's own title, or the file's name);
                   its name is then the name the editor's Save gives that title
  --replace        replace a document of the same name
  --soffice <path> the LibreOffice program, for .doc files, EMF or WMF pictures and drawings
  --json           print the result as JSON`

const usage = (message) => {
  if (message) console.error(`Error: ${message}\n`)
  console.error(USAGE)
  process.exit(2)
}

const parse = (argv) => {
  const options = { replace: false, json: false }
  const files = []
  const VALUE = new Set(['--data', '--server', '--name', '--title', '--soffice'])
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i]
    if (arg === '--help' || arg === '-h') usage()
    else if (arg === '--replace') options.replace = true
    else if (arg === '--json') options.json = true
    else if (VALUE.has(arg)) {
      const value = argv[i + 1]
      if (value === undefined || value.startsWith('--')) usage(`${arg} needs a value.`)
      options[arg.slice(2)] = value
      i += 1
    } else if (arg.startsWith('--')) usage(`Unknown option ${arg}.`)
    else files.push(arg)
  }
  if (files.length !== 1) usage('Name one file to import.')
  if (!options.data === !options.server) usage('Give exactly one of --data <dir> or --server <url>.')
  return { file: files[0], ...options }
}

const count = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`

const describe = (result, saved, options) => {
  const c = result.counts
  const lines = [
    `Imported ${path.basename(options.file)} (${result.format}) as "${saved.name}", titled "${result.title}", ${saved.folder ? `into ${saved.folder}` : `on ${saved.url}`}.`,
    `  ${[
      count(c.headings, 'heading'),
      count(c.paragraphs, 'paragraph'),
      count(c.tables, 'table'),
      count(c.pictures, 'picture'),
      count(c.equations, 'equation'),
      count(c.charts, 'chart'),
      count(c.textBoxes, 'text box').replace(/boxs$/, 'boxes'),
      count(c.footnotes, 'footnote'),
      count(c.pageBreaks, 'page break'),
    ].join(', ')}`,
  ]
  if (result.report.length) {
    lines.push('Dropped or changed:')
    for (const entry of result.report) {
      // Every place, each on a line of its own: every number that differs, and up to 20 of any other
      // loss (--json lists them all).
      const places = entry.places || []
      if (places.length > 1) {
        const shown = entry.key === 'numberDiffers' ? places : places.slice(0, 20)
        lines.push(`  - ${entry.message}: ${entry.count}`)
        for (const place of shown) lines.push(`      ${place}`)
        if (shown.length < places.length) lines.push(`      and ${places.length - shown.length} more`)
      } else {
        lines.push(`  - ${entry.message}: ${entry.count}${entry.first ? ` (at ${entry.first})` : ''}`)
      }
    }
  } else {
    lines.push('Nothing was dropped or changed.')
  }
  return lines.join('\n')
}

const main = async () => {
  const options = parse(process.argv.slice(2))
  // Name and title must agree before anything is read: a disagreement is a mistake in the command.
  try {
    nameAndTitle({ name: options.name, title: options.title })
  } catch (error) {
    usage(error.message)
  }
  try {
    const result = await importDocument(options.file, { soffice: options.soffice })
    const { name, title } = nameAndTitle({
      name: options.name,
      // With a name and no title, the title is the name; otherwise the file's own title or name.
      title: options.title || (options.name ? '' : result.title),
      fallbackTitle: path.basename(options.file).replace(/\.[^.]*$/, ''),
    })
    result.title = title
    const saved = options.data
      ? await saveToData(path.resolve(options.data), name, result, { replace: options.replace })
      : await saveToServer(options.server, name, result, { replace: options.replace })
    if (options.json) {
      const { assets, ...rest } = result
      console.log(
        JSON.stringify(
          { ...rest, assets: assets.map(({ name: n, type, bytes }) => ({ name: n, type, size: bytes.length })), saved },
          null,
          2,
        ),
      )
    } else {
      console.log(describe(result, saved, options))
    }
  } catch (error) {
    const known =
      error instanceof ImportError ||
      error instanceof SaveError ||
      error instanceof MissingSofficeError ||
      error.code === 'ENOENT'
    console.error(`Error: ${known ? error.message : error.stack || error.message}`)
    process.exit(1)
  }
}

main()
