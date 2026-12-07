# PracticalDocs

**A document editor for long, page-accurate documents: theses and reports.**
The sheets on screen are the pages of the PDF, every number on them is one you asked for, and every
document is a plain folder you can read without the editor.

![A thesis open in PracticalDocs: real sheets, a numbered chapter, and the floating contents beside the page](docs/assets/editor.png)

A fork of [Umo Editor](https://github.com/umodoc/editor) by Umodoc (MIT), rebuilt around one rule.
Vue 3, Tiptap and ProseMirror, TDesign, KaTeX and Vite; the storage server is plain Node.js with no
dependencies.

## Nothing on the page you cannot control

- **No hidden spacing.** Margins and spacing are real, and every size on the page can be set.
- **No hidden text.** Nothing is numbered, captioned or labelled unless you ask for it.
- **No chrome in the page.** Controls live in the toolbar, the bubble menu and the handle beside a
  block, never on a line of your document.

## Real pages

A pagination engine lays the document out in sheets as you write. Two seconds after you stop typing,
whatever no longer fits moves to the next sheet.

![Typing a new paragraph at the foot of a page: after a moment it moves to the top of the next sheet](docs/assets/pagination.gif)

## A profile is a stylesheet

A profile is one CSS rule for a kind of block: font, size, spacing, alignment, numbering. Change it
once and every block that uses it follows, in the page, the contents and the saved file.

![Changing the Title 1 profile from BAB to CHAPTER renames every chapter at once](docs/assets/profiles.gif)

## Numbering that follows the document

Chapters, sections and captions are numbered per chapter, and only when you ask. A cross reference
in your text points at the table or heading itself, not at its number, so when the number changes,
the text changes with it. Below, the heading 2.1 Study Area is given the Title 1 style and becomes
Chapter III: the headings after it are numbered again, and "Table 2.1" in the text becomes
"Table 3.1".

![The heading 2.1 Study Area is given the Title 1 style and becomes Chapter III; the headings after it and the reference to Table 2.1 are numbered again](docs/assets/numbering.gif)

## Contents with real page numbers

The contents block is a plain list with the page each heading is on. A small floating contents beside
the page takes you to any heading in one click.

![The contents block with dot leaders and page numbers, and the floating contents beside the page](docs/assets/contents.png)

## Sections

The pages between two page breaks form a section with its own paper, orientation, margins and page
numbering: roman for the front matter, 1 again at chapter one, a landscape sheet for a wide table.
Every break has a name, and the menu says which breaks a change covers.

<img src="docs/assets/sections.png" width="600" alt="The Orientation menu reads Applied from page break 4cle to page break 4cmy; the landscape sheet sits between portrait sheets 2 and 4">

## The PDF has the same pages

Export prints the sheets as they are on screen, each section on its own paper. Hand the saved PDF
back with **PDF Bookmarks** and it gets a nested outline of your numbered headings, and page labels.

![The demo document as a PDF: i, 1, 2, a landscape 3, 4 and 5](docs/assets/pdf-pages.png)

## Markdown blocks that keep their source

A block can be written in Markdown, formulas and tables included. The source is saved in the
document as you wrote it; what you see is real content that prints like the rest, and its headings
appear in the contents. Click in for the source, click out for the result.

![Editing a Markdown block: its source opens, a table row is added, and the block renders again](docs/assets/markdown-block.gif)

## Plain folders, two servers, one checksum

The editor saves to its own small storage server, and to a second one as well if you give it one. A
document is a folder of ordinary files:

```
rainwater-thesis/
  document.html    the document, styled and numbered; opens in a browser on its own
  settings.json    page settings, profiles, Markdown styles
  checksums.txt    sha256 of the files, for sha256sum -c
  assets/          images
```

The save status shows the first eight digits of the checksum of `document.html`, so you can always
tell which document is open.

<img src="docs/assets/save.png" width="260" alt="The save status reads Saved at 2 minutes ago 531d626a; its popup holds two Server API URLs">

## How it differs from Umo Editor

|                   | Umo Editor (at the fork)                              | PracticalDocs                                                            |
| ----------------- | ----------------------------------------------------- | ------------------------------------------------------------------------ |
| Pages             | one long page; breaks only where you insert them      | an engine lays out sheets, and the PDF prints those sheets               |
| Paper and margins | one setting for the whole document                    | per section                                                              |
| Numbering         | no numbered headings or captions, no cross references | chapters, sections, captions, cross references, page numbers per section |
| Contents          | a tree without page numbers                           | a list with page numbers, plus a floating contents                       |
| PDF               | the browser's print, no outline                       | the same pages, with an outline and page labels                          |
| Saving            | left to the app that embeds it                        | its own storage server, an optional second one, plain folders            |
| Extras            | fetched from a CDN (cdn.umodoc.com, unpkg)            | served by the site itself                                                |

## Get started

Needs Node 20.19+ or 22.12+.

### Quick start

Installs, builds, and starts the editor and the storage server in two `screen` sessions (the editor
on http-server's default port 8080, the storage server on 3001).

```bash
npm run quickstart
```

```bash
screen -ls
```

### Build and run by hand

1. **Build the editor.** `npm ci` installs exactly the versions in `package-lock.json`; the build
   writes `dist-app/`, a folder of static files you can serve from a domain root or a sub path.
   
   ```bash
   npm ci
   ```
   
   ```bash
   npm run build:app
   ```
   
   ```bash
   npx serve dist-app
   ```

2. **Run the storage server.** It listens on port 3001 (`PORT=4000 npm run server` to change it) and
   keeps documents in `storage-server/data/`, one folder each.
   
   ```bash
   npm run server
   ```

3. **Connect them.** In the editor, click the save status in the toolbar (*Unsaved* or *Saved at
   ...*), choose `practicaldocs-server` under **Save Destination**, and set **Server API URL** to
   `http://<your-server>:3001/api/documents/save`. Each browser remembers it.

4. **Import Word and OpenDocument files.** In the same popup, **Import Document...** sends a .docx,
   .odt or .doc file to that server, which imports it as a document folder, opens it, and reports
   what it left out or changed. A .doc file needs LibreOffice (`soffice`) on the server's computer;
   without it the server refuses .doc files and estimates the height of headers and footers.

## History

The 1506 upstream commits before this fork are squashed into one root commit, `d1bd176`, which names
the upstream commit it stands for (`54ac316`) and credits everyone who committed upstream as
`Co-authored-by`. The fork's own commits keep their content, messages, authors and dates. Dropping
the large binaries upstream once committed by mistake took `.git` from 155 MB to 1.5 MB. Upstream
changes can be cherry-picked, not merged.

## Licence

MIT. `LICENSE` keeps the copyright notice of Umo Editor (umo-team) beside this fork's.
