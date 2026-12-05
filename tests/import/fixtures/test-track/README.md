# Test-track's import fixtures

Made by the test-track session for its own check of the importer (2026-12-04), independently of the
importer's fixtures: `uji.fodt` is a hand-written flat ODT and `uji-html.html` an HTML page, both
saved by LibreOffice as the files beside them (`uji.odt`, `uji.docx`, `uji.doc`; `uji-html.odt`,
`uji-html.docx`). They go the other way from `make-fixtures.mjs`, whose .docx files are hand-written,
and hold Indonesian text, Letter paper with uneven margins and a header, a custom style, a list
starting at 4, captions written as text ("Tabel 1:"), a picture inside a sentence, special characters,
a footnote, a comment and a landscape section.

`uji2.fodt`, test-track's second set (for round 3), is a hand-written flat ODT, saved by LibreOffice as
`uji2.odt`, `uji2.docx` and `uji2.doc`. It holds outline numbering whose second level shows the first
level's Roman numeral (BAB I, I.1), captions numbered by sequence fields and a cross-reference to one,
lists, equations inline and on a line of their own, a footer "Halaman N dari M" whose height grows with
its text, a text box, a bar chart, an ellipse and a section in two columns.

`bands/`, test-track's third set, holds hand-written flat ODTs with headers and footers, each saved by
LibreOffice as .odt and .docx: a header that grows with three lines of text (`v1`), a dynamic header
too tall for its room (`v3`), a footer of a fixed height holding four lines (`v4`) and one (`v9`), a
header indented 4 cm a side whose line wraps (`v6`), a header with a 2 cm picture (`v7`), and a header
of a fixed height (`v10`). LibreOffice's own PDF of each gives the margins the tests expect.

`bands/d0`..`d3` are .docx headers that do not fit their room, made by test-track's `make4.mjs` (in
`trial/import-verify/fixtures3/`) from `v7-kepala-logo.docx` with its header and page margins
rewritten: a logo as a DrawingML picture (`d0`), the same logo as a VML picture (`d1`), a table whose
row is at least 2.5 cm high (`d2`), and the logo anchored beside a line (`d3`).

`bands/o5-kop-logo-dua-baris` is a kop header: a table holding a logo and two lines of the
institution's name, as a flat ODT that LibreOffice saved as .odt and .docx. LibreOffice lays its text
5.00 cm down.

`bands/o2-baris-tinggi` is a header table whose row has a set height and little text in it, as a flat
ODT that LibreOffice saved as .odt and .docx. LibreOffice lays its text 5.30 cm down.

`bands/d0`..`d2-*-bingkai.docx` are `d0`..`d2` with a page border (test-track's `make7.mjs`), whose line
must not be taken for the text when the page is laid out: LibreOffice lays their text 3.34, 3.34 and
4.24 cm down. `bands/o3-tabel-padding` is a kop table whose cells are padded, as a flat ODT that
LibreOffice saved as .odt and .docx: 4.10 cm.
