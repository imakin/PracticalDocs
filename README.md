# PracticalDocs

A document editor for long, page-accurate documents - theses and reports - with its own storage server.

Based on [Umo Editor](https://github.com/umodoc/editor) by Umodoc (MIT). Built on Vue 3, Tiptap and
ProseMirror, TDesign, KaTeX and Vite; the storage server is plain Node.js with no dependencies.

## How it differs from Umo Editor

- **Nothing in the page the writer cannot control.** There is no element whose dimensions the writer
  cannot set: every size, margin and spacing on the page can be changed. No hidden spacing, no hidden
  text, no toolbars inside the page.
- **Real pages.** Umo Editor breaks pages only where a break is inserted by hand. Here a pagination
  engine lays the document out in sheets, and the PDF export prints exactly those pages, with bookmarks.
- **Sections.** Umo Editor sets paper and margins for the whole document. Here each section has its
  own paper size, orientation, margins and page numbering.
- **Numbering.** Headings, figures and tables numbered per chapter, and cross-references - which Umo
  Editor does not have. Its table of contents is a tree without page numbers; here it gives the real
  page. Nothing is numbered unless asked.
- **Markdown blocks** that keep their markdown source, with formulas and their own styling.
- **Saving and storage.** Umo Editor leaves saving to the app that embeds it. Here the editor saves to
  its own storage server, optionally to a second one too, and a document is a plain folder
  (`document.html`, `settings.json`, `assets/`) that opens without the editor.
- **Nothing from a CDN.** Umo Editor loads its extras (diagrams, charts, media) from a CDN. Here the
  site serves everything itself.

Needs Node 20.19+ or 22.12+.

## QuickStart

it will install and run on screen to host frontend at localhost:8080 and storage server at localhost:3001
```bash
npm run quickstart
screen -ls # show list of `screen` session. servers ran on `screen`
```

## Build and run by hand

### 1. Build the editor

```bash
npm ci
npm run build:app
```

`npm ci` installs exactly the versions in `package-lock.json`. The build writes `dist-app/`, a folder
of static files. Serve it with any static web server, at a domain root or under a sub path - for
example:

```bash
npx serve dist-app
```

### 2. Run the storage server

```bash
npm run server
```

It listens on port 3001; set `PORT` to change it (`PORT=4000 npm run server`). Documents are kept
in `storage-server/data/`, one folder per document.

### 3. Connect them

In the editor, click the save status in the toolbar (*Unsaved* or *Saved at ...*). Under
**Save Destination**, choose `practicaldocs-server`, and set
**Server API URL** to your server's save address:

```
http://<your-server>:3001/api/documents/save
```

Each browser remembers it after the first time.

## History

The 1506 upstream commits before this fork's first commit are squashed into one root commit,
`d1bd176`, which names the upstream commit it stands for and credits everyone who committed upstream
as `Co-authored-by`. The fork's own commits keep their content, messages, authors and dates. This
leaves behind the large binaries (`libs/`) that were committed upstream by mistake and reverted twelve
days later, which the old history still carried in every clone: `.git` went from 155 MB to 1.5 MB.
Upstream changes can be cherry-picked, not merged.
