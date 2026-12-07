### Word And OpenDocument Files Import From The Editor

- `New`: Import Document... in the save status popup, between Open Document... and New Document, in the ribbon and the classic toolbar alike. It opens a file chooser for .docx, .odt and .doc files. The file goes to the storage server of the Server API URL, the one Open Document... reads and Save writes to, which imports it as a document folder with the importer's own code. Then the editor opens it and shows what was imported, and every entry the importer reported dropped, changed or estimated, with its count and place.
- `Saving It`: the document opens under its own title, and the first Save writes back to the imported folder. With a second server set, that first Save copies it there too.
- `A Taken Name`: the editor asks. Replace imports over the document of that name; Import as a Copy imports under a title it suggests ("Thesis copy", "Thesis copy 2"), which can be changed; Cancel writes nothing. The server keeps the import while it waits, so the file is not sent or read again. A folder of that name that is not a document is never replaced.
- `Refused, And Why`: a file that is not a .docx, .odt or .doc, an empty one, and one larger than 64 MB are refused, with the reason in a dialog. A server without LibreOffice refuses a .doc and says to save it as .docx or .odt; a .docx or .odt still imports there, and the report says the headers' and footers' heights were estimated.
- `The Server`: `POST /api/documents/import`, with the file as the body. It loads `tools/import` at the first import, so a server copied without it still saves and opens documents, and says it cannot import. One import runs at a time. No answer names a folder on the server; LibreOffice's output goes to the server's log.
- `Packages`: `fflate` and `@xmldom/xmldom` are now dependencies, since the server uses them.
- `Tests`:
  - `tests/unit/storage-import.test.mjs`, 13 tests, against throwaway server copies: the folder the route writes is the command line's, a taken name waits for an answer, imports run one at a time, refusals write nothing, LibreOffice's absence and its failure, and a server without the importer;
  - `tests/e2e/import-in-the-app.cdp.mjs`, which presses Import Document..., answers the file chooser, reads the progress and the report, checks the opened page, saves and reopens; then Cancel, Import as a Copy and Replace on a taken name, two refused files, a server without LibreOffice, a second server, and the classic toolbar.

  ```bash
  npm run test:unit:import-route
  npm run test:stack -- run import-in-the-app
  ```

- `Where`: `storage-server/server.js`, `tools/import/write.mjs`, `src/components/menus/toolbar/base/import-document.vue`, `src/components/menus/toolbar/base/open-json.vue`, `src/components/toolbar/index.vue`, `src/utils/load-from-server.js`, `tests/stack.mjs`, `package.json`, `package-lock.json`, `README.md`, and the two tests.

### Word And OpenDocument Files Import As Documents

- `New`: `tools/import/cli.mjs` turns a .docx, .odt or .doc file into a document folder: `document.html`, `settings.json`, `checksums.txt` and `assets/`, as the editor's own save leaves one. It is a command for now; the File menu comes next.

  ```bash
  node tools/import/cli.mjs thesis.docx --data <storage data folder> [--title "..."] [--replace]
  node tools/import/cli.mjs thesis.docx --server http://127.0.0.1:3001 [--title "..."] [--replace]
  ```

- `Name And Title`: the title is `--title`, or the document's own title, or the file's name. The folder's name is made from the title by the editor's own rule, `storedFilename` in `src/utils/save-to-server.js`, so the first Save of the opened document writes back to its own folder. `--name` gives the name and the title together; a name and a title that the editor would not pair are refused.
- `How It Writes`: `--data` saves with `writeDocument` from `storage-server/documents.js`, so the folder, its checksums and its journal are the server's own work. `--server` sends the save to a running server, which puts it in line with every other save of that document. Exactly one of the two is required and neither has a default. A document of the same name is refused unless `--replace` is given, and `--replace` refuses to write through a symbolic link. A name that starts with a dot, or is dots alone, or is longer than the 255 bytes a folder name can be, is refused before anything is written or sent.
- `Numbers The Editor Draws`: headings and captions are numbered by the editor's own profiles, set up to give the numbers the source shows: "BAB I", "1.1", "1.1.1", "Gambar 1.2:", "Tabel 2.1:". The number is no longer in the text, so a chapter added later renumbers everything after it, as in Word.
  - Level 1 keeps the source's numeral style and words ("BAB {number}" in Roman capitals); deeper levels are the editor's dotted digits.
  - A heading the source leaves unnumbered, such as KATA PENGANTAR, follows a profile of its own with numbering off.
  - A caption's label, its chapter number and the separator after the number come from its SEQ field, or from its text when it has none; its own words stay as text. A caption under a table is a table caption.
  - Lists keep their numerals, start, nesting, restarts and markers ("a.", "1)").
  - A reference to a heading or a caption becomes the editor's cross-reference, showing the number, the title or both, as the source's field did.
  - The importer works out the number the editor will draw for every heading, caption and numbered list item, and reports each one that differs from the source's, with both numbers.
- `What Comes Across`:
  - headings, and paragraphs with their alignment, spacing, line height and first-line indent;
  - bold, italic, underline, strike, superscript and subscript, raised and lowered text, fonts, sizes, colours, highlighting and links, a style's own italic and colour included;
  - tables with their header rows, merged cells, column widths, shading and borders;
  - pictures at their size and alignment, a small one in its sentence;
  - equations, converted to LaTeX, as the editor's math: inline in a sentence, block on a line of its own;
  - text boxes, as the editor's text boxes, at their size and colours;
  - bar, column, line, area, pie, doughnut and scatter charts, as the editor's charts, from the data they keep;
  - shapes, WordArt, SmartArt, other charts and cropped or rotated pictures, as pictures LibreOffice draws at their size;
  - footnotes and endnotes;
  - page breaks, and sections with their own paper, orientation, margins and page numbering;
  - a section in columns, as the editor's columns: split at its column breaks, or, where it has too few, shared out between whole blocks by the heights LibreOffice lays them out at;
  - the page number with the words around it ("Halaman {number} dari {total}"), its place and its format;
  - the page colour, line numbers and a watermark;
  - tracked changes, accepted, as the source shows its final text;
  - a table of contents, as the editor's own.
- `Profiles`: each style the document uses becomes a profile: Normal becomes Normal (Text), Heading 1 to 6 become Title 1 to 6, Caption becomes Figure and Table, and every other style becomes a profile of its own name. A paragraph carries only what differs from its profile, and a profile names one font a browser can find.
- `What Is Lost, And Said`: what the editor has no feature for is left out, and every import prints what it left out or changed, how often, and where (each place, when there are a few; each section in columns, say):
  - left, right and hanging indents;
  - header and footer content other than the page number, no number on the first page only, and different odd and even pages (their height is kept: the margins are where LibreOffice lays the text);
  - comments;
  - text wrapping round floating pictures and boxes;
  - a layout change at a continuous section break, and text flowing from one column into the next;
  - paragraph borders and shading, and drop capitals;
  - tab stop positions;
  - cell alignment and text direction, and table alignment;
  - double, dotted and wavy underlines, text effects and small capitals;
  - page borders;
  - heading levels 7 to 9;
  - custom note marks;
  - page-reference and date fields, kept as the text they showed;
  - hidden text, left out on purpose.
- `LibreOffice`: needed for .doc files, EMF and WMF pictures, drawings, measuring text set in columns, and laying out headers and footers that may not fit. It runs with a profile of its own in a temporary folder, never the user's, and is stopped, with everything it started, if it does not finish in time. Without it a .doc is refused with a message saying so, an EMF picture is kept, a drawing is left out, columns are shared out by estimated length, a band's height is estimated from its text, and the report says which.
- `Tests`:
  - `tests/unit/import-*.test.mjs`, 183 tests, on 27 fixtures each in the three formats and on the test track's own documents;
  - `tests/e2e/import-documents.cdp.mjs`, which imports three documents as .docx, .odt and .doc, opens each by mouse through the Open dialog, reads the numbers the editor draws on headings, captions and list items, the cross-references, the math, the text box, the chart, the pictures and the page numbers on every sheet, then saves with the Save button, reopens, and reads it all again. 201 of 201.

  ```bash
  npm run test:unit:import
  npm run test:stack -- run import-documents
  ```

### A Picture's Bubble Stays Off The Text, And Escape Closes It

- `Found While Checking Inline Pictures`: a selected picture's bubble stood above the picture. Under a line of text, it hid that line: a click on a word there, or on an inline picture in it, pressed one of the bubble's buttons instead, Flip as it happened.
- `Now`: a picture tall enough to hold the bubble, with a margin, has it over its own top edge. A shorter picture has it below, when its sheet's text area has room. Only then is it above. The same holds for an inline picture. Escape closes the bubble and changes neither the document nor the selection; a click on the picture brings it back. Other bubbles keep their place.
- `Where`: `src/components/menus/bubble/index.vue`, `src/extensions/image/index.js`, `src/extensions/image/node-view.vue`.
- `Test script`: `tests/e2e/picture-bubble-placement.cdp.mjs`.

### A Picture Stays Selected After A Bubble Action

- `Found While Checking Inline Pictures`: Flip, Rotate, keep proportion, the alignment buttons and Image Floating each dropped the picture's selection. The caret fell into a block picture's caption, or beside an inline one, the picture bubble went away, and every further action needed another click on the picture.
- `Now`: the picture stays selected with its bubble, so actions follow one another. A change that deletes the picture, or that moves the caret on purpose, is left alone.
- `Where`: `src/extensions/image/index.js`.
- `Test script`: `tests/e2e/picture-bubble-keeps-selection.cdp.mjs`.

### A Refused Save Says Why

- `Found With The Storage Server's New Answers`: when a save failed, the message read "Failed to save to server (<address>): HTTP 400" and no more. The storage server answers a request it refuses with HTTP 400 and its reason, and a failure of its own with HTTP 500, a code and a message that names no path, but the editor never read the answer, so the writer was not told why.
- `Now`: the message gives the server's reason after the status, for example "Failed to save to server (<address>): HTTP 400. The save is refused: its body is not JSON." A code the message does not already hold follows it in brackets; a code with no message follows the status, "HTTP 500 (ENOSPC)". An answer that is not JSON, or says nothing, gives the status alone, as before. The status button still says Unsaved, and autosave still tries again on its next tick.
- `Where`: `src/utils/save-to-server.js`.
- `Test script`: `tests/e2e/save-refusal-message.cdp.mjs`, which saves through a proxy of its own that answers a save with the refusal each case gives.

  ```bash
  npm run test:stack -- run save-refusal-message
  ```

### A Save That Names No Document Is Refused

- `Found By The Test Track`: a save sent to the storage server with an empty body, or with no file name, id or title, was taken for the document "file-identifier" and written over it - an empty body left it an empty document.
- `Changed`: such a save is refused with 400, saying the body is not JSON or that it names no document, before anything is written. A save still takes its name from the file name, else the id, else the title. `storage-server/server.js`.
- `What The Writer Sees`: nothing. The editor always sends a name; when the title is empty it sends "file-identifier" itself.
- `Test script`: `tests/unit/storage-document-names.test.mjs` sends eight saves that name no document, the empty body among them: each refused with 400, nothing on the disk changed, "file-identifier" as it was. A save named by its title alone still saves. Before the fix all eight were saved over "file-identifier".

### A Cropped Picture Saves, And Reset All Works After It Is Opened Again

- `Found While Checking Inline Pictures`: a picture cropped with Crop Image could not be saved, a block picture as well as an inline one. Save answered "1 media file(s) could not be prepared for saving. Re-insert them and try again." and saved nothing. A picture keeps a snapshot of itself for Reset All, and after a crop the snapshot still named the picture it was cut from, by an address the save neither folded nor carried; the save refused the document because of it. And the snapshot was never written into the saved document, so once a document was opened again Reset All had nothing to go back to.
- `Now`: a document with cropped pictures saves. The folder keeps each crop and, once, the picture each was cut from. A picture's snapshot is written into `document.html`, as `data-initial-attrs`, when the picture has changed since it was taken. Opened again, Reset All Settings brings back the picture as it was put in. A picture cropped, saved, opened again and cropped again saves too, and the first crop leaves the folder. A picture that is as it was put in carries no snapshot in the file.
- `When The Original Is Gone`: a snapshot naming a picture that can no longer be read is left out of the save, with a warning in the browser's console, instead of stopping the save. That picture can then no longer be reset.
- `Where`: `src/extensions/image/index.js`, `src/utils/document-assets.js`; `tests/e2e/image-crop.cdp.mjs` saves the cropped pictures (Case I); `tests/unit/document-assets.test.mjs`.

### The Storage Server Says Why It Refuses A Request, And Never Where Its Files Are

- `Found By The Test Track`: after the names were kept inside the storage folder, some requests still failed part way with a 500: a document name of 256 characters, the name of a file lying in the storage folder, a title that was not text, a body that was not JSON. A picture named with more than 209 characters could not be saved at all, because the file written first beside it took its name and 46 characters more. Other malformed saves went through under names nobody gave - a body that was not an object was saved over the document "file-identifier". And every 500 carried the error's own message, which named the full path of the storage folder on the computer.
- `Changed`: a save's body is checked before anything is written - an object, its names and text in text, its pictures with names - and a name may not be longer than the 255 characters a file system takes; each refusal answers 400 and says why. The file written first beside a picture keeps a short name. A save under the name of a file in the storage folder is refused. A failure inside the server answers with a generic message and the error's code, and the detail goes to the server's own log. `storage-server/server.js`, `storage-server/documents.js`.
- `What The Writer Sees`: nothing for ordinary documents. A picture with a long file name now saves.
- `Test script`: `tests/unit/storage-document-names.test.mjs` sends names of 256 characters through every route, twenty malformed save bodies, a save under the name of a file, a picture named with 255 characters, and a failure inside the server: each refused with 400 and the reason, the picture saved, the failure answered with its code alone, and no answer naming the server's folder. Before the fix all five of these tests fail.

### Git Ignores Package Archives And Claude Code's Local Settings

- `Why`: `npm run package` runs `npm pack`, which leaves `practicaldocs-<version>.tgz` in the editor folder, and nothing kept it out of a commit. Claude Code writes the permissions a person grants on their own computer to `.claude/settings.local.json`; they belong to that computer, not to the repository.
- `What`: `.gitignore` ignores `*.tgz` beside `package/`, and `.claude/settings.local.json` under its own heading. No tracked file is affected; `storage-server/data/` stays ignored as before.

### A New Inline Picture Takes Its Own Size And Shape

- `Found By The Test Track`: every inline picture was put in at 150x80, whatever its shape: a small icon was blown up and a wide picture squeezed, and it was saved so.
- `Now`: a new inline picture takes its natural size and shape, but no wider than 150 px, the width every inline picture used to have. A 48x32 icon is 48x32; a 600x200 picture is 150x50. Its dots make it larger or smaller from there. Taking that size is not a step of its own in the history, so one Ctrl+Z takes the picture back.
- `Left Alone`: a picture saved with a size, 150x80 included, opens at that size.
- `Where`: `src/extensions/image/index.js`, `src/extensions/image/node-view.vue`.

### An Inline Picture's Resize Dots Keep Its Shape And Reach Its Line

- `Found By The Test Track`: an inline picture showed no resize dots. 01 brings them back with its bubble; three faults were left behind them.
  - Keep proportion was off for every new inline picture, so a corner dragged by hand changed its shape.
  - The picture could not grow past its own width and a little: its limit was taken from its own view, which is only as wide as the picture.
  - After one resize its dots were gone, and a click on it did not bring them back.
- `Now`: an inline picture resizes as a block picture does. Keep proportion is on for a new one, so its corner keeps its shape. It can be dragged as wide as the line it stands in, and stops there, as a block picture stops at its column. A click on it after a resize shows its dots again. A picture saved with keep proportion off is read back with it off.
- `Where`: `src/extensions/image/index.js`, `src/extensions/image/node-view.vue`.

### An Inline Picture Has Its Bubble, And Crop Image Works On It

- `Found By The Test Track`: a click on an inline picture, the kind Insert > Image > Inline Image puts in a sentence, threw "Cannot read properties of undefined (reading 'startsWith')" and showed no picture bubble, only the text one. The bubble decided whether to offer To File by reading the block picture's attributes, which an inline picture does not have. With no bubble there was no Crop Image, and Crop Image was refused for an inline picture in five places besides.
- `Now`: a click on an inline picture brings its bubble, and Crop Image works on it as on a block picture: the box is drawn on the picture, Apply Crop makes the picture the boxed part, and it stays in its sentence. Image Floating shows whether this picture floats, and Reset Position appears when it does, for either kind; both used to read the block picture's attributes. To File is offered for a block picture only, since in place of an inline one it would split the sentence.
- `Where`: `src/components/menus/bubble/menus.vue`, `src/components/menus/bubble/image/crop.vue`, `src/components/menus/bubble/image/draggable.vue`, `src/components/menus/bubble/image/reset.vue`, `src/extensions/image/index.js`, `src/extensions/image/node-view.vue`.

### The Margin Check Looks At Every Sheet

- `Found By perf-layout`, with the margin guide fix: `pagination-geometry`'s check that changing the bottom margin repaginates compared only the largest bottom margin drawn on any sheet. That passed while every sheet that existed before the change kept its old guide line, since the sheets the change added had the new one. The check now compares the smallest drawn margin as well, so every sheet must be drawn with the new margin. Its comment no longer takes those stale guides for sections' own margins. `tests/e2e/pagination-geometry.cdp.mjs`.
- `Checked`: before the guide fix, 13 of 14, the bottom margin drawn 96-227 px across the sheets; with it, 14 of 14, every sheet at 227 px.

### The Margin Lines Follow The Margins

- `Found By The Test Track`: each sheet shows two thin lines where its text column begins and ends. They were moved only when the sheet itself changed size or place, and a change of the margins alone does not change an A4 sheet, so after setting 1 cm margins every sheet still showed its lines 2.54 cm in while the text sat 1 cm in. Only sheets the change added had the right lines.
- `Changed`: a sheet is redrawn when anything it is drawn from changes, its margin lines as well as its box, and still only then. `src/extensions/pagination/index.js`.
- `What The Writer Sees`: the margin lines move with the margins set in Page Settings, on every sheet. Opening and typing cost what they did.
- `Test script`: `tests/e2e/margin-guides.cdp.mjs` types a document over several sheets, sets 1 cm margins and then 3 cm at the top and 2 cm at the foot through Page Settings, and checks every sheet's two lines against the margins and against the text. Before the fix 8 of its 20 checks fail; after, all 20.

### An Inline Picture Keeps Its Source When Opened Again

- `Found By The Import Session`: an inline picture, the kind Insert > Image > Inline Image puts in a sentence, came back from a save as a picture that never loads. The editor saves it as `<inline-img src="./assets/..." width="..." height="...">`, its source on the element itself, and read it back only from an `<img>` inside that element, which it never writes. Every inline picture in every saved document lost its source and its size on opening.
- `Now`: an `<inline-img>` with no `<img>` inside is read from its own attributes. Documents saved before the fix open with their inline pictures, since what was saved was right; only the reading was not. `src/extensions/image/index.js`.
- `What The Writer Sees`: an inline picture opened again is drawn in its sentence, at the size it had.
- `Test script`: `tests/e2e/inline-picture-reopen.cdp.mjs`.
  - Case A types a sentence, inserts an inline picture with Insert > Image > Inline Image and the file chooser, saves it with the Save button, starts a New Document, and opens the document again through the Open dialog.
  - Case B opens, through the Open dialog, a document saved in the old form: `<inline-img src=...>` with nothing inside, put on the test's own server through the save request.
  - Without the fix (the stack serving ad7b096's `src/extensions/image/index.js`) 8 of its 10 checks pass, and the two that fail are both pictures after opening: not loaded, 0x0. With the fix, 10 of 10.
  - Run with it, still green: `figure-picture-caption` (20), `image-crop` (36), `document-assets` (17), `edit-before-figures` (30).

  ```bash
  npm run test:stack -- run inline-picture-reopen
  ```

### The Open Dialog Shows A Document's Folder

- `Found`: storage stopped using encrypted `.enc` files in August (`eb7cfea`), and a document has been a folder since. The Open dialog still labelled every document "File: <name>.enc", a file that no longer exists. The storage server's description still read "Encrypted storage server", and the save message the editor falls back on, when a server answers a save without one, said "encrypted & saved".
- `Now`: each row of the Open dialog reads "Folder: <name>", the name of the document's folder on the server, with no extension. The fallback save message reads "Document '<name>' saved to practicaldocs-server successfully!", as the server's own message does. The server's description reads "Storage server for PracticalDocs document folders".
- `Tests`: six tests found a document's row by the old label. They find it by the new one.
- `Where`: `src/components/menus/toolbar/base/open-json.vue`, `src/utils/save-to-server.js`, `storage-server/package.json`, `storage-server/server.js`, six tests in `tests/e2e/`, `tests/TEST-PLAN.md`.

### A Document's Name Can No Longer Reach Outside The Storage Folder

- `Found During The Import Work`: the storage server keeps each document in a folder inside its `data/` folder, named by the request, and it let a name made of dots through: a save of ".." wrote `document.html`, `settings.json` and `checksums.txt` into the folder above `data/` - the server's own folder - and deleted the files in its `assets/`; a load of ".." read them back; and its cleaning turned other characters into underscores and then dropped them, so "..~" became ".." too, and a delete of "..~" after such a save removed the server's folder with every document in it. A delete of `/api/documents/.` deleted the document "file-identifier".
- `Changed`: every route that takes a name - save, load, delete and pictures - refuses with 400 a name that is empty, dots alone, or holds a path separator or a NUL, as sent and once cleaned, and a path with a "." or ".." segment, before it touches a file. Behind that, the document functions refuse any folder that is not directly inside `data/`. `storage-server/server.js`, `storage-server/documents.js`.
- `What The Writer Sees`: nothing, for any document with an ordinary title. A document titled ".." or "." can no longer be saved to the server, where its save used to land outside the storage folder.
- `Test script`: `tests/unit/storage-document-names.test.mjs` runs a throwaway copy of the server, logs every file call it makes, and sends "..", ".", "../x", "a/b", "a\b", an encoded "%2e%2e", a NUL and names that cleaned to dots through every route: each is refused with 400, with no file call, nothing changed and no decoy file read back. Before the fix 7 of its route tests fail, with answers read from and files written to outside `data/`.

### Empty Fields Say What They Take

- `Found While Fixing The Profiles Dialog`: a field with no placeholder of its own shows the component library's, "please enter" or "please select", in lower case and saying nothing about the field. Eleven fields in the dialogs the toolbar opens showed it when they were empty.
- `Now`: each of the eleven has a placeholder of its own, in the English locale where the dialog's words come from it:
  - Profiles, Add or Edit Profile: Profile Name "Profile name", Heading Level "1 to 6", Indent From Heading Level "1 to 6";
  - Print: Document language "e.g. en-US or id-ID";
  - Barcode, More: Text Content "Same as the content";
  - QR Code: Padding "0 to 10", Size "64 to 1024";
  - Insert Table: Number of Rows "1-1000", Number of Columns "1-30";
  - Option: an option's text "Option text";
  - Page Settings: the Size list, for a paper no preset has, "Custom size".
- `And One Label`: QR Code's padding field was labelled "padding:", in lower case beside "Size:". It reads "Padding:".
- `Where`: `src/components/menus/toolbar/base/heading.vue`, `src/components/container/print.vue`, `src/components/dialog/barcode.vue`, `src/components/dialog/qrcode.vue`, `src/components/menus/toolbar/table/insert.vue`, `src/components/menus/toolbar/insert/option-box.vue`, `src/components/page-options.vue`, `src/locales/en-US.json`.

### The Test Plan Settles Four Tests No Script Ran

- `Recorded By The Test Track`: section 4.7 records what became of the four files in `tests/e2e/` that no `package.json` line ran: `page-number-persistence` and `test-real-dom-element-rendering` kept and given their lines, `profile-isolation` rewritten to work through the Profiles dialog and given its line, `test-keystroke-typing`, which never typed, removed.
- `Fixed On The Way`: the rewritten `profile-isolation` found that Save Profile wrote into a profile the formatting of the block its form was filled from, so one paragraph centred by hand centred every paragraph of its profile. capitalize-5/01 fixed it; the test plan records it in `profile-isolation`'s row. `tests/TEST-PLAN.md`.

### test-keystroke-typing Is Removed

- `Recorded By The Test Track`: it never typed. It wrote the paragraph's `textContent` itself, fired a synthetic `input` event and checked the text it had written; no script ran it. Real typing, through the keyboard input CDP sends, is in `undo-redo`, `empty-heading-typing`, `markdown-shortcut-enter` and the save tests.

### test-real-dom-element-rendering Runs With The Suite

- `Recorded By The Test Track`: the test had no `package.json` line. It opens a document file through the Open dialog's file chooser and measures the chapter heading as drawn; all but two of its checks are also made by `test-comprehensive-e2e`, but not those two - the heading's words drawn in the font family and size of their own `textStyle` mark. Green, 14 of 14, on the combined tree.

### page-number-persistence Runs With The Suite

- `Recorded By The Test Track`: the test had no `package.json` line, so no suite run reached it. It drives the Page Numbers panel, the save popup, a reload and the Open dialog, and no other test saves and reopens the page-number settings. Green, 9 of 9, on the combined tree.

### profile-isolation Works Through The Profiles Dialog

- `Rewritten By The Test Track`: the test built its document with `setContent` and changed the profiles with editor commands. It now types its document, makes two blocks chapter headings with the Title 1 card, adds two profiles in the Profiles dialog (Add Profile, the name typed, numbering switched off, the target type chosen, Save Profile), applies each to one block with Apply to Active Block, centres one abstract paragraph with the Center button, and changes each profile's font size from its edit dialog's Font Size list. After each edit it reads which profile every block follows and measures the size and alignment every block is drawn with: only the edited profile's own blocks may change, and the hand-made centring of one paragraph must reach neither its profile nor the profile's other paragraph.
- `Found`: it does reach them. The Edit Profile dialog fills the fields a profile leaves empty from a block that follows it, and Save Profile writes them into the profile: after the font-size edit the profile is centred, and so is the other paragraph. Recorded in the test plan's section 5; the test is red on that until it is fixed.
- `No Longer Tested`: deleting a profile. The editor has no control for it.
- `Checked`: red on the combined tree and on 6beebea (18 of 20, that fault); green, 20 of 20, on a copy whose edit form fills nothing from the blocks; red, 14 of 20, on a copy whose profile save catches every block of the same kind, the fault the test was first written for.

### A New Profile's Name And The Template Examples In English

- `Found While Fixing Save Profile`: Add Profile opened with the name "Profil Baru", and the Profiles dialog's Placement Template example read "or BAB {number}". Both are Indonesian in an English interface. The Numbering dialog's heading template example, "e.g. BAB {number} or {number}", was the same.
- `Now`: a new profile's name starts as "New Profile", the name the editor already gives a profile saved without one. The two examples read "Chapter {number}". `src/components/menus/toolbar/base/heading.vue`, `src/locales/en-US.json`.
- `Left Alone`: profiles already saved under "Profil Baru" keep that name. The built-in Title 1 profile keeps its template "BAB {number}", which is the writer's convention for a chapter, not a label. The other locales are unchanged.

### Save Profile Writes Only What The Writer Changed

- `Found By The Test Track`, by the rewritten `profile-isolation`: the Edit Profile form filled every field a profile leaves empty, first from a block that follows the profile, then from defaults of its own for a heading or a paragraph profile, and Save Profile wrote all of them into the profile. One paragraph centred by hand, then a change to its profile's font size, and the profile was centred, and so was every other paragraph of it. A new profile took a font weight, a line height and a bottom margin nobody chose, the first time any field of it was saved.
- `Now`: the form holds the profile's own values and nothing else, and Save Profile writes only the fields the writer changed in it. A field left as it opened keeps the profile's own value, or stays empty. A field the writer empties is written empty. Add Profile is unchanged: a new profile holds what its form set. `src/components/menus/toolbar/base/heading.vue`.
- `What The Writer Sees`: a field the profile leaves empty is empty in the form. When a block of the profile has formatting of its own for it, the empty field's placeholder says so, for example "Not set; a block shows Center", and choosing a value makes it the profile's. The form no longer shows the old defaults, such as 14pt and centred for a new chapter heading profile: they were not what its blocks show, and saving wrote them.
- `Test script`: `tests/e2e/profile-isolation.cdp.mjs`, rewritten by the test track to work through the Profiles dialog. Before the fix 18 of its 20 checks pass; the two that fail are the profile taking the hand-made centring and the profile's other paragraph centred with it. After the fix, all 20, three runs.

  ```bash
  npm run test:e2e:profile-isolation
  ```

### pagination-geometry Measures A Formula By Its Own Box

- `Found With perf-layout 31`: after the bottom margin is set to 6cm, the thesis's sheet 61 starts with a paragraph whose inline formula has a superscript prime. The line and the formula start half a pixel inside the column; the prime's glyph rises 2px above its own formula, as KaTeX raises a superscript and a glyph's box reaches the font's whole ascent. That is ink, and print shows it the same way. The test read the glyphs inside formulas and counted it as a line in the margin.
- `Changed`: both of the test's walks over the text - after opening, and the live one after typing, undo and the margin change - measure a formula by its own box, the part of its line it takes up, as the engine does (`collectLines`), and leave out the glyphs inside it. Every other text box is measured as before.
- `Checked`: on the thesis copy the new walk visits the same captions (1116), plain text (614) and table-cell text (1303) as the old one, and leaves out only the 1722 text pieces inside its 139 formulas (24 in cells), which it measures by their own boxes. On a copy whose spacers are 40px short it is red, 4 of 14 (296 lines in the band; among the boxes outside, 37 plain, 178 caption, 64 cell and 17 formula boxes, 8 of those in cells). 14 of 14 with perf-layout 30 and 32, and with 30 and 31, two runs each.

### The Test Plan Names The Zoom Gates

- `Recorded By The Test Track`: section 3 gains rows for `zoom-pages-like-100` and `zoom-route`. The fault `zoom-route` was made for - the pages depending on the way the zoom got there - is recorded there as fixed by perf-layout 32: a list bullet placed from lengths read at the zoom and kept after it. `tests/TEST-PLAN.md`.

### The Pages Are Tested Not To Depend On The Way The Zoom Got There

- `Found While Checking The Zoom Fixes`: a solve starts from the breaks it already has and can settle on another layout that is also consistent. On the thesis copy, 120 per cent and back to 100 left 62 breaks moved and a sheet more than a fresh 100 per cent, the layout print agrees with; Open Document... of the same document kept them; only a reload brought the first layout back. A document opened while the page was already at 110 per cent came out otherwise again.
- `Test script`: `tests/e2e/zoom-route.cdp.mjs` opens the document named by PAGINATION_DOC at 100 per cent on a reloaded page and records its breaks; zooms by the status bar's buttons to 120 and back to 100 and checks the same breaks and sheets; opens the same document again through Open Document... and checks again; opens it on a reloaded page already zoomed to 110 and checks the solve did not give up, the same breaks and sheets as the fresh 100, and no line outside its column. It records, without checking, whether the document opened at 120 pages as 120 reached from 100.

### The Pages No Longer Depend On The Zooms The Writer Passed Through

- `Found While Measuring`: a list item places its bullet or number level with its first line, from a measurement of where that line is. The measurement was taken at the page's zoom and written as if at 100 per cent, and it stayed until the list item was measured again, which a change of zoom alone does not do. So a bullet measured at 130 per cent stood 2.3 pixels lower than at 100, and still did after the zoom had gone back to 100. The layout reads the bullet as part of its line, and on a copy of the writer's thesis, back at 100 per cent after 120 and 130, 62 page breaks had moved and a page had been added - the same document, the same zoom, a different book, depending on the way the writer had come there.
- `Changed`: the bullet's place is measured out of the zoom, in the page's own lengths, and set in the browser's own unit, so it is the same at every zoom and after any. `src/extensions/list-item/node-view.vue`.
- `What The Writer Sees`: the bullets level with their lines at every zoom; the same pages however the zoom got where it is. At 100 per cent, on a freshly opened document, nothing changes.

### Every Zoom Is Tested To Page As 100 Per Cent

- `Asked For By The Coordinator`, as the gate of the zoom fixes (perf-layout 28-30): the zoom scales the canvas and nothing else, so it must not move a page break.
- `Test script`: `tests/e2e/zoom-pages-like-100.cdp.mjs` opens the document named by PAGINATION_DOC at 100 per cent and records its breaks and sheets; then, each from a reloaded page with the document opened at 100, it zooms by the status bar's buttons to 80, 90, 110, 120 and 130 per cent, and by the auto-width button in a 1600x1000 and a 1366x768 window. At each it checks the solve did not give up, the same page breaks and sheets as at 100, and no text line outside its sheet's column as drawn. Each zoom is reached from 100 on a reloaded page because the layout depends on the way there (`zoom-route`).
- `Checked`, on the thesis copy: red on 27 alone (11 fail: 35, 21, 37, 27, 33 and 34 breaks moved at 80, 90, 110, 120, 130 and auto width 84, the solve giving up at 110 with 543 lines outside), red on 27-29 at 120 and 130 only (64 and 3 moved), green with 30 and with 30 and 31 (51 of 51).

### A Line At The Foot Of A Page Fits The Same At Every Zoom

- `Found While Measuring`: the layout lets a line end up to one pixel below the foot of a page and still count as fitting, and that pixel was a pixel of the screen: at 120 per cent zoom it is less than a pixel of the page, at 80 per cent more. On a copy of the writer's thesis a list item's number that ends 0.856 of a page pixel below the foot fitted at 100 and 110 per cent and not at 120, so the whole item went to the next page there, and every page after it moved. Print, which knows no zoom, fits it.
- `Changed`: the pixel of slack is a pixel of the page, taken at the zoom, in every decision that uses it: whether a line overflows, whether a table row or a page break already starts a page, and which page a break opens. `src/extensions/pagination/index.js`.
- `What The Writer Sees`: at 100 per cent nothing changes; at other zooms a line on the edge of the foot of a page fits as it does at 100 per cent.

### Zooming In No Longer Makes Every Layout Start Over

- `Found While Measuring`: the layout predicts where everything below a page break goes, and checks the prediction against the next measurement. A break between two blocks moved everything from the top of the block after it, and a heading's first line, as the layout measures it, sits half a pixel above its block - exactly the most a prediction allows at 100 per cent zoom, and more than that at 105 per cent and above. There every heading that opens a page was left behind in the prediction, and the layout took back what it had decided and measured again: on a copy of the writer's thesis 39 measurements and 17 take-backs every layout, about 5 seconds, and at 105 and 110 per cent 62 of its 93 page breaks different from 100 per cent, a page more.
- `Changed`: a shift between two blocks starts at the block's first line when that is higher than the block, at every zoom and for every font. `src/extensions/pagination/index.js`.
- `What The Writer Sees`: at 105 and 110 per cent the same pages as at 100 per cent and as in print; at every zoom a layout of the thesis takes 4 to 9 measurements and about a second, instead of up to 41 and five; at 100 per cent nothing changes.

### Pages Break As In Print At 80 And 90 Per Cent Zoom

- `Found While Measuring`: the layout makes each line's box from the text's own box plus half the line's leading, and at any zoom but 100 per cent it took the text box at the zoom and the line height without it. At 80 per cent every line was taken to be 5.6 pixels taller than it is: on a copy of the writer's thesis 35 of its 93 page breaks came a line or two earlier than in print, and every layout measured the document 38 times instead of 4. At 110 per cent the lines came out too short, and the layout stopped at its 65th break, leaving the rest of the document running through the margins and the gaps between pages. The auto-width button's zoom is a zoom like any other.
- `Changed`: the line height is taken at the zoom, as every other length the layout measures is. `src/extensions/pagination/index.js`.
- `What The Writer Sees`: at 80 and 90 per cent the same pages as at 100 per cent and as in print, laid out in about a second instead of five; at 110 per cent and above no text in the margins any more (the breaks there still differ from 100 per cent until the next change); at 100 per cent nothing changes.

### The Layout Predicts Its Spacers Exactly

- `Measured For The Writer`: the browser lays a page out in units of 1/64 of a pixel and drops what is left over, so a spacer the layout sets to `288.401px` is drawn 288.390625px tall. A solve predicts where the lines below each break land by adding the spacer's height, and that small loss, under every break of a batch, added up: on a copy of the writer's thesis it passed the half pixel a prediction may miss by at the 57th break of a batch of 65, and every solve took that break and the eight after it back and decided them again - the same - for two of its six layouts. The same loss let each sheet's first line start a little higher above its column's top than the sheet before, by half a pixel at the end of a long batch.
- `Changed`: a break's height is the room it fills, cut down to whole layout units below the zoom, and the same number is the spacer's height and what the prediction adds. The browser now draws exactly what the layout predicted, and the first line of every sheet starts within 1/64 of a pixel of its column's top, never below it. `src/extensions/pagination/index.js`.
- `What The Writer Sees`: the same pages, the same breaks, the same saved document. On the thesis copy every layout is four measurements instead of six with one taken back: after a pause in typing it takes 1.4 s instead of 3.2 s with the CPU slowed four times, 0.51 s instead of 0.76 s as the laptop is; on opening, 2.7 s instead of 3.9 s slowed and 0.80 s instead of 1.23 s as it is.

### The Test Plan Records The Saving Gaps As Closed, And Two Known Results

- `Recorded By The Test Track`: section 3 gains rows for `local-file-open`, `classic-toolbar-save` and `close-tab-unsaved`; section 4.6 says what each closes and what stays open (saving to a file on this computer has no control in the editor; closing the whole window and the question as a window on screen are not tested headless; the autosave interval still has no control).
- `pagination-geometry`: section 4.3 records why its margin check failed on the thesis - a fixed wait, and a check that could not see an engine that never solved again - and that both are fixed.
- `A Known Engine Difference`: section 5 records `pagination-pdf-parity`'s red check on `tesis-tes` ("page 4 starts at the same line on screen and in the PDF") as the engine's, for the writer: the screen keeps a block's top margin after an unforced break, which print drops. The test is left as it is. `tests/TEST-PLAN.md`.

### pagination-geometry Waits For The Layout Instead Of A Fixed Time

- `Found By perf-layout`: "changing the bottom margin repaginates" failed on the thesis copy with 1360 lines in the band, on a page that came out right. The test changed the margin and measured 3 seconds later, but the engine waits 2 seconds before it solves and then solves again to confirm, and its last solve ended about 6.5 seconds after the change. On 6beebea the same test also failed two checks after opening (829 lines in the band, an idle page still drawing frames): its fixed 6-second wait was shorter than the opening.
- `Changed`: after opening, typing, undo and each margin change the test waits for a solve newer than the one before the change, and then until three reads a second apart find the same one; an engine that never solves again lets the wait run to its limit and the page is measured as it stands.
- `Found While Changing It`: the margin check measured lines against the sheets as drawn, and an engine that never solves again keeps drawing them with the old margin, so the check passed - 0 lines in the band - on a copy whose page watcher no longer passes margin changes to the engine (the bug the watcher's comment records). It now also asks for the new solve and for sheets drawn with the new margin; not every sheet, since a section can carry a bottom margin of its own.
- `Checked`: 14 of 14 on the thesis copy (twice), on tesis4 and on bare 6beebea, where it was red 11 of 14; red on the margin check alone on the copy with margins taken out of the page watcher (sheets still drawn with 113px, no new solve).

### Closing The Tab With Unsaved Changes Is Tested

- `Asked For In The Test Plan` (4.6): the "leave site?" question was only seen on a reload; closing the tab was not tested.
- `Test script`: `tests/e2e/close-tab-unsaved.cdp.mjs` opens tabs of its own on the editor and closes each as the browser closes one, running its `beforeunload` (CDP's `Page.close`); the question is seen as a CDP event and answered "stay" or "leave". A page with nothing typed closes at once. With a sentence typed, closing asks; "stay" keeps the tab and the sentence; once Save has written it, closing no longer asks. After a save the server refused (through a proxy of the test's own), closing still asks, and "leave" closes the tab, the server without the sentence. A save under way with nothing else unsaved asks too, and once it has ended closing no longer asks.
- `Why Tabs Of Its Own`: the harness answers every question on the tabs it opens with "leave", so the test drives its own tabs on a CDP connection of its own, by CDP's input events.
- `Not Tested`: closing the whole window, and the question as a window on screen (headless).
- `Checked`: red on copies broken on purpose: the question never armed (3 fail), not armed while a save is under way (2 fail), always armed (6 fail).

### Saving And Opening With The Classic Toolbar Are Tested

- `Asked For In The Test Plan` (4.6): every save and open test ran with the ribbon; with the classic toolbar only Open Document... was driven.
- `Test script`: `tests/e2e/classic-toolbar-save.cdp.mjs` chooses Classic from the Toolbar menu - the classic menu shown, the ribbon's tabs not, the save status button there - and then, by mouse and keyboard: Save in the popup with a File Name writes the document to the test's own server and the button says "Saved at"; a change makes it Unsaved and Ctrl+S writes it; Open Document... and New Document over unsaved changes ask first, Cancel keeping the changes and confirming replacing them; a reload of the blank page asks nothing and keeps the classic toolbar; the dialog's From Local File tab opens a file of the test's own; with the classic Insert menu shown, Save still writes the change; Professional brings the ribbon back.
- `Checked`: red on copies broken on purpose: the save status button left out with the classic toolbar (2 fail, then no popup to drive), the Open dialog left out of the classic toolbar (red at the first Open Document...).

### Opening A File From This Computer Over Unsaved Changes Is Tested

- `Asked For In The Test Plan` (4.6): no test opened a file from this computer while changes were unsaved, nor checked the question before it.
- `Test script`: `tests/e2e/local-file-open.cdp.mjs` opens a document file of its own through Open Document..., the dialog's From Local File tab and Choose Document File..., the browser's file chooser answered through CDP. Onto a page with nothing typed it asks nothing, and the status button says "Saved at" with no checksum digits; over unsaved changes it asks "Replace the current document?", Cancel keeps the changes, Unsaved, and Open Document replaces them, after which a reload asks nothing; a file that is not JSON changes nothing, the editor says so, and the changes stay guarded (a reload asks first). Save with the destination Local Storage writes the document into the browser and counts as a save.
- `Not Reachable`: the editor has no control that saves to a file on this computer ("Save to JSON" was dropped from the toolbar; `saveDocumentFile` is reachable only through the editor's API), so no test through the UI can drive it.
- `Checked`: red on copies broken on purpose: no question before opening a file over unsaved changes (4 fail), a file opened leaving the page Unsaved (2 fail), the Local Storage save reported as failed (3 fail).

### The Test Plan Names The Autosave Hook And The Gaps In Saving

- `Recorded By The Test Track`, with the unsaved-changes fix: two tests, `autosave-blank-guard` and `unsaved-changes`, shorten the five-minute autosave by writing to the editor's options in code, since no control sets the interval. The test plan now names this as an accepted exception, checked once at the real five-minute interval, and gives `unsaved-changes` its row under saving and opening.
- `Known Gaps`: a new section lists what is not driven yet: the interval itself, saving to and opening from a file on this computer with unsaved changes, the classic toolbar beyond Open Document..., and closing the tab with a real window's dialog. `tests/TEST-PLAN.md`.

### Unsaved Changes Stay Unsaved Until A Save Writes Them

- `Found While Fixing The Save Status`: autosave marked the document as saved before it saved, so that the next change could start it again. When the server refused the save, nothing was left unsaved: autosave did not try again until the writer typed something more, opening another document no longer asked first, and leaving or reloading the page no longer got the browser's question - the change was lost without a word. A save that succeeded also marked as saved what the writer typed while it was under way, which that save had not taken with it.
- `Now`: a change stays unsaved until a save that took it with it succeeds. A refused save, by autosave or by hand, is tried again by autosave on its next tick, one interval later, and never in a loop. A change made while a save is under way stays unsaved, and the next autosave writes it. While there are unsaved changes, opening another document asks first, as New Document does, and leaving or reloading the page gets the browser's own "leave site?" question; nothing appears inside the page. `src/components/index.vue`.
- `No False Alarms`: a page with nothing typed in it asked "leave site?" too: the cross references' first pass over a new editor numbers the empty paragraph, and that counted as a change. It no longer does, and a new blank document made with New Document holds nothing to lose either, so opening another one asks nothing. `src/extensions/document-references/index.js`, `src/components/toolbar/index.vue`.
- `What The Writer Sees`: after a refused save the status button keeps saying Unsaved, and the next autosave writes the change once the server takes it again. Typing during a save leaves the button at Unsaved until autosave has written it. Open Document... asks "Replace the current document?" while there are unsaved changes, and the browser asks before the page is left.
- `Test script`: `tests/e2e/unsaved-changes.cdp.mjs`, driven by the mouse and the keyboard against the test's own storage server, through a small proxy of the test's own in front of it, which answers saves with HTTP 500 while the test refuses them and can hold a save under way. Before the fix 22 of its checks pass and 8 fail, one for each of the cases above; after, all 33, three runs.

  ```bash
  npm run test:e2e:unsaved-changes
  ```

### A Save Stopped Part Way Leaves The Folder As One Whole Save

- `Found By Killing The Server`: since the previous change each file of a save is replaced whole, but one after another. A server killed between two of them - the storage server stopped, the computer switched off - left a folder holding two saves: the new `document.html` with the old `settings.json`, or a changed picture beside the old text, and a `checksums.txt` that no longer matched them. The next save then took that folder as it found it. Killed before each of the 12 calls with which a save changes the disk, 9 left such a folder.
- `Changed`: a save first writes every file it changes - the changed pictures, `document.html`, `settings.json` and `checksums.txt` - under a name of its own beside it, then a journal, `.save-journal`, listing each of those files with the name it is to take and its sha256, and the pictures nothing uses any more. All of it is flushed to the disk together. Only then are the files renamed into place and the unused pictures removed, and the journal deleted. Before any load or save of the document, and when the server starts, a journal left in the folder is finished: the renames still to do are done. A journal cut short, or whose files are not on the disk as it gives them, is discarded, and the folder stays the save before. When it starts, the server also removes the files of a save stopped before its journal was whole; a save that fails before then - a full disk - removes them itself. The folder keeps the plain files of adr/0005, under their own names. `storage-server/documents.js`, `storage-server/server.js`.
- `What The Writer Sees`: nothing, except that a document opened after the server was stopped in the middle of a save is one whole save. A save now waits for its files to reach the disk: on this computer, while other programs wrote heavily, a save of a copy of the thesis took about 340 ms longer (median of 12: 824 ms against 483). Without that wait it costs what it did (491 ms against 519).
- `For A Person Editing The Folder By Hand`: during a save, `.save-journal` exists beside the files for as long as it takes to rename them. If the server is stopped in that moment, the journal stays, and the files beside it may be of two saves, until the server starts again or the document is next opened or saved.
- `Test script`: `tests/unit/storage-documents.test.mjs` adds five tests. A save runs in a process of its own that kills itself, as `kill -9` would, before the chosen call that changes the disk, or half way through a file it writes; this is done at every such call, 26 kills of a save that changes a picture, adds one and drops one. What each kill leaves is opened the three ways the server opens a folder - a load, the next save, the server starting - and must be one whole save: the one before while the journal was not whole, the one killed after; with `checksums.txt` matching it and no file of the save left over. The server is also killed while it finishes a save, at every call of that; a journal whose files a loss of power did not let reach the disk is made by hand and must be discarded; a save made to fail at every call, as on a full disk, must leave the folder as it was, or finished; and a copy of `server.js` started on a folder killed between `document.html` and `settings.json` must finish it before it answers.

  ```bash
  node --test tests/unit/storage-documents.test.mjs
  ```

### A Toolbar Question No Longer Builds Every Command

- `Measured For The Writer`: Tiptap answers a `can()` question by building an object holding a function for every command of every extension - its `can()` one, its `chain()` another, and every command run inside it a third, when it spreads its props and so reads their `commands` getter. The toolbar asks about forty such questions after a typed character, each about one or two commands. On a copy of the writer's thesis that was 45 ms of every character typed with the CPU slowed four times.
- `Changed`: the toolbar's answers go through a command manager that makes the same functions, by the same code as Tiptap's, when they are first asked for: `can()`, `chain()` and the props' `commands` give objects whose commands are made on first use, and which answer their keys, `in` and a spread as Tiptap's would. Only the toolbar's answers use it; the editor's own commands are Tiptap's. `src/utils/settled-editor-reads.js`.
- `What The Writer Sees`: the same toolbar; a character typed costs about 30 ms less with the CPU slowed four times.

### The Numbering Sync Sets Attributes, Not Whole Nodes

- `Measured For The Writer`: the numbers and labels of headings, captions and numbered paragraphs are not stored in the file, so opening a document sets them all, and the sync wrote each block with `setNodeMarkup`. That replaces the block's opening and closing tokens, a change of range, and the plugins that follow every step's ranges through all the steps after it did that for each block against each other block. Opening a copy of the writer's thesis set 1759 blocks; Tiptap's UniqueID alone spent 2.3 s of the opening on them with the CPU slowed four times, and found nothing to do.
- `Changed`: the sync sets each attribute whose value changes with an attribute step, which changes no range; the node comes out the same - its attributes worked out by its type from the same values, its content and marks untouched. The one exception is the node a selection is on - a cross-reference clicked, which selects it - which is written with `setNodeMarkup` as before, so the selection and undo behave exactly as they did. `src/extensions/document-references/index.js`.
- `Changed With It`: whether a transaction touched a heading (`transactionTouches`, which decides when the contents is rebuilt) reads an attribute step over the whole node it was set on, as it read a step that rewrote the node: a heading right next to a block the sync sets, or inside a table it sets, counts as touched as before, so the contents is rebuilt at the same moments. The footnotes' attribute steps, the only others in the editor, are set on references inside a line, which cannot reach the next block, so nothing changes for them. `src/extensions/table-of-contents.js`.
- `What The Writer Sees`: the same numbers and labels, the same undo and redo; opening the thesis costs UniqueID 4 ms instead of 2.3 s with the CPU slowed four times.

### The Toolbar Works Its Answers Out Again Only When They Can Change

- `Measured For The Writer`: since 04 and 08 every toolbar question - is the caret in bold, can a list be made here, what alignment is set - is a computed answer, worked out again after every transaction. Most transactions change nothing an answer depends on: opening a copy of the writer's thesis makes 101, and 94 of them only draw the pages' breaks, ask for a refresh, or carry nothing at all. Each made every question be asked again: 1.4 s of the opening with the CPU slowed four times, and 145 ms more with every layout after a pause in typing.
- `Changed`: the answers are worked out again only after a transaction that replaced the document, the selection, the stored marks, or the state of a plugin other than the pagination's own - the breaks, which no answer reads. A plugin's state counts as kept when it is the same object, or plain data holding the same values: the mention suggestions build theirs afresh for every transaction, down to a new `{ from: 0, to: 0 }`. An answer is worked out from nothing else, so the answers stay what they would have been. `src/utils/settled-editor-reads.js`.
- `What The Writer Sees`: the same toolbar, at the same moments; opening the thesis costs 146 ms of toolbar answers instead of 1.4 s with the CPU slowed four times, and a layout after a pause none instead of 145 ms.

### The Save Status Says Unsaved Until The Next Save

- `Found By perf-layout`: the save status button shows "Saved at ..." or "Unsaved", and then the front of the checksum of `document.html`. It said "Unsaved" only before the first save: its words followed the time of the last save, and nothing took that away when the document changed. So after one save it went on saying "Saved at ..." through every change, and a writer had no hint that their work was not written, for the five minutes until autosave wrote it. It now says "Unsaved" from the first change after a save or an open - typing, or a page setting such as Orientation - until a save succeeds or a document is opened. A save that fails leaves it at "Unsaved". `src/components/index.vue`, `src/components/toolbar/index.vue`.
- `What The Writer Sees`: "Saved at 12 seconds ago" right after a save; "Unsaved" from the first key pressed after it; "Saved at ..." again after Ctrl+S, Save or autosave. The checksum digits are as before: after a change they still show the file on disk, and the next save shows the new file's. The popup's "Saved at:" row still gives the time of the last save.
- `Test script`: `tests/e2e/save-status-unsaved.cdp.mjs`, driven by the mouse and the keyboard against the test's own storage server: a new document, a first save with File Name and Save, a sentence typed, Ctrl+S, Page > Orientation > Landscape and Save, a sentence typed and the document opened again with Open Document.... Before the fix 22 of its 26 checks pass, the four failing where the button still says "Saved at" after a change; after, all 26, three runs. `second-server-save` read the time of the last save from the button after a change, and now reads it from the popup's row; it also checks that a save the second server fails leaves the button at "Unsaved", 25 of 25, three runs.

  ```bash
  npm run test:e2e:save-status-unsaved
  ```

### Every Word The Code Asks For Has An English Word

- `Found By The Test Track`, checking capitalize-4: three fixes in a day were the same fault, a word asked for by a name the English file does not have, so the page showed the name ("base.cancel", "file.limitSize", "file.preview"). Each was found by chance.
- `Test script`: `tests/unit/locale-keys.test.mjs` reads every literal name given to `t()` in `src/` (790) and looks each up in `src/locales/en-US.json`; it fails naming each missing one and the files that ask for it. Names built at run time are not checked; the other locales are not held to it.
- `Checked`: on HEAD red, 10 names: base.cancel, base.confirm, file.limitSize, file.preview, file.unknownName, file.unknownSize, page.footer.hide/show, page.header.hide/show. With capitalize-4 01 and 02, red on the last four only. With those four added as well (a scratch copy), green.

### The Header And Footer Buttons Have English Words

- `Found By The Test Track`: its new unit test, that every word the code asks for by name has an English word, found four more with none: the header and footer buttons ask for `page.header.show`, `page.header.hide`, `page.footer.show` and `page.footer.hide`, and no locale file has a `page.header` or `page.footer` group. No toolbar shows those two buttons today, so the writer never saw it; placed anywhere, they would have shown the names. English now has them, in the file's Title Case: "Show Header", "Hide Header", "Show Footer", "Hide Footer", beside Page Numbers in the `page` group. `src/locales/en-US.json`.
- `What The Writer Sees`: nothing yet; the buttons are not on any toolbar.
- `Test script`: `tests/unit/locale-keys.test.mjs` (test-track's). With capitalize-4 01 and 02 it fails on these four names only; with this patch it passes, and the unit tests pass, 306 of 306.

  ```bash
  node --test tests/unit/
  ```

### A File Block Reads In English

- `Found By A Sweep Of The Translations`: three words of the file block had a Chinese and a Russian translation but no English one, so the English editor showed their names: the preview button's tooltip read "file.preview", and a file block without a name or a size (as one in an older document can be) read "file.unknownName" and "file.unknownSize". English now has them, in the style of the file group's other entries: "Preview File", beside "Download File", and "Unknown Name" and "Unknown Size". `src/locales/en-US.json`.
- `What The Writer Sees`: a PDF's file block offers Preview File on its eye button; a file block that knows neither its name nor its size says so in words. The Stamp and Signature dialogs say Unknown Size for an existing picture they cannot size.
- `Test script`: none committed. Shown by mouse in the real UI before and after: the preview button's tooltip on a PDF put in with Insert > File, and the name, size and name tooltip of a nameless, sizeless file block in a document opened with the Open dialog.

### Page Settings Buttons Read Cancel And Confirm

- `Found By The Test Track`: the Page Settings dialog (the Margins button, and Custom Size in the Size list) showed its two buttons as "base.cancel" and "base.confirm": they asked for translations no locale has, since `6af18f2`. They now use the dialog-wide words: `dialog.cancel`, which every locale has and which the app's confirm dialogs already use, and `dialog.confirm`, added beside it in English, Chinese, Italian and Russian with each file's own word for Confirm (the Tibetan file already had it). `src/components/page-options.vue`, `src/locales/*.json`.
- `Found Next To It`: the message for a file over the size limit asked for `file.limitSize`, a translation no locale has, so it showed that name instead of a sentence; every locale has the same sentence, with the same file name and size, as `file.limit`, which nothing used. It now asks for `file.limit`: "File "x" exceeds the limit of 100MB". The same message in the Signature and Stamp dialogs. `src/extensions/file/index.js`, `src/components/dialog/signature.vue`, `src/components/dialog/stamp.vue`.
- `What The Writer Sees`: Page Settings ends with Cancel and Confirm. A file too large for Insert > File is refused with a sentence that names it and the limit.
- `Test script`: `tests/e2e/page-setup.cdp.mjs`, test-track's, committed with this fix. Before the fix 45 of its 46 checks pass, the one failing on the buttons' text; after, all 46, three runs of three. Run with it, still green: `sections-same-paper-export` (11) and the unit tests (304).

  ```bash
  npm run test:e2e:page-setup
  ```

### A Document Loaded While It Is Being Saved Comes Back Whole

- `Found While Measuring`: the storage server wrote each file of a save in place. `fs.writeFile` empties a file and then writes it 512 KiB at a time, and nothing made a load of the same document wait for a save. On a copy of the writer's thesis, of 128 loads made while it was being saved, 24 came back empty and 2 cut off after the first 512 KiB. The editor refuses an empty document, but it opens a cut one as if it were whole - and after one edit, autosave wrote the cut document over the whole one on the server five minutes later. Opening a document in a second tab, on a second computer or after a reload, at the moment of a save, was enough.
- `Changed`: every file of a save - `document.html`, `settings.json`, `checksums.txt`, a changed picture - is written to a name of its own in the same folder (`.document.html.writing-<id>`) and then renamed over the old one, so anything that opens it finds the old file or the new one, never one half written, and a server stopped part way through leaves the old file instead of a cut one. A save, a load and a removal of one document now wait for one another, so a load reads every file from the same save, and two saves of one document - two tabs, each autosaving - no longer write over each other file by file. The files are written in an order that leaves the folder usable wherever a save stops: the pictures first, then `document.html` and `settings.json`, then the pictures nothing uses any more are removed, then `checksums.txt`. A leftover from a stopped save is removed by the next save and never counted in the checksums. `storage-server/documents.js`.
- `What The Writer Sees`: nothing, except that a document opened during a save is the whole document.
- `For A Person Editing The Folder By Hand`: during a save, a file named `.<file>.writing-<id>` exists beside the file it is about to replace, for as long as it takes to write it.
- `Test script`: `tests/e2e/load-during-save.cdp.mjs` builds a document of its own, more than twice 512 KiB, on the private stack's storage server; saves it back to back in two versions while loading it by requests, and checks that every load is one version or the other, whole; then opens it five times by the Open dialog, by mouse, while the saves go on, and checks that the editor holds the whole document every time, with no error reported by the page; and removes it. Before the fix 4 of its 7 checks fail - of 449 loads made during saves, 128 came back empty and 30 cut; of the five opens, two were refused and three opened a cut document as if it were whole, 494990 of 1286890 characters - and after, all pass, three runs of three, about 260 loads each with none empty or cut. `tests/unit/storage-documents.test.mjs` adds four tests of the write: a load during a save, `document.html` read straight from the folder during a save, two saves of one document at once, and a leftover from a stopped save. Before the fix all four fail (26 of 37 loads and 55 of 66 reads were neither the old document nor the new one); after, 16 of 16, three runs of three.

  ```bash
  npm run test:e2e:load-during-save
  node --test tests/unit/storage-documents.test.mjs
  ```

### A List Item's Dialogs Are Made When They Are First Opened

- `Measured For The Writer`: every numbered list item carried its two dialogs - Set Numbering Value and Numbering Template - from the moment it was drawn. Each is a dialog with its inputs and its translated words, which the dialog component draws hidden once as it is made and then throws away again. On a copy of the writer's thesis, 95 list items, that was 190 dialogs nobody had opened; making them was 3970 ms of opening it with the CPU slowed four times, and 3.4 of the 4.4 s that drawing the list items, pictures and other blocks with a view of their own cost.
- `Changed`: each dialog is made the first time its menu item is chosen. It is made closed and opened a tick later, so that it opens with the zoom it always had - the dialog puts its content in visible, inside its transition, which is what plays the zoom - and it is kept from then on. Not one dialog shared by the whole editor: each item keeps its own, as before. `src/extensions/list-item/node-view.vue`.
- `What The Writer Sees`: the same menu, the same dialogs with the same zoom, the same numbering; the thesis opens without making 190 dialogs.
- `Test script`: `tests/e2e/list-item-dialogs.cdp.mjs` types a numbered list and, from the second item's marker menu, opens Set Numbering Value - it opens with its zoom (the transition's `enter` classes are seen on it) - sets 5 and applies it (a list starting at 5 from there); opens Numbering Template the same way and applies `({number})` to that list; then opens Set Numbering Value a second time, which zooms again, and closes it with Cancel, changing nothing. Nothing visible changes, so it passes before the change as after: 13 of 13, and three runs of three after.

  ```bash
  npm run test:e2e:list-item-dialogs
  ```

### The Break Marks Cost Nothing While They Are Hidden

- `Measured For The Writer`: the invisible-characters plugin behind the Page tab's Line Breaks button kept a mark for the end of every paragraph and heading and for every line break, and brought them up to date after every transaction, whether the marks were shown or not - and they are hidden unless the writer turns them on. On opening a copy of the writer's thesis that was 3580 marks built one at a time and carried through every step the numbering appends: 971 ms with the CPU slowed four times.
- `Changed`: the plugin's state holds no marks while they are hidden, and builds them for the whole document, with the same builders and in the same way as upstream's own first build, at the moment they are turned on. While they are shown it is upstream's, unchanged. The plugin keeps upstream's key and decorations, so its commands and `storage.visibility` read it as before. `src/extensions/break-marks.js`.
- `What The Writer Sees`: the same marks when shown; opening the thesis costs 2 ms for them instead of 971 with the CPU slowed four times.
- `Test script`: `tests/e2e/break-marks.cdp.mjs` types paragraphs, a heading and a line break, and checks that hidden there are no marks; turned on, every paragraph and heading ends in a mark and every line break is marked; typed into while on, the new ones are marked; turned off, none; typed into while off and turned on again, all of them, the new ones included. Nothing visible changes, so it passes before the change as after: 11 of 11, and three runs of three after.

  ```bash
  npm run test:e2e:break-marks
  ```

### The List Markers Are Measured Together

- `Measured For The Writer`: each list item measures the first line of its text - its font, size and height - to set its number or bullet in the same face and at the same height, and each did it in a frame callback of its own: read, then write four custom properties. Every read after the item before had written made the browser work out the styles and layout of the whole document again. On opening a copy of the writer's thesis, 95 items, that was 823 ms with the CPU slowed four times.
- `Changed`: the items due to be measured in a frame are measured by one frame callback, in waves: every item no other waiting item contains, all read and then all written; then the items inside those; and so on. A marker sits in the line beside its text, so its size can change how wide a list nested in its item is, and a nested item is still measured after the item around it has written its marker, as it always was. Items side by side cannot change each other's first line, so they no longer wait for each other. The measuring itself is the same code, its reads and its writes taken apart; one item's error is reported without stopping the others. `src/extensions/list-item/node-view.vue`, `src/extensions/list-item/utils.js`.
- `What The Writer Sees`: the same numbers and bullets, in the same face, size and place; opening the thesis costs 190 ms for them instead of 823 with the CPU slowed four times.

### A Pagination Refresh No Longer Rebuilds The Section Insets

- `Measured For The Writer`: every request to refresh the pagination - a picture arriving, the contents block growing, the page settings - rebuilt the decoration that gives each block at the top of the document its section and inset. Opening a copy of the writer's thesis asks for 41 refreshes, and with its 553 blocks and sixteen sections that was 733 ms of the opening with the CPU slowed four times.
- `Changed`: a refresh keeps the decorations when the page settings are the ones they were built for. They are worked out from the document and the page settings and nothing else, the page settings are replaced, never changed in place, when they change, and a change of the page settings still rebuilds them, with or without a refresh. A transaction that also changes the document is moved or rebuilt as 13 decides. `src/extensions/pagination/index.js`.
- `What The Writer Sees`: the same insets on the same blocks; on opening the thesis, the section insets cost 56 ms instead of 733 with the CPU slowed four times.

### The Heading Store Is Rebuilt In One Pass

- `Measured For The Writer`: when the heading store is rebuilt - on opening a document, and after any change to the structure of the headings, such as Enter in a heading - the TableOfContents extension worked out each heading's level and number by copying the list built so far and searching it backwards, twice, and asked the view for each heading's DOM node twice. On a copy of the writer's thesis, 1296 headings, with the CPU slowed four times: 459 ms of each rebuild, besides the layout it forces.
- `Changed`: the store is built as the upstream code builds it - the same entries in the same order, the same DOM nodes, the same `isActive` and `isScrolledOver`, `onUpdate` called as upstream calls it, and the same empty transaction at the end - but each heading's level and number are worked out from the latest entry at each level, and its DOM node is asked for once. A host that gives its own `getLevel` or `getIndex` gets the upstream rebuild, unchanged. `src/extensions/table-of-contents.js`.
- `What The Writer Sees`: the same contents and floating contents; opening the thesis, and each Enter in one of its headings, costs about 280 ms less with the CPU slowed four times.
- `Not Changed`: the rest of a rebuild's time on opening, 1.2 to 1.5 s at 4x, is the first layout of the new document, which reading each heading's `offsetTop` forces. The page needs that layout anyway, and the two flags that read it are part of what `getTableOfContents()` hands a host, so it stays.
- `Test script`: `tests/unit/table-of-contents-numbering.test.mjs` numbers outlines a writer makes, odd ones (a chapter starting at level 3, levels skipped), and 3000 random ones with odd level values, both with upstream's own `getHeadlineLevel` and `getHierarchicalIndexes` (and `getLinearIndexes`) and with the new numbering, and checks that they agree entry by entry; and that other rules are left to upstream.

  ```bash
  node --test tests/unit/table-of-contents-numbering.test.mjs
  ```

### Cropping A Picture Is Tested By Mouse

- `Test script`: `tests/e2e/image-crop.cdp.mjs` makes and inserts a picture of its own, then crops it by mouse: Crop Image, Apply Crop with the box untouched and after a drag, Escape, Ctrl+Z, a click outside, a double-click on the box, and a 1600x1000 picture drawn smaller. It checks that Apply Crop applies, that Escape leaves the picture as it was, that one click after Ctrl+Z brings the bubble, and that every crop matches the box on the page to half a pixel while keeping the source's pixels. Before the image fixes above 31 of its 36 checks failed; with them all 36 pass. It saves nothing.

  ```bash
  npm run test:e2e:image-crop
  ```

### A Cropped Picture Is The Size Of Its Box

- `Found By The Test Track`: a cropped picture came out up to two pixels shorter than the box drawn on it: 473x295 drawn, 473x293 applied. The crop was saved at the picture's own resolution, and the cropper cut the height it worked out to whole pixels (170.88 to 170). The picture is drawn with the proportions of its pixels, so the lost fraction showed as two pixels on screen. `src/utils/image-cropper.js`.
- `What The Writer Sees`: the cropped picture is the box, to the pixel.
- `Changed`: a picture shown larger than its own pixels is cropped at the size it is shown at, so its file is larger than before. A picture with more pixels than it is shown at keeps its resolution.
- `Checked`: by mouse, with the box's corner dragged in by 80x50. A 320x200 picture shown at 553x345: 473x293 before the fix, 473x295 after (473x295 pixels). A 1600x1000 picture shown at 553x345: 473x295 after, at 1369x854 pixels. The test track's `image-crop` gives exact sizes on the fix, where it allowed 3 px.

### One Click Selects A Picture That Ctrl+Z Brought Back

- `Found By The Test Track`: after Ctrl+Z brought back a cropped picture, the first click on it showed no bubble and left a caret beside it; a second click selected it. Ctrl+Z leaves the picture it restores already selected. A click selecting it again then changed nothing, so the editor did not set the page's selection again, and the caret the browser had put down for the click was read back as the selection. The press on a picture no longer lets the browser place that caret. `src/extensions/image/node-view.vue`.
- `What The Writer Sees`: one click on a picture selects it and shows its bubble, also right after Ctrl+Z.
- `Not Changed`: the crop box. A press on it during a crop is the box's, as before.
- `Checked`: by mouse. Before the fix, after Ctrl+Z the first click on the picture left a text selection beside it and no bubble; the second click selected it. After it, the first click selects it and shows the bubble. Every transaction of that first click was logged before the fix: the picture's own selections changed nothing, and the next one came from ProseMirror reading the page's selection. Preventing the mousedown's default, tried first from the probe alone, gave the bubble on the first click.

### Escape Leaves A Crop

- `Found By The Test Track`: during a crop, Escape did nothing. Only Apply Crop, a double-click on the box or a click outside the picture ended it.
- `What The Writer Sees`: Escape ends the crop and drops the box, so the picture stays as it was before Crop Image, as Escape leaves things everywhere else. The key is heard wherever the last click left the keyboard, on the bubble's button or in the page. `src/extensions/image/node-view.vue`.
- `Checked`: by mouse, on a 320x200 picture shown at 553x345, with the box's corner dragged in by 80x50. Before the fix, after Escape the crop was still running and the button still read Apply Crop. After it, the crop ends, the button reads Crop Image, and the picture keeps its id, source and size. The test track is adding the case to `image-crop`.

### Apply Crop Applies The Crop

- `Found By The Test Track`: while a crop was running, the picture's bubble offered Apply Crop, but the button sent the same toggle as Crop Image, and the picture's view answered a toggle during a crop by leaving it. The box the writer had drawn was dropped and the picture stayed as it was. Only a double-click on the box applied it. `src/extensions/image/node-view.vue`.
- `What The Writer Sees`: Apply Crop crops the picture to the box, as a double-click on the box does. With the box left as it was, Apply Crop just closes the crop. A click outside the picture still leaves the crop without changing anything.
- `Checked`: by mouse, on a copy of the thesis, the box's corner dragged in by 80x50 px (495x253 to 415x203). Before the fix, Apply Crop left the picture unchanged in 2 of 2 runs, and a double-click applied it in 2 of 2. After it, Apply Crop gave a 415x203 picture with a new source in 2 of 2, as did a double-click. Apply Crop on an untouched box left the picture unchanged, and so did a click on a paragraph during a crop. No errors.

### An Edit In Front Of Figures No Longer Takes The Editor Down

- `Found By The Test Track`: in the thesis, two page-break edits in a row - a break added with the Page tab's Page Break button and then deleted, or one cut with Ctrl+X and pasted with Ctrl+V - took the editor down with `TypeError: Cannot read properties of undefined (reading 'destroy')`. The page went empty: no text, no heading numbers, nothing to type into until it was reloaded. A break deleted with the Delete key also lost the next character: the key went on to the browser's own Delete when the update threw, and "DAFTAR ISI" was left as "AFTAR ISI", which autosave then saved. The performance work found the same error after `#` and a space typed under a chapter's title. A new document never showed it.
- `Why`: a picture's view, when it went away, told the crop bubble that no crop was running by dispatching a transaction, on every unmount, cropping or not. ProseMirror takes views away in the middle of its own update of the page, and that transaction started a second update inside the first, which rebuilt the list of views the first was still walking; the first then read past its end. It took an edit that has ProseMirror rebuild the figures after it: a chapter added before them renumbers every one, and in a document with landscape pages every block carries the number of its section, which a page break added or cut changes for every block after it. Now nothing is dispatched there: a crop that was running is taken down and its record cleared. `src/extensions/image/node-view.vue`.
- `What The Writer Sees`: those edits work. A chapter typed with `#` is numbered and the figures after it are renumbered, a page break moves or goes away and the words next to it stay whole, and the pictures stay drawn.
- `Not Changed`: cropping. Crop Image and Apply Crop work as before, and a crop is still ended the same way everywhere else.
- `Measured For The Writer`: after either crash, on a copy of the thesis, autosave and Save still wrote the whole document as edited. The heading label rules were unchanged and nothing was empty, so the blank guard (adr/0003) never came into play. The one loss was the character the Delete key took with the break, which the saves kept.
- `Test script`: `tests/e2e/edit-before-figures.cdp.mjs` opens a document of its own from a file through the Open dialog: four chapters with two figures each in table cells, the third chapter on landscape paper. With the mouse and the keyboard it types a chapter heading after the second chapter's title, cuts a page break and pastes it into the first chapter, adds a page break with the Page tab and deletes it, and deletes the break before the second chapter with Delete. Before the fix 13 of its 30 checks failed: the heading case reported the error, in two break cases the editor was gone after the second edit, and the Delete left the next chapter titled "injauan Pustaka". After the fix, all 30 pass. Cutting replaces the clipboard and the test does not put it back, as with `code-block-language`; whether to keep that is the writer's decision.

  ```bash
  npm run test:e2e:edit-before-figures
  ```

### The Test Plan Records How The Performance Work Was Checked

- `Updated`: `tests/TEST-PLAN.md`. Section 2g, new, says how the sixteen performance patches were checked and which tests changed with them. Section 3 marks the nine tests that now drive the real controls and lists the tests added since. Section 5 records the page-break crash found while checking and withdraws the report about five popups. Sections 4.2 and 7 say what is left.

### profiles-dialog Is Driven By Hand, And Follows The Switch To The Page

- `Found By The Test Plan` (4.2): the test said it was driven through real clicks, but every click was `element.click()`, its document was put in with `setContent`, and the numbering it read was turned off with `updateNumberingProfile`, so the edit dialog's own Save never ran. With Save Profile changed to drop the numbering state, it stayed green, 7 of 7.
- `Changed`: on the shared harness, with the editor's built-in profiles, by mouse and keyboard only. A chapter and a section are typed and made headings with the Home tab's heading cards; the Profiles dialog is opened from the cards' arrow; Title 2's edit button opens its dialog, whose one switch shows numbering on, is clicked off and saved with Save Profile. Then the list says "numbering off" for Title 2 and not for Title 1, the edit dialog opened again shows the switch off, and in the page the section has lost its number while the chapter keeps "BAB I". What it held before - no switch on any row of the list, every row with its actions, exactly one switch in the edit dialog, showing the state the profile has - it still holds.
- `Checked`: 18 of 18 on HEAD, three runs. Red on copies broken on purpose: a switch put back on every row of the list (2 fail); the edit dialog's switch bound to nothing of the profile's (3 fail); Save Profile dropping the numbering state (3 fail, where the old test was green).

### Five Toolbar Popups Close On A Click In The Page

- `Found By The Test Track`: Symbol, Chinese Date, Page Numbers, Watermark and Zoom were seen to stay open when the page was clicked, on the old code and the new alike, while the other 36 popups closed.
- `Why`: they hang down over the top of the page, and the spot clicked as "the page", the start of the first paragraph, lay under all five. A click there is a click inside the popup, which keeps it open as it keeps every popup open (on the Chinese Date list it picks a date). A click on the page beside them, below them, or on the grey on either side of the page closes all five. No app code is changed.
- `What The Writer Sees`: nothing new. These popups close on a click anywhere outside them; a click on them keeps them open.
- `Test script`: `tests/e2e/toolbar-popups-close.cdp.mjs` opens each of the five from its ribbon tab by mouse and clicks a spot inside it that does nothing: it must stay open and the document stay as it was. Then the page is clicked at two spots taken from the popup's own box, 30 px to its right on the line it covers and 30 px below it, each checked to be the page before the click, the popup opened again in between: each click must close it. 45 checks, green three runs of three, and green on HEAD without the perf patches. Shown able to fail on copies of the code broken on purpose: with the toolbar's click-outside listener closing nothing, red on both page clicks for Symbol, Page Numbers and Watermark (6); with a click inside counted as outside, red on "stays open" for the same three (3); with the dropdown lists held visible, red on both page clicks for Chinese Date and Zoom (4).

  ```bash
  npm run test:e2e:toolbar-popups-close
  ```

### The Undo And Redo Buttons, Driven By Hand

- `Asked For By The Writer`, as P2 of `tests/TEST-PLAN.md`: no test had pressed Undo or Redo.
- `Test script`: `tests/e2e/undo-redo.cdp.mjs`, on the shared harness, by mouse and keyboard only, the buttons found by their icons: on an empty document both are refused; a sentence typed, Undo takes it back, Redo puts it back; a word made bold with the Bold button, the bold taken off and put back; the sentence given Title 1 with its profile card, made a sentence again and a chapter again; a table chosen on the Insert Table grid, removed by Undo and brought back by Redo; after an Undo, new typing leaves Redo refused. It saves nothing.
- `Checked`: 18 of 18 on HEAD, twice. Two breaks made on purpose in a copy of HEAD were each caught: the Undo button not calling the editor's undo, and the Redo button not calling its redo.

  ```bash
  npm run test:stack -- run undo-redo
  ```

### Search And Replace, Driven By Hand

- `Asked For By The Writer`, as P2 of `tests/TEST-PLAN.md`: no test had opened the Search and Replace dialog.
- `Test script`: `tests/e2e/search-replace.cdp.mjs`, on the shared harness, by mouse and keyboard only: three sentences typed holding "Data" once and "data" three times; the Search button of the Home tab; "data" typed: four results, counted "1 / 4" in the field and marked on the page, the current one marked as such; the arrows step to the next and previous result and go round at both ends; Case Sensitive ticked: three results; "informasi" typed into the replace field; Replace replaces the current result only, Replace All the two left; the capitalised "Data" is left as it was and nothing is found any more. It saves nothing.
- `Checked`: 13 of 13 on HEAD, twice. Three breaks made on purpose in a copy of HEAD were each caught: Case Sensitive never passed on (3 fail), "next" not going round at the end (2 fail), Replace All replacing only one (2 fail). That last break broke nothing while only one match was left for Replace All; a third lower-case "data" in the text gives it two.

  ```bash
  npm run test:stack -- run search-replace
  ```

### autosave-blank-guard Looks For The Damage On The Server, By Hand

- `Asked For By The Writer`, as P2 of `tests/TEST-PLAN.md` (debt 4.2): the test opened hand-built snapshots with `openDocumentFile`, changed a margin by writing into the page object, and caught every save request before it left, so it never saw a stored document survive or be erased.
- `Test script`: rewritten on the shared harness. One value is set in code, because no control sets it: the autosave interval, five minutes, is shortened to three seconds for the run. The rest by mouse and keyboard: a sentence typed and saved with the save popup's Save to the test's own storage server; New Document; the saved document opened through the Open dialog, which loads its title; everything selected and deleted, and after the interval the stored document still holds its sentence and its save time; the page turned to landscape with Page > Orientation on the blank page, still untouched; a sentence typed, which autosave writes; everything deleted again and a divider inserted from the Insert tab, which autosave writes too, a divider being content.
- `Checked`: 14 of 14 on HEAD, twice. Three breaks made on purpose in a copy of HEAD were each caught: no document counted as blank, so the blank page is autosaved over the stored one (2 fail), a divider counted as blank (1 fail), and the flag not reset after a skipped blank autosave, so later typing is never autosaved (3 fail).

  ```bash
  npm run test:stack -- run autosave-blank-guard
  ```

### document-stylesheet Saves And Opens Through The Real Controls

- `Asked For By The Writer`, as P2 of `tests/TEST-PLAN.md` (debt 4.2): the test's claim is that opening a stored document does not import its stylesheet as document text, and for "loading it back" it stripped the stylesheet itself and fed the rest to `setContent`, so the Open path never ran. Its document came from `setContent`, its save request was caught on the way out, and its old-format and own-profile documents were fed straight to the editor.
- `Test script`: rewritten on the shared harness, by mouse and keyboard only: a chapter, a section, a sentence and a figure caption typed and given Title 1, Title 2, Normal (Text) and Figure with the profile cards; saved with the save popup's Save to the test's own storage server, and the stored file read back (stylesheet first, blocks wrapped and carrying classes, no inline profile style, no derived numbering attribute, reference ids kept); New Document, and the document opened through the Open dialog (the text back, no CSS in it, every profile back from its class, the caption's Figure among them, the numbers recomputed); a document in the old format and one bringing a profile of its own, both the test's fixtures on its own server, each opened through the Open dialog (the old one renders with its profile's font and indent and is stored migrated when saved again; the new profile gets its rule, its 14pt and its card in the profile strip).
- `Checked`: 33 of 33 on HEAD, twice. Two breaks made on purpose in a copy of HEAD were each caught: the save not composing the stylesheet (3 fail), and a block's profile not read back from its class (2 fail: the caption comes back without Figure and loses "Figure 1.1"). That second break broke nothing until the caption was added, rightly: the editor gives a heading or a paragraph without a class the first profile of its kind, so only a caption depends on the class. One break still breaks nothing, rightly: opening a stored document without stripping its stylesheet, because ProseMirror's parser ignores `<style>` elements on its own; the strip in `open-json.vue` is a second guard today, and the check keeps the outcome either way.

  ```bash
  npm run test:stack -- run document-stylesheet
  ```

### profile-save Edits, Saves And Opens Through The Real Controls

- `Asked For By The Writer`, as P2 of `tests/TEST-PLAN.md` (debt 4.2): the test caught the save request on its way out, wrote an edited value straight into the live profile object, and never opened what it saved. Its sibling `test-clean-state-load` claimed that a document opened in a browser holding other profiles is numbered with its own, and checked it in Node without ever opening the document in an editor.
- `Test script`: rewritten on the shared harness, by mouse and keyboard only: two chapter headings typed and given Title 1 ("BAB I", "BAB II", each number on a line of its own); in the Profiles dialog, Title 1's Placement Template changed to "BAGIAN {number}" with its line break and saved; the document saved with the save popup's Save to the test's own storage server, and the stored profiles read back (every profile the editor has, Title 1's template as edited, line break kept); Title 1 changed again to "Chapter {number}" with no break, so the browser holds other profiles than the saved document; New Document; and the saved document opened through the Open dialog: the chapters are "BAGIAN I" and "BAGIAN II" again, each number on its own line, and the Profiles dialog shows the document's template. This carries `test-clean-state-load`'s intent through the real editor.
- `Checked`: 14 of 14 on HEAD, twice. Three breaks made on purpose in a copy of HEAD were each caught: the save sending no profiles (4 fail), opening a stored document ignoring its profiles (2 fail), and Save Profile dropping the edited template (5 fail).

  ```bash
  npm run test:stack -- run profile-save
  ```

### The Harness Pins Spell Check On

- `Found By The Test Track`, checking perf-layout 16: the spell check switch is now kept in the browser, so in a browser where the writer has turned it off, spellcheck-toggle went red 1 of 11 although nothing was wrong - it starts expecting spell check on.
- `Changed`: the harness pins the switch on for the run, before the editor loads, beside Markdown mode, the Server API URLs, the toolbar mode, the locale and the layout, and puts it back with the rest of localStorage. A test that wants it off passes `spellcheck: false`. `tests/e2e/lib/harness.mjs`.
- `Checked`, on HEAD with perf-layout 05-16, in one private browser after a step that stores spell check off: spellcheck-toggle 1 of 11 before, 11 of 11 after, and the stored "off" there again afterwards (the stack found no change to localStorage across the test). A throwaway harness test with `spellcheck: false` sees the button off and the page not spell checked.

### Tests That Type Markdown Shorthand Pin Markdown Mode On

- `Found By The Test Track`, checking perf-layout 09: the Markdown switch is now kept in the browser, so in a browser where the writer has turned Markdown off, two tests that type shorthand went red although nothing was wrong - markdown-shortcut-enter 7 of 17 and empty-heading-typing 5 of 9, every failure a shorthand typed and left as typed.
- `Changed`: the harness pins Markdown mode for the run, before the editor loads, the way it pins the Server API URLs, the toolbar mode, the locale and the layout, and puts it back with the rest of localStorage at the end. It is on unless a test asks otherwise with the new `markdownMode` option (`false` runs the test with the mode off). The two tests, which carry their own browser code rather than the harness, pin the same key on beside their Server API URLs and put it back with them. `tests/e2e/lib/harness.mjs`, `tests/e2e/markdown-shortcut-enter.cdp.mjs`, `tests/e2e/empty-heading-typing.cdp.mjs`.
- `Checked`, on HEAD with perf-layout 05-09, each test run in one private browser after a step that stores Markdown off as a writer would: before, markdown-shortcut-enter 7 of 17 and empty-heading-typing 5 of 9; after, 17 of 17 and 9 of 9, and the stored "off" is there again after each (the stack compares the whole of localStorage before and after every test, and found no change). Two throwaway harness tests in the same browser: by default the Markdown button shows on and "- " makes a list; with `markdownMode: false` the button shows off and "- " stays as typed. markdown-mode-switch 9 of 9 there too.

### pagination-pdf-parity Reads A Real Thesis Right

- `Found By The Perf Session`: on a copy of the writer's thesis the test was red before and after every perf change alike, 10 of 97, and its fixed 7 s wait read a large document at whatever stage of opening it had reached.
- `Fixed`, each a fault of the test, not of the editor:
  - the page number printed at the top of a PDF page was taken for the page's first line; a line that is exactly the number drawn on that sheet on screen is now left out;
  - a fixed 7 s wait; the screen is now read once the breaks and the sheet count have stood still for 6 s with the status bar not laying out (3 minutes at most);
  - lines were given to sheets by equal steps of one page height, which put every line after the first landscape section on the wrong sheet; each line now goes to the sheet the engine drew around it;
  - a sheet's first line began at its topmost text box, and an inline code span or a formula sits a little higher than the words beside it; it now begins at the leftmost box of that line, and a formula's hidden MathML copy (its TeX source) is not read as printed text;
  - a caption right above a table took the table's cells into its first line, which the PDF prints side by side; it is compared on its own;
  - two starts are read more loosely, because the PDF lays them out differently, not because they break differently: a sheet that starts with a table is compared with the PDF page's first line only, and a sheet that starts with a picture passes when its first line begins one of the PDF page's lines and every line before it is as short as a chart label or legend (45 letters and digits at most; a line of body text is 60 to 100). Every other sheet is compared as strictly as before.
- `Checked`: on the thesis copy 97 of 97 on HEAD and on HEAD with perf-layout 05 and 06; on tesis4, its usual fixture, 11 of 11 on both. With the export's pagination step skipped (`stripScreenPagination` not applied), red: the thesis prints 163 pages against 96 sheets (163 fail), tesis4 14 against 10 (13 fail). Two breaks tried first broke nothing, rightly: a few pixels more under every exported paragraph, and the forced page ends turned off with the bands collapsed. The export closes every page with bands sized from the screen, so its pages break where the screen's do whatever is changed inside them; only the copying itself can make them differ.

  ```bash
  PAGINATION_DOC=tesis4 npm run test:stack -- run --fixture tesis4=<a copy of the folder> pagination-pdf-parity
  ```

### Spell Check Stays As The Writer Left It

- `Asked For After 07`: with 07 the status bar's spell check button switches the page's spell check, but the choice lived only in the open page, so every reload brought it back on, and with it the browser's underlining of every word it does not know.
- `Changed`: the choice is kept in this browser's localStorage, per editor (`practicaldocs:<editorKey>:spellcheck`), as the Markdown switch's is (09). It is written only once the writer has switched it; until then nothing is stored. `src/utils/spellcheck-mode.js`, `src/components/index.vue`.
- `Not Changed`: the default. Spell check is on until the writer turns it off in this browser.
- `For A Host`: `options.document.enableSpellcheck` keeps its two meanings - whether the button is offered, and that spell check starts on - but `true` no longer guarantees the page is spell checked: once the writer has turned it off in a browser, it stays off there, as with `enableMarkdown` (09). `false` still hides the button and leaves the page unchecked, whatever a browser holds.
- `Test script`: `tests/e2e/spellcheck-toggle.cdp.mjs` gains Case D: the button turns spell check off, the page is reloaded, and the button and the page's effective `spellcheck` are still off; then on, reloaded, and on. Before the fix 9 of 11 checks pass - after the reload it was on again - and after, 11 of 11, three runs of three.

  ```bash
  npm run test:e2e:spellcheck-toggle
  ```

### The Heading Numbers Are Moved With An Edit, Not Drawn Again

- `Measured For The Writer`: the number or label before each labelled heading and paragraph is a widget, and the widgets were built from scratch for every view update - after every character typed and every click - by a walk of the whole document, every text node included. On a copy of the writer's thesis, with the CPU slowed four times: 4.6 ms of every character typed, and a walk of the same size after every click.
- `Changed`: the widgets are kept in the plugin's state, moved along with each transaction, and built anew only after one that touched a labelled block - its label, its first marks, whether it is empty - or made one. A widget says nothing about any other block. The code that draws a widget is the same, moved out of the plugin into a function of its own. `src/extensions/document-references/index.js`.
- `What The Writer Sees`: the same numbers and labels; a character typed costs about 5 ms less with the CPU slowed four times.

### Code Is Highlighted By One Plugin

- `Found While Measuring`: the editor had two code highlighting plugins, `lowlight$` and `lowlight$1`. Tiptap's `extend()` copies every field of the extension it extends into the new one, and `this.parent` is then the same field of that extension; `CodeBlockLowlight`'s plugins are its parent's plus a highlighting plugin, and the code block, extended from it without naming its plugins, ran that function twice - as itself and as its own parent. Each plugin walks the whole document twice after every transaction, looking for code blocks whether there are any or not: on a copy of the writer's thesis, with the CPU slowed four times, 10.4 ms of every character typed, in a document with no code block. Both drew the same highlighting, which the view merged into one.
- `Changed`: the code block names its plugins as upstream's, called once. `src/extensions/code-block/index.js`.
- `What The Writer Sees`: the same highlighting, the same markup; a character typed costs about 5 ms less with the CPU slowed four times.
- `Test script`: `tests/e2e/code-highlight-once.cdp.mjs` types a code block with the fence shortcut, key by key, and two lines of code, and checks that the code is highlighted and that the editor has one highlighting plugin (read from the editor, never driven through it); then, after a line typed in the paragraph below the block, that the code is still highlighted. Before the fix 4 of 5 checks pass - two plugins - and after, 5 of 5.

  ```bash
  npm run test:e2e:code-highlight-once
  ```

### The Section Insets Are Moved With An Edit, Not Rebuilt

- `Measured For The Writer`: a document with sections on different paper - the writer's thesis has landscape ones - gives every block at the top of the document a decoration naming its section and the inset that section takes. They were rebuilt after every transaction that changed the document: a walk of the whole document for its page breaks, and a decoration for each of 553 blocks. On a copy of the thesis, with the CPU slowed four times: 18 ms of every character typed. In a document whose sections are all alike there are no decorations, but the walk was still made.
- `Changed`: the decorations are moved along with a transaction whose every change lies inside the content of one block at the top of the document - before and after it, so a block split in two or two joined is not one - and that adds, removes or changes no page break. Those are the same blocks in the same sections, and a block's decoration depends on nothing else. Anything else, a refresh of the pagination, or page settings changed since the decorations were built, rebuilds them as before. `src/extensions/pagination/index.js`.
- `What The Writer Sees`: the same insets, on the same blocks; a character typed costs about 5 ms less on the thesis, with the CPU slowed four times, and the whole walk less in a document whose sections are all alike.

### Whether A Heading Is In A Table Is Answered From One List Of Tables

- `Measured For The Writer`: the floating contents asks, after every transaction, which headings are sections of the document - those not inside a table - and it asked it with a `doc.resolve` for every heading, each of which walked the document from its first block. On a copy of the writer's thesis, 1296 headings, of which the contents lists 74, with the CPU slowed four times: 48 ms of every character typed, in a document where nothing else took as much.
- `Changed`: `isInsideTable` reads where the tables are from a list of the outermost tables of the document, worked out once for each document - one walk over its blocks, not into text - and kept for as long as the document is. A position is inside a table when it lies strictly between a table's start and end. The contents block, the document map, the PDF outline, `getTableOfContents()` and the cross-references ask the same question and share the list. `src/utils/heading-scope.js`.
- `What The Writer Sees`: the same contents, numbering and cross-references; a character typed costs about 47 ms less with the CPU slowed four times.
- `Test script`: `tests/unit/heading-scope.test.mjs` answers every position of a document with tables at the top, inside a quotation and inside each other, and checks each answer against the ancestors of the position, the rule it replaced; then the same for a document changed by putting a table at its start, and that `sectionHeadings` leaves out the headings in tables.

  ```bash
  node --test tests/unit/heading-scope.test.mjs
  ```

### A List Item Works Out Its Number Only When A List Changes

- `Measured For The Writer`: every list item in the document worked out what list it is in and what number it shows two frames after every transaction - after every character typed anywhere, in a list or not - because it read the editor's reactive state. On a copy of the writer's thesis, 95 items, with the CPU slowed four times: 18 ms of every character typed quickly, and 310 ms at once when the typing paused.
- `Changed`: an item works its context out again when a list changes anywhere in the document - the list item plugin already counts those changes (`structureVersion`, read from the editor's own storage) - and from the view's state, which is not reactive. A character typed outside a list changes only positions, and nothing an item shows depends on them; the marker menu, which uses them, works its context out afresh when it opens. `src/extensions/list-item/node-view.vue`.
- `Changed With It`: the count of list changes also takes an attribute set on a list or an item on its own - a start, a type, a template, a task's checked state - whose step changes no range and was not counted. `src/extensions/list-item/utils.js`.
- `What The Writer Sees`: the same numbers, bullets and marker menu.

### Scrolling No Longer Rebuilds The Contents

- `Found While Measuring, Fixed When Asked`: the TableOfContents extension rebuilt its heading store on every scroll event of the page. It read the position of every heading again - about 1300 on the writer's thesis - to work out which ones the page had scrolled past, and handed out a new list, so the contents block in the document rebuilt itself at the next transaction, which is usually the next click. On the thesis, with the CPU slowed four times, the first click after a scroll was followed by a task of 160 ms in which the editor could do nothing else.
- `Changed`: the extension's scroll handler is replaced by one that only records where the page is (`storage.scrollPosition`). The store is rebuilt when the headings change, as before, and not when the page moves. `src/extensions/table-of-contents.js`.
- `What The Writer Sees`: the same contents block and floating contents, with the same page numbers, before and after a scroll; the first click after a scroll is free 220 to 240 ms after it instead of 375 ms.
- `For A Host`: the `isActive` and `isScrolledOver` of the entries `getTableOfContents()` returns no longer follow the scroll; they keep the values the last rebuild gave them. Nothing in the editor reads them - the document map draws no active row - and for a heading inside a table they were measured against the table cell, not the page.
- `Test script`: `tests/e2e/contents-scroll.cdp.mjs` types six sections, makes their headings with the heading cards, inserts the contents with the Insert tab's Document Map button, scrolls the page with one wheel gesture, and checks that the heading store holds the very entries it held before (read from the editor, never driven through it); then, after a click in the page, that the contents block and the floating contents list the same rows as before the scroll. Before the fix 6 of 7 checks pass - the scroll replaced every entry - and after, 7 of 7, three runs of three.

  ```bash
  npm run test:e2e:contents-scroll
  ```

### The Markdown Switch Turns Markdown Mode Off, And Keeps It Off

- `Found, Fixed When The Writer Asked`: the Markdown button in the Home tab asks to switch the mode and reloads the page, because the editor reads the mode when it is made. It wrote the choice into its own copy of the document state, which nothing keeps since that state stopped persisting (`996ace0`), so the editor came back in Markdown mode every time: typed shorthand - "- " for a list, "# " for a heading, "**" for bold - stayed on whatever the writer chose, and the button showed it on.
- `Changed`: the choice is kept in this browser's localStorage, per editor (`practicaldocs:<editorKey>:markdown`), the way the toolbar mode is kept. The editor reads it when it is made, to choose the typed shorthand it understands; the button shows it and switches it; the shortcuts list shows the Markdown shortcuts only while the mode is on. `src/utils/markdown-mode.js`, `src/extensions/index.js`, `src/components/menus/toolbar/base/markdown.vue`, `src/components/statusbar/shortcuts.vue`.
- `Not Changed`: the default. Markdown mode is on until the writer turns it off in this browser.
- `For A Host`: `options.document.enableMarkdown` keeps its two meanings - whether the switch is offered, and that the mode starts on - but `true` no longer guarantees the mode is on: once the writer has turned it off in a browser, it stays off there, as the toolbar mode chosen by the writer outlasts `options.toolbar.defaultMode`. `false` still hides the switch and turns the shorthand off, whatever a browser holds.
- `Test script`: `tests/e2e/markdown-mode-switch.cdp.mjs` types "- item" at the start of an empty line, presses the Markdown button and Switch Now, lets the page reload, and types it again; then once more. It checks the button and the mode itself: a list item in Markdown mode, the characters as typed without it. Before the fix 7 of 9 checks pass - after switching off and reloading, the button still shows on and "- item" still makes a list. After, 9 of 9, three runs of three.

  ```bash
  npm run test:e2e:markdown-mode-switch
  ```

### Bold Lights Up As Soon As The Caret Is In Bold Text

- `Found By The Test Track`: Bold lit up about half a second after a click into bold text, on the old code and after the toolbar fix alike. Measured on a copy of the writer's thesis with the CPU slowed four times: 300 to 380 ms. Three things were in the way.
- `Changed, Every Click`: every toolbar button listened for a click outside its popup, and checked the list of places to ignore on every pointerdown anywhere in the page. One entry of that list is a selector, and each check ran `querySelectorAll` over the whole document - once per button, most of them with no popup at all. That was about 100 ms of every click on the thesis, before the editor could move the caret. A button now listens only while its popup is open. `src/components/menus/button.vue`.
- `Changed, Every Toolbar Question`: answering "can this command run" for the toolbar made a new command manager for every question, and a new one collects the commands of every extension again: about 90 ms after every click. One manager is made once and asked about each state. `src/utils/settled-editor-reads.js`.
- `Changed, The Wait`: the toolbar learned of a transaction two animation frames late, through the editor state `@tiptap/vue-3` makes reactive. Its answers are now made stale as soon as each transaction has been applied, so a button whose answer changed is redrawn before the next frame; one whose answer did not is still not redrawn. `src/utils/settled-editor-reads.js`.
- `What The Writer Sees`: Bold, Italic, the alignment and list buttons and the rest follow the caret at once. On the thesis at four times slower, Bold lights up 108 ms after the click instead of 300 to 380, and goes out 96 ms after instead of 376. Typing a burst, a character reaches the screen sooner too: half a second in the middle of a burst instead of 1.3 s.
- `Test script`: `tests/e2e/toolbar-follows-caret.cdp.mjs` types three words, the middle one bold with Ctrl+B, clicks into the plain words and into the bold one, and reads from the page the order of the selection changing, Bold's class changing and the animation frames: Bold must change before the first frame after the caret moved, going into bold text and coming out. It opens the Divider popup from the Insert tab and checks that a click inside it leaves it open and a click in the page closes it. Before: 6 of 8, Bold changes two frames after the caret (56 to 63 ms). After: 8 of 8, no frame in between (5 ms), three runs of three.

  ```bash
  npm run test:e2e:toolbar-follows-caret
  ```

### The Spell Check Button Switches Spell Check In The Page

- `Found While Measuring, Fixed When Asked`: the status bar's spell check button looked as if it worked - it turned itself off and on, its tooltip followed - but the page stayed spell checked. The button and the page both read `enableSpellcheck` of the document state, and `useState('document')` returns a ref of its own to every caller since it stopped persisting (`996ace0`): the button switched the status bar's copy, the page read the editor component's.
- `Changed`: one value for the whole editor, `spellcheck`, made where the editor's other shared state is made and provided to both: the page's `spellcheck` attribute follows it and the button switches it. It starts as `options.document.enableSpellcheck` says; that option still decides whether the button is there at all and is never written. `src/components/index.vue`, `src/components/editor/index.vue`, `src/components/statusbar/index.vue`.
- `Not Changed`: whether spell check is kept across a reload - it is not, as before - and the document state itself. Read in the code, not checked in the app: the same split leaves the Markdown mode switch writing a copy that the reload it asks for throws away; what should persist is the writer's question, not changed here.
- `Test script`: `tests/e2e/spellcheck-toggle.cdp.mjs` clicks the button twice and reads, each time, the button's state and whether the page is spell checked, as the browser answers it for the text. Before the fix 6 of 7 checks pass: the button turns off and the page stays spell checked. After, 7 of 7, three runs of three.

  ```bash
  npm run test:e2e:spellcheck-toggle
  ```

### The Document Is No Longer Turned Into HTML After Every Pause

- `Measured For The Writer`: 800 ms after every change, and again on blur, on hiding the tab and on leaving the page, the editor component turned the whole document into HTML and kept it in `$document.content`. On a copy of the writer's thesis, with the CPU slowed four times, that cost 0.6 to 0.8 s after every pause in the typing, built a detached copy of the document, 5000 to 6000 DOM nodes, each time, and held up the layout waiting behind it.
- `Found`: nothing read that copy. Since `useState('document')` stopped persisting (`996ace0`), every call returns a ref of its own, so the copy in `src/components/editor/index.vue` was that component's alone. The save reads the editor itself and refreshes its own `$document.content` just before calling `onSave` (`src/components/index.vue`), and nothing a host can reach - the methods the component exposes, its events, `onSave`'s arguments, `options.document` - reads the editor component's copy.
- `Changed`: the timer, the flushes and their listeners are removed. `src/components/editor/index.vue`.
- `What The Writer Sees`: nothing different, the saved `document.html` included.
- `Measured`: on a copy of the writer's thesis, CPU slowed four times, with 05 before it: in the first second after one character, 125 ms of JavaScript instead of 386 and 2 DOM nodes made instead of 5444; the layout began 2.1 s after a burst of typing instead of 2.3 s, so the two-second wait is now what it says.
- `Found, Not Changed`: the same split leaves every component its own spellcheck setting. The status bar's spellcheck button flips its own copy, and the editor reads another, so it is unlikely to switch spellcheck in the page. Not checked in the app; not part of this change.

### layout-timing Asks For A Painted Frame

- `Found By The Test Track`, reviewing perf-layout 05's change to this test: 05 watches the status bar from inside the page instead of polling it every 50 ms, rightly, since one solve per edit is now too short for a poll to land on. But a bar that is in the page is not yet on the screen. With the solve started by a zero timer instead of two frames, and the solve holding the thread for its whole length as it once did, the bar says it is working in the page for the whole solve and in no painted frame; 05's version passed that, 3 runs of 3.
- `Changed`: a change that sets the bar working now asks for the next frame, and the check passes only if the bar still says it is working when that frame is about to be painted. When it fails it says which: never working, or working in the page but never painted.
- `Checked`: green on HEAD with perf-layout 05 and 06 (5 runs) and on HEAD without them (3 runs). Red, 3 runs of 3 each, with the solve started by a zero timer and never yielding (05's version green there), and with the announcement taken out. Announcing at the top of the solve instead of a frame before it stays green, rightly on this engine: the solve now yields after its first measured batch, and the bar is painted then, one batch late.

### An Edit Is Laid Out Once, Not Twice

- `Measured For The Writer`: after every pause in the typing the pages were laid out twice. A solve is confirmed by the next one (adr/0027): if two agree, the engine stops; if not, it solves again. The two were compared by the positions of their breaks, but the positions of the solve before were the ones from before the edit. A character typed above a break moves that break one position on, so every edit above the last break read as a disagreement and bought a second full solve after another full wait. On a copy of the writer's thesis, with the CPU slowed four times, that was 5.1 to 5.4 s of layout after each pause where one solve took 2.2.
- `Changed`: the solve before is compared as the edits since have moved it. Its breaks are the spacers on screen, which the plugin already carries through every change, so they are read from there just before the new solve clears them. `src/extensions/pagination/index.js`.
- `Not Changed`: what adr/0027 protects against. A solve whose answer differs from the one before - a document still arriving, profiles and pictures landing a tick apart, an edit that really moves a break - still schedules the confirming solve, and agreement still ends it. A spacer inside deleted text is dropped with the text, so its solve cannot agree and is confirmed as before.
- `What The Writer Sees`: the same pages, breaks and page numbers, and the status bar's layout time halved; the page is right one wait sooner. "Layouting..." now stays up only while the engine is laying out, not through a wait it no longer needs.
- `Test Changed`: `tests/e2e/layout-timing.cdp.mjs` Case B looked for "Layouting..." by asking the page every 50 ms. That found it only because every edit bought two solves with two seconds between them; one solve of its short document lasts a few tens of milliseconds, announced one painted frame before it starts, and the question can fall either side of it. The bar is now watched from inside the page, by every change made to it. The check is unchanged.
- `Measured`: on a copy of the writer's thesis opened by mouse, CPU slowed four times: after one character, one solve instead of two; the layout after a pause 2.2 and 2.3 s of work instead of 5.4 and 5.1 s; the layout began 2.3 s after a burst of typing instead of 2.7 s.

### The Test Plan: P2, Second Round

- `Updated`: `tests/TEST-PLAN.md` section 2f (the four new tests, what each was shown to catch, the breaks that rightly broke nothing, and four app findings: footnotes begin as "[object PointerEvent]", the external files are not served where the editor asks on the dev server, a flowchart is never drawn, PlantUML cannot be drawn), the requirement map, and P2 items 14 and 15.

### cell-borders Builds Its Table By Hand And Saves And Opens For Real

- `Asked For By The Writer`, as P2 of `tests/TEST-PLAN.md` (debt 4.2): the border controls were already driven by the mouse, but the table came from `setContent` and "saved and opened again" was `getHTML` fed back to `setContent`, so the stored file and the Open dialog never took part.
- `Test script`: rewritten on the shared harness, by mouse and keyboard only: a 2 x 2 table chosen on the Insert Table grid and typed; every cell selected by dragging across the table and a choice made in Table > Cell Borders: No Borders, Top and Bottom Only, All Borders, each checked on every side of every cell; after No Borders and after Top and Bottom Only, the save popup's Save to the test's own storage server, New Document and the Open dialog, and the sides checked as chosen. Now also the thesis rule, Top and Bottom Only, is checked after a save and an open, not only No Borders.
- `Checked`: 16 of 16 on HEAD, twice. Two breaks made on purpose in a copy of HEAD were each caught: a stored side not read back (2 fail; the opened table is the full grid again), and Top and Bottom Only leaving the sides drawn (2 fail).

  ```bash
  npm run test:stack -- run cell-borders
  ```

### table-caption-removal Saves And Opens Through The Real Controls

- `Asked For By The Writer`, as P2 of `tests/TEST-PLAN.md` (debt 4.2): the test's "saving and reopening" was `getHTML` fed back to `setContent`, its tables and its legacy document came from `setContent`, and it asked the caption command directly whether it applied to a table. The real save, the stored file, the Open dialog and the Caption button never took part, though a save and an open were exactly what grew the table by a row.
- `Test script`: rewritten on the shared harness, by mouse and keyboard only: a chapter typed and given Title 1, a 2 x 2 table chosen on the Insert Table grid and typed; two rounds of the save popup's Save to the test's own storage server, New Document and the Open dialog, each checked on the page (two rows, the same cells, no caption, no text outside the cells) and in the stored file (no caption, no composed label); a document written before the removal, carrying the old `<caption>`, stored by the test on its own server as its fixture, opened through the Open dialog, saved again and opened once more: the caption goes instead of becoming a row, the stored file loses it and keeps the table's reference id; and with the caret in a cell, the Insert tab's Caption button cannot be pressed.
- `Checked`: 22 of 22 on HEAD, twice. Two breaks made on purpose in a copy of HEAD were each caught: the table no longer dropping a stored `<caption>` (4 fail; the caption came back as a third row, "Tabel 1: Ringkasan"), and the Caption button taking a cell for a target (1 fail).

  ```bash
  npm run test:stack -- run table-caption-removal
  ```

### page-number-persistence Sets, Saves And Opens Through The Real Controls

- `Asked For By The Writer`, as P2 of `tests/TEST-PLAN.md` (debt 4.2): the test wrote the page number settings into the page object, saved through `saveContent` with the request caught on its way out, and fed that request's snapshot to `openDocumentFile`. Neither the Page Numbers panel, nor the stored file, nor the Open dialog took part.
- `Test script`: rewritten on the shared harness, by mouse and keyboard only: a two-sheet document typed; in the Page Numbers panel Show page numbers, Position top right, Chapter first page bottom centre, numerals i, ii, iii, Start at 3 and the template "- {number} -", each through its own control, and the numbers checked on both sheets ("- iii -" bottom centre on the first, a chapter's first page; "- iv -" top right on the second); saved with the save popup's Save to the test's own storage server under its own name, and the stored page settings read back from the server; the page reloaded, which leaves no numbering because page settings are not kept in the browser, and the document opened through the Open dialog, where the numbers and the panel's values must come back.
- `Checked`: 9 of 9 on HEAD, twice. Three breaks made on purpose in a copy of HEAD were each caught: the original fault, `validatePage` without `pageNumber` (2 fail), the save sending the page settings without the numbering (3 fail), and the panel's Start at not applied (4 fail).

  ```bash
  npm run test:stack -- run page-number-persistence
  ```

### markdown-styles-persist Saves And Opens Through The Real Controls

- `Asked For By The Writer`, as P2 of `tests/TEST-PLAN.md` (debt 4.2): the fault this test guards was "the save never sent the markdown styles", and the test built the save request itself, with the styling copied out of the snapshot, so that fault could never turn it red. Its markdown blocks came from `setContent`.
- `Test script`: rewritten on the shared harness, by mouse and keyboard only: a sentence typed and made a Markdown Block with its ribbon button, its source replaced by typing a heading, a paragraph and a spaced two-item list; in the Markdown Styles dialog, Heading 1 given 21pt and Normal Paragraph a 2em first-line indent, each checked on the page, the indent also checked not to reach the list's text; saved with the save popup's Save to the test's own storage server under its own name, and the stored settings read back from the server; the page reloaded, so nothing of the session's styling is left, and the document opened through the Open dialog, where the heading size, the indent and the unindented list must come back.
- `Checked`: 16 of 16 on HEAD, twice. Four breaks made on purpose in a copy of HEAD were each caught, the first three being the three faults the test was written for: the save not sending the styling (4 fail), the server not writing it into `settings.json` (4 fail), opening a stored document not reading it back (2 fail), and the rule that keeps a paragraph indent out of list items not written (2 fail). Found on the way: with a tight list (`- satu` and `- dua` on consecutive lines) markdown renders each item's text straight in the `li`, the paragraph rule never reaches it, and that last break went unnoticed; the test now types a spaced list, the case the writer reported.

  ```bash
  npm run test:stack -- run markdown-styles-persist
  ```

### page-number-section Drives The Page Numbers Panel By Hand

- `Asked For By The Writer`, as P2 of `tests/TEST-PLAN.md` (debt 4.2): the test said the section settings were "reached the way a writer reaches them", then built its document with `setContent`, wrote the page number settings into the page object, selected the page break with `setNodeSelection` and changed every section setting with `setPageBreakSection`. The panel's section controls, the thing it named, were never touched, so a broken wire from the panel to the break stayed green.
- `Test script`: rewritten on the shared harness, by mouse and keyboard only: a document typed with a page break from Page > Page Break, its second part long enough for two sheets; page numbers turned on with the panel's own checkbox; with the caret in a sentence the panel says no break is selected and offers no section control; the break clicked where it is drawn, and the panel offers its count, position, chapter first page and template; then Restart the count at 1, the section's Position set to Top right, and Use its own template with the template emptied, each through its control and each checked on the numbers drawn on every sheet.
- `Checked`: 19 of 19 on HEAD. Four breaks made on purpose in a copy of HEAD were each caught: the engine ignoring a section's template (1 fail), the section's Position control writing the chapter-first-page field so only the section's first sheet moves (1 fail), Restart ignored (1 fail), the panel never finding a break (3 fail, and the run stops there). One break tried first broke nothing, rightly: making a selected break invisible to the panel, because a click on the break leaves the caret beside it and the panel also finds a break beside the caret.

  ```bash
  npm run test:stack -- run page-number-section
  ```

### The Table Tab's Buttons, Driven By Hand

- `Asked For By The Writer`, as P2 of `tests/TEST-PLAN.md`: the table tests built their tables with commands, and none pressed Insert Row, Insert Column, Delete Row, Delete Column, Merge Cells or Split Cell.
- `Test script`: `tests/e2e/table-operations.cdp.mjs`, by mouse and keyboard only, on the shared harness: a 3 x 3 table chosen on the Insert Table grid and typed cell by cell with Tab; Insert Row Below and Insert Column After with the caret in a known cell, each checked for where the new row or column went and that no other cell moved; Delete Column and Delete Row, each answered in its confirmation dialog; two cells selected by dragging across them and merged; the document saved to the test's own storage server, New Document, opened again through the Open dialog, the merged cell checked; then Split Cell. It saves under a name of its own, removed before the run and on every way out.
- `Checked`: 14 of 14 on the working tree. Three breaks made on purpose in a copy of the editor were each caught: Insert Row Below putting the row above (4 fail), Delete Row's confirmation deleting nothing (4 fail), a merged cell read back as one column (2 fail).

  ```bash
  npm run test:stack -- run table-operations
  ```

### A Picture From The Insert Tab, Captioned, Numbered, Saved And Opened

- `Asked For By The Writer`, as P2 of `tests/TEST-PLAN.md`: no test inserted a picture through the Insert tab or opened the Caption dialog; the tests that hold pictures built them with `setImage` and a hand-made upload.
- `Test script`: `tests/e2e/figure-picture-caption.cdp.mjs`, by mouse and keyboard only, on the shared harness: a chapter heading and a sentence typed; Insert > Image > Image and a picture chosen in the browser's own file chooser (answered through the DevTools protocol's chooser interception, as a headless browser has no window to show it in); the Caption button refused while the caret is in a sentence and offered once the picture is clicked, and the caption typed into its dialog; a caption sentence typed under the picture and given the Figure profile, which numbers it "Figure 1.1" (adr/0017); the document saved to the test's own storage server, New Document, opened again through the Open dialog. The picture is a PNG the test makes itself; the server must hold it byte for byte, the stored document must point at it by a relative path, and after opening it must be drawn from the server at its own size with its caption and its number.
- `Checked`: 20 of 20 on the working tree. Three breaks made on purpose in a copy of the editor were each caught: the Caption dialog dropping what was typed (4 fail), a clicked picture not taken for a figure (2 fail), an opened document's pictures not pointed back at their server (1 fail). One break tried first broke nothing, rightly: an upload that keeps only a tab-local address still saves the bytes, because the save rescues them from the tab before it writes.

  ```bash
  npm run test:stack -- run figure-picture-caption
  ```

### The Player, The File Icons And Mermaid Load From The Site's Own Copy

- `Found By The Test Track`: on the dev server the audio and video player, the file icons and Mermaid never loaded. `cdnUrl` is `./editor-external`, which from the editor at `/practicaldocs/` asks for `/practicaldocs/editor-external/...`, but the dev server answered those files only at `/editor-external/...`: a plugin's middleware sees each path before Vite takes the base off, so the one mounted at `/editor-external` was never reached, and every request got the editor's own HTML page. The middleware is now mounted under the base, where the editor asks. `vite.config.js`.
- `Found Next To It, Fixed With It`: the About dialog's licence link, `./LICENSE`, had the same mistake: on the dev server it showed the licence wrapped as a JavaScript module. Its middleware is mounted under the base too, and the link now gives the licence as text. `vite.config.js`.
- `Found Next To It, Fixed With It`: the player's icons already came from the site's copy, but each time an audio or a video left the document the player asked Plyr's CDN for a blank video, `https://cdn.plyr.io/static/blank.mp4`, to stop the download (measured: deleting one audio and one video, two requests). It now loads an empty source, which stops the download as well and asks nothing of anyone. `src/utils/player.js`.
- `The Built Site`: not built for this. With `base: './'` the build already puts the files in `editor-external/` beside `index.html`, where `./editor-external` resolves from the page, and `LICENSE` beside it; the build does not use the dev server's middleware, so nothing about it changes, apart from the blank video, which is the same code in both.
- `What The Writer Sees`: on the dev server the player wraps each recording with its controls and icons, a file card shows its icon, Mermaid draws, and the licence link opens the licence. Taking an audio or a video out of a document no longer reaches cdn.plyr.io.
- `Test script`: `tests/e2e/site-served-media.cdp.mjs`, test-track's, committed with this fix. Before the fix 13 of its checks fail; after, all 21 pass. It never takes a player out of the document, so the blank video was checked with a copy of it that deletes both players at the end: two requests to cdn.plyr.io before, no request at all after, and no error on the page.

  ```bash
  npm run test:stack -- run site-served-media
  ```

### A New Footnote Starts Empty

- `Found By The Test Track`: every footnote inserted with Insert > Footnote began with the text "[object PointerEvent]", in the footnote list and in its reference's hover text. The button handed its click event to the footnote command, which takes its first argument as the footnote's text. The command is now called with nothing. `src/components/menus/toolbar/insert/footnote.vue`.
- `Checked Next To It`: no other menu button hands its click event to a command. Font family, font size and heading hand on the value their list gives, which is what their commands take. A footnote made from a citation is given its source as its text, as before.
- `What The Writer Sees`: a new footnote's entry is empty, ready for its text.
- `Test script`: `tests/e2e/footnotes.cdp.mjs`, test-track's, committed with this fix. Before the fix 6 of its 14 checks fail, all on that text; after, all 14 pass. Run with it, still green: `profile-switch`, `cross-reference-targets`, `toc-boundaries`, `harness-self-check`, and `document-references`, whose citation footnotes carry their sources.

  ```bash
  npm run test:stack -- run footnotes
  ```

### The Toolbar Is Redrawn Only When What It Shows Changes

- `Measured For The Writer`: `@tiptap/vue-3` makes the editor state reactive, two frames after every transaction, and every toolbar button reads it through `editor.isActive(...)`, `editor.getAttributes(...)` and `editor.can()...`. So every character typed redrew the whole toolbar, about 125 components per transaction, each translating its labels again. On a copy of the writer's thesis, with the CPU slowed four times: 870 ms after one character, 3.9 s at once after ten typed quickly.
- `Changed`: the three reads are answered twice while a component renders (`src/utils/settled-editor-reads.js`, installed where the editor is made in `src/components/editor/index.vue`): the answer returned is the current one, read from the view's state; the subscription is to a computed of the same question over the reactive state, which redraws the component only when the answer differs. A component that rendered in the two frames before the state was announced, with an answer newer than its computed, is redrawn when it is announced. Reads made anywhere else - a command, a click handler, a watcher - go to Tiptap unchanged. The style cards read the profile of the block under the cursor through a computed, so they are redrawn when the cursor reaches a block of another profile, not on every character (`src/components/menus/toolbar/base/heading.vue`).
- `What The Writer Sees`: the same active and disabled buttons, cards and values, at every caret position.
- `Measured`: with 02 and 03 before it, one character redraws 18 components instead of 165, and translates 86 labels instead of 137; on the old code it was 324 and 704. In time the gain is small beside the other two: JavaScript per character 138, 140 and 217 ms (three runs) against 158, 166 and 190, the twenty characters handled 4.6 to 6.4 s after the first against 5.2 to 5.6 s - within the spread between runs on the development server. What it removes is the work counted above.

### Typing A Sentence No Longer Renumbers The Whole Document

- `Measured For The Writer`: after every change the numbering sync walked the whole document - every heading, paragraph, figure, table and cross-reference - worked out every number and label again and compared them with what each block carries. On a copy of the writer's thesis, with the CPU slowed four times, that was 36 per cent of what one typed character cost. Half of it was the reference labels: they were translated once per cross-reference, four each, so 117 references cost about 470 translations for every character.
- `Changed`: the labels are translated once per sync (`getLabels()`). And the sync is skipped for a transaction that only typed or deleted words inside one heading or paragraph, which cannot change its answer: no block added, removed, split, joined or restyled, no mark, no reference inserted or deleted, nothing but text taken out or put in. Three things make a block's words matter, and each keeps the sync running: a cross-reference pointing at the block (it shows the block's words), a label template with `{title}`, and typed text carrying a font mark the sync might take off. A language change since the last sync keeps it running too, so the references follow the new words. `src/extensions/document-references/index.js`.
- `What The Writer Sees`: the same numbers, labels and cross-reference texts. Typing in a caption or heading that a reference points at still updates the reference at once.
- `Not Changed`: the sync itself, the commands that renumber after a profile change, and the plan.
- `Measured`: the same way, with 02 before it: JavaScript per character 459 ms before, 158, 166 and 190 ms after (three runs); the twenty were all handled 10.1 s after the first, now 5.2 to 5.6 s; the layout began 2.5 to 3.9 s after the last one. With 02 and 03 one character costs 137 translations instead of 704.

### Typing Outside A Heading No Longer Rebuilds The Contents

- `Measured For The Writer`: the editor felt very slow on a large document on a laptop. On a copy of the writer's thesis, with the CPU slowed four times, one typed character cost about 1.6 s of JavaScript, and 45 per cent of it was the TableOfContents extension: after every change it walked the whole document, asked the view for the element of each of about 1300 headings (1255 of them table cells styled with a heading profile) and read its position twice, worked out levels and indexes by searching the list built so far, and dispatched a second, empty transaction, which redrew the whole toolbar a second time. Its plugin also walked the whole document after every change to give new headings their ids.
- `Changed`: the extension is extended, not replaced (`src/extensions/table-of-contents.js`). A transaction that touches no heading - most typing - rebuilds nothing: the positions the store holds are carried through the change in place. Words typed or deleted inside one heading that has words before and after update that heading's entry and hand out a new list at once, so the contents block, the floating contents and the document map follow the edit as quickly as before; the heading's level, number and id cannot have changed. Anything else that touches a heading - one added, removed, pasted, emptied, given its first words, given another level, turned into a paragraph or from one - is rebuilt by the upstream code, unchanged and at once. The ids are given out by the upstream plugin, unchanged, after a transaction of that last kind.
- `What The Writer Sees`: the same contents, floating contents, page numbers and heading labels, at the same moment. `isActive` and `isScrolledOver` in the store follow scrolling as before; nothing in the editor reads them.
- `Found On The Way`: the first version rebuilt the store after the layout wait instead, and `floating-contents` caught it: the panel showed a letter typed into a heading two seconds late. The test was right; the version that went out keeps the moment.
- `Test script`: `tests/unit/table-of-contents-touches.test.mjs`, 22 tests of the two checks. Whether a transaction touched a heading: typing, deleting and marking in a paragraph touch none, including typing at the end of the paragraph right before a heading; typing at the start or inside a heading, a mark in it, a heading deleted, inserted, turned into a paragraph or from one, an attribute set on it, and a paragraph joined to it all do. Whether it only typed or deleted words in one heading: a letter typed or deleted in a heading is, at the heading's position and with its new words; typing in a paragraph, emptying a heading, the first words of an empty heading, a line break, two steps and a new level are not. 22 of 22; on HEAD the module does not exist.

  ```bash
  node --test tests/unit/table-of-contents-touches.test.mjs
  ```
- `Measured`: on a copy of the thesis opened by mouse, CPU slowed four times, twenty characters typed at five a second into a paragraph in the middle: JavaScript per character 1236 and 1120 ms before (two runs), 459 ms after; the twenty were all handled 25.8 and 23.4 s after the first, now 10.1 s; the layout began 7.4 to 7.5 s after the last one, now 4.0 s. One transaction per character instead of two.

### The Wait Before The Pages Are Laid Out Again Is Set From The Status Bar

- `Asked For By The Writer`: "berikan ui dimana saya bisa mengatur berapa lama delay-debouncing-sebelum-render-page-ulang, diakses dari menekan element pdoc-layout-timing". A click on "Layout ... ms" in the status bar opens a small control beside it, outside the page: the wait in seconds, with - and + buttons that step by 0.1, from 0 to 30 seconds. The unit, the step and the range are the writer's choice; 0 lays the pages out after every change, there to compare against. The default is still 2 s.
- `How`: the engine's fixed `RECOMPUTE_DELAY` is gone. The wait is read from this browser's localStorage, key `practicaldocs:layout-delay`, in milliseconds, each time a layout is scheduled, so a new value applies to the next change without a reload and survives one; a missing or unreadable value means 2 s. `src/utils/layout-delay.js`, `src/extensions/pagination/index.js`, `src/components/statusbar/index.vue`, `src/locales/en-US.json`.
- `Not Changed`: the default of 2 s, the confirming solve, and what the status bar says while it works and after. The control is a popup of the status bar, never a line in the page.
- `Test script`: `tests/e2e/layout-delay.cdp.mjs` types one character with real key events and reads, from the page, how long after the keystroke the status bar turned to "Layouting...": about 2 s at first. It clicks the layout timing, checks the control is outside the page and shows 2.0, types 4 into the field and clicks the page to close it: the next keystroke waits about 4 s. It types 0.5 and presses + twice: the field reads 0.7 and the next keystroke waits about 0.7 s. After a reload the control still shows 0.7 and a keystroke waits 0.7 s. Before the change 2 of its checks fail (the control never opens); after, all 16 pass, three runs of three, and `layout-timing` stays green. Screenshot `tests/screenshots/layout-delay-control.png`.

  ```bash
  npm run test:e2e:layout-delay
  ```

### The Test Plan

- `Asked For By The Writer`: a map of what every test guards, how it drives the editor and what it can touch; the status of every test from today's runs; the verification of every fix of 2026-12-01; the gaps and debts; and the order to close them in, and what P2 has closed so far. `tests/TEST-PLAN.md`.

### A Cross-Reference Survives A Save And An Open: The Regression Test

- `Asked For By The Writer`, as P2 of `tests/TEST-PLAN.md`: STATE.md recorded that the fix for the Link mark eating cross-references (`e809002`, old `fc67c4f`) had no automated regression test.
- `Test script`: `tests/e2e/cross-reference-round-trip.cdp.mjs`, by mouse and keyboard only, on the shared harness: three paragraphs typed into an empty document, the middle one made Title 1, a reference to it inserted through Insert > Cross-reference, the document saved through the save popup to the test's own storage server, New Document, the saved one opened through the Open dialog, then the first paragraph made Title 1. The reference must come back as a reference node, not as text wearing a link, still pointing at the heading, and follow it from "BAB I" to "BAB II". The test also checks that the stored HTML holds the reference as an anchor with an `href`, the shape the Link mark's rule matches. It saves under a name of its own, removed before the run and on every way out, and opens no other document.
- `Added`: two options of the shared harness. `serverUrl` points the first Server API URL at the test's own throwaway server instead of `.invalid` (the second is still removed); `atExit` runs a test's own clean-up first on every way out, a throw or a step longer than 20 s failing the run. The harness self-check has a sixth case for `serverUrl` and checks in every case that the clean-up ran: 55 of 55.
- `Checked`: on the working tree 19 of 19, five runs of five. On a copy with only `priority: 100` taken out of the reference's parse rule, 0 of 3 green, each time the same four checks: after opening there is no reference node, the words "BAB I" carry a link to `#reference-...` instead, and after the new chapter the heading says "BAB II" while the sentence still says "Lihat BAB I". The fault STATE.md describes, reproduced by the writer's own route.
- `Found`: the test's first version was red on a correct editor, because it removed the app's message elements before reading the next one, a habit seven older tests share, and Vue threw when it next updated them. It now only reads them; the seven are recorded in `tests/TEST-PLAN.md` 4.2.

  ```bash
  npm run test:stack -- run cross-reference-round-trip
  ```

### Unit Tests For The Storage Server's Document Folders

- `Asked For By The Writer`, as P2 of `tests/TEST-PLAN.md`: `storage-server/documents.js` writes, reads and deletes the writer's documents and had no test of its own.
- `Test script`: `tests/unit/storage-documents.test.mjs`, 12 tests, each in a folder of its own under the system's temporary folder, removed after it; never `storage-server/data`. It covers the folder a save writes, what `settings.json` keeps, `checksums.txt` naming every file but itself with its sha256 as `sha256sum -c` reads it, the checksum read on opening following `document.html` on disk, a folder with no settings, a picture whose bytes did not change left alone, a picture named without its bytes kept or reported missing, pictures the save does not name deleted, safe picture names, no picture written or read outside its own `assets` folder, removing only document folders, and the list newest first.
- `Checked`: 12 of 12. Eight breaks made on purpose in a copy of the module were each caught: every picture rewritten on every save, unnamed pictures kept, a picture name keeping its path, `markdownStyles` dropped (2 fail), `checksums.txt` listing itself, a missing picture not reported, the list taking any folder, a folder that is not a document removed.
- `Found`: a save whose list of pictures is incomplete deletes the pictures it left out; the folder keeps exactly what the list names. The test records this as the behaviour; whether it is wanted is the writer's call.

  ```bash
  node --test tests/unit/storage-documents.test.mjs
  ```

### Unit Tests For The Save To The Server

- `Asked For By The Writer`, as P2 of `tests/TEST-PLAN.md`: `src/utils/save-to-server.js` had no test of its own, though every save goes through it.
- `Test script`: `tests/unit/save-to-server.test.mjs`, 16 tests of the module as it is, loaded unchanged (its `@/` imports are mapped to `src/` for Node). `fetch` and `localStorage` are stand-ins, so nothing reaches any server, the editor's `localhost` default included. It covers the file name a title is stored under, the request one save posts (name, title, page settings, profiles, the document's own stylesheet), the title's fallbacks, the default address, the copy every save keeps in the browser, Google Drive refused, two servers written with one message naming both, the same address given twice saved to once, the message when either server fails, a failed save naming its address, images the server could not store, a server that answers `success: false`, a server too old to send a checksum, and a picture that exists only in the tab refused before anything is sent.
- `Checked`: 16 of 16. Seven breaks made on purpose in a copy of the module were each caught: the second server ignored (3 fail), no suffix trimmed from the title (2), nothing kept in the browser (1), a failed second server counted as success (2), the stylesheet left out (1), the default address changed (1), a picture of the tab not refused (1).

  ```bash
  node --test tests/unit/save-to-server.test.mjs
  ```

### cell-borders And column-divider Pin Their Viewport

- `Found By The Test Track`: neither pinned its viewport, so each failed in a small window: at 800x600 the floating contents covered the table `cell-borders` drags across, and the entry `column-divider` clicks was out of reach. STATE.md listed both as flaky.
- `Fixed`: both pin a 1600x1000 viewport before anything else.
- `Checked` in an 800x600 window: before, `cell-borders` failed 4 of 8 and `column-divider` broke off; after, 8 of 8 and 13 of 13, twice each. They still fail when what they guard is broken: No Borders drawing every line fails 2 checks of `cell-borders`, a 30px gap between the columns fails 3 of `column-divider`.

### pagination-geometry Measures Against The Sheets The Engine Drew

- `Found By The Test Track`: the test placed sheet n at n times the page height plus the gap, read from the CSS variables. The engine positions its sheets itself, about half a pixel a sheet away from that, so on a long document a line 2.7 px inside its column was counted as in the margin band, and "changing the bottom margin repaginates" failed on a correct editor - the other red STATE.md listed as an older failure, which was not the solver giving up.
- `Fixed`: every line is measured against the sheet the engine drew and the two guides it put at that sheet's column top and bottom.
- `Checked` on a copy of `tesis4`: before, 13 of 14; after, 14 of 14, twice. With the engine's column made to ignore the bottom margin it fails four checks, 35 lines in the band.

### page-number-persistence Waits For The Page Numbers To Go

- `Found By The Test Track`: the test turned the numbering off and looked 1.5 s later. The page numbers are drawn by the pagination engine, which waits 2 s after a change and then confirms its solve, so the check "numbering is off before the file is opened" failed on a correct editor - the red that STATE.md listed as an older failure.
- `Fixed`: it waits for the page numbers to go, and still fails if they have not gone after 10 s.
- `Checked`: before, 6 of 7, twice; after, 7 of 7, three times. It still fails when what it guards is broken: with a 15 s debounce 3 checks fail, and with the page-number settings dropped from the save 4 fail.

### Ctrl+C And Kills Close The Tab And Put The Settings Back

- `Asked For By The Writer`, as P0: most of the older tests closed their tab and put the writer's settings back only when they ended by themselves. Stopped with Ctrl+C, or by the kill `timeout` sends, they left their tab open and the settings they had changed changed. Eight of them removed the writer's profiles for the whole run, so a stopped run lost them; and those eight put the profiles back without first stopping the still-running page from writing them again.
- `Fixed`: Ctrl+C and the kill run each test's own ending, which closes its tab and puts the keys back. The eight freeze the keys before putting them back, like the other tests.
- `Checked`: all 37 P0-changed tests pass, and none leaves a tab, a localStorage change or a stored document behind.

### No Test Resizes The Browser Window

- `Asked For By The Writer`, as P0: ten tests made the whole browser window 1680x1050 at the top left with `Browser.setWindowBounds` and never put it back. In the writer's browser that is their own window, un-maximised and moved.
- `Fixed`: each pins a 1680x1050 viewport for its own tab instead (`Emulation.setDeviceMetricsOverride`), the way the writer's rule asks every test to; dispatched clicks use that viewport too.
- `Checked`: the window was 1600x1000 at 10,10 before and after all 37 P0-changed tests; the old `markdown-code` moved it to 1680x1050 at 0,0 and left it there, the changed one leaves it as it found it. All ten pass.

### No Browser Test Can Reach A Real Server

- `Asked For By The Writer`, as P0: thirty-four browser tests pinned no Server API URL, so an autosave five minutes after their first edit, or any save, went to whatever server the browser held - the editor's default is a `localhost` address that may be the writer's own.
- `Fixed`: each puts both Server API URLs back with the keys it already restored, and right after reading them points the first at `<test>.invalid`, which never resolves, and removes the second. `test-keystroke-typing`, which restored nothing, does the same by hand and also closes its tab on Ctrl+C and on a kill.
- `Checked` with every P0 change in place, on a private stack with a recording decoy server planted as both Server API URLs: all 37 changed tests pass, the decoy receives nothing, and both addresses come back as planted.

### The Tests That Save Leave The Second Server Alone

- `Asked For By The Writer`, as P0: five tests pointed the Server API URL away from any real server but left the second Server API URL as the browser had it, so in a browser with a second server set a save also wrote the test's document there, and nothing deleted it. `save-to-another-server`, `server-url-history` and `save-without-host-handler` press Save or Ctrl+S; `toc-click` and `floating-contents` could reach it through autosave.
- `Fixed`: each removes `practicaldocs:server-url-2` for the run and puts it back at the end. The three that save also put back what their own saves leave in localStorage (`practicaldocs:profiles`, `document.content`, `document.json`, `document.snapshot`, `practicaldocs:server-url-history`), and the two that put their keys back unfrozen now freeze them.
- `Checked` with a decoy second server that records every request: the old versions of the three that save sent it four documents, and two of them went red; the changed ones sent it nothing, passed, and left the second URL as they found it. `toc-click` and `floating-contents` pass as before.

### One Harness And One Private Stack For Every Browser Test

- `Asked For By The Writer`, as P0 of `tests/TEST-PLAN.md`: make every browser test safe to run in any browser before anything else in the suite changes.
- `Added`: `tests/e2e/lib/harness.mjs`, what every browser test needs, written once: endpoints only from `CDP_URL` and `EDITOR_URL`; a tab of its own in front, its viewport pinned first; the first Server API URL at an address under `.invalid` and the second removed while the test runs; the ribbon, English and page layout pinned; every tab closed on every way out (the end, a failed check, a throw, Ctrl+C, a kill, a dropped connection); the whole of localStorage put back, from a page that does not run the editor, once the test's editor tabs are closed, then read back and compared, a difference failing the run; a tab count that fails the run when it does not come back, taken once two readings agree.
- `Added`: `tests/stack.mjs`, a private stack for the tests: a headless Chrome with a fresh profile that cannot reach `localhost`, Vite with HMR off (its `node_modules` allowed even when linked from elsewhere), two storage servers copied into a folder of their own, ports from the system, and the editor loaded once before the first test. `up`, `env`, `run` (`--repeat`, `--timeout`, `--keep`, `--window`, `--serve-old REV:PATH`, `--fixture NAME=FOLDER`) and `down`. `run` reports for every run the exit code, the checks, the browser's tabs, whether localStorage changed and the documents that run left on the test servers.
- `Test script`: `tests/e2e/harness-self-check.cdp.mjs` ends a test that uses the harness in every way a test can end and checks from outside that its tab is gone and localStorage is exactly as it was, a planted second Server API URL included. 41 of 41; against a copy of the harness with its kill handler and its restore removed it fails in all five cases.

  ```bash
  npm run test:stack -- run harness-self-check
  ```

### A Homepage: The Same Features, With Room For The Story

- `Asked For By The User`, as the second half of the README work: a static page, `docs/index.html` with its own `docs/style.css`, that presents PracticalDocs to someone who has never seen it. It opens with the editor, gives the first principle - no uncontrollable element - a section of its own with what it changed (margins as real blocks, the caption a table no longer writes, the contents' tree lines, the Markdown block with no bar), shows the features one at a time beside the pictures the README uses, compares it with Umo Editor, and says how to get it running.
- `No Build, Nothing Fetched`: plain HTML and CSS, no script, no web fonts, and no copies of the pictures: it uses `docs/assets/` beside it, so it can be served as it is, by GitHub Pages from `/docs` or by any static server. 18 KB of its own, plus the 1.5 MB of pictures it shares with the README.
- `Checked`: rendered in a private browser that could reach no network host, at 1280 px and at a 390 px phone width. Every picture loads, nothing is wider than the screen, and on the phone the features stack into one column and the comparison becomes one card per row.

### The README Shows The Editor, In Pictures Taken From The App

- `Asked For By The User`: a README that makes the project inviting to someone seeing it for the first time, with screenshots and animations of the real app and very short text. `README.md` opens with the editor itself, gives the first principle - no uncontrollable element - a section of its own, and then shows one feature at a time: real pages, a profile as a stylesheet, numbering and cross references, the contents with page numbers, sections, the PDF, Markdown blocks that keep their source, and plain folders with the checksum and a second server. The install steps, the history and the licence are kept; how it differs from Umo Editor is now a table.
- `The Pictures`: nine files in `docs/assets/`, 1.5 MB together: `editor.png`, `contents.png`, `sections.png`, `pdf-pages.png` and `save.png`, and the animations `pagination.gif`, `profiles.gif`, `numbering.gif` and `markdown-block.gif`. They show a demo thesis typed and styled with the mouse and the keyboard in a private headless Chrome against a private dev server and two private storage servers, never the writer's browser, server or documents. The README claims only what was seen working while they were made.
- `Not Shown`: what is known to be broken or untried - blocks taller than a page, audio, video, flowchart and PlantUML since leaving the CDN, the zoom warning.
- `Checked`: the Markdown rendered to HTML in a private browser, every image loading at the size it is shown. No test script: a README has nothing to run.

### Text In A New Table Cell Starts On Table Text, Not Normal

- `Asked Of The Writer, Chosen By The Writer`: a table's cells took the Normal profile - justified, with a first-line indent - which spread the words of a narrow cell apart and broke them. There is now a built-in profile, Table Text: left aligned, no indent, Normal's font and size, in the Profiles dialog like any other. A paragraph in a cell that follows no profile yet is given it: a new table, a new row, Enter inside a cell. A document saved before keeps its cells on Normal, as the writer chose; a row added to one of its tables starts on Table Text. `src/extensions/document-references/index.js`, `src/utils/document-references.js`.
- `Test script`: `tests/e2e/table-text-profile.cdp.mjs` writes a paragraph and a table, adds a paragraph in a cell and a row, opens a saved document of its own through the Open dialog's file chooser and adds a row there, and reads the profile, alignment, first-line indent and font size each paragraph is drawn with. Before the change 9 of its 24 checks failed; after it, all 24 pass. Unit test `tests/unit/table-text-profile.test.mjs`. Screenshots `tests/screenshots/table-text-profile-new-table.png`, `table-text-profile-old-document.png`.

  ```bash
  npm run test:e2e:table-text-profile
  ```

### A Table Row Moves To The Next Page Whole, And The Page Number Stays Out Of The Table

- `Found By The README Session, Fixed`: a table row that reached the foot of a sheet was cut on screen. The engine broke inside the row's longest cell, so only that cell's text moved: the row stretched across the bottom margin and the gap, its short cells floated across the boundary, and the page number drawn in that margin sat inside the table. Print kept the row whole (`tr { page-break-inside: avoid }`). The break now goes before the row - before the whole table when it is the first row - so the row starts the next sheet's column and the margin it left holds only the page number. A row taller than a column still breaks inside, as before. `src/extensions/pagination/index.js`.
- `The PDF`: the export takes the page as HTML and parses it again, and the parser moves anything between two table rows out to before the table, so the PDF printed the whole table on the next page. The export now prints two tables where the page breaks, with the same columns; the second takes no id and counts nothing. A document without page numbers exports as before. `src/components/container/print.vue`.
- `Test script`: `tests/e2e/table-row-at-sheet-foot.cdp.mjs` types its own document, inserts the table with the Table tab, turns the page numbers on with the Page tab, and types lines above the table until, by the heights it measured, the third row and then the first reach the foot of the sheet. It checks every row against the margin guides of each sheet, the page numbers against the cells, and the exported PDF page by page. Before the fix 15 of its 37 checks failed; after it, all 37 pass. Needs poppler's `pdftotext` and `pdfinfo`. Screenshot `tests/screenshots/table-row-at-sheet-foot-row.png`.

  ```bash
  npm run test:e2e:table-row-at-sheet-foot
  ```

### A Page Break At The End Draws The Page It Opens At Once

- `Found By The README Session, Fixed`: after a page break at the end of the document, the line after it - and a new Markdown Block put there - hung below the last sheet on the grey until something with text was written after the break. The engine counted the sheets to draw from the last line of text it measured, and an empty line or a Markdown Block whose source is still empty has none, although the break had been placed and the caret stood at the top of the next column. The count now takes in every sheet a page break opened. The PDF already started that page, so the screen now shows what is printed. `src/extensions/pagination/index.js`.
- `Test script`: `tests/e2e/sheet-after-last-break.cdp.mjs` types a line, makes the break with Ctrl+Enter and the block with the Home tab's Markdown Block button, writes the block's source and renders it, and measures the sheets and where the empty line and the block lie against them. Before the fix 5 of its 15 checks failed; after it, all 15 pass. Screenshots `tests/screenshots/sheet-after-last-break-empty-line.png`, `sheet-after-last-break-markdown-block.png`.

  ```bash
  npm run test:e2e:sheet-after-last-break
  ```

### The Floating Contents Never Lies Over The Page

- `Found By The Test Session, Fixed As The Writer Chose`: the floating contents, its toggle and the back-to-top button sat in the right-hand corner of the page area without regard to where the page was, so they were clear of it only while the grey beside the page was wider than the panel. At 100% zoom on A4 the panel covered the right edge of the page in every window narrower than about 1400px, at 1600px from 130% zoom on, after "auto width", with the outline sidebar open, beside a landscape section at 1440 and 1600px, and over the page in web layout; below about 940px the two buttons did too. The entry that said it never went inside a sheet held only for wide windows. `src/components/container/page.vue`.
- `What The Writer Sees`: where the grey is wide enough, nothing changes: at 1600 and 1920px the page is in the middle of the window as before. Where it is not, the page moves left inside the page area as far as it must, keeping the page area's own padding between the page and the panel, and the scrollbar stays at the window's edge. When that is not enough, the floating column stands beside the page area, which becomes narrower by the column's width (305px with the panel shown, 73px with it hidden), and a page wider than what is left scrolls sideways under the page area's own edge. Hiding the panel gives most of that width back. Chosen by the writer from four proposals.
- `Auto Width`: the status bar's auto width fits the page to the room beside the column, so it still fits without scrolling sideways: 149% at 1600px with the panel shown, where it was 187% under the panel. `src/components/statusbar/index.vue`.
- `Not Changed`: the panel, the toggle and the back-to-top button themselves and their corner. The panel's width, 280px, is now a variable shared with the page area. `src/components/container/floating-contents.vue`.
- `Test script`: `tests/e2e/floating-contents-room.cdp.mjs` types its own document, makes its headings with the heading cards, and changes the window width, the zoom, auto width, the panel, the outline sidebar, the layout and, with Ctrl+Enter and Page > Orientation, a landscape section, all with the mouse and keyboard. Each check compares the visible part of every sheet with the rectangles of the panel and the buttons. Before the fix 24 of its 108 checks failed; after it, all 108 pass, three runs. Screenshots `tests/screenshots/floating-contents-room-*.png`.

  ```bash
  npm run test:e2e:floating-contents-room
  ```

### The Cross-Reference Dialog Offers What A Reference Can Point At

- `Found, Then Fixed When Asked`: the Target list was the reference plan's whole record - every paragraph of the document, every table cell, the table itself under its id, and every empty line under its id. A reference to a table read the missing-target text, since a table carries no label of its own (adr/0017). It now offers every heading that is a section, every block a profile labels - a caption given the Figure or the Table profile - and every citation. A heading inside a table is a styled cell, not a section (adr/0023), and is not offered. An option reads as one line, `BAB I: Pendahuluan`, where the heading template's line break showed as `BAB I : Pendahuluan`. `src/utils/reference-targets.js`, `src/components/menus/toolbar/insert/cross-reference.vue`.
- `Asked Of The Writer`: a chapter heading whose numbering is off, such as a preface or the bibliography, is offered too, and a reference to it reads its title. The writer: "ikut ditawarkan".
- `Not Changed`: the reference plan itself, which still records every block so the numbering can count; references already in a document, which point at their target by id. A heading inside a markdown block is still not a target.
- `Test scripts`: `tests/e2e/cross-reference-targets.cdp.mjs` types a chapter (Title 1), a plain paragraph, a caption (Figure), a heading whose profile numbers nothing (Title 4) and a two by two table with one cell given Title 3, opens Insert > Cross-reference, reads every option of the Target list, and inserts a reference to the unnumbered heading. Before the fix 5 of its 13 checks failed; after, all 13 pass. `tests/unit/reference-targets.test.mjs`, 8 tests, covers citations and builds a real document for the table rule. Screenshot `tests/screenshots/cross-reference-targets.png`.

  ```bash
  npm run test:e2e:cross-reference-targets
  npm run test:unit:reference-targets
  ```

### A Template's Help Names The Placeholders The Writer Types

- `Found, Then Fixed When Asked`: the Edit Profile dialog explains its Placement Template in a sentence that names `{number}`, `{h1}` and `{h6}`, and the list's Numbering Template dialog one that names `{number}` and `{parent}`. vue-i18n reads braces in a message as its own placeholders, and neither call gave them a value, so every one came out empty: the writer read " is this profile's own count.  to  are the enclosing heading numbers", with nothing to type. Each placeholder is now given itself as its value, so the sentence stays whole for every language. `src/components/menus/toolbar/base/heading.vue`, `src/extensions/list-item/node-view.vue`.
- `Not Changed`: the Page Numbers panel already drew its placeholders outside the translated sentence, and the cross-reference dialog's markdown hint already passed its token. `src/components/menus/toolbar/insert/numbering.vue` has the same fault in three placeholders, but that component is not mounted anywhere.
- `Test script`: `tests/e2e/template-placeholder-help.cdp.mjs` opens the Edit Profile dialog through the profile strip's arrow, Profiles and a profile's edit button, and the Numbering Template dialog through the marker of an ordered list typed with "1. ", and reads both helps as drawn. Before the fix 7 of its 13 checks failed; after, all 13 pass. Screenshots `tests/screenshots/template-placeholder-help-profile.png` and `tests/screenshots/template-placeholder-help-list.png`.

  ```bash
  npm run test:e2e:template-placeholder-help
  ```

### The Page Numbers Panel Breaks Its Sentences Between Words

- `Found, Then Fixed When Asked`: the help text in Page > Page Numbers broke inside words - "pag" at the end of one line and "es" at the head of the next, "th" and "eir", "ot" and "her", "a" and "nd". TDesign gives every popup's content `word-break: break-all`, and the panel inherited it. The panel now sets `word-break: normal` and `overflow-wrap: break-word`, the same pair the page geometry menus' note already uses, so its sentences break between words and a token too long for the line still breaks. `src/components/menus/toolbar/page/numbering.vue`.
- `Not Changed`: every other popup still inherits TDesign's `break-all`; only the Page Numbers panel changed. The selects of a page break's section are wider than the panel's own width rule intends - "Change numerals to" ends 2px past the panel's edge - because that rule targets `.t-select` and this editor's components are `.pdoc-select`. It is the same before and after this change.
- `Test script`: `tests/e2e/page-number-panel-wrap.cdp.mjs` types two short pages divided by a page break and opens the panel from the Page tab with the mouse, once with no break selected and once with the break selected and Restart the count at open. It rebuilds every drawn line of the panel from its characters' boxes and checks that the panel is at its own width, that its sentences do wrap, that no line ends between two letters, and that no character is drawn outside the panel. Before the fix 2 of its 14 checks failed (`pag|es.`, `th|eir`, `ot|her`, `a|nd`, in both states); after, all 14 pass. Screenshots `tests/screenshots/page-number-panel-wrap.png` and `tests/screenshots/page-number-panel-wrap-section.png`.

  ```bash
  npm run test:e2e:page-number-panel-wrap
  ```

### A Page Count That Starts At 0 Prints 0

- `Found, Then Fixed When Asked`: the Page Numbers panel accepts 0 as a start value, for the document and for a page break that restarts the count, and the engine counted from it correctly - 0, 1, 2. But the numeral was written by `formatSingleNumber`, which read 0 as "no number" (`Number(num) || 1`) and wrote 1 in its place, so the first page and the second both printed 1, and a break restarting at 0 printed 1 where the page after it did too. The export reads the numbers the engine drew, so the PDF carried the same pair, and so did the contents and the floating contents; in roman numerals it was i, i, ii. Only something that is not a number at all falls back to 1 now. `src/utils/document-references.js`.
- `Asked Of The Writer`: roman numerals and letters have no zero. The writer chose that such a page prints 0 in digits and the count carries on in its own numerals: 0, i, ii.
- `Found, Fixed With It`: the PDF Bookmarks button wrote the page labels a PDF reader shows in its page box as a range starting at `/St 0`, which PDF does not allow; MuPDF read 0, 1, 2 as 1, 2, 3. A page counted 0 is now a label of its own made only of the prefix "0", and the count goes on from 1 in a range of its own. `src/utils/pdf-outline.js`.
- `Not Changed`: a start of 1 or more prints as before. Heading, figure and table numbers are untouched; their counters never reach 0. The panel already accepted 0 and a save already kept it.
- `Test script`: `tests/e2e/page-number-start-zero.cdp.mjs` types three short pages divided by two page breaks from the Page tab, turns numbering on in the Page Numbers panel, types 0 into Start at, clicks the second break and restarts it at 0, then switches Numerals to i, ii, iii. It reads the numbers drawn on the sheets and, after Export > PDF, on each page of the printed PDF. Before the fix 6 of its 25 checks failed; after, all 25 pass. Unit tests in `page-numbering`, `document-references` and `pdf-outline`: 9 fail on the old code and pass on the fix. Screenshots `tests/screenshots/page-number-start-zero-numeric.png` and `tests/screenshots/page-number-start-zero-roman.png`.

  ```bash
  npm run test:e2e:page-number-start-zero
  ```

### Open Document... Opens The Dialog From Every Tab

- `Found By The Floating Contents Session, Fixed When The Writer Asked`: Open Document... in the save status popup did nothing while any ribbon tab other than Home was shown: Insert, Table, Tools, Page, View or Export. The Open & Load dialog was rendered inside the Home tab's block, of the ribbon and of the classic toolbar alike, so on every other tab it did not exist. The press was remembered all the same, and going back to Home later brought the dialog up on its own. The dialog now sits outside the tab blocks. `src/components/toolbar/ribbon.vue`, `src/components/toolbar/classic.vue`.
- `What The Writer Sees`: Open Document... opens the dialog whichever tab or classic menu is shown, and nothing comes up unasked on Home. The ribbon is unchanged: the dialog is drawn over the editor, never in the ribbon, and every tab's groups were measured at the same places and sizes before and after.
- `Test script`: `tests/e2e/open-dialog-every-tab.cdp.mjs` presses Open Document... with the mouse on each of the seven tabs and closes the dialog with its Close button. It opens a document file through From Local File with the Table tab shown, saves to the test's own storage server and opens that document from the server list with the View tab shown, and opens the dialog from the classic toolbar's Insert menu. It saves only under its own name, `pdoc-open-dialog-every-tab`, read from the popup's File Name field first, and deletes that document before the run and on every way out. Before the fix 11 of its checks fail and nothing is saved; after, all 35 pass. Screenshot `tests/screenshots/open-dialog-every-tab.png`.

  ```bash
  npm run test:e2e:open-dialog-every-tab
  ```

### The Time Since The Last Save Moves On, And Showing It Leaves Nothing Running

- `Found, Fixed When The Writer Asked`: the save status button and the popup show how long ago the document was saved. The words came from a helper the toolbar's template calls on every redraw, and each call made a new timer of 30 s that nothing ever stopped: two more timers with every redraw (measured: 9 became 49 after twenty clicks on the status button). The words moved on only when one of those timers fired, so with the popup open "2 seconds ago" stood for 30 s and then jumped to "32 seconds ago". There is now one clock for the editor, ticking once a second from the first time a time is shown, and the words for each time are worked out from it once, so a redraw starts nothing. `src/utils/time-ago.js`.
- `Found Next To It, Fixed With It`: each save read the time with `useTimestamp`, which keeps its value current with an animation-frame loop. Made outside any component, nothing stopped it, so every save added a loop running sixty times a second for as long as the page was open: measured 60, 180 and 302 calls a second after 1, 3 and 5 saves. A save now reads the time once. `src/components/index.vue`.
- `What The Writer Sees`: with the popup open the time counts on, 3, 9, 15 seconds ago, on the status button and in the popup alike, then minutes and hours. Nothing else changes.
- `Test script`: `tests/e2e/save-status-time-moves-on.cdp.mjs` saves to Local Storage with the mouse and keeps the popup open for 12 s. It then clicks the status button twenty times and saves twice more. It reads the words drawn and counts the intervals and animation-frame requests left running, through counters put on the page before the editor loads. Before the fix 6 of its 8 checks fail; after, all 8 pass. Screenshot `tests/screenshots/save-status-time-moves-on.png`.

  ```bash
  npm run test:e2e:save-status-time-moves-on
  ```

### The Save Destination Radios Stand In A Line

- `Found, Fixed When The Writer Asked`: the three Save Destination radios were drawn staggered. The radio group's own style is made for a row: it centres its radios across the line and puts 24px after each one. The popup lays the group out as a column, so each radio was centred across the popup and pushed 12px to the left, and the three, being of different widths, stood 27px, 44px and 0px in from the "Save Destination:" title. The group now starts each radio at the left edge, with nothing after it. `src/components/toolbar/index.vue`.
- `What The Writer Sees`: the three radios one under another, their circles under the start of the title. Checked at 1920, 1600, 1366, 1280, 1024, 978 and 800 px wide: the same at each, each radio on one line, the popup inside the window.
- `Test script`: `tests/e2e/save-destination-radios.cdp.mjs` opens the popup with the mouse at 1600, 1366, 1024 and 800 px. It measures where each radio and its circle are drawn against the title. Before the fix 8 of its 20 checks fail; after, all 20 pass. Screenshot `tests/screenshots/save-destination-radios.png`.

  ```bash
  npm run test:e2e:save-destination-radios
  ```

### The Save Status Popup Says "Saved at" Once

- `Found, Fixed When The Writer Asked`: the popup's second row is a label, `Saved at:`, followed by the time of the last save. The time was written with the words the status button uses on its own, `Saved at {time}`, so after a save the row read "Saved at: Saved at 2 seconds ago", and the same each time the popup was opened and the time drawn again. Italian and Russian doubled their words the same way. The row now gives the label and then the time alone. `src/components/toolbar/index.vue`.
- `What The Writer Sees`: "Saved at: 2 seconds ago" in the popup. The status button, which has no label, still says "Saved at 2 seconds ago".
- `Not Changed`: how the time moves on, which is the entry The Time Since The Last Save Moves On.
- `Test script`: `tests/e2e/save-status-saved-at.cdp.mjs` opens the popup with the mouse, chooses Local Storage, presses Save, and opens the popup again 8 s later. It reads the row as drawn. Before the fix 3 of its 6 checks fail; after, all 6 pass. Screenshot `tests/screenshots/save-status-saved-at.png`.

  ```bash
  npm run test:e2e:save-status-saved-at
  ```

### Capitalize Starts A Word Only Where A Word Starts

- `Found By The Test Track`: Capitalize started a new word after every character that was not a letter, and at the start of every run of text. So `don't` became `Don'T`, `3rd` became `3Rd`, `jum'at` became `Jum'At`, and a word with bold in the middle of it, `ja` + **`kar`** + `ta`, became `JaKarTa`. A word is now letters, the accent marks on them and digits; an apostrophe between two of those is inside the word, straight, curly or U+02BC. Each run is told the text before it in the same line, so a mark that starts or stops inside a word no longer starts one. `src/utils/text-case.js`, `src/extensions/text-case.js`.
- `What The Writer Sees`: `Don't Stop, It's The 3rd Time`, `Jum'at Ke-2, Qur'an`, and `Jakarta` with the same letters bold as before. From the same rule: `O'BRIEN` becomes `O'brien`, `4G` becomes `4g`.
- `Not Changed`: a hyphen, a space, a bracket or a quote before a word still starts one: `Trade-Off`, `Di-Phk`, `Anak-Anak`, `'Kutip'`, `Rock 'N' Roll`. The start of the selection is still the start of a word. UPPERCASE and lowercase are as they were. There is no Title Case.
- `Test script`: `tests/unit/text-case.test.mjs`, 12 tests, 4 of which fail before the fix. `tests/e2e/text-case.cdp.mjs`, now driven by the mouse and the keyboard: it types its own document, makes bold runs with Ctrl+B, selects with Ctrl+A and clicks the buttons in the selection bar. Before the fix 4 of its 22 checks fail; after, all 22 pass. Screenshot `tests/screenshots/text-case-capitalize.png`.
- `Details`: See [Change Case](./details/text-case.md).

  ```bash
  npm run test:unit:text-case
  npm run test:e2e:text-case
  ```

### Code In A Markdown Block Ends With Its Last Line

- `Found, Fixed When The Writer Asked`: markdown-it ends the content of every code block - fenced or indented - with a newline, and the code block kept it, so every code block in a Markdown Block was drawn with an empty line below its last line of code that the writer never typed. Only that one newline is dropped now, where the markdown is rendered. `src/utils/markdown.js`.
- `What The Writer Sees`: a code block in a Markdown Block ends with its last line of code. An empty line typed before the closing fence is the writer's and stays. Render Markdown, which uses the same renderer, makes its code blocks the same way.
- `Not Changed`: the source, which stays character for character as typed (adr/0012). A document saved before this has its Markdown Blocks drawn again from their source when it is opened, as any stale render is.
- `Test script`: `tests/e2e/markdown-code-last-line.cdp.mjs` writes a fence, an indented block and a fence ending in an empty line into a Markdown Block's source, and reads the drawn code and how far below its last line the block goes; then it reads the source back. While it runs, the first Server API URL is an address under `.invalid` and the second is taken away; both are put back at the end. Before the fix 6 of its 8 checks failed; after, all 8 pass.

  ```bash
  npm run test:e2e:markdown-code-last-line
  ```

### A Fence Takes A Language Name The Way It Is Usually Written

- `Found, Fixed When The Writer Asked`: the fence shortcut took only lower-case letters after the backticks, so ```` ```c++ ````, ```` ```C ````, ```` ```C# ```` and ```` ```python3 ```` followed by a space made no code block at all, and a name it did take was stored as typed - ```` ```js ```` made a block whose language picker showed `js`, a name its list does not have. `src/extensions/code-block/index.js`, `src/extensions/code-block/language-name.js`.
- `What The Writer Sees`: those fences make a code block in their language, highlighted, with the picker showing it. A name is stored as the picker lists it: `C` as `c`, `c++` and `CPP` as `cpp`, `C#` as `csharp`, `js` as `javascript`, and `python3` as `python`. The aliases come from the highlighter's own grammars, not from a list kept here.
- `Not Changed`: a name the highlighter does not know still makes a code block, under the name typed.
- `Test script`: `tests/e2e/code-fence-language-names.cdp.mjs` types each fence and a line of code on a fresh page and reads the code's class, the picker and the highlighting. While it runs, the first Server API URL is an address under `.invalid` and the second is taken away; both are put back at the end. Before the fix 8 of its 11 checks failed; after, all 11 pass.

  ```bash
  npm run test:e2e:code-fence-language-names
  ```

### Words Typed Into An Empty Chapter Heading Land In It

- `Found, Fixed When The Writer Asked`: typing `#` and a space made an empty level 1 heading, and the words typed next went into the paragraph below it; the heading stayed empty. `##` worked. The shortcut was not the cause: an empty line made a heading with the Title 1 card did the same. A level 1 heading's number, `BAB I` on a line of its own, is drawn as a block nobody can edit, and in an empty heading nothing followed that block on its line but the caret - a place Chrome will not type into, so it moved the caret into the next block first. `src/extensions/document-references/index.js`.
- `What The Writer Sees`: the words go into the heading, whether it was made with `#` and a space or with the Title 1 card.
- `Not Changed`: how a heading looks. While a heading is empty its number is drawn inline, ending in a line break, and measured against the block it stands in the same place at the same height - centred, left or right aligned, with a first-line indent. Once the heading holds text the number is a block again, exactly as before.
- `Test script`: `tests/e2e/empty-heading-typing.cdp.mjs` types `#`, a space and a title, makes a heading with the Title 1 card on an empty line and types, types `##` and a title, and compares a heading typed into its empty self with one made from a line already holding the same words. While it runs, the first Server API URL is an address under `.invalid` and the second is taken away; both are put back at the end. Before the fix 6 of its 9 checks failed; after, all 9 pass.

  ```bash
  npm run test:e2e:empty-heading-typing
  ```

### A Markdown Shortcut Works When Ended With Enter

- `Found, Fixed When The Writer Asked`: typing ```` ```cpp ```` and pressing Enter left a paragraph reading "```cpp" instead of making a code block, and the same was true of `~~~`, `#`, `##`, `-`, `*`, `+`, `1.`, `>` and `[ ]` followed by Enter; followed by a space, every one of them worked. Tiptap runs these shortcuts on Enter as well, but the columns extension's keymap is the editor's Enter everywhere, not only in columns, and it stands ahead of the plugins that hold them, so it split the line before any shortcut was asked. Enter now offers itself to the shortcuts first and splits the line as before when none of them applies. `src/extensions/columns/keymap.js`.
- `What The Writer Sees`: ```` ```cpp ```` and Enter make a cpp code block, `##` and Enter a heading, `-` and Enter a bulleted list, `1.` a numbered list, `>` a quote, `[ ]` a task list, in a column as well as outside one. Everything else Enter does is as it was: a line splits where the caret is, the line after a centred one is not centred, the paragraph after a heading is an ordinary paragraph, Enter three times inside a code block stays inside it, and an empty line in a column stays in its column.
- `Not Changed`: Enter was not simply taken away from the columns keymap outside columns. Measured, Enter then reaches Tiptap's own split, which copies the line's attributes into the new one - a centred paragraph's alignment, a heading's numbering profile into the paragraph typed after it - and makes a third Enter leave a code block.
- `Test script`: `tests/e2e/markdown-shortcut-enter.cdp.mjs` types each shortcut and Enter on a fresh page, types the lines that pin down what Enter did before - a split in the middle, after a centred line, after a heading, three times in a code block - and types into two columns made with the ribbon's Columns button. It checks what is drawn: the element the next words land in, its class and alignment, the code block's language and picker, and which column holds each line. While it runs, the first Server API URL is an address under `.invalid` and the second is taken away; both are put back at the end. Before the fix 9 of its 17 checks failed, every one of them a shortcut; after, all 17 pass. Screenshots `tests/screenshots/markdown-shortcut-enter-code-block.png` and `tests/screenshots/markdown-shortcut-enter-columns.png`.

  ```bash
  npm run test:e2e:markdown-shortcut-enter
  ```

### A Code Block Keeps The Language Its HTML Names

- `Found, Fixed When The Writer Asked`: the code block extension redefined its `language` attribute as `{ default: 'plaintext' }`, which dropped the upstream attribute's `parseHTML` - the part that reads the language from `<code class="language-cpp">`. What was left read only a `language` attribute on the `pre`, which this editor writes into its own files and nothing else does. So a fence in a Markdown Block, code copied from a web page and pasted, and a code block in a `document.html` written by hand or by another tool all arrived as `plaintext`, with no highlighting. The attribute now reads the `pre` attribute first and the `code` class after it. `src/extensions/code-block/index.js`.
- `What The Writer Sees`: ```` ```cpp ```` in a Markdown Block is drawn as cpp, with the highlighter's classes on its keywords. Pasted code comes in with its language, its language picker shows it, and its keywords are coloured. A Markdown Block saved while the bug was in place is drawn again from its source when the document is opened and gets its language back; the file has it from the next save.
- `Not Changed`: the stored markup. A code block is saved as before, `<pre language="cpp" theme="light" textwrap="true"><code class="language-cpp">`, and a document saved earlier opens with the language it had, because the `pre` attribute is still the one read first. Inside a Markdown Block nothing colours the highlighted words: how code looks there is still the Markdown Styles dialog's Code Block section.
- `Test script`: `tests/e2e/code-block-language.cdp.mjs` types its own document, writes two fences into a Markdown Block through its source, copies a code block from a page it opens in a second tab with Ctrl+A and Ctrl+C and pastes it with Ctrl+V, and opens a document file of its own through the Open dialog's file chooser, first checking that the page holds that file and nothing typed before it. Each case has code of its own, and both tabs are opened in front, since a tab in the background draws nothing in a headless browser. It checks what is drawn: the class on the `code`, the highlight spans, the colour of a keyword, the language picker, and the `pre` a save writes. While it runs, the first Server API URL is an address under `.invalid` and the second is taken away; both are put back at the end. Before the fix 10 of its 20 checks failed; after, all 20 pass. Screenshots `tests/screenshots/code-block-language-markdown.png`, `tests/screenshots/code-block-language-paste.png` and `tests/screenshots/code-block-language-open.png`.
- `For The Writer To Decide`: the paste replaces the clipboard - in a browser with a window, the computer's own - and the test does not put it back. It cannot be put back as it was: a page may read the clipboard only after the browser is told to grant it `clipboard-read`, and taking that grant back left the permission at `denied` where it had been `prompt`; and a page can restore only plain text, HTML and PNG. Dragging the code from the page into the editor would leave the clipboard alone and goes through the same parser, but it is not a paste.

  ```bash
  npm run test:e2e:code-block-language
  ```

### The Save Destination No Longer Says The Server Encrypts

- `Found, Fixed When The Writer Asked`: the Save Destination radio in the save status popup called the storage server `practicaldocs-server (Encrypted)`. Nothing there is encrypted: since adr/0005 a document is a plain folder - `document.html`, `settings.json`, `checksums.txt` and its `assets/` - that any ordinary tool can read. The label is now `practicaldocs-server`. Only the visible text changed: the radio's value and the `practicaldocs:save-target` key are as they were, so a browser that had the server chosen still has it chosen. `src/components/toolbar/index.vue`.
- `Checked`, in a private browser with the mouse: before the change the popup showed `practicaldocs-server (Encrypted)`, after it `practicaldocs-server`, and no line of the popup mentions encryption. Choosing Local Storage still hides the Server API URL fields, and choosing the server again brings them back and stores `practicaldocs-server`. No test script: the change is one label, and a test would only read back the words just typed. Screenshots `tests/screenshots/save-destination-label-before-popup.png` and `tests/screenshots/save-destination-label-after-popup.png`.

### Bad LaTeX In A Formula Shows As KaTeX's Red Error, Not As Plain Text

- `Found, Then Fixed When The Writer Asked`: the math extension was configured with `katex: { throwOnError: false }`, an option `@tiptap/extension-mathematics` does not have. It reads `katexOptions` and hands that to `katex.render`, so the setting never reached KaTeX. A formula whose LaTeX KaTeX cannot parse - `\frac{1}{`, say - made KaTeX throw, and the extension's own fallback put the bare source in the formula's place as plain text, in the colour of the text around it: inline it read as part of the sentence, as Block Math as a centred line of text, and nothing said the formula was broken. The option is `katexOptions` now. `src/extensions/index.js`.
- `What The Writer Sees`: bad LaTeX is drawn by KaTeX itself, in the same place: the source as typed, in KaTeX's error red, and hovering it shows KaTeX's parse error, for example "Unexpected end of input in a macro argument, expected '}'". This holds for the Mathematics dialog's Inline Math and Block Math and for `$...$` and `$$...$$` in a Markdown Block, which become the same formulas. LaTeX KaTeX can parse is drawn exactly as before: measured on an inline and a block formula, the drawn markup and its size are identical before and after.
- `Not Changed`: the red border `editor.less` means to put around a broken formula still never shows. Its rule is written for `.tiptap-mathematics.inline-math-error` and `.block-math-error`, while the formula's box is `.tiptap-mathematics-render`, and with KaTeX no longer throwing on a parse error the extension no longer sets those classes.
- `Test script`: `tests/e2e/math-invalid-latex.cdp.mjs` types its own document and inserts `\frac{1}{` through the Tools tab's Mathematics dialog as Inline Math and as Block Math, two good formulas the same way, and a Markdown Block holding the bad LaTeX inline and as display math. It checks what is drawn: KaTeX's error element, its text, its red, its parse-error tooltip and its size, and for good LaTeX the formula KaTeX built. Before the fix it failed 20 of its 30 checks, every bad formula drawn as plain text; after, all 30 pass. Screenshots `tests/screenshots/math-invalid-latex.png` and `tests/screenshots/math-invalid-latex-markdown.png`.

  ```bash
  npm run test:e2e:math-invalid-latex
  ```

### The Old Tests No Longer Reach The Writer's Browser, Server Or Documents, And Test What They Say

- `Asked For By The User`, after the regression run for the checksum found it, and then "test script memang harus bener" for all of them: sixteen old tests could reach what belongs to the writer. Some fell back to built-in addresses when none was given - the debugging port of whatever Chrome answered there, the editor's default storage server - and four of them started a Chrome of their own on that port when nothing answered. Some saved, or let the editor's autosave save, to whatever Server API URL the browser held. Four wrote to a hard-coded storage address under the names `a` and `main`. One cleared the browser's whole localStorage. Every one of them now takes its addresses from `CDP_URL`, `EDITOR_URL`, `STORAGE_URL`, `STORAGE_DATA_DIR` and `PAGINATION_DOC` as it needs them, refuses to start without them, per adr/0006, and starts no browser.
- `Saves Go Where The Test Says`: before the editor is used, the Server API URL is set - to the test's own storage server for a test that stores and opens documents, or to an address under `.invalid`, a name reserved never to resolve, for one that stores nothing - with the second Server API URL emptied and Save Destination the server. The tests that answer saves themselves (`autosave-blank-guard`, `document-stylesheet`, `page-number-persistence`, `profile-save`) caught only an address ending in `api/documents/save` and never looked at the second one; a save they miss now fails instead of reaching a server.
- `localStorage Comes Back Whole`: the tests put back only two keys, so the save's local mirror of the document (`document.content`, `document.json`, `document.snapshot`) - the copy that survives a crash - stayed overwritten by the test's own document. Each test now reads all of localStorage before it changes anything and puts all of it back at the end, through a tab whose writes are frozen.
- `Same Checks, Safer`: `document-assets-saveas`, `document-assets`, `autosave-blank-guard`, `markdown-styles-persist` (its Open dialog read the browser's server; now the test's own), `document-references`, `render-markdown`, `pagination-geometry` and `pagination-pdf-parity` (both open `PAGINATION_DOC`, which no longer defaults to the writer's thesis, from the test's own server holding a copy of it, so an autosave can only write the copy), `document-stylesheet`, `page-number-persistence`, `profile-save`.
- `Rewritten, Because They Tested A Format That Is Gone`: `test-real-server-save-load`, `test-e2e-full-workflow`, `test-clean-state-load` and `test-comprehensive-e2e` checked `.enc` files and a stored editor `snapshot`, which the storage server has not written since adr/0005, so they failed every time - after writing to the writer's server. Each keeps its intent against the current format: a save lands as `document.html`, `settings.json` and `checksums.txt`, with checksums that match; the profiles, the `BAB {number}\n` line break included, and the stylesheet composed from them come back exactly; a clean session numbers the headings with the profiles from the server. `test-comprehensive-e2e` is now driven by the mouse and the keyboard: the default title `file-identifier`, a document opened from a file, saved under a typed name, opened again from the server in a new page load and in a browser holding other profiles - its chapter heading measured each time as BAB I on its own line, 14pt, bold, 1.5 lines, 4em below, centred, Times New Roman - and New Document asking first. Its checks that could not fail are gone: it built the heading-number element it inspected, set inline styles and read them back, and set page sizes and read the same numbers back.
- `Rewritten, Because It Could Not Fail`: `test-real-dom-element-rendering` built its document but never put it in the editor, printed whatever heading the page had, and failed only if there was none. It now opens the document through the Open dialog's file chooser and checks the heading as drawn.
- `Checked`, on a browser whose Server API URLs both pointed at a second storage server: every test that ran left that server empty and the browser's localStorage byte for byte as it was. Two failures are older than this change and not hidden: `pagination-geometry` "changing the bottom margin repaginates" (the known real bug) and `page-number-persistence` "numbering is off before the file is opened", which fails identically in the version before this change.

  ```bash
  npm run test:e2e:document-assets-saveas
  npm run test:e2e:document-assets
  npm run test:e2e:autosave-blank-guard
  npm run test:e2e:full-cdp-audit
  node tests/e2e/test-real-server-save-load.mjs
  node tests/e2e/test-e2e-full-workflow.mjs
  node tests/e2e/test-clean-state-load.mjs
  node tests/e2e/test-real-dom-element-rendering.cdp.mjs
  ```

### The Save Status Shows Which Document Is Open: The Front Of Its Checksum

- `Asked For By The User`: the save status button at the top right shows the first 8 digits of the sha256 of the open document's `document.html`, after "Saved at ..." or "Unsaved", so it is plain at a glance which document is being worked on. They are the start of the `document.html` line in the document folder's `checksums.txt`, and of what `sha256sum document.html` prints there. Hovering shows the whole checksum. `src/components/toolbar/index.vue`.
- `Where It Comes From`: the storage server answers a save and a load with `documentSha256`, the sha256 of the bytes of `document.html` on disk - the file as it wrote it, after laying the HTML out, not the HTML the editor sent. A load hashes the file as it is now, so a `document.html` edited by hand since the last save shows its new checksum, while `checksums.txt` still holds the old one until the next save. `storage-server/documents.js`, `storage-server/server.js`.
- `When It Changes`: opening a document from the server and saving to it show the file's checksum. An edit leaves it alone until the next save, which shows the new file's. With two servers, it is the first one's, the one Open Document... reads. A save that wrote the file but is reported as an error - the second server failed, or images were missing - still updates it, because the file did change.
- `When There Is None`: a new document never saved, New Document, and a document opened from a file on this computer show no checksum, because there is no `document.html` behind them. A save to Local Storage writes no `document.html` and leaves the digits as they were. A storage server from before this change sends no checksum, and then none is shown: restart the storage server to get them.
- `Test script`: `tests/e2e/document-checksum.cdp.mjs`, driven by the mouse and the keyboard against a storage server of the test's own (`STORAGE_URL`), whose data folder it reads to compare (`STORAGE_DATA_DIR`): the first save, an edit, Ctrl+S, New Document, a `document.html` edited by hand and opened again, a save to Local Storage, and a file opened from this computer.

  ```bash
  npm run test:e2e:document-checksum
  ```

### A Click In The Contents Puts The Caret In The Heading, At Any Zoom

- `Found While Building The Floating Contents`, fixed when the writer asked: a click on a row of the document's own contents block threw `TypeError: TextSelection.create is not a constructor` - the selection was built with `new TextSelection.create(...)`, and `create` is a static method. The page scrolled, but the caret stayed where it was and the contents block stayed selected from the click, so the next key the writer pressed replaced the whole contents block. Now the caret goes to the start of the heading and the editor has the focus. `src/extensions/toc/node-view.vue`.
- `The Zoom`: the scroll target was the heading's `offsetTop`, which is measured before the zoom's `transform: scale`, so at 70% the page went past the heading and at 130% it stopped short. It is now the heading's distance from the top of the page canvas as drawn on screen, which carries the zoom. At 100% that is the same number as before, so the heading lands where it always did. Measured: the first line 23px below the top of the page area at 100%, 22px at 70%, 24px at 130%. The smooth scroll is unchanged.
- `Test script`: `tests/e2e/toc-click.cdp.mjs` types its own twelve-heading document, makes the headings with the heading cards, inserts the contents with the Insert tab's button and clicks its rows at 100%, 70% and 130%. It checks where the heading lands, where the caret is, which element has the focus, where the next letter typed goes, and that the page throws nothing. Before the fix it failed on the first click with the TypeError. Screenshot `tests/screenshots/toc-click.png`.

  ```bash
  npm run test:e2e:toc-click
  ```

### A Small Contents Floats Beside The Page, One Click From Any Heading

- `Asked For By The User`: a small contents in the bottom right corner, above the back-to-top button, so a long document can be crossed without going back to its table of contents. It lists every section heading - the number the numbering drew on it, its text and the page it is on - indented by level, and scrolls inside itself when the list is long. `src/components/container/floating-contents.vue`.
- `A Click Takes You There`: the heading's first line jumps to 40px below the top of the page area and the caret goes to its start, so typing goes where the writer is looking. Measured from the rendered line, so it lands the same at any zoom (checked at 100% and 70%). A jump rather than a smooth scroll: across a thesis the animation is only a delay.
- `Hide And Show`: a toggle with the contents icon, the same size as the back-to-top button, hides and shows it. Shown by default; the choice is kept per browser in localStorage `practicaldocs:floating-contents-visible`.
- `It Stays Out Of The Page`: it floats over the editor's background, never inside a sheet, and nothing of it is printed. At 1600px wide it ends 100px clear of an A4 sheet. In a short window it shrinks to fit between the top of the page area and its toggle. The empty part of its box lets clicks through to the page.
- `It Follows The Document`: it is rebuilt when a heading changes (on the editor's own `update` event, because `@tiptap/vue-3` tells Vue about the heading store only two animation frames later), when the engine announces new pages, and when the profiles change. Labels and pages are read the way the table of contents block reads them, so the two agree.
- `Test script`: `tests/e2e/floating-contents.cdp.mjs` builds its own twelve-heading document by typing and clicking the heading cards, then checks the rows against the headings and the sheets they are drawn on, the click at two zooms, a short window, hiding, and the choice surviving a reload. Screenshots `tests/screenshots/floating-contents.png`, `floating-contents-short-window.png`.

  ```bash
  npm run test:e2e:floating-contents
  ```

### A Second Server API URL: Every Save Writes To Both

- `Asked For By The User`: a second Server API URL under the first in the save status popup, empty by default. When it is filled, every save - the Save button, Ctrl+S, and autosave, which go through the same save - writes the document to both servers. Open Document... still reads the first server only.
- `Its Own List`: the second field has a list of the URLs used last under it, the same list as the first field's. A press in a list fills only the field above it. A save puts the second URL in the list too, under the first, so the server Open reads stays on top.
- `The Toast Names Both`, as the writer asked: "Document 'tesis8ag' saved to 192.168.18.44 and freemock.top." - host names only, no path. The port is added only when both servers share a host name, the one case where the names alone cannot tell them apart (`src/utils/server-names.js`).
- `When One Server Fails`: the save is reported as an error that names the server, and the document stays unsaved, so the next save tries both again. Measured: with the second server unreachable, the first still received the change and the message read "Saved to the first server only. Second server: Failed to save to server (...)". The same URL in both fields is one server, written once.
- `The Popup Scrolls`, asked for by the writer once two fields and two lists made it run past the bottom of the window: it is never taller than the viewport less 49px (it opens 41px down, plus its 8px offset) and scrolls inside. Measured in a 600px window: 551px tall, ending at 600, and the wheel brings its last button into view.
- `Images Go To Both`: whether an image's bytes travel is decided per server, as `ab3d834` made it, so the second server gets the pictures it does not hold.
- `Test script`: `tests/unit/server-names.test.mjs`, and `tests/e2e/second-server-save.cdp.mjs`, driven by the mouse and the keyboard against two storage servers of the test's own (`STORAGE_A_URL`, `STORAGE_B_URL`); what each server holds is read from its own API. `server-url-history.cdp.mjs` now reads the first field's list only, and gained a case for the short window. Screenshot `tests/screenshots/second-server-popup.png`.

  ```bash
  npm run test:e2e:second-server-save
  ```

### The Lockfile Is Tracked, So Every Machine Builds The Same Editor

- `Why`: `package-lock.json` had been ignored since the upstream code, so each machine resolved its own dependencies on the day it ran `npm install`. Compared on 2026-10-05, the Linux machine's lock and computer A's differed in 207 packages - among them `prosemirror-view` 1.42.2 against 1.42.6, the version that changed how a list item's marker maps to a position and broke pagination on computer A only.
- `What`: the lock written on computer A is tracked, the one every test of that day ran on, with its root version synced to 12.3.1 by `npm install --package-lock-only` (no package changed). Install from it with `npm ci`, which installs exactly what it records instead of resolving again.
- `Across Systems`: it records the Linux and Windows builds of every native package (esbuild, rollup, rolldown, lightningcss, oxc-resolver, oxfmt, oxlint). Nothing in it installs on one system and fails on the other; the only Linux-only entry, `@napi-rs/lzma-linux-x64-gnu`, is optional and skipped on Windows.

### The Server API URLs Used Last Are One Press Away, And The Popup's Buttons Are Large

- `Asked For By The User`: every press of Save or Open Document... in the save status popup remembers the Server API URL in use. Under the field, a list of buttons shows them, the one used last on top, five at most, never one twice. A press on a button puts its URL in the field. The list is kept in this browser's localStorage, as `practicaldocs:server-url-history`.
- `When A URL Counts As Used`: Open Document... always lists the documents of the Server API URL, so it always counts. Save counts only while the Save Destination is practicaldocs-server, because a save to Local Storage does not use the URL. Choosing a URL from the list only fills the field; it moves to the top when it is next used.
- `Large Targets`, as asked: Save, Open Document..., New Document and every URL button have 1em above and below their text (first built at 1.5em; the writer asked for less). A long URL wraps rather than being cut off.
- `A Grey Ground For The List`, as asked, so a remembered URL does not read as a second input field. It is the editor's container background, so it follows the dark theme too.
- `Version 12.3.1`: the writer's own bump rides along.
- `Test script`: `tests/unit/server-url-history.test.mjs` (the list rule, seven cases) and `tests/e2e/server-url-history.cdp.mjs`, driven by the mouse through the popup against two storage servers of the test's own (`STORAGE_A_URL`, `STORAGE_B_URL`), because Save writes. Screenshot `tests/screenshots/server-url-history.png`.

  ```bash
  npm run test:e2e:server-url-history
  ```

### The Export Dialog Warns About Browser Zoom

- `Reported By The User`: the PDF of `tesis8ag` exported through the tunnel had 88 pages for 81 sheets, with pages holding nothing but a page number.
- `The Cause Was The Browser Zoom`: that host was at 110% in Chrome, which remembers zoom per host. The same export printed 88 pages from a tab at 110% and 82 from one at 100%; an emulated display scaling of 1.1 still printed 82. Zoom lays text out at the zoomed size and fonts do not scale exactly, so the engine paginates one layout and Chrome prints another. At 100% the copy of the thesis printed 81 pages for 81 sheets.
- `Asked For By The User`: a warning beside the advice the dialog already gives. The Export PDF and Print dialogs now always say to keep the browser at 100% and use the editor's own zoom, and when the zoom can be seen they say how far it is zoomed and to save, press Ctrl+0, reload and export again.
- `How The Zoom Is Seen`: no browser reports it. `src/utils/browser-zoom.js` compares the window's outer and inner widths and reports a zoom only when what is left of the pixel ratio is a display scaling Windows offers, so display scaling and an open side panel are not called a zoom. When it cannot tell, it says nothing beyond the advice.
- `Test script`: `tests/unit/browser-zoom.test.mjs`, seven cases built from the two windows measured on the writer's computer. The dialog was checked in a tab of its own at 100% (no warning) and with a 110% window faked for the probe, because CDP cannot set Chrome's zoom. Screenshots `tests/screenshots/export-zoom-100.png` and `export-zoom-110.png`.

  ```bash
  node --test tests/unit/browser-zoom.test.mjs
  ```

### A List Item At The Foot Of A Page Moves Whole Again

- `Reported By The User`: on the build made on computer A, the pages of `tesis8ag` ran through the foot of the sheet from chapter 1.5 on, while the tunnel's build of the same source paginated the same document.
- `What Changed Underneath`: `prosemirror-view` 1.42.6 (2026-09-25) turned around how `posAtDOM` answers for a point outside a node view's content element. A point **before** the content - a list item's marker - now resolves to the node's **end**. `package-lock.json` is not tracked, so a fresh `npm install` picked it up on one machine and not the other.
- `Why It Broke Pagination`: the marker is the leftmost fragment of an item's first line, so it is what that line is anchored by. The break landed after the item instead of before it, nothing moved, and the solver gave up at break 10 with everything below it unpaginated (`no-anchor-below-the-last-break`).
- `The Fix`: a point outside the content element is resolved through the content element itself, which does not depend on which way ProseMirror's heuristic points. Both versions now give the same anchor.
- `Measured On A Copy Of tesis8ag`, at 100%: `settled`, 78 breaks, 81 sheets, no cut line, and the PDF has 81 pages. The unfixed build in the same conditions stopped at break 10 with 594 lines cut.
- `Test script`: no new test. `block-pagination` already catches it under 1.42.6 - 3 checks fail without the fix, 11/11 pass with it.

  ```bash
  npm run test:e2e:block-pagination
  ```

### The Layout Switch Says Page View And Web View Again

- `Reported By The User`: the status bar showed the raw key `layout.page` beside the character count, and the console warned that `layout.page` and `layout.web` were missing from the English messages.
- `Where They Went`: `ad026f6`, which added the layout timing to the status bar, wrote its two strings into the `layout` group of `en-US.json` by replacing the group instead of adding to it. `web` and `page` were deleted with no one noticing, because the Chinese messages still carried them.
- `Restored As Page View And Web View`, the English they had before and the meaning of the Chinese `页面视图` and `Web 视图`. The same words label the status bar switch and the two buttons under View.
- `Version 12.2.3`: the writer's own bump rides along.
- `Test script`: no test. Checked once in a tab of its own: the status bar reads `Page View`, and the console carries no warning for either key.

### The Status Bar Button Shows The Version

- `Asked For By The User`: the version, the same one `package.json` carries, beside (c) PracticalDocs in the same button.
- `One Source`: the button reads `version` from `src/utils/copyright.js`, which takes it from `package.json` - the same value the build banner and the console greeting already use. Bumping the package is the only step; nothing else has to be kept in step with it.
- `Version 12.2.1`: the writer's own bump rides along in this commit, as `12.1.0` did in `ab3d834`.
- `Test script`: no test. Checked once in a tab of its own: the button reads `PracticalDocs 12.2.1` on one line, 18px high. Screenshot `tests/screenshots/statusbar-version.png`.

### Pages Are Laid Out From One Measurement, In Steps, Two Seconds After You Stop

- `Asked For By The User`: could laying out the page run in the background. Two ways were offered - (A) cut the solve into slices, or (B) place every break from **one** measurement instead of measuring again after each break. The writer chose B, then asked for A on top of it.
- `B: Predict Every Break, Then Check`: the natural layout is measured once; every break is decided on a model of the lines, the lines below each break shifted by the height of its spacer arithmetically, as `adr/0026` suggested; the whole batch is applied; one more measurement compares every line with where it was predicted. From the first line that disagrees, the steps are rolled back and the old one-break-at-a-time loop takes over. The decision is `adr/0032`.
- `The Same Breaks, Far Fewer Layouts`: on a copy of a 53 sheet thesis, 51 breaks took **52 layouts and 2633 ms** before and take **2 layouts and 85 ms** now, and the two engines place identical breaks. The status bar read `Layout 136 ms` for opening the whole document.
- `A: The Solve Stops Between Batches`: a solve now pauses only right after a batch is applied, where the page is whole. A change made during a pause abandons that solve and the change's own solve replaces it; two solves never overlap. Measured on the writer's thesis, the solve holds the main thread for 56 to 110 ms at a time.
- `Reported By The User`: pages 55 to 57 of `tesis8ag` were wrong on screen and every page after them was off, while the PDF was right. **Not caused by B**: the old engine failed the same way on the same copy. A line with inline code in it was two lines to the engine, because the code's glyph box sits 1px above the text around it and fragments were grouped by their top. The engine placed a break in the middle of that line, the other half was left crossing the foot of the sheet, and the solver gave up. Fragments are grouped by **vertical overlap** now, at least half of the shorter one. The thesis settles at 80 sheets with no cut line.
- `One Range, Not One Per Text Node`: a CPU profile showed **5.2 s in `removeChild`**. Measuring created a new `Range` for every text node and every step of a binary search, and the browser updates every live range on every change to the page, so each solve made the next one slower. One shared range now, in `src/utils/measuring-range.js`, used by the engine and by the list item node view.
- `The Whole Open`: `Layout 1465 ms` on the thesis, where the old engine took 12858 ms and got it wrong.
- `A Break Inside A Table Ends The Batch`: a spacer in one cell does not move the cells beside it, so a prediction across it was measured 36px off.
- `The Wait Is Two Seconds`, as the writer asked: `RECOMPUTE_DELAY` is a fixed 2000ms, and "wait as long as the last solve took" is gone. This replaces decision 1 of `adr/0028`.
- `What The Engine Keeps`: `storage.solve` records `layouts`, `rollbacks`, `at` (the break positions) and `unanchored` (the last things the solver could not place), so the next fault can be read rather than guessed.
- `Test script`: no new test. The existing parity tests all pass on this engine - `pagination-pdf-parity`, `block-pagination` 11/11, `page-sections`, `page-sections-export`, `page-break`, `page-number-section`, `page-numbers-export`, `math-block-pagination`, `math-export-parity`, `toc-multipage-export`, `sections-same-paper-export`, `columns-never-split-export`, `markdown-math-align`, `markdown-code`, `list-marker-font` - and unit 208/208. Not checked: the PDF page count of `tesis8ag` against its 80 sheets.

  ```bash
  npm run test:e2e:pagination-pdf
  npm run test:e2e:block-pagination
  npm run test:e2e:columns-never-split-export
  ```

### A Paragraph's First Line Indent Stops At The Edge Of A List

- `Reported By The User`: setting First Line Indent to 2em on Normal Paragraph indented every bullet and numbered item too, and setting the list's own indent to 0 did nothing about it.
- `Markdown Renders A Spaced List As A Paragraph Inside An Item`, so the Normal Paragraph rule lands on the text of every list item as well. That is wanted for the font and the size - the marker beside the text already follows the same rule, deliberately - and wrong for the indent: a thesis body indents its first line, a bullet must not.
- `Why Setting The List To 0 Did Nothing`: it wrote `ul { text-indent: 0 }`, and the paragraph inside the item is what carries the text, so `p { text-indent: 2em }` won. The indent of a list's text is stated on that inner paragraph now, where it can win.
- `Where It Comes From`: List Item if that is set, then the kind of list, then **none**. Never from Normal Paragraph - a writer who has said nothing about lists has not asked for their bullets to be indented.
- `A Descendant Selector, Not A Child One`: in the editor a list item is a node view, so its text sits in `li > span + div > p` rather than directly in the `li`; the saved file renders the plain `li > p`. Measured on both - `li > p` styled the file and missed the screen entirely.
- `And Only When There Is Something To Say`: a document that sets no indent anywhere still gets no rule at all. The first attempt emitted one always, and the unit test that guards *nothing set means no rules* caught it - markdown renders as markdown until the writer asks otherwise.
- `Test script`: five unit tests on the rules themselves, and `markdown-styles-persist.cdp.mjs` grew a case that sets the indent through the dialog with the mouse and measures both paragraphs. Seen failing with the rule removed, the bullet reading 28px where it should read 0.

  ```bash
  node --test tests/unit/markdown-styles.test.mjs
  npm run test:e2e:markdown-styles
  ```

### Markdown Styling Is Kept When The Document Is Saved, And Applied When It Is Opened

- `Reported By The User`: the Markdown Styles dialog was useless - what it set was neither saved with the file nor loaded back.
- `Four Places, None Of Them Talking To The Next`: the editor's snapshot carried the settings, and after that nothing did. The save never sent them; the storage server's `settings.json` held page settings, profiles and assets and had no field for them; the read never returned them; and the Open dialog never put them in the snapshot it built.
- `And A Fifth, Which Is The One Worth Knowing`: on opening, the styling was applied **inside the branch that only runs when the document carries a non-empty profile list**. A document styled through the Markdown Styles dialog and nothing else therefore opened with none of it, even once the other four were fixed. Markdown styling is its own group beside the profiles, as the code says in three places; it is applied on its own terms now.
- `The Dialog Itself Was Never Broken`: its fields commit on Enter or on losing focus. A value typed and left sitting in the box is not a setting yet, which is easy to mistake for the fault being reported.
- `Test script`: `markdown-styles-persist.cdp.mjs`, 8 checks. The dialog is driven with the mouse; the document is written to the storage server under a name of the test's own and deleted at the end, because pressing Save writes under the document's own name and a test must not write over the writer's work.
- `The Test Had To Reload The Page`, not merely empty it: clearing the content leaves this session's styling in place, so the document opened looking right for a reason that had nothing to do with what was saved - run against the unfixed editor, that check passed while the store held nothing at all. Reloading raises the browser's own leave-site dialog, which blocks every command sent over the wire until it is answered; the run did not fail, it stopped.

  ```bash
  npm run test:e2e:markdown-styles
  ```

### The Status Bar Says How Long The Page Took To Lay Out, And The Engine Stops Working While You Type

- `Asked For By The User`: they knew the pagination engine was heavy and wanted to know **how** heavy, in the bar at the foot of the window - with the condition that if the slow part was not `solve`, the measurement should go wherever the slow part actually was.
- `It Is Solve`: **1764 ms** on a 44 sheet thesis, measured directly. A sampling profile does not show it, because most of that time is the browser laying out the page rather than any JavaScript frame - it comes back spread across `(program)` and `(idle)`, which is how this went unnamed for so long.
- `Then The Measurement Found Something Worse`: typing five characters with 400ms between them cost **nine solves and 18.7 seconds** of blocked main thread, each solve slower than the last - 878, 795, 818, 1201, 1728, 2037, 1637, 2183, 2899. The debounce was 200ms, and a pause between two keystrokes is longer than that, so every keystroke bought its own solve; the confirming solve from `adr/0027` then doubled it. It is also why the toolbar felt slow - a menu cannot open while the thread is inside a solve.
- `The Engine Waits As Long As Its Last Solve Took` now, never less than the old 200ms and never more than two seconds. On a document where a solve is 30ms nothing changes. On the thesis: the same five characters cost **two solves and 1.6 seconds**, and **not one solve while the typing was going on**.
- `When It Says It, And Why That Is The Whole Trick`: a solve holds the main thread for its whole length, so a message raised when one starts cannot be painted until it has finished. Raised when the solve is **scheduled**, it appears on every keystroke and reads as a promise the engine has not kept - which is exactly what the writer reported. It is raised one painted frame before the work: announce, let the browser draw it, then take the thread.
- `A Hidden Tab Still Lays Out`: reaching for that frame with `requestAnimationFrame` alone stopped the engine dead in a tab nobody was looking at - measured, five characters typed and **no solve at all** twenty-five seconds later. A timer is used when the page is not visible.
- `The Number Is Work, Not Waiting`: the solves added together, not the wall clock from first schedule to settled. Counting the deliberate wait reported the thesis as 5888 ms where the work was 1601 ms, which would have made the fix look like a regression.
- `Test script`: `layout-timing.cdp.mjs`, 6 checks, real keystrokes, asserting the working state is actually seen and not only its result.

  ```bash
  npm run test:e2e:layout-timing
  ```

### Columns Are The Width Of The Page They Sit On

- `Reported By The User`, with the steps to see it: a portrait page, a page break, a landscape page, another break, a portrait page again - then insert columns on that last page. They came out as wide as the **landscape** page, running off the paper they were on.
- `A Mixed Document Is Drawn On One Canvas`, as wide as the widest sheet it holds, and the engine brings a block on a narrower page in with a margin of its own. A margin does not shrink a width of `100%`, which is read from the canvas - and the column container states `width: calc(100% + 16px)`, so it took the landscape width wherever it was put.
- `The Table Rule Already Knew This`: it takes `--pdoc-section-left` and `--pdoc-section-right` off its own width for exactly this reason, and has a comment saying so. The columns were never taught the same thing. They are now.
- `Measured`: on a page whose text column is 553px, in a document holding a landscape page 882px wide, the columns came out **898px**. They are **569px** now - the text column plus the 16px of their own padding, which is deliberately pulled back out so their text lines up with the text above them.
- `Test script`: `column-divider.cdp.mjs` grew Case D, 4 checks, 11 in the file. It builds the writer's own three sections and inserts the columns from the real menu with the cursor placed on the third page by clicking there. Seen failing on two with the fix removed, reading `columns 898px against a portrait text column of 553px`.

  ```bash
  npm run test:e2e:column-divider
  ```

### Columns Sit Edge To Edge, And The Divider Is Still Easy To Catch

- `Reported By The User`: dragging the divider between columns met an invisible margin. They asked for the margin to be nothing while the area the pointer may grab stayed as wide as it was.
- `It Was A 12px Gap` on the column container - empty band nobody had written and nobody could reach, which is this product's first principle broken in the plainest way. The space between the texts is the columns' own padding now, which sits inside a column and therefore belongs to it.
- `The Grabbing Area Never Came From The Gap`: it is a band measured around the column's edge in `findBoundaryPosition`. It was **asymmetric** - four pixels on the left of the edge and twelve on the right, reaching into the gap - so the divider could be missed from the left. Measured with the old code, a pointer 5px to the **left** of the edge caught nothing while 5px to the right caught it. It is the same width as before and centred on the edge now, so it catches from either side.
- `The Constant That Looked Wrong Was Right`: the stored width subtracts a constant that turns out to be the gap doubled. Replacing it with the padding measured from the box made **pressing** the divider jump further - 279 to 306 before, 285 to 327 after - so it was put back. How far a drag actually moves the edge varies from one attempt to the next, because of the next point, so no figure is claimed for it.
- `What Is Still True And Is Not About The Gap`: every column keeps `flex-grow: 1`, so a width written on one of them is a starting size the row shares out again. Pressing the divider still shifts the edge by some tens of pixels before any dragging. That behaviour predates this change and is left alone; the test says so in its own words rather than leaving the next reader to discover it.
- `Test script`: `column-divider.cdp.mjs`, 7 checks. The columns are inserted from the real menu and the divider is dragged with the mouse. Run against the old code it fails on four, including the gap and the left-hand edge of the grabbing band.

  ```bash
  npm run test:e2e:column-divider
  ```

### A Cell Draws The Sides The Writer Chose

- `Asked For By The User`: control over a table cell's borders. Every table came out as the same full grid, and a thesis rarely wants one - the house rule is a line above and below and nothing else, and an equation written as a table wants no lines at all, with the number in a cell of its own.
- `What Was There`: a Border Color entry that set `borderColor`, an attribute the cell schema never declared. It did nothing, and it had been commented out of both toolbars. It is replaced rather than repaired.
- `Each Side Is Its Own Attribute` - `borderTop`, `borderRight`, `borderBottom`, `borderLeft` - holding a CSS value rather than a flag, because a flag cannot say what the line looks like and a writer will want a thick rule above a total and a hairline between rows. `null` leaves the side to the stylesheet, so an untouched table is exactly as it was.
- `Written As An Inline Style, Which Is What Carries It`: the saved file and the exported PDF both take the cell's own markup, so nothing else in the editor had to be taught about borders.
- `Reading Them Back Is The Part That Bites`: the browser rewrites what it is given. Four sides all set to `none` come back out of a cell as `border-width: medium; border-style: none; border-color: currentcolor` - the shorthand, with not one longhand left to match - and asking the CSSOM for `borderTop` returns **empty**, because it cannot serialise that side in one piece. The three longhands per side are read instead. Before that, a borderless table drew its full grid again the moment it was reopened; the test caught it, the eye would not have, because it looked right until it was saved.
- `In The Toolbar`: Table > Cell Borders - All Borders, No Borders, Top and Bottom Only, and each side toggled on its own. It applies to every selected cell, so dragging across the table and choosing No Borders clears the whole thing.
- `Test script`: `cell-borders.cdp.mjs`, 8 checks. The cells are selected by dragging the mouse across them and the borders chosen from the real menu, as a writer does; only the fixture is set up in code. Seen failing on three with the attributes removed.

  ```bash
  npm run test:e2e:cell-borders
  ```

### The Engine Confirms Its Answer

- `Reported By The User`: opening their thesis paginated it wrongly from the early pages, and nudging the zoom up one step and back set it right. They had the remedy long before anyone had the cause.
- `A Solve Measures The Document As It Stands`: opening one changes four things that each move every line - the profiles and their stylesheet, the content, the numbering, the page geometry - and they land a tick apart. The driver debounces at 200ms and settles on whichever it happens to measure. Afterwards **nothing schedules another solve**: the document is no longer changing, so the first answer stands however wrong it is. The zoom nudge worked because changing the zoom asks for a solve.
- `Measured in a private window`, on 44 sheets, counting lines that cross the foot of a drawn sheet or sit in the gap between two: **47** as opened, **0** after one more solve that changed nothing else. A third solve agreed with the second.
- `Why It Took A Private Window`: a warm browser has the fonts, profiles and pictures cached, so they arrive before the first solve and it settles right. Three sessions of trying to reproduce this in an ordinary tab came back correct every time. A fresh session puts the arrivals in their worst order.
- `The Fix`: a solve compares its breaks with the previous solve's, and schedules another if they differ. Two that agree end it - one extra solve after a change, none while the document is quiet.
- `Three Fixes Built On The Same Reasoning Measured Nothing And Were Reverted`: re-solving when a web font loads, re-solving when the profile stylesheet is written, and one more solve at the end of opening a document. The last is the instructive one - asking at the end of opening is too early, it coalesces with the solve already scheduled, so it is the same wrong solve rather than a second one. See `adr/0027`.
- `Test script`: the suite is the guard, and the fault itself was measured through the interface with mouse events only - no `setContent`, no commands, the zoom pressed by its own button.

  ```bash
  npm run test:e2e:pagination
  npm run test:e2e:pagination-pdf
  ```

### A Picture Arriving Re-Paginates The Page It Landed On

- `Reported By The User`: opening their thesis paginated wrongly from the early pages, and nudging the zoom up one step and back set it right. They had found the remedy long before the cause.
- `The Remedy Is The Clue`: a zoom change re-solves. So the pagination was not wrong - it was **stale**. Something had changed the height of the page after the last solve, and nothing told the engine.
- `That Something Is The Pictures`: the engine re-solves when the document changes or when it is asked, and an image arriving is neither. `onLoad` set the image's own height and stopped there, so every line below it moved while the sheets kept the geometry of a page whose picture had no height yet.
- `Measured Through The Interface`, on a thesis of 44 sheets opened through the Open dialog with all fourteen pictures loading a moment after the last solve: **47 lines of text crossing the foot of a sheet or sitting in the gap between two**. After the fix, on the same document by the same steps: **0**, and pressing the zoom up and back changes nothing, because there is nothing left to correct.
- `The Fix`: the picture asks for a solve once it has taken its real height, the way the table of contents already does. The driver debounces at 200ms, so fourteen pictures arriving together cost one solve.
- `Test script`: the existing suite is the guard - this changes when the engine is asked, not what it answers. `page-sections`, `page-sections-export`, `pagination-pdf-parity`, `pdf-bookmarks`, `sheet-drift`, `document-assets`, `block-pagination`, `page-break`, `toc`, and `toc-boundaries` three times, all green.

  ```bash
  npm run test:e2e:pagination-pdf
  npm run test:e2e:document-assets
  ```

### The Sheets Are Drawn Where The Engine Solved Them

- `Reported By The User`: in a long document the pagination drifts further out of step the further down you read, and they had predicted this would happen.
- `Measured On Their Thesis`, 44 sheets: the drawn sheets lagged the geometry the engine had solved by **3px at sheet 6, 11px at sheet 24 and 21px by the last one**. Nothing was wrong with the solve - the sheets were simply painted somewhere else.
- `The Cause Is One Divisor`: every length the engine writes - a spacer's height, a sheet's box, a page number's place - is divided by the canvas scale on the way out, and that scale came from dividing a fractional rect width by `offsetWidth`, which is **rounded to a whole pixel**. On a canvas measuring 793.695px the divisor was 794, so the scale came out **0.9996** while the page's own transform was plainly `matrix(1, 0, 0, 1, 0, 0)`. Every length was 0.04 per cent short, and that error is not paid once - it accumulates down the document.
- `The Fix`: take the unscaled width from the computed style, which keeps its fraction and is unaffected by transforms. Measured again on the same 44 sheets, the drift is **0px on every one of them**.
- `Why It Looked Like Rounding And Was Not`: the sheet boxes are each rounded to whole pixels when written, which would wander by half a pixel and stay there. A wrong scale tilts every length in the same direction instead, which is what turns a rounding-sized error into a visible one by the end of a thesis.
- `Test script`: `sheet-drift.cdp.mjs`, 5 checks, its own synthetic document of 260 paragraphs. Seen failing on two with the fix removed - 7px of drift across 16 sheets, where the fixed engine reports 0.

  ```bash
  npm run test:e2e:sheet-drift
  ```

### Reverted: The Pagination Solver Measures The Whole Document Again

- `Reported By The User`: after the solver was taught to skip measuring blocks above the last break, loading their thesis paginated many pages wrongly from early on, and raising the zoom and putting it back to 100 per cent set it right again. They placed it on that change.
- `It Is Reverted`, and the reason is what could **not** be shown rather than what could: the fault did not reproduce here in any of the three load paths tried - a plain `setContent`, the same with the images really fetched from the storage server, and the document opened the way the Open dialog opens it, with its profiles and page settings. Across 44 pages every line sat inside its column, and the measurements before and after a zoom round trip were identical. With no reproduction there is nothing to defend the change with, and a correctness report from a real document outweighs a speedup measured on a synthetic one.
- `What Was Given Up`: about 25-30 per cent on a 48 sheet document, and nothing at all at 24 or 71 sheets. The profile says the dominant cost was never the measuring - it is the forced relayout after each break is dispatched, so a document of 71 sheets is laid out 70 times. That is the thing worth fixing, and `adr/0026` records it along with the coordinate boundary that measured slower than no skip at all.

### The Engine Leaves The Contents' Own Rows Alone

- `Reported By The User`: in their thesis, a gap opened between the DAFTAR ISI heading and the contents under it, and the exported PDF was empty after that heading until the page turned.
- `The Contents Is An Atom`: it holds text with line boxes the solver can measure, but no document position inside it. Measured directly on a contents of 31 rows: the line the solver chose was row 10, **497px** down the canvas, and the position it resolved to was the `toc` node, which begins at **239**.
- `So The Spacer Lands Before The Whole Block` carrying a height worked out for a line far inside it. The block does not reach the next column - it stops part way down this one. The contents then finds a row of its own straddling the foot of the column and pushes it, which makes the block taller, which overflows again. Caught on the user's document twice: a **295px** spacer between the heading and the contents with a **302px** gap inside it, and **580/281** at 200 per cent zoom. Both settled - the solve reported `settled` while the page read as empty.
- `Refusing The Break Is Not The Fix, And The Measurement Says So`: the solver then steps over the block, and `{"stopped":"no-anchor-below-the-last-break","breaks":0,"skipped":1}` is the whole document left unpaginated - the fault `adr/0022` was written about, met again. So these lines are not offered as break candidates at all. A block declares itself with `data-pdoc-self-paginating`, and the engine paginates around the height it settles on. That is the contract `adr/0022` promised, enforced on both sides for the first time.
- `What Is Not Claimed`: the bad state is **intermittent**. Six runs of the same document with the old code - three at each zoom - all came out correct, and a synthetic fixture of the same shape never showed it. What is certain is the mechanism, measured directly, and that a break anchored before a block with a height computed for a line inside it is wrong however rarely it fires. A test written to reproduce the symptom passed with the fix removed, so it was deleted rather than committed: a test that cannot fail is worse than none.
- `One Consequence`: lines below the contents now land exactly on column tops, and `toc-boundaries` read that as a fault - its band check takes an offset modulo the stride, and an exact hit comes back a third of a pixel short of a full stride rather than zero, flagging nine correctly placed lines. It treats a sub-pixel shortfall as zero now.
- `Test script`: the existing suite is the guard. `toc-boundaries` **three times**, as its own note asks, plus `page-sections`, `page-sections-export`, `pagination-pdf-parity`, `pdf-bookmarks`, `toc` and `block-pagination`.

  ```bash
  npm run test:e2e:toc-boundaries
  npm run test:e2e:pagination-pdf
  ```

### The Profile Strip Can Be Scrolled, And The Profile Popup Is A Grid

- `Reported By The User`: the strip of profiles in the toolbar had no usable sideways scrollbar, and the popup listed the profiles one per row - a column of fifteen, taller than the window.
- `The Bar Was Drawn And Then Clipped Away`: measured, the strip stood **66px** tall - 54 of content and a 12px scrollbar - inside a wrapper locked to **56px** with `overflow: hidden`. Every control in the ribbon row is 56px and the row clips vertically, so the wrapper cannot grow: the bar had to be made to fit.
- `What Made It 12px`: `scrollbar-width: thin`. Chrome ignores the `::-webkit-scrollbar` rules on any element that sets the standard property, so the 6px the file asked for was never applied. Without it the bar stands 8px, and the budget works out exactly - 4 of padding, 42 of card, 2 of margin, 8 of bar, 56 in total. The card's vertical margin went from 4px to 1px, which is what pays for it; the 2px at the sides is untouched, so the cards keep their pitch.
- `The Track Is No Longer Transparent`: a thumb on an invisible track says nothing about how far the strip runs, and the writer has to find the bar before they can drag it.
- `The Popup List Had No Styling At All`: the rule for `.block-cards-list` is nested under `.block-profiles-section`, which is not its parent in the template, so the list was a plain block and every card took a row of its own. It is a flex grid now, four across, stated as the width of exactly four cards rather than left to the popup - a popup that sizes itself to its content would re-wrap to a different count the moment a profile with a longer name is added.
- `Test script`: `profile-strip-layout.cdp.mjs`, 8 checks, asserting on the toolbar in an editor left as it opens. Seen failing on three with both fixes removed, including the row count reading `[1,1,1,1,1,1,1,1,1,1,1,1,1,1,1]`.

  ```bash
  npm run test:e2e:profile-strip-layout
  ```

### A Document File Opens Because It Carries A Document, Not Because Of Its Stamp

- `What Changed`: opening a file no longer checks the format name or the version number. Any JSON that carries document content opens, whatever it is labelled with - or whether it is labelled at all.
- `Why`: the core storage is the storage server now, so a file arriving on this path was as likely written by a script or another tool as by the Save button. Two stamps stood between the writer and a document whose text they could plainly see. Files written before the rename carried `umodoc`, which needed a second constant to keep readable, and that was only the case anyone had thought of.
- `What Still Refuses`: `content`. It is what tells a document from any other JSON, so a file with none is refused rather than opened blank - which would lose the writer's work behind a file that merely parsed. It says `This file has no document content.` now, instead of naming a field the writer never wrote.
- `The Other Stamps Are Defaulted, Not Demanded`: `editorVersion`, `savedAt` and the title fall back when missing. What is written out is unchanged - this editor still stamps its own name and version.
- `Test script`: `document-file.test.mjs` covers the loosening directly - a file stamped `umodoc`, one stamped `other`, one with no stamp at all, and a version from the future all open with their content intact, and `{"hello":"world"}` and `[]` are still refused. `document-references.cdp.mjs` no longer asserts the stamp on a round trip, only that the document comes back unchanged, which is what a round trip is about.

  ```bash
  node --test tests/unit/document-file.test.mjs
  npm run test:e2e:document-references
  ```

### A Cross-Reference Wears The Styling The Writer Gives It

- `Reported By The User`: a reference inserted into a sentence was always link blue and underlined, and applying a colour to it did nothing.
- `The Mark Was Never The Problem`: it reached the node and was carried on it. Probed on a live document, a reference carried `textStyle{color:#c00000}` and `bold`, and the page painted `font-weight: 700` - the weight came through - and `rgb(52, 128, 249)`, the primary colour, for the colour that did not. A mark renders as a span wrapping the anchor, and `.pdoc-cross-reference` painted the colour on the anchor itself, so it beat what the span passed down. Half of a writer's styling silently worked, which is why it read as arbitrary.
- `Print Copies Every Stylesheet On The Page`, so this was the exported PDF's colour too, not only the editor's.
- `What It Is Now`: a reference takes the styling of the text around it, and anything applied to it shows. It is a few words inside someone's sentence, not a piece of chrome - the product's first principle applied to the one element that was exempt from it.
- `What Stays`: a reference whose target has been deleted is still drawn in the error colour with a wavy underline, whatever the writer has applied. That is a fault to be fixed, not a choice to be honoured - the number it shows is stale.
- `Test script`: `cross-reference-styling.cdp.mjs`, 10 checks, its own synthetic document. Seen failing on three with the fix removed: the colour of its paragraph, the underline, and the applied colour reading `rgb(52, 128, 249)`.

  ```bash
  npm run test:e2e:cross-reference-styling
  ```

### An Image Loads When The Document Is Opened, Not When It Is Scrolled To

- `Reported By The User`: in a thesis with five images, only the first appeared. All five files were on the server and all five answered.
- `The Editor Is One Tall Scrolling Canvas`, and every image was rendered with `loading="lazy"`, so only the image near the viewport ever loaded.
- `Why It Is Worse Than A Missing Picture`: the pagination engine solves from measured geometry, so an image that has not loaded is an element in the flow whose height nobody controls - the product's first principle broken in the place it matters most. It also cost the writer a day of diagnosis: with four images rendering as nothing, a genuinely blank page and a page holding an image that had not drawn look identical.
- `Test script`: covered by the existing asset tests, which still pass - `document-assets.cdp.mjs` and `document-assets-saveas.cdp.mjs`.

### A Page Break With A Line Or Two To Spare Still Opens Its Section

- `Reported By The User`: exporting a thesis gave 29 pages where the editor drew 25, and PDF Bookmarks then refused to write - it compares the two counts before pointing a bookmark at a page, and rightly so, because writing them against a page map that no longer holds would send every one of them to the wrong page, quietly.
- `The Guard Was Right And Was Not Touched`: the mismatch was real. The user narrowed it themselves once the images rendered: it happens where a page break sits on a page that still has a line or two of room left, and in their document that is the breaks on pages iii and iv.
- `Only The Forced Branch Recorded A Section`: the solver takes whichever comes first down the page, a forced break or an overflow. When a page break sits near the foot of its page, the first line to overflow is the one the break itself pushes down - so the overflow is at or above the break and the **overflow** branch takes it. The break lands at exactly the position the page break opens, so the pagination itself is right; but `lastPos` then advances to that position, the break never matches `pos > lastPos` again, and the section it opens is never recorded at all. Instrumenting the solver settled it in one run: the trace of every `layout.open` call held one entry, for the last section.
- `Measured`: three sections and three sheets, and `storage.sheets` reported their sections as **`0,0,2`**. Section 1 owned no sheet. Nothing on screen showed it, because the two sections happened to be drawn on the same paper - and the geometry a sheet is drawn at comes from that same number, so a document where the swallowed break is the one that turns the page landscape would be drawn on the wrong paper too.
- `What The Export Made Of It`: a band is named per section, so the page name ran s0 -> s1 -> s0 -> s2. A change of page name is a forced break, so two of them fell where no section begins: **three sheets printed as five pages**.
- `The Fix Is In The Engine, Not The Export`: a forced break the overflow branch swallowed opens its section too. Fixing it where the answer is produced makes the screen right as well; naming the bands from their neighbours in the export was tried first, fixes only half of it, and measured far worse - all thirteen sweep variants collapsed to a single page - so it was reverted.
- `Test script`: `page-sections-export.cdp.mjs` grew Case C, 4 checks, 16 in the file. It **looks for** the condition rather than hardcoding a line count, since how many lines fill a page depends on the profile in effect, and it fails saying *the case tested nothing* if it cannot find one. Seen failing on three of its four checks with the fix removed: `sheet sections 0,0,2`, `3 sheets vs 5 pages`, `screen PPL vs PDF PPPPL`.

  ```bash
  npm run test:e2e:page-sections-export
  ```

### Each Section Prints On Its Own Paper

- `What Changed`: a document whose sections use different page sizes now exports with each section on its own paper - one PDF page per on-screen sheet, in that section's own text column, at full size. A landscape chapter in a portrait thesis comes out landscape. The export dialog no longer carries the warning that it cannot, because it can.
- `The Cause Was Recorded As One Sentence With An And In It`: *the canvas is as wide as the widest sheet, **and** Chrome scales a printed document down to fit its narrowest page*. Those are two claims, and which one does the work decides whether there is a fix at all. Separated by a spike - four standalone documents printed and measured with poppler - Chrome turned out **not** to scale a document to its narrowest page. It shrinks only when an element overflows the page it is printed on. The variant modelling the old export measured 0.707, reproducing the reported 70 per cent exactly; the variant whose only change is that nothing is wider than its own paper measured 1.000 on every page.
- `So The Rule Is One Line`: no element may be wider than the page it prints on. The canvas is cut to the **narrowest** sheet, each block is given its own section's column and its own section's left margin, and a block wider than the canvas simply overflows it - which prints correctly, and was measured doing so before anything else was built.
- `The Column Stays The Width It Has On Screen`: the page bands that carry the numbers are placed from screen measurements, so a block that broke its lines differently in the export would put every band on the wrong page.
- `And The Page Numbers Came Right On Their Own`: while a mixed document was laid out at one paper, the screen's page boundaries were not the export's and the numbers landed wrong - four of six right, measured. Each sheet being its own paper puts the two back in agreement, so nothing has to be predicted. The test asserts it now; it could not before.
- `Three Faults Surfaced That Had Nothing To Do With Paper`, all latent and harmless while there was only one page name, and together they turned six sheets into **thirteen** pages:
  - `The Wrappers Had No Page Name`: the root, the body, the canvas and the editor resolved to the default page, so the flow crossed from the default page to a named one and back. A change of page name is a forced break, so an unnamed element between two named ones is two of them. Measured before the fix: the landscape section's second page printed **portrait**, because the default page's paper is what that content landed on.
  - `A Band Is A Span, So The Paragraph Is Never Split`: a page boundary usually falls in the middle of a paragraph and that is where the band has to go. Written as a `div` it was invalid inside a `p`, so the parser closed the paragraph, emitted the div, and left everything after it as a **bare text node** - measured, 2076, 1130 and 2076 characters loose in the flow, with no section and no column, because a text node can carry neither an attribute nor a class. A `span` with `display: block` is valid there, so nothing is torn; the page number inside the band became a span too, which is the only reason the band had been a div. The band takes the width of the **column**, not the paper: a paper-wide box starting at the column's left edge hangs off the page by the left margin, measured as a uniform shrink to 0.865, which is 21 / (21 + 3.18) exactly.
  - `A Page Break At A Section Boundary Broke Twice`: its own `break-before` and the change of page name. The marker's own is dropped where the sections differ.
- `Test script`: `page-sections-export.cdp.mjs`, 12 checks over two cases. Every column is measured in points against the paper it belongs to - 415 pt portrait, 662 pt landscape - so a document that shrinks cannot pass. Seen failing on four before the fix, which is how many checks asserted the old compromise.

  ```bash
  npm run test:e2e:page-sections-export
  ```

- `Not Measured, And Only The Writer Can`: every number here was taken with Chrome's `printToPDF`. The Export button prints through Chrome's own print dialog instead, and that path has not been measured since the change.

### A Font Put On A Markdown Block Survives The Block Being Edited Again

- `Reported By The User, In Steps`: open a markdown block's source, set the font to Comic Sans, leave the block - it renders in Comic Sans. Open the source again, leave again, and it comes back in the editor's default.
- `The Rendered Half Is A View Of Its Source`: that is ADR 0012, and it is why leaving the source rebuilds the content from the markdown. The font picker writes a `textStyle` mark onto that content, so the writer's choice lived on the view and was thrown away with it, every time. Measured on the node: the mark present after choosing the font, and gone after the next edit.
- `What The Writer Applied Is Carried Across, What The Markdown Asked For Is Not`: a markdown block is selected whole, never partly, so a mark the writer applied covers all of its content. But so does a mark the markdown itself produced when the source reads `**all of it bold**` - and carrying **that** one over would mean deleting the asterisks no longer un-bolds anything. So the old source is rendered again and the marks it produces are subtracted; what is left is the writer's. Both halves are asserted, and the naive version - carrying every mark that covers everything - was seen leaving the text bold after the asterisks were deleted.
- `Test script`: `markdown-block-styling.cdp.mjs`, 11 checks following the reported steps, seen failing on two before the fix with the report in one line: *P in helvetica neue, expected Comic Sans MS*.

  ```bash
  npm run test:e2e:markdown-block-styling
  ```

- `Two Things About The Test Itself`, both of which would have let it pass against the bug. It reads the element that actually carries the text, because the mark renders as a span inside the paragraph and reading the paragraph shows the default either way. And it chooses a font that is **not** the editor's default, because a test expecting the default cannot tell a font that was kept from a font that was lost - which is exactly how the first attempt at this was written, and why it reported no fault.

### A List Numbers Itself In The Face Of The Text It Opens

- `Reported By The User, With A Photograph`: four numbered items, and the third one's number visibly bigger and heavier than the other three. Only that item contained inline mathematics. The number a list item opens with is part of the sentence; it was being set by something else entirely.
- `A List Is Rendered Two Different Ways`, and both were wrong in their own way. An ordinary list draws its own marker as a span. A list inside a markdown block is a real `<ol>` with a native `::marker`. Fixing one would have left the other exactly as reported.
- `An Ordinary List Took The Editor's Default Face`: the marker carried a font size taken from the item but no font family at all, so it fell back to whatever the editor defaults to - measured, a marker in PingFang SC beside text in Times New Roman. It takes the family and the weight now, from the same place it always took the size.
- `And Its Size Came From The Largest Thing In The Item`: the metric walked every text node in the item and kept the maximum, so a single formula set the size of the number. It takes the first line's own font instead - and where a line mixes fonts, the one most of its characters are set in, because the marker belongs to the prose rather than to the fragment.
- `The Photograph Was A Third Fault Underneath Those Two`: lines were grouped by their rect's `top`, and a fragment set larger sits on the same line but its box begins higher. So the formula was given a line of its own, that line sorted **above** the real first line, and the marker took its font. Lines are grouped by overlapping now. This is why one item in four looked different while the other three agreed.
- `A Markdown List Kept Its Numbers Behind`: `::marker` takes its font from the `li`, and the text a writer sees is a `p` inside it, styled by Normal Paragraph - markdown renders a spaced list that way. Style the paragraph and the text moved while the numbers stayed in the editor's default: measured, markers at 14px beside text at 22px. The generated stylesheet now writes a `li::marker` rule, following List Item where the writer has set it and Normal Paragraph otherwise.
- `Test script`: `list-marker-font.cdp.mjs`, 8 checks over both paths - the face, the size, an item carrying a much larger fragment, and the same for a list inside a markdown block. Seen **failing on five** before the fix, with the numbers that describe the report: a marker at 32px beside 18px text, and PingFang SC beside Courier New.

  ```bash
  npm run test:e2e:list-marker-font
  ```

### A Contents Longer Than A Page Paginates Itself

- `Reported By The User`: once the contents ran past the bottom of its page, the paging of the **whole document** went wrong - not only the contents. Measured on a sixty chapter fixture: **one** page break placed where nine were needed, and thirteen of a hundred and twenty lines left sitting in the margin bands of sheets two to nine.
- `Why The Engine Could Not Do It`: the contents is an atom node, so there is no position inside it for a break to be anchored to. The solver steps over a block it cannot break rather than abandoning the document - that is what `skipped: 1` means - but stepping over this one left it straddling a sheet boundary, and the next overflow it met was above its own last break. It stopped there, and everything below stayed unpaginated. `{"stopped":"no-anchor-below-the-last-break","breaks":1,"skipped":1}`.
- `So The Contents Does It Itself`: it pushes any row that would straddle the foot of a column down to the top of the next one. With no row crossing a boundary the engine finds nothing here to fix and carries on down the document. The same fixture now solves `{"stopped":"settled","breaks":10,"skipped":0}` with no line in any band. **This is the contents only.** A table too tall to break still stops the solver the same way, and that remains open.
- `The Arithmetic Starts From The Natural Layout`: the gaps already applied are subtracted from the measurement rather than cleared from the DOM to measure again. Clearing meant this and Vue were both writing `margin-top`, and the styles cleared for measuring stayed cleared whenever the answer came out unchanged and Vue saw no reason to patch. Measured: the same document settled on one run and straddled fourteen rows on the next. One writer.
- `And The Print Version Is Not The Screen One`: a gap is a screen measure. Print breaks the page itself and then honours the margin **on top of** its own break, so the document slid down and came out with a blank page at the end - 13 printed pages for 12 sheets, where the same document without a contents printed 11 for 11. In print the row asks for `break-before: page` and takes no margin at all.
- `Zoom`: everything measured comes back scaled and every length written is inside that same transform, so the gap is divided by the scale on the way out - the arithmetic that made every page spacer half its height at 50 per cent the last time something was drawn from these numbers. Asserted at 50 per cent, and seen failing there with the division removed.
- `Test script`: `toc-boundaries.cdp.mjs`, 17 checks in four cases - the table rule, a contents across two sheets, the same at 50 per cent zoom, and the exported PDF page for page against the screen. Every one of the three fixes in it was seen failing first, each by removing only its own line.

  ```bash
  npm run test:e2e:toc-boundaries
  ```

### A Heading Inside A Table Is A Styled Cell, Not A Section

- `Reported By The User`: they write a literature review as a table and style its cells with a profile of their own, and the contents filled up with it - the row numbers, the citations, the summary sentences, one entry each. Their own screenshot shows nine table rows between *BAB II Tinjauan Pustaka* and *BAB III Metodologi Penelitian*.
- `Why A Cell Is A Heading At All`: a profile carrying a heading level turns the block it is applied to into a `heading` node - that is how profiles work (adr/0007) - and a profile reaches every block a selection covers, cells included (adr/0013). Nothing was wrong with either decision. What was missing is that being a heading node and being a section of the document are not the same thing.
- `The Numbering Was The Worse Half`: the cells did not only appear in the contents, they **took section numbers**. Measured on a three column table of three rows: the chapter after it came out as the tenth sub-section of the chapter before, and every cross-reference to it moved with it. A cell now takes no number and consumes none, and it opens no sub-section either, so the first real sub-heading after a table carries on where the last real one left off.
- `One Rule, Read By Everything`: `src/utils/heading-scope.js` is the only place that decides what a section is. Four things read the heading store and every one of them was listing cells - the contents block, the **document map panel**, the editor's `getTableOfContents()`, and `collectOutlineEntries`, which is what the **PDF bookmarks** are written from. Fixing only the visible one would have left a reader of the exported PDF with a bookmark for every cell. They all read one function now, because the alternative is four copies of the same rule drifting apart.
- `What A Cell Keeps`: its profile and its whole appearance. Only its claim to be a section is refused. The table itself is still numbered, and so is a figure in one of its cells.
- `Test scripts`: `document-references.test.mjs` gains two unit checks - a cell takes no number, and a cell does not open a sub-section - both seen **failing** before the fix. `toc-boundaries.cdp.mjs` builds a document with a three row review table and asserts on all four readers of the heading store at once.

  ```bash
  npm run test:unit:document-references
  npm run test:e2e:toc
  ```

### One Control For Opening, Saving And Starting A Document

- `Four Buttons Said Three Things`: **Open JSON**, **Save to JSON**, **Buka / Load** and the status control sat within a few centimetres of each other, and the status control's own panel already offered *Save*, *Open Document* and *New Document*. Only the status control is left, and it is the way in to all three.
- `A Saved .json Was Never The Full File It Looked Like`: it carries the document's html, and after the document has been loaded from the server that html holds **urls** to the images rather than the images. Take the file to another machine and the pictures are gone. Dropping the button is not a loss of a working export; it is the removal of one that looked like it worked. `saveDocumentFile` is still part of the component API for an embedder that wants it.
- `The Green Button Is A Button Now`: 34px tall with 14px text, from 24px and 12px, because it is the only control in that corner rather than the last of four.
- `The Open Dialog Stopped Being Opened By Clicking A Button In The DOM`: `triggerLoadModal` found `[data-testid="open-json"]` and clicked it, behind an `if (btn)` guard - so the moment that button came off the toolbar, both the old Buka / Load and the panel's Open Document would have silently done nothing at all. The dialog's open state is a small shared composable, `src/composables/document-dialogs.js`, and the dialog is asked to open. `open-json.vue` now carries the dialog and no button; the dialog is teleported to the editor container, so it leaves no gap where the buttons were.
- `And The Dialog Fetches Its Own List`: it used to be refreshed by whoever clicked the button. It watches its own visibility instead, so every caller gets a current list without having to know to ask.
- `What Is Still Missing, And Was Missing Before`: there is no way to write a document out as one self-contained file with its images inside. A document **is** a folder on the server, so serving it as an archive is the natural answer, and it is not built.
- `And One Test Went With Them`: `save-file.cdp.mjs` asserted on the Open JSON and Save to JSON buttons and clicked Save to JSON three times, so nothing in it survives their removal. It was already failing before this - it waits for a download named from a document title the application deliberately rewrites - so what is lost is a red test for a button that is gone. `document-file.test.mjs` still holds the file contract.
- `Test scripts`: no check was added. Four tests reached the dialog by clicking the button that is gone; they go through the status control now, which is the path a writer takes. `document-assets` (17 checks) and `document-assets-saveas` (15) were run and pass, which is also what proves the panel's Open Document works. `pagination-geometry` and `pagination-pdf-parity` were driven against a throwaway fixture to see the dialog open and the document load, because both of them still open a stored document rather than building one.

  ```bash
  npm run test:e2e:document-assets
  npm run test:e2e:document-assets-saveas
  ```

### An Image Survives Being Saved Under A Second Name

- `Reported By The User`: make a document with an image, save it as A, reload the page, open A, save it as B, reload, open B - and the image is gone. B's folder held no image at all, and the document pointed into it, so every reader got a 404.
- `Why The Reload Is Part Of It`: the bytes of an upload are kept in a Map in `src/utils/document-assets.js`, which lives as long as the page does. Save A while the upload is still in that Map and the bytes travel with it, which is why the first save was always right. After a reload the document's images are urls into **A's** folder and nothing in the page holds their bytes, so a save to B sent the filenames with no data - and the server can only look for a named file in the folder it is writing, where it was not.
- `The Folder Being Written To Is Now Part Of The Question`: `collectAssets` takes the document id it is saving into, and the url of an image says which document's folder it came from. An image whose bytes are in a different folder is fetched from the url the page is already displaying and carried into the new one. There is no other copy to use.
- `And An Unchanged Image Still Travels Nowhere`: when the url already points at the folder being written, nothing is fetched and the asset is named by hash alone, exactly as before - so autosave on a document full of photographs still costs one request and no image bytes. The test measures this rather than trusting it: it counts the page's fetches across a save to the same name and requires the count not to move.
- `It Was Not Silent, But It Was Easy To Miss`: the server already answered with `missingAssets` and the editor already turned that into *Saved, but 1 image(s) could not be stored*. The document was saved, the warning was one message among several, and what the writer saw afterwards was a document with a hole in it.
- `Test script`: `document-assets-saveas.cdp.mjs`, 15 checks following the reported steps exactly - three separate page loads, the real Open dialog, the real save. It was seen **failing on six checks** before the fix and passing after. The bytes coming back out of B's folder are compared to the bytes that went in by sha256, because an earlier version of that same check compared a string-decoded body and could not have failed.

  ```bash
  npm run test:e2e:document-assets-saveas
  npm run test:e2e:document-assets
  ```

### A Test Types Into Its Own Tab

- `One Test Attached To The Writer's Tab`: `test-keystroke-typing` searched the browser for a page with `9000` in its URL and typed into whatever it found - the writer's editor, holding the writer's document. It creates a tab of its own now and closes it on every way out, waits for the editor to mount rather than assuming it has, and takes its endpoints from `CDP_URL` and `EDITOR_URL` with no fallback. It was never wired to an npm script, which is probably why nobody noticed.
- `Three More Would Have Exited 127 Eventually`: `page-numbers-export`, `pagination-pdf-parity` and `pdf-bookmarks` read the CDP endpoint with `fetch` and then called `process.exit`, which is what made `page-sections-export` report every check passed and exit non-zero on Windows. None of the three has crashed - the assertion needs a payload large enough to still be in flight - so this is prevention rather than repair. They read that endpoint with `node:http` and `agent: false` like the fourth.
- `And What Was Deliberately Left Alone`: 21 files carry the same teardown without ever printing a PDF, and the fault only surfaces with a large payload. 21 do not pin their viewport and do not need to - they type with `Input.insertText` and click with `element.click()` inside the page, and neither hit-tests, which is the only thing the viewport rule protects against. Both counts were measured before deciding, because the first reading of how much was broken was too wide twice over. No shared test harness: a change to one would move the verdict of 25 tests at once, and the real problem was four files.
- `Test scripts`: no check was added or changed. Measured here, each exiting 0 with the browser's tab count back at its starting value: `pdf-bookmarks` 21 checks, `page-numbers-export` 9, `test-keystroke-typing` 1 assertion. `pagination-pdf-parity` opens a stored document instead of building its own fixture, so it still stops at `DOCUMENT_NOT_ON_SERVER` on a clone without that document.

  ```bash
  npm run test:e2e:pdf-bookmarks
  npm run test:e2e:page-numbers-export
  node tests/e2e/test-keystroke-typing.cdp.mjs
  ```

### The PDF Export Tests Run On Any Machine

- `A Run That Passed Every Check Exited 127`: the CDP HTTP endpoints were read with `fetch`, which keeps its sockets alive after the body is read, and `process.exit` over a handle that is still closing trips a libuv assertion on Windows - `UV_HANDLE_CLOSING` in `src/win/async.c`. `page-sections-export` printed `RESULT: PASSED` and then died, so anything reading the exit code saw a failure. It reads those three endpoints with `node:http` and `agent: false` instead, which leaves nothing behind to close. The assertion is loud on Windows and silent elsewhere, but exiting over a closing handle was always wrong.
- `Two Other Ways Out Were Tried And Discarded`: awaiting the WebSocket's own close changed nothing - the sockets were `fetch`'s, not its. Setting `process.exitCode` instead of calling `process.exit` exited cleanly **and broke the failure path**: `finish` no longer halted the file, so a failing run printed `RESULT: FAILED`, carried on to `RESULT: PASSED`, and exited 0. Caught only by forcing a check to fail; a fix verified on the passing path alone would have shipped a suite that could not report a failure.
- `A Preflight That Asked The Wrong Question`: `page-sections-export` checked its tooling with `which`, which is not a question a non-POSIX shell can answer, and which only says a file of that name exists. On a machine carrying poppler's `pdfinfo` and xpdf's `pdftotext` it passed, then fell over three checks in with a usage dump - xpdf 4.00 has no `-bbox`. All three PDF tests now run the tool itself and require `poppler` in its version banner, reading the banner rather than the exit status because the two builds disagree about that too: poppler exits 0, xpdf 99.
- `Test scripts`: no check was added or changed. Measured here: `page-sections-export` 13 checks, `page-numbers-export` 9. `pagination-pdf-parity` still opens a stored document rather than building its own fixture, so it stops at `DOCUMENT_NOT_ON_SERVER` on a clone that does not have that document - unchanged by this, and still the debt it always was.

  ```bash
  npm run test:e2e:page-sections-export
  npm run test:e2e:page-numbers-export
  npm run test:e2e:pagination-pdf
  ```

### Page Size, Margins And Orientation Belong To A Section

- `A Section Is The Run Of Pages Between Two Page Breaks`: the first one is opened by the document itself and keeps its geometry in the document settings, exactly where it always was. Every later one keeps its geometry on the page break that opened it, so it travels with the content. A field left unset carries on from the section before it, which is what every page break in every document written so far says - so a document that sets nothing is laid out, saved and exported exactly as it was.
- `Every Page Break Has A Name`: four characters, drawn on the break's own line - `Page Break a3f9` - and quoted by the three menus that change page geometry, so before making a change the writer reads *Applied from page break a3f9 to page break k2wp*. A name is assigned on sight to a break that has none, and a break pasted or duplicated is renamed rather than left a twin.
- `The Engine Stopped Assuming One Page Height`: it worked from a single constant - a page plus the gap after it - so a document could only ever be one shape. Sheets are now built forward one at a time, each taking the geometry of the section it belongs to, and which section that is is learned as the solver walks down the document and takes each page break in turn. An assignment is keyed by the section rather than by the sheet, because the solver revises its answer as the content above a break is paginated.
- `The Sheets Are Drawn Now`: they used to be painted by a repeating gradient on the canvas, which can only repeat one geometry. They are elements, placed from the same layout the engine solved - so there is one answer to where a sheet begins rather than a painted one and a computed one that could drift apart. A narrower sheet is centred in the canvas, and the canvas is as wide as the widest.
- `One Column, So The Difference Goes On The Blocks`: a section drawn on different paper cannot be given a column of its own, so each of its blocks carries the difference from the first section as a margin. Nothing is emitted at all while every section is drawn the same way - no attribute, no inline style, nothing in the saved HTML.
- `Zoom Was Measuring In One Unit And Writing In Another`: everything the engine measures comes from `getBoundingClientRect`, which reports the zoomed box, while every length it writes is a CSS length inside the same transform and is not zoomed. At 50 per cent every spacer was therefore half the height it needed, and text sat in the margin band. Found by drawing the sheets, which made it visible; it had been wrong at every zoom but 100 per cent.
- `A Change Stops Where The Menu Says It Stops`: a field left unset carries the section before it on, which is what lets an untouched document behave as it always did - and it also meant that turning one section landscape turned every section after it, while the menu had just said the change ran only as far as the next page break. The break after the one being changed is now given, explicitly, the value it is already drawn at, for the fields being changed and only where it had none of its own. Sections beyond it inherit from that one, so pinning a single break stops the whole ripple. Both writes go in one transaction, so it is also one undo.
- `The Solver Was Being Told About Breaks It Had Not Reached`: measuring the forced breaks opened a section for every page break that happened to look column aligned, including ones far below where the solver had got to - and opening a section changes the height of every sheet after it, which silently invalidated breaks already placed. The solver then met an overflow above its own last break, could not anchor it, and gave up, leaving the rest of the document sitting in the margin band. Measured on a real thesis: the last break at position 25541, the overflow it could not place at 23039. A section is opened only when the solver actually reaches that break.
- `And It Steps Over What It Cannot Anchor`: a block the engine cannot anchor a break inside - a table, in the document that showed this - used to stop the solve dead and cost every page below it its pagination. It steps over the block instead, but only when stepping over actually gets somewhere. One block laid out badly is a much smaller wrong than the rest of the document unpaginated.
- `The Engine Says How A Solve Ended`: `settled`, `no-anchor-below-the-last-break`, `ran-out-of-sheets`, and how many blocks it stepped over. A solve that gives up looks exactly like one that finished, from outside - that cost an afternoon once, and the test now asserts on it.
- `Test script`: `page-sections.test.mjs`, 13 unit checks on the section model - inheritance, an unreadable geometry, which section a position falls in. `page-sections.cdp.mjs`, 23 checks driving the real menu with real clicks: the names, a duplicated break, the line that says what a change covers, the rendered sheets after turning one section's paper, the round trip through saved HTML, and a document that sets nothing being untouched.
- `Export test script`: `page-sections-export.cdp.mjs`, 13 checks that build a document whose three sections each run to more than one page, export it the way the dialog does, and read the resulting PDF with `pdfinfo` and `pdftotext` - the page count against the on-screen sheet count, each page's shape against its section, and each page's trailing number against the one the screen gives it.
- `The PDF Does Not Change Paper Yet`: a landscape section prints portrait, and the export dialog says so before printing. Chrome itself can do it - a named `@page` rule per section and a `page` property on its blocks, measured working - but the canvas cannot. On screen every sheet is drawn on one canvas as wide as the widest, and **Chrome scales a printed document down to fit its narrowest page**: with a landscape section in a portrait document that is 21/29.7, and everything comes out at 70 per cent, the text column included. Measured on the user's own thesis: a 14.6 cm column printed at 10.3 cm.
- `Two Earlier Readings Of This Were Wrong, And Both For The Same Reason`: first the export was called hopeless, when four on-screen sheets came out as three pages - that was the solver giving up, not the export. Then it was called done, when the page count and every page size came back correct - but nothing was checking the **scale**, and the whole document was 70 per cent. A test that measures only what you thought to measure will pass while the output is wrong. The export test now measures the printed text column in points and refuses anything shrunk.
- `What A Mixed Document Exports As Now`: the first section's paper throughout, at full size, in the document's own text column, one page per on-screen sheet. The canvas is put back to one page wide and the screen's centring insets are undone - both exist only on screen, and both are wrong on paper.
- `And What It Still Gets Wrong`: laying a mixed document out at one paper means the screen's page boundaries are not the export's, so the bands carrying the page numbers - which are placed from the screen's - do not all land where the screen puts them. Measured on a six page document: four numbers right, the two that came from landscape sheets wrong. The dialog says this too. It cannot be fixed from the export's end; the paper has to change first, and that needs the canvas to be the width of each page rather than of the widest.
- `And The Bands Will Have To Give Way When It Does`: the named `@page` route was measured working before the scale problem was found, and one thing will still be in its way afterwards. A numbered document turns its margins into real blocks in the flow and each one ends its page with `break-after: page`; under a named page that break fires and the page name is re-established after it, which is a second break - measured, six sheets came out as ten pages, four of them holding nothing but a number. Removing the bands' own break instead leaves the pages to be ended by the flow, which lands them a page adrift. Whoever makes the canvas the width of each page has to solve this at the same time.

  ```bash
  npm run test:unit:page-sections
  npm run test:e2e:page-sections
  npm run test:e2e:page-sections-export
  ```

### PracticalDocs

- `Everything, Not Only The Label`: the product is PracticalDocs, the package `@np_makin/practicaldocs`, the build `practicaldocs.js`, the CSS prefix `pdoc-`, the component `<practical-docs>`, the dev server path `/practicaldocs`, and the browser storage keys `practicaldocs:`. 184 source files, 13 icons and 15 stored documents.
- `The Documents On Disk Were Migrated`: `umo-` is written into every stored `document.html`, in the stylesheet and on the blocks it styles, so a document left alone would have opened with its profile rules matching nothing - all the text, none of the styling. `storage-server/migrate-class-prefix.mjs` rewrites them and recomputes the checksums. It reports what it would do and writes nothing until `--write`, and running it twice is a no-op. **A checksum that does not match is a warning, not a stop**: the point is to save the writer's documents, and a file edited by hand since it was saved is still one of them.
- `Old Files Still Open`: the JSON export format is `practicaldocs` now and the reader accepts `umodoc` as well, and a `.umodoc.json` name is not given a second suffix. A rename is not a reason to refuse someone's work.
- `What The Rename Broke, And How It Showed`: replacing `/umo-editor` with `/practicaldocs` also matched the closing tag `</umo-editor>`, which made `app.vue` fail to compile - and renaming the component to `PracticalDocs` left the tag `<pdoc-editor>` pointing at nothing, so the page mounted with no editor in it. Both were found by the suites failing at `NO_VUE_COMPONENT`, not by reading. The icons were missed entirely on the first pass: they are `.svg`, they paint their accent from `--umo-primary-color`, and they would have gone colourless in silence.
- `Upstream's Name Is Not Renamed`: `Umo Editor`, `Umodoc` and their URLs are protected through the whole substitution. This is a fork, the About panel says so, and `LICENSE` is untouched.

### The Editor Is Called PracticalDocs

- `The Product, Not The Plumbing`: the package is `@np_makin/practicaldocs`, the window title, the About panel, the welcome banner and the build output all say PracticalDocs, and the build is `practicaldocs.js`. What the reader sees is renamed; what files and browsers read is not.
- `Three Identifiers Deliberately Left Alone`: the `pdoc-` CSS prefix is in every saved `document.html`, `format: "umodoc"` is in every saved `settings.json` and is checked before a file is opened, and the `practicaldocs:` localStorage keys hold the open document and the profile list. Renaming any of them would break documents that already exist, for no gain the reader could see - they are identifiers, and nobody reads them. If they are ever to change it is a job of its own, with a migration.
- `And One More`: the dev server is still served at `/practicaldocs`. That is a URL, and changing it changes the address every test and bookmark points at. A separate decision, not a side effect of a rename.
- `The Credit Is Now Accurate`: the About panel said "Powered by Umodoc". This is a fork, so it says what it is - "Based on Umo Editor by Umodoc, MIT licensed". `LICENSE` still carries Umodoc's copyright and is untouched.
- `A Banner That Stops Inventing Facts`: `copyright.js` interpolated `pkg.author.url` and `pkg.homepage` straight into the build header, so a missing field would have printed the word `undefined` into every built file. An absent field now says nothing. `homepage`, `repository` and `bugs` point at `github.com/imakin/umodoc-practical`, which is where this code actually lives - the fields were never the problem, the old values were.

### An Exported Document Says What Language It Is In

- `It Said Chinese`: `<html lang="zh-CN">` was hardcoded in the print template, so every PDF this editor has ever exported declared itself Chinese. A screen reader believes that, and so does an accessibility checker. The default is `en-US` now.
- `And The Writer Can Say Otherwise`: the export dialog carries a Document language field. Any BCP 47 tag - `id-ID`, `en-GB`, whatever the document is actually in - because the set of languages a thesis can be written in is not this editor's to decide. The choice is kept on the page settings, so it is saved with the document and offered back at the next export rather than asked from scratch.
- `Read Permissively On The Way In`: a document saved before this field existed has none, and is opened as `en-US` rather than refused. That is the rule `validatePage` already learned the hard way with page numbers.
- `The Export Document Is Built When The Dialog Opens`: it used to be built at that moment and this change nearly moved it to the confirm button, which would have broken every test that reads what would be printed without pressing print - `pagination-pdf-parity` among them. It is built at both points now: once to be read, once more on confirm in case the language changed.

### PDF Bookmarks, Written In The Browser

- `A Second Door, Not A Replacement`: Export to PDF is untouched. Beside it is **PDF Bookmarks**: export as you always have, hand the saved file back, and the editor writes the outline, the page labels and the title into it. The file never leaves the machine, no server is involved, and nothing was added to `storage-server`.
- `Why This Was Thought Impossible`: `print.vue` gives the document to Chrome's print dialog and Chrome writes the file, so the editor never holds the bytes of its own export. That was read for a long time as "post-processing is impossible". It is a fact about the workflow, not a law - **if the writer hands the file back, the bytes are here**. See [experiment 0002](../AGENT/experiments/0002-pdf-outline-written-in-the-browser.md).
- `The Bookmarks Are The Document's Own`: level, title and number come from the same list the contents is built from, and the page from the pagination engine, so a bookmark cannot disagree with the contents or with the folio printed on the page. A bookmark reads `BAB I Pendahuluan` - the number included, because the writer set that template themselves and a bookmark reading `Pendahuluan` names a different thing. This is what Chrome's own `generateDocumentOutline` could not do: it takes titles from heading text alone, so every chapter would have read `PENDAHULUAN`.
- `Page Labels Too`: a PDF reader's page box shows `iv` for front matter and `1` where the body restarts, instead of counting sheets. The pagination engine already knew every sheet's numeral style and value; it now carries the style on the record so a second reader can use it.
- `It Refuses Rather Than Guess`: the writer chooses scale, paper and margins in Chrome's print dialog, and any of them moves where a heading lands. If the returned PDF has a different page count from the document, nothing is written and the writer is told why. Bookmarks pointing at the wrong pages would be wrong quietly, which is the worst way to be wrong.
- `In Place Where The Browser Allows It`: with the File System Access API the file the writer picked is rewritten in place - one file, no second copy to tell apart. Without it, the new PDF is downloaded.
- `Test script`: `pdf-outline.test.mjs`, 13 unit checks against a PDF the test builds itself - the tree, the label ranges, and the outline read back out of the bytes rather than trusted. `pdf-bookmarks.cdp.mjs`, 18 checks over the whole flow: the real export document, printed by Chrome, handed to the editor, and the result read for a real `/Outlines`. Only the file picker is stubbed, because it is browser UI.

  ```bash
  npm run test:unit:pdf-outline
  npm run test:e2e:pdf-bookmarks
  ```

- `Found On The Way`: every PDF this editor exports declares `<html lang="zh-CN">` ([print.vue:256](src/components/container/print.vue#L256), hardcoded), so screen readers and accessibility checkers are told the document is in Chinese. Not fixed here; it is a bug of its own.

### Nothing Is Numbered Unless The Writer Asks

- `A Table No Longer Numbers Itself`: an image never did, and a table did - invisibly, because `adr/0009` removed the caption element that once drew that number. The number was still consumed, so a caption paragraph given the table profile came out `Table 2` while the table above it silently held `Table 1`. A table is a container like an image now: what carries the number is the caption the writer wrote and gave a profile to. One rule for both, in one set.
- `The Built-In Profiles Are English`: `Tabel` and `Gambar` were the only two built-ins not in English, hardcoded beside `Page Number` and `Table of Contents`. They are `Table` and `Figure`, with templates `Table {h1}.{number}` and `Figure {h1}.{number}`, and the dialog placeholders follow. **A document that already stores its own version of either keeps it** - a saved profile list wins over the built-in one, which is what makes this safe for work in progress.
- `A Container Profile Applies To A Caption`: choosing the figure profile used to look for an image node and the table profile for a table node - neither of which is ever numbered. Both now apply to the blocks a writer types into, which is where the number goes.
- `Test script`: `document-references.cdp.mjs` pins the two container profiles to their built-in shape before asserting, because a profile list saved in the browser wins over the built-in one and a test must say what it depends on. The unit plan tests assert the same rule.

### A Test Closes The Tab It Opened

- `Three Tests Left Their Tab Running`: `browser.close()` drops the WebSocket and leaves the page open. Every run left one more editor behind, each with its own timers, and after a dozen of them Chrome was loaded heavily enough that a newly opened editor **would not mount at all** - which reads as a broken test rather than a full browser. Measured the hard way: fourteen editor tabs, and two suites failing for no reason of their own.
- `And One Left A PDF Preview`: exporting opens a tab of its own, so closing only the tab a test created still leaked one per run. `pagination-geometry` now records the pages that existed before it started and closes only what appeared since - tabs that were already there belong to the writer and are never touched.
- `The Unsaved-Changes Dialog Is Answered`: the editor blocks unload while a document has unsaved changes, so a test that navigates raises a real Chrome dialog that blocks the run and the browser with it. The two tests that navigate now accept it. The other route is better and is what the rest do: create a tab, and close it with `Target.closeTarget`, which asks nothing.

### A Cross-Reference Is Text In A Sentence, Not A Heading

- `It Carried The Heading's Line Break`: the default level 1 template is `BAB {number}` followed by a newline, and that newline is what puts the chapter title on the line below its number. A cross-reference to that heading copied the label verbatim, newline included, so writing `see BAB I for details` broke the line in the middle of the sentence. A reference takes the words, never the shape the heading gives them.
- `The Figure Model, Stated`: a figure is numbered because the writer gave its caption the figure profile, never because a node happens to be an image. The image is only the container. That was already how the code worked; nothing about it was written down, and the one test covering it asserted the opposite.
- `Three Stale Assertions Removed`: `document-references.cdp.mjs` had been red long enough that nobody read it. It waited for four automatic labels where only three are automatic, read a figure number from a `figcaption::before` that this editor never draws, and drove a table caption through `Insert > Caption`, a route `adr/0009` removed. It now asserts the model as it is: an image is **not** numbered unless asked, a caption given the figure profile is, and a table's number lives on the node because since `adr/0009` there is no caption element to draw it in.
- `What It Cost To Leave It Red`: the newline in cross-references was sitting behind those assertions the whole time. A suite with a red test in it cannot tell anyone they broke something, and this is what that costs.

  ```bash
  npm run test:e2e:document-references
  ```

### A Break Belongs Before The Block It Moves

- `Real Bug 1 Is Closed`: the oldest open fault - changing the bottom margin left text sitting in the margin band, 101 lines of it - was the same fault as the list one, in a second shape. `collectLines` adds a line for every `img, video, iframe, canvas, svg`, whose source is the element rather than a text node, and that branch of `positionAtLineStart` returned `posAtDOM(element, 0)`: a position **inside** the image node. A spacer anchored there is rendered inside the node view's own content, has no height, and moves nothing.
- `What The Engine Saw`: it chose to push a 230px figure to the next column, applied a 598px spacer, re-measured, and found the figure exactly where it had been - same line, same top, to the pixel. The next anchor was no further on than the last, so the solve stopped rather than spin. Everything below that point was never paginated. The page break that a writer would then add, further down, was never reached; that is why this looked like three unrelated bugs.
- `The Rule`: a break anchors before the block it moves, never inside it. Both element lines and text lines go through it now, and it walks out of every list structure the line also begins. See [adr/0016](../AGENT/adr/0016-a-break-anchors-before-the-block-it-moves.md).
- `Test script`: `block-pagination.cdp.mjs`, 11 checks - own fixture, no stored document. Case C is prose with a 300px figure in it, measured at four different bottom margins because which margin puts a figure across a boundary is a fact about the fixture rather than about the engine. Seen red first: the figure sat 97px past its column and stayed there at every margin.

  ```bash
  npm run test:e2e:block-pagination
  ```

### A List Longer Than A Page Is Paginated All The Way Down

- `The Break Was The Symptom`: the report was that a page break added on the second page of a long numbered list did nothing. It did nothing because **the solve had already given up**, several breaks earlier - everything below the first break inside a list had stopped being paginated, and the list simply ran off the sheet.
- `Why It Gave Up`: `posAtDOM` on a text node inside a list item's node view returns the position *before* the paragraph rather than inside it. That is not a text block start, so the anchor was left as it was and the spacer landed inside the item. A list item's marker is drawn beside its content rather than in it, so the text moved down and the marker did not - and the marker is a text node the engine counts as a line. That line could never move, so the same line overflowed every round, the next anchor was never past the previous one, and the loop stopped rather than spin.
- `A Break Belongs Before Everything It Begins`: the anchor now walks out of every list structure whose start it shares - out of the paragraph, out of the item, and out of the list when it is the first item. The marker travels with its text, and the solve gets past it.
- `Test script`: `block-pagination.cdp.mjs` (cases A and B), own fixture of forty items, and what is asserted is that no line of text sits below the bottom of its column, read from the engine's own geometry so the test cannot drift from it. Seen red first: three checks failed on the unpatched build, the document staying at three sheets when a break was added and item 30's text running 26px past its column.

  ```bash
  npm run test:e2e:block-pagination
  ```

### Numbering Continues, Whatever Is In Between

- `One Rule`: the number a list continues at is the last number at its own indent level, plus one. That is the whole of it. It does not ask what sits between the two lists - a paragraph, a table, a figure, a page break or a whole new chapter makes no difference, because none of those is a number at that level. The old rule looked for an ordered list that was a sibling of this one under the same parent, so the ordinary case in a thesis (a list, some prose, a figure, the list resumes) could not continue at all.
- `Every Level Counts As The Reader Sees It`: a numbered list inside a bullet list is indented once, the same as one inside a numbered list, so both are level 1 and share one count. A nested list continues from the nested numbers above it and never from the level above.
- `Both Actions Are Always Offered`: `Continue Numbering` and `Reset Counter` used to be greyed out whenever they would change nothing, which hid the one the writer wanted most of the time and gave no reason for it. They are always there now. A click that would change nothing still dispatches nothing, so the document is not marked unsaved for it - the no-op belongs in the command, not in the menu.
- `The Menu Says Where It Is`: the panel opens with `Indent level: N`, and `Continue Numbering` carries the number it would give - `Continue Numbering (3)`. The menu was also a column 100px wide, which cut every label in it; it is 260px now.
- `Indenting Asks The List The Item Is In`: it used to ask `editor.isActive('orderedList')` first, which is true for anything with an ordered list anywhere above it - a bullet list nested inside one included. It then ran the ordered-list command, which refuses a parent that is not an ordered list, and Tab did nothing at all. Measured on `1. Satu` with two bullets under it: indenting the second bullet, which has a sibling right above it to nest under, silently failed. The item's own context says which list it is in and which kind of item it is, so there is nothing left to guess.
- `The Panel Indents Too`: `Increase Indent` and `Decrease Indent` sit beside the level they change. Indenting moves the item into a different list and takes its node view with it, so the panel vanished on the first press; the item now asks for the menu at its new position and whichever node view lands there opens it, and the level in the panel updates as it goes.
- `Any Item Can Be Indented`: the first item of a list could not be indented at all, because indenting means nesting under the item above and there is none - so `a.` and `b.` could not be put under a `3.` that began its own list, and the button greyed out. A list may hold a list directly now, so indenting has three shapes and they are three cases of one idea: an item above means nest under it, a list above means join it, nothing above means become a list of one. The last two are one transform - `wrap` then `join` - and outdenting is `lift` into the list above, which returns the document to exactly what it was. See [adr/0014](../AGENT/adr/0014-a-list-may-hold-a-list.md).
- `An Empty Level Prints No Number`: `<ol><ol><li>` has a level 0 with no item in it. The composed marker shows only the levels that have one, so the item reads `1.` at its own level instead of claiming a parent number that does not exist. An empty parent item was rejected for the opposite reason: it would have put a number on the page that nobody typed, and consumed an ordinal, making every item after it one too high.
- `A Child Index Is No Longer An Item Ordinal`: a nested list is a child too, so the three places that counted children to get a number count items instead - an item's own marker, the segments above it, and the scan for the last number at a level. Splitting a list still wants the raw index and keeps it.
- `The Step Had To Be Drawn`: a nested list normally gets its offset for free from the marker column of the item holding it. With no item above there is no marker, so a list held by a list carries `padding-left` of its own, set to the marker plus its gap and measured against the classic shape - 25px against 26px. `--pdoc-list-nested-indent` overrides it.
- `Resetting A Count No Longer Rewrites A Sub-List`: choosing `Reset Counter` on item 4 turned `2.a` and `2.b` into `2.1` and `2.2`. Every start-value command walked the list and rewrote the `listType` of each list nested inside it, which nobody asked for - the writer was pointing at a level the change never mentioned. That walk is gone; a command asked to set a start sets a start. Changing numerals has its own route, `Number Type`, which touches the one list the cursor is in.
- `The Writer Owns What A Marker Says`: `2.a.` could not be made to read `a.`, and a marker that reads `a.` could not be made to compose the level above with its own. A list carries a numbering template now: `{number}` is its own value in its own numerals, `{parent}` is the marker of the level above already rendered by its template. The default `{parent}{number}.` is exactly what markers read before, `{number}.` gives `a.`, `{parent} {number}` gives `2. a`, and an empty template gives a marker that shows nothing - the same freedom the page number template has. It sits in the marker panel as `Numbering Template`, with the item's own marker previewed as it is typed.
- `Test script`: `list-numbering.cdp.mjs`, 47 checks in ten cases - own fixture, the marker menu opened by clicking the marker as a writer does, and what is asserted is the marker text a reader sees rather than the attribute behind it. Case C is the reported case itself: an item with sub-bullets, a paragraph with no numbering, then carrying on at 3. Cases E to H cover indenting - the nested bullet that could not be indented, the panel's own buttons, the first item of a list, and whether the two nesting shapes sit at the same indentation. Case I is the reported reset, seen red first with the removed walk put back in full: `2.a.` and `2.b.` became `2.1.` and `2.2.` exactly as reported.

  ```bash
  npm run test:e2e:list-numbering
  ```

### A Word In A List Is Not Cut In Half

- `One Declaration`: `.pdoc-list-item` carried `word-break: break-all`, which breaks between any two characters rather than only when a word cannot fit a line by itself. Prose under bullets and numbering came out cut mid-word - `latensi` as `la` and `tensi` - while the same prose in an ordinary paragraph was fine. It is gone.
- `Overflow Was Never The Reason`: `.pdoc-editor` already sets `overflow-wrap: anywhere`, which is inherited and breaks a token genuinely too long for the line and nothing else, and `min-width: 0` is what stops a long token pushing the flex row wide. Nothing was holding the layout together that needed a word cut.
- `It Also Put Word Wrap Out Of Reach`: the `wordWrap` extension emits nothing for its `normal` default, so an inherited `break-all` could not be turned off from the toolbar at all. List text answers to the Word Wrap control now, and `break-all` is available there for anyone who wants it.
- `Test script`: `list-word-break.cdp.mjs`, 26 checks - own fixture, every word measured through the rectangles of a Range over it, across all five alignments, with a plain paragraph of the same prose as the control. Seen red first: 11 checks failed on the unpatched build, cutting the same words the report named.

  ```bash
  npm run test:e2e:list-word-break
  ```

### A Page Break Carries A Whole Numbering Section

- `Every Setting, Not Two`: `At this page break` offered the count and the numerals. It offers the position, the chapter first page and a template of its own as well. Nothing had been stopping them: the break node already carried the fields and the engine already resolved all of them per section, so the capability had been sitting unreachable behind a panel that showed two of it. Only the chapter first page needed the model extending; the other two needed a control.
- `A Template Has Three States`: Follow the section before, or use one of its own - which may be empty. An input alone cannot say the difference between inherit and show-nothing, so the choice is explicit.
- `An Empty Template Prints Nothing And Keeps Counting`: Leave the template empty and those pages carry no number, while the pages after them come back with the numbers they would have had. It hides a folio rather than resetting a count, and the physical page the contents and PDF navigation read is untouched. The same freedom applies to the document's own template.
- `Test script`: `page-numbering.test.mjs` grew six checks, and `page-number-section.cdp.mjs` adds 12 - own fixture, opening the panel by pressing the Page tab and then the button, and measuring the drawn numbers move. It closes the debt item that said this panel was covered only by a throwaway probe.

  ```bash
  npm run test:e2e:page-number-section
  ```

- `Details`: See [A Page Break Carries A Whole Numbering Section](./details/page-break-sections.md).

### A Block Can Be Moved Between Two Profiles Of The Same Kind

- `The Click Handler Threw Before It Applied Anything`: Choosing a profile called `setParagraph()` on a block that was already a paragraph, which runs `clearNodes` over the selection and, at the end of a document, reaches the footnotes node and raises `Invalid content for node type footnotes`. The exception left the handler before the profile was applied, so a second block would not take a profile however many times its card was clicked, while the first usually would - a short document does not reach the trailing node. The type is only changed when it differs now, and applying the profile is outside the `try`.
- `An Indent Stored As A Length Was Never Emitted`: `Normal` held its first line indent as the string `2em`, and the generator read that field as a level number - `Number('2em')` is `NaN` - so no `text-indent` rule was written at all. `Normal` had no indent on screen, and moving a block to and from another paragraph profile looked exactly like nothing happening. A bare number is a level now, anything else is a length used as it stands.
- `Numbering Off Is Not The Same As Unusable`: A profile with numbering turned off dimmed its whole card to 0.7 opacity beside numbered profiles at 1, so the user's own paragraph profiles both looked unavailable. Body text is the ordinary case for numbering off. The subtitle still reads `(OFF)` - the fact survives - but only `Page Number` and `Table of Contents`, which genuinely cannot be applied to a block, stay dimmed.
- `A Paragraph Profile Has No Heading Level`: `addNumberingProfile` wrote `level: 1` onto every profile it created, including paragraph ones. It only writes a level for a heading now.
- `Every Profile Is In The Bar, And The Bar Scrolls`: The bar showed four cards and the rest sat behind the dropdown, so a profile in constant use could be out of sight. It holds every profile now, in a strip that scrolls sideways on plain CSS overflow, so wherever it is left scrolled is where it stays. The dropdown button was the width of its own 12px icon beside 68px cards and is 32px now, and the strip stops before it rather than running underneath. Measured: shift with the wheel scrolls it, a sideways wheel or trackpad gesture scrolls it, and there is a scrollbar to drag - but a plain vertical wheel does not.
- `A Profile Applies To Every Selected Block`: A profile applies to a block, and a block is a node of one of four types - paragraph, heading, image, table - wherever it sits. Not "a direct child of the document": a paragraph inside a table cell is a paragraph like any other, which is why the saved file carries the class on the `p` and not on the cell. Selecting several blocks and choosing a profile now styles all of them, including every cell of a table, where before only the block under the cursor was touched. The selection is read as ranges rather than as a start and an end, because a cell selection is several disjoint ranges. With a plain cursor, nothing changes.
- `Test script`: `profile-switch.cdp.mjs`, 32 checks in five cases, own fixture built from the user's real profile shapes, cards clicked with real mouse input, and the third case is the reported sequence itself - empty document, type, click, Enter, type, click. All three faults were put back and measured: 0px in both directions, 0.7 opacity against 1, and the second block stuck at 32px with the RangeError.

  ```bash
  npm run test:e2e:profile-switch
  ```

- `Details`: See [A Block Can Be Moved Between Two Profiles Of The Same Kind](./details/profile-switching.md).

### A Markdown Block Keeps Its Markdown

- `No Chrome`: A markdown block carries no label, no toolbar and no panel. At rest it is indistinguishable from the blocks around it, because nothing may occupy a line of the page that the writer did not write. Which mode a block is in is shown by an icon on its handle, the floating panel that appears on hover.
- `The Source Shows Because The Cursor Is There`: Put the cursor in a markdown block and it shows its markdown; move away and it shows the render again. No button. The swap is a view change and never a content change - swapping content on focus would make every cursor movement a transaction, mark the document changed with nothing typed, and fill the undo stack with steps nobody took. Expect the document to repaginate while a block's markdown is being edited, since the two states are different heights.
- `Change To Markdown, Change To WYSIWYG`: In the handle menu and in Home. Converting in takes the block's text as the source, so a paragraph reading `## Judul` that was typed as markdown by hand now renders. Converting out keeps the rendered content and drops the source. A block with no text, such as an image or a chart, is refused rather than quietly emptied. There is no `Insert > Markdown`: markdown is a mode a block is in, not a thing you insert.
- `The Source Is Stored, Not Consumed`: `Insert > Markdown` adds a block whose Markdown is kept in the document file exactly as it was typed, in a `pre` carrying `data-markdown-source`. The block renders automatically and a panel on it switches between `Rendered` and `Source`. Per block, so one document can be written partly in Markdown and partly in the editor. `Markdown > Render` still exists and still discards the source; this is the way to write Markdown you intend to keep.
- `The Render Is Real Content`: Not a box the view draws. Built as an atom, pagination cannot break inside it - `posAtDOM` maps every line to the node's own position, the solve stops, and everything after the block stops being paginated. Measured by building it both ways: 7 of 7 page breaks land inside the block as real content against 0 of 1 as an atom, and 0 lines outside their column against 45. It is also why a heading written in Markdown reaches the contents, is numbered, and is styled by the document's profiles.
- `One Editing Surface`: The rendered half is not typeable; the block is changed through its source panel. Two ways to change one block is how a stored value and its rendering drift apart with nothing to notice, which this project has paid for twice. The cost is that making one word bold means typing asterisks.
- `Math Is The Editor's Own`: `$...$` and `$$...$$` become `inline-math` and `block-math` nodes, drawn by the KaTeX the rest of the document already uses - one math renderer, not two. `It costs $ 20 and then $ 30 more` is not a formula, and an unterminated `$$` stays as typed instead of swallowing the rest of the document.
- `A Hand-Edited File Is Repaired From Its Source`: The source wins, so opening a document rebuilds any block whose rendering no longer matches it. The comparison ignores everything other extensions write onto a node after insertion - a freshly inserted `# Judul` came back carrying fourteen attributes where the Markdown had set one. Without that, opening a document would have rewritten every Markdown block and stripped the reference ids and numbering of everything inside them.
- `The Source Came Out One Narrow Column`: `.pdoc-node-view` is a flex container, so a child with no width shrinks to fit, and a textarea's content width is its `cols` attribute - 20 characters. The source opened about 160px wide against a 553px render, so a click opened it and the next click, landing outside the narrow box, closed it again, over and over. The flex sizing is pinned now, and the click that selects the block takes the event so the editor does not clear the selection a moment after it is set.
- `The Markdown Icon Is A Button`: Clicking into a block was not a reliable enough way to reach its source - setting a node selection makes ProseMirror focus its own DOM, which could land after the source had been focused, leaving the block open but unable to take a keystroke. Pressing the icon on the block's handle opens that block's source and puts the cursor in it. It holds for five seconds as a safety net; the moment the cursor actually lands the hold is cancelled and the ordinary rule takes over, so the source closes when the cursor leaves.
- `Markdown Styling Is Its Own Group`: `Home > Markdown Styles`, separate from the block style profiles and not in that list. A section for each kind of thing markdown produces - normal paragraph, headings 1 to 6, bullet list, numbered list, list item, inline math, block math - each with font family, size, weight, line height, top and bottom margin, alignment and first line indent, plus a nesting indent on the lists. Everything empty by default, so until a value is given markdown renders as markdown. Measured on the render: h1 53px against h2 27px, a paragraph at 15px with a 44px top margin and a 29px first line indent, inline math 40px, block math 56px top margin, a top level list at 0px and its nested list at 70px, and an ordinary heading outside the block unmoved at 19px.
- `Nesting Indent Starts At The Margin`: A top level markdown list sits where the paragraphs around it sit, not at the browser's own inset, and each level below adds one step.
- `Adding A Setting Later Is One Row`: `src/utils/markdown-styles.js` holds two tables - the sections and the fields - and the generator, the defaults and the dialog are all built from them. A new setting is one row naming its CSS property; a new section is one row naming its selector. A field marked block-only is not offered for inline sections, so an inline formula is never given a margin the browser would ignore.
- `A Markdown Heading Is Not Labelled`: `# Judul` renders as "Judul", never "BAB II Judul". It is still a heading, so the contents lists it, but it carries no label and consumes no number - two ordinary chapters with a markdown heading between them stay `BAB I` and `BAB II`. Content inside a markdown block takes no part in the per-block profile system, which is what keeps `numberingProfileId` to one writer.
- `The Style Fields Could Not Be Typed Into`: A TDesign input given a `value` prop is controlled - it renders that prop and nothing else - and the prop was only updated on `change`, which fires on blur. Every keystroke was overwritten as it was made, so the fields looked as if the keyboard was being ignored. They hold their own text now and commit when the field is left.
- `Test script`: `markdown-block.cdp.mjs`, 71 checks, own fixture throughout, including the conversion routes driven by real mouse input through the block handle. The pagination case was run against the rejected design and went red exactly where it should. Plus `markdown.test.mjs`, 9 unit checks, whose math assertions were seen red against the previous renderer.

  ```bash
  npm run test:e2e:markdown-block
  npm run test:unit:markdown
  ```

- `Details`: See [A Markdown Block Keeps Its Markdown](./details/markdown-block.md).

### The Profiles List Chooses; The Edit Dialog Sets

- `The Numbering Switch Left The List`: Every row in the Profiles dialog carried one, so a profile's numbering could be turned on or off from a list whose purpose is choosing which profile to open - the setting changed without the profile ever being looked at. The edit dialog already had the same switch, beside every other decision the profile makes, and it is now the only one.
- `The State Is Still Visible`: A profile with numbering off says `numbering off` in its details line, beside the target type, style and template already there. Removing a control should not remove the fact.
- `Test script`: `profiles-dialog.cdp.mjs`, 7 checks, own fixture, driven by real clicks through the block gallery arrow and the Manage Profiles bar. The edit dialog's switch is checked against the profile's actual state rather than against a label, because a switch that reflects nothing would pass a label check. Seen to fail on the unpatched build first.

  ```bash
  npm run test:e2e:profiles-dialog
  ```

- `Details`: See [The Profiles List Chooses; The Edit Dialog Sets](./details/profiles-dialog-chooses.md).

### The Table of Contents Points At A Real Page

- `Every Entry Said 1`: `getPageNumber` counted `.pdoc-page-node` elements and took the heading's index among them. Since ADR 0002 made pagination a set of decorations there is one such element for the whole canvas - a sheet is a region of one tall element, not an element - so every heading resolved to the same node and every entry fell back to 1. Wrong on any document longer than a page, and wrong since the pagination rewrite.
- `One Computation, Read By Both`: The engine already knows the sheet pitch, and `computePageNumbers` already turns a sheet into what the reader sees. The contents reads that now instead of computing a second answer. The driver publishes `pages` and `stride` on every solve and exports `pageOfElement`.
- `Published Even When Numbers Are Off`: The page a heading is on is a fact about the document. With numbering off an entry shows the physical page, because a contents entry has to point somewhere.
- `The Contents Is Told When Pages Move`: The driver emits `paginationChanged`. A page number changes without the document changing - a margin edit, a new page size, a page break inserted earlier - and nothing else would tell the view. Same fix, same reason, as `profilesChanged`.
- `Located By Its First Line, Not Its Box`: Measured on the fixture, the second chapter's box top is 2208px and its text is at 2377px with a sheet pitch of 1138px - the box on one sheet, the text on the next. A break's spacer can be anchored inside the block that follows it, and being a full-width block its rect comes back first. Text nodes only, and then the contents agrees with what the engine computes.
- `Entries Carry The Heading Number`: "BAB I Pendahuluan", not "Pendahuluan". Read from the rendered decoration, so the contents cannot disagree with the heading it points at. A template with a newline is collapsed to one line.
- `No Tree Lines, And Indentation Is A Setting`: The contents was a `t-tree`, which drew connector lines, an expand arrow, a hover tooltip and an indent of its own - none of it reachable. It is a flat list of rows now, and indentation is two fields on a new `Table of Contents` profile: which heading level indenting starts at, and how much each level after that adds. `0` gives a flat list.
- `Page Numbers Stay In One Column`: Indentation is padding on the row and the number is a fixed track at the right edge, so the number ends on the same edge whatever the indent. The row is `box-sizing: border-box`, without which the padding overhangs the container by exactly the indent and drags the number with it - measured at 1072px against 1044px before the fix.
- `Non-Block Profiles Are Shown, Greyed, And Say Why`: The gallery listed every profile, so clicking `Page Number` or `Table of Contents` stamped it onto whatever block the cursor was in - measured, the paragraph came away carrying `profile-toc`. Hiding them was the first attempt and was wrong the other way: the user looked for the contents profile in the one list that shows profiles and found a gap. They are listed, greyed and unclickable now, with `Only for Table of Content / Document Map` and `Only for page numbers` as hints. One guard covers both card lists and the dialog's `Apply to Active Block`.
- `A Built-In Profile Stopped Disappearing`: The `Table of Contents` profile was added as a built-in and could not be found, because opening a document replaced the profile list outright with whatever that document was saved with - and a document written before the profile existed does not mention it. `onCreate` merged; `setNumberingConfig` did not. Both go through `withBuiltInProfiles` now, and a saved list keeps every edit the user made.
- `A Map Says Which Contents Profile It Uses`: More than one can exist - a table of contents indented, a list of figures flat. The map carries a `profileId`, and the rule is: the profile it names, else the built-in that the picker calls Default, else any contents profile. A map naming a deleted profile falls back and keeps the name, so restoring the profile restores the map.
- `The Picker Is On The Map`: A document map is an atom whose rows are a view, so there is no text in it to select and no cursor to put inside it - the usual route of standing in a block and choosing a style is closed. Select the map and the bubble menu offers `Style`, listing Default and every other contents profile by name.
- `A Read That Wrote, And Hung The Editor`: Every Tiptap command dispatches its transaction whether or not it changed anything. `getNumberingProfiles` only reads a list and dispatched anyway, and the picker read it from a `computed` - so read, dispatch, state changes, read again. Measured at 9176 transactions in 2.5 seconds with the picker on screen, which froze the whole application, including menus that had nothing to do with it. The read commands set `preventDispatch` now, and the picker reads storage directly rather than going through a command at all.
- `Test script`: `toc-page-numbers.cdp.mjs`, 43 checks, own fixture with a forced page break, a numbering restart in lower roman, four indent settings measured on the rendered rows, an older document's profile list, and a second contents profile applied and then deleted. Plus `toc-indent.test.mjs`, 16 unit checks. Seen to fail on the unpatched build first - 16 of 24 on the first round, both discovery behaviours red when reverted one at a time, and the transaction count at 9176 with the dispatch put back - and to pass after.

  ```bash
  npm run test:e2e:toc
  ```

- `Details`: See [The Table of Contents Points at a Real Page](./details/table-of-contents-page-numbers.md).

### A Profile's Top Margin Works, And The Margin Panel Shows It

- `Top Margin Was Outranked, Not Ignored`: The rule was emitted correctly and lost in the cascade. `.pdoc-editor-content .pdoc-editor > * + *:not(.pdoc-floating-node)` scores three classes against a profile rule's two, and sets `margin-top` to a variable that resolves to `0`, so a profile's Top Margin was zeroed at every value. Measured in Chrome, not inferred.
- `Why Bottom Margin Worked All Along`: Nothing competes for `margin-bottom`. The container reset sets `margin: 0` on both, but at one class and one element it loses to a profile - so one half of the same field worked and the other did nothing.
- `The Gap Is A Default And Now Says So`: That rule is wrapped in `:where()` and scores nothing, so a profile that states a top margin wins and a block without one still takes the gap. Nothing moves on screen today, since the variable is `0`.
- `The Margin Panel Knew Only About Overrides`: It read `node.attrs.margin` alone. Since a profile became a CSS class, a block styled only by its profile carries no margin attribute, so the panel opened blank on a block that plainly had spacing.
- `The Panel Shows The Profile As The Placeholder`: `profile: 5em` under an empty field. Placeholder and not value on purpose - the field means "an override this block carries", and seeding it would make the next keystroke write a per-block override nobody asked for. With an override set, the override is the value and the profile stays visible underneath. The Bottom Margin presets highlight against the effective value.
- `Test script`: `profile-margins.cdp.mjs`, 13 checks, own fixture. It measures computed pixels at two different `em` values, checks a block with no profile top margin still takes the default, and opens the real panel by pressing its own arrow handle. Seen to fail on the unpatched build first - 5 of 13 red - and to pass after.

  ```bash
  npm run test:e2e:profile-margins
  ```

- `Details`: See [A Profile's Top Margin, and What the Margin Panel Shows](./details/profile-top-margin-and-margin-panel.md).

### Tables Carry No Text The User Did Not Write

- `The Composed Caption Is Gone`: A table rendered a `<caption>` holding the numbering profile's label pasted in front of the stored caption, so it read "Tabel 1: Ringkasan". The label half was not the user's text and the element was not editable in place, so it could be neither corrected nor removed from the page.
- `The Extra Row Fixed`: The table schema accepts only rows and nothing parses `<caption>`, so opening a saved document made ProseMirror wrap that text into a row of its own. A second path made it compound: a table with no caption wrote an empty `data-caption`, and the parse fell back to the caption element's text, promoting the automatic label into a caption the user was deemed to have written. Every save and load added one more row.
- `Old Documents Neutralised`: The table's parse rules now ignore `<caption>` outright, so a document already carrying one loses it instead of growing a row. The caption text in those documents is dropped, not converted - a caption that was really typed has to be typed again as an ordinary block.
- `Reference Identity Kept`: The table still carries its reference id, label and number, so a cross-reference to a table still finds it and still reads "Table 1".
- `Caption Dialog Is For Figures`: `Insert > Caption` is disabled with a table selected and the command refuses one, so a caption cannot be stored where nothing would render it. A table caption is written as a block above or below the table, styled and numbered by a profile, which is what `Tabel {h1}.{number}` was already for.
- `Test script`: `table-caption-removal.cdp.mjs`, 21 checks, own fixture. It measures the rendered table - row count, cell text, and every text node inside the table that is not in a cell - across three save and load round trips, then opens a document in the old format and requires the caption to disappear rather than become a row. Seen to fail on the unpatched build first - 19 of 21 red, the table growing to three, four and five rows across the round trips - and to pass after.

  ```bash
  npm run test:e2e:table-caption
  ```

- `Details`: See [Tables Carry No Text The User Did Not Write](./details/table-caption-removed.md).

### Readable Documents, Encryption Gone For Good

- `Encryption Removed Entirely`: All twelve stored documents were converted to folders, and the `.enc` files, the archive reader and `crypto-utils.js` were deleted. Nothing encrypts or decrypts any more. `migrate-legacy.mjs` performed the conversion and is kept for reference.
- `Readable HTML`: `document.html` was one line of 16,900 characters. It is now laid out one block per line with nesting indented. Only the gaps *between* block elements are touched: whitespace inside a text block is content, and `<pre>` is copied byte for byte.
- `Verified Not To Change The Document`: The formatted HTML parses to a byte-identical document - same node count, same text, same JSON. Formatting is idempotent, so a file that is formatted twice does not accumulate whitespace.
- `Test script`: `format-html.test.mjs` covers inline markup, code blocks, attributes containing newlines, void elements and idempotency.

### Document Storage: Plain Folders, Images Kept

- `Images Are Actually Saved`: Media was stored as `blob:` URLs, which are handles to one browser tab's memory. A document recorded an image's name and size and not one byte of it, and looked fine until the tab closed. Images are now written to disk beside the document.
- `A Document Is A Folder`: `document.html`, `settings.json`, `assets/` and `checksums.txt`. Every part can be read and edited with ordinary tools.
- `Relative Paths Are Real`: An image is referenced as `./assets/gambar1.1.png`, so opening `document.html` straight from its folder in a browser renders it with no server involved.
- `Encryption Removed`: It provided no confidentiality - an unencrypted copy was written beside every encrypted file, and the key was hardcoded in the source. What it did provide was integrity, now covered by `checksums.txt` in `sha256sum` format, verifiable with the standard tool.
- `Original Bytes`: No base64, no re-encoding, no renaming to a hash. Checksums decide whether a file needs rewriting, so an unchanged image survives autosave untouched.
- `Legacy Images Rescued`: A document carrying blob URLs from an older session has its bytes read back and stored properly on the next save, while that tab is still open.
- `Older Files Keep Opening`: `.enc` documents still load and convert on the next save. Incomplete stored page settings are filled from the settings in effect instead of failing validation, which also fixes documents that could never be opened at all.
- `Test script`: `document-assets.cdp.mjs` saves an image in one tab, closes it, and reads the bytes back in another, then opens the stored file from disk.

  ```bash
  npm run test:e2e:document-assets
  ```

- `Details`: See [Document Storage: Plain Folders](./details/document-storage-folders.md).

### Profiles: Chapter-Relative Numbering and Top Margin

- `Counted By Profile, Not By Node Type`: A caption is an ordinary paragraph carrying the figure profile, but the number came from the paragraph sequence while the template came from the figure profile, so the sixth paragraph rendered as "Gambar 6". Each profile now owns its own sequence.
- `Chapter-Relative Templates`: Templates accept `{h1}` through `{h6}`, the number of the enclosing heading at that level. `Gambar {h1}.{number}` gives "Gambar 1.1". Naming a heading level also restarts that profile's count whenever the heading changes, so the scope is declared by the template itself rather than by a separate setting. Available to every profile, not only figures.
- `Heading Style Does Not Leak Into Placeholders`: `{h1}` is always plain digits, so a chapter displayed as "BAB I" still yields "Gambar 1.1".
- `Images Are Containers, Not Numbered Blocks`: The image node no longer takes a number; the caption block the user applies a profile to does, exactly like a heading. The profile id automatically attached to image nodes in older documents is cleared on sync.
- `Duplicate Figure Label Fixed`: The label was rendered twice on images, once by a ProseMirror widget and once by a CSS `::before` on the same figcaption, printing "Gambar 1Gambar 1". The widget no longer covers images.
- `Top Margin In Profiles`: Profiles gained a Top Margin field alongside Bottom Margin, applied through the same paths: continuous sync, profile creation, profile editing, and applying a profile to a block.
- `Renamed`: "Numbering Profiles" is now "Profiles", and the template field carries a hint describing the placeholders.

### Page Breaks Now Match Export to PDF

- `Widows and Orphans Honoured`: On-screen page breaks drifted against the exported PDF by one line per sheet, cumulatively. The cause was not geometry - both use the same text column - but `widows` and `orphans`, whose initial value in Chrome is 2. Print refuses to strand a single line at the top of a page or leave one behind at the bottom; the engine did not care. It now reads the computed values of the block being broken and moves the break earlier when needed.
- `Verified Against A Real Export`: All six pages of a 10702-character thesis now match the exported PDF exactly, first line and line count. Rendering the same export document with `orphans: 1; widows: 1` reproduces the old, drifting breaks, which is what identified the cause.
- `Lines Merged Before Breaking`: Line fragments split across text nodes by marks are merged into one line box, so a break can no longer land inside a rendered line.
- `Test script`: `pagination-pdf-parity.cdp.mjs` renders the export document to PDF and compares the first line of every page against the corresponding on-screen sheet. The geometry test cannot see this class of bug: keeping text out of the margin band is necessary but not sufficient. Removing the widow and orphan handling fails four of six pages here and nothing else notices.

  Start Chrome with remote debugging enabled, then run:

  ```bash
  npm run test:e2e:pagination-pdf
  ```

- `Details`: See [Decoration-Based Pagination](./details/decoration-based-pagination.md).

### Visual Page View: Decoration-Based Pagination

- `Sheets On Screen`: The editor shows discrete sheets of paper. A long paragraph splits between its own text lines at the page boundary, and the band made of bottom margin, sheet gap and top margin holds no text. Measured on a 10702-character document: 0 of 183 text lines fall inside that band.
- `Bottom Margin Enforced`: Text no longer runs through the bottom margin into the next sheet, which was the visible symptom the previous engine never fixed.
- `ProseMirror Decorations`: Page breaks are `Decoration.widget` spacers rendered by the editor view. Nothing is injected into the contenteditable behind the view's back, document positions are untouched, and the spacers never reach the saved HTML, JSON or text.
- `Triggered, Not Observed`: Recomputation runs on document changes and on an explicit `refreshPagination()` command issued when page size, margins, orientation or zoom change. The engine never watches the DOM it writes to.
- `Margins Now Repaginate`: The page watcher was missing `margin`, so changing a margin left the old page breaks in place. It is included now.
- `Whole Sheets`: The canvas is padded out to a whole number of sheets, so the last sheet is drawn complete instead of ending wherever the text stops.
- `Print Unaffected`: Export builds its document from the live DOM and paginates through `@page`, so the screen spacers and the padded height are stripped before printing.
- `Known Limitation`: The line directly above a page break loses full justification, because a block-level spacer splits a justified paragraph into two anonymous blocks. Measured at 80-98% of column width on four of five breaks.
- `Test script`: `pagination-geometry.cdp.mjs` measures where text actually lands, plus editing, undo, margin changes, save-content purity and export purity. Fourteen checks.

  Start Chrome with remote debugging enabled, then run:

  ```bash
  npm run test:e2e:pagination
  ```

- `Details`: See [Decoration-Based Pagination](./details/decoration-based-pagination.md).

### Pagination Engine Switched Off Pending Rebuild

- `Runaway Render Loop Stopped`: `updatePagination()` rewrote the same DOM that its own `MutationObserver` watched, so the two fed each other permanently - about 50 scheduled animation frames and 195 observer callbacks per second on an idle document. Measured idle frames are now 0.
- `Phantom Scroll Space Removed`: `updatePageZoomHeight()` sampled `clientHeight` in the same frame the engine had just inflated with `marginTop` pushes, leaving the scroll container 6299px tall around 4904px of content. Scrolling to the bottom landed in over a sheet of emptiness that the mouse wheel could not climb back out of. The container now matches its content, and scrolling returns to the top.
- `Misleading Sheet Bands Hidden`: with nothing enforcing the page boundary, 23 of 183 text lines sat inside the painted bottom-margin and sheet-gap band. The bands are suppressed while the engine is off rather than drawn across live text.
- `Code Kept`: the engine is skipped through a `paginationEngineEnabled` flag, not deleted. Its line-level geometry (`TreeWalker` plus `Range.getClientRects()`) is what the decoration-based engine will reuse.

### Autosave Blank-Document Guard

- `Blank Autosave Blocked`: Autosave no longer writes an empty document to `practicaldocs-server`. Because autosave saves under the currently loaded document title, a blank editor could previously overwrite the stored file under that name and destroy it.
- `Strict Blank Test`: A document counts as blank only when it holds no text **and** consists solely of `doc`, `paragraph`, `heading`, `text`, and `hardBreak` nodes. Images, tables, code blocks, and horizontal rules are treated as content and still autosave. `editor.isEmpty` is deliberately not used, since numbering-profile attributes make it report non-empty on documents that hold no text.
- `Autosave Re-Arms`: `contentUpdated` is cleared even when a blank save is skipped, so the next real edit schedules autosave again instead of leaving it dead for the session.
- `Manual Save Unchanged`: Ctrl+S and the toolbar save button still save a blank document on purpose. Only the unattended path is guarded.
- `Test script`: `autosave-blank-guard.cdp.mjs` records whether a save POST is actually issued and what it carries, intercepting every request so the storage server is never written to.

  Start Chrome with remote debugging enabled, then run:

  ```bash
  npm run test:e2e:autosave-blank-guard
  ```

- `Details`: See [Autosave Blank-Document Guard](./details/autosave-blank-document-guard.md).

### Real-Browser E2E Audit & Comprehensive CDP Test Suite

- `Comprehensive CDP Audit`: `test-comprehensive-e2e.cdp.mjs`, `test-keystroke-typing.cdp.mjs`, `test-page-ruler.cdp.mjs`, & `test-visual-multipage.cdp.mjs` verify all user requirements in real Chrome:
  - **TEST 1**: Default title (`file-identifier`) and English UI audit.
  - **TEST 2**: Multi-file disk persistence (`a.enc` & `a.json` physical files).
  - **TEST 3**: Document load & computed DOM visual styling (font size, weight, line-height, text-align, margin-bottom, newline widget).
  - **TEST 4**: Incognito clean-state session & localStorage profile preservation.
  - **TEST 5**: Visual computed line-height, text-indent (`2em`), and New Document confirmation modal.
  - **TEST 6**: Page Settings custom margin-to-page ratios across A4, Letter, and A3 sizes.
  - **Keystroke Typing**: Real Chrome typing test verifying text is never deleted or reverted during typing.
  - **Multi-Page Pagination Audit**: Real Chrome audit verifying 0 text blocks overlap margin gaps in multi-page documents (e.g. `tesis3.json`).

  Start Chrome with remote debugging enabled, then run:

  ```bash
  node tests/e2e/test-comprehensive-e2e.cdp.mjs
  node tests/e2e/test-keystroke-typing.cdp.mjs
  node tests/e2e/test-page-ruler.cdp.mjs
  node tests/e2e/test-visual-multipage.cdp.mjs
  ```

### Encrypted Local Storage Server & Save Target Selector

- `Local Storage Server`: `practicaldocs-server` Node.js backend listening on port 3001 with AES-256-GCM authenticated encryption.
- `Save Target Selector`: Toolbar status popup allows choosing between **Save to Local Storage Server** and **Download Local File**.
- `Title Reactivity & Filename Resolution`: Document title changes dynamically update file save targets (e.g. title `"a"` resolves to `a.enc` and `a.json`).
- `Multi-File Persistence`: Atomic disk writes creating `.enc` encrypted payloads and `.json` metadata snapshots.
- `Details`: See [Encrypted Storage Server and Multi-File Save/Load Architecture](./details/storage-server-and-multi-file.md).

### Change Case

- `Selection Bar`: Three buttons - `UPPERCASE`, `lowercase`, `Capitalize` - change the case of the selected text and leave its marks alone.
- `Details`: See [Change Case](./details/text-case.md).

### Documents Are Opened, Never Restored

- `No Automatic Reopen`: Reloading the editor no longer reopens the last document from browser storage. It starts empty, and opening a document is always an explicit act through Buka / Load. Restoring it made every reload begin from state nobody could describe, and left a stale title over an empty document - the case the autosave guard exists to catch.

### Block Style Profiles & Styling Restoration

- `Per-Profile Styling`: Custom font family (Google Fonts auto-loader), font size, font weight, line height, bottom margin, first-line indent (`text-indent`), text align (`text-align`), and placement templates (`BAB {number}\n`).
- `Snapshot Profiles Persistence`: Fixed extension storage lookup (`getRefStorage`) so `snapshot.profiles` is 100% serialized into snapshot `.json` and `.enc` files.
- `Server Save Profiles Persistence`: `saveContent()` kept its own copy of the broken lookup, so every save to the storage server wrote `profiles: []` even after the snapshot path was fixed. It now uses `getRefStorage()` too, and `profile-save.cdp.mjs` measures the actual POST body so the regression cannot return unnoticed.
- `Toolbar Overrides Stick`: Line spacing and margins set from the toolbar now survive a sync, further typing, and a storage round trip, and applying a profile to the block clears them again. Verified end to end rather than inferred from the removal of the force-write.
- `Keystroke Typing Revert Fix`: Fixed margin string comparison preventing erroneous `setNodeMarkup()` calls on every keystroke.
- `Default Styling Attributes & Auto-Extraction`: Added out-of-the-box default styling attributes for all standard profiles (`Normal`, `H1`-`H6`) and auto-extraction from matching document nodes.
- `Modal Interaction & Feedback`: Modal auto-closes on save with instant success toast notification (`Profile saved successfully!`).
- `Backward Compatibility`: Full support for opening older document files without profile IDs or pre-attached attributes.
- `Details`: See [Block Style Profiles and Document Styling Restoration](./details/block-style-profiles-and-styling.md).
- `Profile Stylesheet & CSS Counter Numbering`: Profiles can now be generated as a CSS stylesheet with counters instead of inline styles repeated on every block, so a profile change is a rule change and a stored document renders its own numbering outside the editor. The editor now renders blocks by class from an injected per-editor stylesheet, and the sync no longer force-writes profile styling into node attributes, which is also the structural fix for toolbar line spacing and margins not sticking. A saved `document.html` now carries that stylesheet and renders its own numbering when opened straight from the folder; a heading dropped from 417 bytes to 118. Documents written by the old format are migrated on the next sync: an attribute or font mark that merely repeats its profile is dropped, one that differs is kept as the user's override. On the reference thesis this took 33 inline style attributes down to 2 and 58 derived numbering attributes to none, with rendering unchanged. `Details`: See [Profile Stylesheet and CSS Counter Numbering](./details/profile-stylesheet-and-css-numbering.md).

### Page Settings, Custom Margins, & Automatic Multi-Page Pagination

- `Page Numbers, On Screen`: Page numbers with sections anchored on page breaks - shown or hidden, positioned, formatted as roman/decimal/alphabetic, and able to restart or start at any value part way through the document. The physical page index stays 1..N so PDF navigation is unaffected. They reach the exported PDF too: for a numbered document the page margins become real blocks in the flow rather than invisible `@page` padding, which is the only way anything can be drawn in them. Controlled from `Page > Page Numbers`, and styled through the Profiles dialog like any other block. A page break ends a page and nothing else: it restarts the count only when told to, per break, so a document with a break at every chapter needs no numbering setup.
- `Manual Page Breaks On Screen`: A page break inserted by the user now starts a new sheet in the editor, not only in the export. Two causes: the pagination engine never read `break-before: page`, and the print stylesheet failed to zero the break element's margins because the base rule marked them `!important`, which pushed the first line of every page after a break down by 30px in the PDF only.

- `Automatic Pagination Engine`: Two-pass layout engine measuring block element bounds (`offsetTop`) and automatically pushing blocks extending past `pageEnd` to the top of the next page content area.
- `Visual Page Sheet Boundaries`: Dynamic `--pdoc-page-content-height` calculation, header zone boundary line, footer/page-numbering zone boundary line, and 16px sheet-separation gaps between pages.
- `Paper Size Retention`: Margin edits maintain standard paper sizes (A4, Letter, Legal, A3) without converting to Custom or zeroing out margins.
- `Margin Popup CSS Units`: Flexible `<t-input>` supporting any CSS length unit (`0.25em`, `4em`, `12px`, `10pt`, `1.5cm`, `0.5rem`, `0`).
- `English UI`: Translated Page Settings confirm/cancel buttons and status popup controls to English.
- `Details`: See [Page Settings and Custom Margins Preservation](./details/page-settings-and-margins.md).

### New Document Action with Security Confirmation

- `New Document Button`: Added New Document action with TDesign confirmation dialog (`useConfirm`) preventing accidental data loss.

---

### Render Markdown Changes

- `Render Markdown`: Adds a toolbar dropdown for explicit Markdown rendering.
  - `Current Block`: Renders only the active ProseMirror text block.
  - `Entire Document`: Renders all document text after a replacement warning.
- `Test script`: `render-markdown.cdp.mjs` verifies both render scopes and undo through CDP.

  Start the editor and Chrome with remote debugging enabled, then run:

  ```bash
  npm run test:e2e:render-markdown
  ```

### JSON Document File Changes

- `Open JSON`: Validates and opens a `.umodoc.json` snapshot with unsaved-change confirmation and fresh undo history.
- `Save to JSON`: Downloads Tiptap content, the document title, and portable page settings as a versioned JSON snapshot.
- `Unsaved state`: Treats content, title, and saved page-setting changes as unsaved work until a save succeeds.
- `Media safety`: Warns before saving temporary `blob:` media URLs that cannot survive the browser session.
- `Public API`: Adds `getDocumentSnapshot()`, `openDocumentFile()`, and `saveDocumentFile()` to the editor instance.
- `Test scripts`: `document-file.test.mjs` verifies the file contract. `save-file.cdp.mjs` drove the browser workflow and was **removed** when the two toolbar buttons were, since it asserted on controls that no longer exist; it had also been failing on its own, expecting a download named from a title the application now rewrites.
- `Details`: See [JSON Document File Contract and Desktop Commands](./details/save-file.md).

### Automatic Numbering and Document Reference Changes

- `Heading numbering`: Adds automatic hierarchical numbers to headings.
- `Figure and table labels`: Adds independent automatic labels and editable captions.
- `Cross-reference`: Adds dynamic references that follow target renumbering and report deleted targets.
- `Citation`: Adds source-backed numeric citations using the existing footnote system.
- `JSON persistence`: Preserves stable IDs, numbers, captions, citations, and cross-references in `.umodoc.json` files.
- `Details`: See [Automatic Numbering and Document References](./details/document-references.md).
