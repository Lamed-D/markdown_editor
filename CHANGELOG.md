# Changelog

All notable changes to this project are documented in this file.
The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [0.3.2] - 2026-12-09

### Themes
- **Five new color themes.** Four light pastel themes: **Mint** (pale green, with `#C1F0C1` for hover and highlights), **Lavender**, **Blossom** (blush pink) and **Sky**. One dark theme, **Dusk** (deep violet with lilac accents), with its own code colors. Dark diagrams, code blocks and study cards apply to Dusk as they do to Night. Choose a theme in **View → Theme** or **Settings → Theme**. Body text, gray text and links on every new theme meet WCAG AA contrast (4.5:1 or more).
- **See a theme before you choose it.** In **Settings → Theme**, a small dot next to the list shows the selected theme's page and accent colors, and each item in the list is drawn in its theme's colors. The window behind the settings switches to the theme as you pick it; **Cancel**, **×** or **Esc** puts back the theme you had. A user theme in use is set aside while you try built-in themes.

## [0.3.1] - 2026-12-08

### Study notes style
- **A "Study notes" document style** for study guides, on screen and in HTML, PDF and Word exports: a heavy rule above Heading 1, an orange marker before Heading 2, lime table headers, code with a blue rule, inline code pills, `==highlight==` as a highlighter band and a two-column `[toc]`. Choose it in **Settings → Document style**, per export in the export window, or with `style: study` in the front matter (it then travels with the file). The color theme is unchanged, and dark themes get dark card colors.
- **Study cards.** New callouts `[!SUMMARY]`, `[!MEMO]`, `[!CHECK]` and `[!QUESTION]` (Insert menu, toolbar, right-click menu). Their marker line is the card title, in a handwriting font (Gaegu, can be turned off); a trailing `§1.3` is shown top right. `[!KIND|text]` changes the badge text of any callout. GitHub's five callouts read as before.
- **Title page.** `cover: true` with `eyebrow`, `title` (split lines with `|`) and `subtitle` in the front matter draws a title page. In the PDF, the footer shows the document title on the left and `page / total` on the right.

### Fixed
- **Typing `> [!NOTE] ` key by key left a plain quote.** The `> ` turned into a quote first, so the callout marker typed after it was never recognized. It now becomes a callout.

## [0.3.0] - 2026-12-07

### Export
- **Word files without Pandoc, editable in Word.** **File → Export → Word** now writes the .docx itself. Headings use Word's Heading 1–6 styles (navigation pane, table of contents), lists use Word numbering (an ordered list that starts at 3 starts at 3), task items are check boxes you can click in Word, tables are Word tables whose header row repeats on every page, footnotes are Word footnotes and `[toc]` is a Word table of contents with page numbers. Code keeps the editor's colours, line numbers and highlighted lines; callouts are shaded boxes; links inside the document work. Images keep their set width and are scaled down to the page; math and diagrams are pictures (vector in Word 2016 and later). Latin and Korean fonts, font size, paper, margins and page numbers are options. Pandoc can still be chosen, and is still used for EPUB, LaTeX, RTF, ODT and MediaWiki.
- **PDF page setup.** Paper size (A3, A4, A5, B4 and B5 (JIS), Letter, Legal, Tabloid, or a custom size in mm), portrait or landscape, margins (Word's presets or custom), scale, and a header/footer with page numbers (and the title). Text, code, tables, images and diagrams always fit the page width: long code lines wrap instead of being cut off.
- **PDFs are light even with a dark theme**, and no longer show the app window's look: the PDF is printed from the export document. "Current theme" is still an option.
- **PDF and HTML links work.** The `[toc]` entries and footnote references jump to their heading or note (and back), and headings get GitHub-style anchors. Headings stay with the text after them, pictures and code blocks are not split across pages, `\newpage` or `<!-- pagebreak -->` starts a new page, and starting every Heading 1 on a new page is an option. The YAML front matter is left out of the PDF.
- **HTML export keeps code colours**, and long code blocks export completely (only the lines on screen were exported before). The document font can be embedded, so the page looks the same on other computers.
- **Export progress at the bottom of the window.** While an export runs, a bar shows what it is doing: preparing the document, drawing math and diagrams, waiting for the save dialog, adding pictures (n / total), making the PDF or saving the file, with **Cancel**. The taskbar button shows the same progress. When it is done, **Saved: file name** opens the file or shows it in its folder.
- **An options window for HTML, PDF and Word** shows a page preview with the text width. The options and the format are remembered, so **Export with Previous Settings** repeats the last export without asking, also after a restart.

### Fixed
- **Copy as image / Save as PNG cut off wide diagrams** on screens narrower than the picture. The picture is now drawn at its full size.

## [0.2.2] - 2026-12-05

### Saving
- **Saving no longer rewrites text you did not touch.** A block you did not edit is written back exactly as it was read: `*` bullets, reference links and their definitions, `[brackets]` that are not links, compact table rules, blank lines and the final newline all stay as they were. Opening a file and saving it leaves it byte for byte the same. Only the blocks you edited are written in the standard form.
- **Edited lines get only the backslashes they need.** Editing a line with `arr[0]`, `a * b` or `C:\Users` used to save it as `arr\[0\]`, `a \* b`, `C:\\Users`. A backslash is now added only where the text would otherwise turn into formatting or a link.
- **Single line breaks are kept by default.** A line break inside a paragraph used to be joined into one line on save.
- Source mode shows the file as it will be saved, so switching to it and back no longer rewrites the whole document.

### Task lists
- **Clicking a task checkbox works.** A click on the checkbox did nothing; the item could only be checked from the menu.
- **Task items in a list that also has plain items get a checkbox.** `- [ ] item` next to `- item` used to show the text `[ ] item`. Typing `[ ] ` or `[x] ` at the start of a bullet item turns it into a task item, and Enter after a task item starts an unchecked one.

### Speed
- Typing in a long document is about twice as fast (128 ms → 64 ms per key in a 240 KB document). Keeping unedited text as it was read had made every keystroke re-check the whole document.

### Version history
- **Every save keeps the previous version.** **File → Version History** lists the saved versions of the current document, shows which lines differ from the current text, and restores one. Restoring only changes the editor content, so it can be undone, and nothing is written until you save. The file as it was before your first save is kept too.
- On by default; Settings sets how many versions each document keeps (20 by default) or turns it off. Versions are stored in the app's data folder, not next to the document.

### Sidebar
- **Drag a file or folder onto a folder in the tree to move it.** Drop it on the empty part of the pane to move it to the opened folder. Open tabs follow the move. A folder cannot be dropped into itself or one of its own folders.

### Updates
- **Help → Check for Updates** asks GitHub for the newest release and offers to open its page. Nothing is downloaded or installed by the app. A daily check at startup can be turned on in Settings; it is off by default.

### Spell check
- **Choose the spell check languages** in Settings (for example `ko, en-US`). Languages the system does not offer are skipped. macOS uses the system spell checker, which picks languages itself.

### Accessibility
- Icon-only buttons keep a name for screen readers when the app's tooltip replaces their native one.
- Text on accent-colored buttons is readable in the Night theme (dark on light blue; white was 2.5:1).

### Development
- ESLint, Prettier and a coverage report (`npm run lint`, `npm run format`, `npm run test:coverage`); CI runs the lint and format checks.
- The main process (`src/main/index.ts`, 3,200 lines) and the renderer's startup code (`src/renderer/App.ts`, 3,300 lines) are split into feature modules, and `editor.css` into area files. Behavior is unchanged.

## [0.2.1] - 2026-12-05

### Tables
- **The table toolbar no longer breaks the window.** It used to run past the right edge, adding a horizontal scrollbar to the whole app, squeeze its labels into one letter per line and cover the table's header row. It now stays inside the editor, wraps onto a second row when it has to, sits above the table (below it when there is no room) and follows the table while you scroll.

### Find
- **Find next / previous scrolls to the match.** Moving to a match that was off screen left the view where it was.
- Reopening the find bar (`Ctrl+F`) with text still in the field shows its matches at once; it showed 0/0 and Enter did nothing until the text was edited.

### Editing
- A quick click (a touchpad tap, or a fast mouse click) sometimes left the caret where it was, so the next characters were typed in the wrong place.
- An empty document shows a short hint where the first line goes.

### Layout
- In a narrow window the toolbar wraps by button instead of stacking each label letter by letter, and the sidebar takes less of the width.
- Quick open (`Ctrl+P`) shortens long paths from the start, so the folder a file is in stays visible.

## [0.2.0] - 2026-12-05

### Copying and selecting
- **Copy gives you the text you see.** Copying a word from a list item written as `` 1. `python pattern.py` `` used to put `` 1. `pattern` `` on the clipboard. A selection inside one block now copies its text only, with no list marker, heading `#` or backticks. A selection across several blocks, or one that contains an image or a formula, is still copied as Markdown, and **Copy as Markdown** (`Ctrl+Shift+C`) always copies Markdown.
- Pasting inside the app keeps bold, code and links, and keeps the spaces at the edges of the copied text. Unformatted text takes the formatting of the place it is pasted into. Several paragraphs pasted in the middle of a paragraph are inserted at the caret; they used to land after the paragraph.
- **Triple click** inside inline code selects just the code. Elsewhere it selects the text of that block and no longer reaches into the next one.
- **Dragging a selection across inline code or bold text no longer stops there**, and dragging from right to left works.
- Cut (`Ctrl+X`) puts the same content on the clipboard as copy.
- In source mode, **Copy as Markdown** and **Copy as Plain Text** copied only the part of a long selection that was on screen.

### Editing
- **Making part of a text bold deleted the rest of it.** Selecting "hell" in "hello world" and pressing `Ctrl+B` left only "hell".
- Undo after deleting a selection that spans several paragraphs or list items produced a broken document. Undo now restores the blocks exactly.
- Pressing Enter with text selected in a list or task item removed characters from the following paragraph.
- Typing over a selection that spans several blocks left the typed text outside any paragraph. The blocks are now joined around it, also across list items.
- Undo of a formatting change restores the formatting that was there before; undoing "remove bold" did nothing, and undoing "bold" on a larger selection also removed bold that was already there.
- Typing right after a link no longer extends the link.
- Typing `my_var_`, `3~5`, or `$5 and $` no longer turns the text into italics, subscript or a formula. Formatting applied while typing keeps formatting already on that text and is not applied inside inline code.
- **Read-only mode** now also protects code blocks, the code language box and image controls.

### Markdown output
- A line break inside a table cell, heading or footnote is saved as `<br>`. It was saved as a real line break, which split the table row or the heading the next time the file was opened.
- **Link definitions that nothing refers to are kept**, including the comment idiom `[//]: # (comment)`. They used to be deleted on save. They are shown as a raw block.
- Code in an indented fence no longer keeps the fence's indent, and code inside an ordered list item no longer gains a space on every save.
- A link title with an apostrophe (`[a](url "it's")`) or in parentheses is read as a title; it used to become part of the address.
- An underscore inside a word is not emphasis in any script, so `파일명_버전_최종` stays as written.
- Saving while a marker is open for editing as text (after clicking `**` or `##`) wrote the marker as escaped characters and lost the formatting.

### Saving
- A save that failed because the disk was full could leave the original file empty. The original is now left untouched.
- **The same file open in two windows:** saving in one window now shows the "changed on disk" notice in the other, and saving there asks before overwriting. One window's changes used to be overwritten silently.
- A document restored after a crash, a tab under a renamed folder and a newly created file keep the file's encoding and are checked for changes on disk when saved.
- Importing `a.docx` next to an existing `a.md` opens the result as `a-2.md` instead of taking the existing file's name.
- If you typed while a save was in progress, the tab could be marked as saved with the new text unsaved.
- If the settings file cannot be read (for example while another program holds it), settings are no longer overwritten with defaults.

### Security
- The confirmation before writing to a file the window never opened (added in 0.1.12) could be avoided through the window's file context, creating or renaming a file, or opening a file in a new window. These now go through the same check, and file names must be plain names.
- Pasted or dropped images are copied only into the document's folder, a folder opened in the sidebar, or the folder set in your image settings. `copy-images-to` in a document's front matter can name the folder but no longer turns copying on when your setting is off.
- Image addresses that point to a network share (`\\server\share\…`) are not loaded unless the document itself is on that share. Opening a document could make Windows connect to a server named in it.

### Fixed
- Exporting to HTML or PDF, **Open** and **Import** show an error when they fail; they used to do nothing.
- A recent file is removed from the list only when the file no longer exists, not after a temporary error.
- macOS: `Cmd+Q` quits the app; it used to close the windows and leave the app running.

## [0.1.12] - 2026-12-04

### Security
- HTML written inside a document is now cleaned with **DOMPurify** on a parsed DOM. The earlier pattern-based filter let some event handlers and `javascript:` links through (for example `<img/src=x/onerror=…>`), which could run script in the app window just by opening a file. `<style>`, `<link>`, `<form>` and `<iframe srcdoc>` are no longer rendered; an `<iframe>` must point to an http(s) page and always runs sandboxed.
- The app window now has a **Content Security Policy** (only the app's own scripts run) and the renderer runs in the Chromium **sandbox**.
- `mdlocal://` (how local images are shown) serves image files only. It could be used to read any local file.
- Links with a script address such as `[x](javascript:…)` are shown but no longer carry a live address.
- Mermaid diagrams render with `securityLevel: 'strict'` (no click handlers or raw HTML in labels).
- The main process accepts requests only from the app's own page, not from embedded frames.
- Saving to a file this window never opened or chose asks for confirmation first. Changing the **image upload command** or the **Pandoc path** asks for confirmation in a native dialog.
- Image upload: only image files are passed to the upload command, and a file name that could break out of the command line is uploaded from a plainly named temporary copy.
- Web content in embedded frames can no longer request camera, microphone, location or notification permissions.

### Saving
- **Saving is atomic.** The text is written to a temporary file next to the document and then swapped in, so a crash or power loss during a save leaves either the old file or the new one, never a half-written one. Settings and the recent lists are saved the same way. A failed save now shows an error instead of failing silently.
- **A file keeps its encoding.** A document opened as EUC-KR, UTF-16, Shift_JIS, Big5 or Windows-1252 is saved back in that encoding, and a byte-order mark is kept. Until now every save converted the file to UTF-8 without saying so. If the text contains a character the encoding cannot hold, the file is saved as UTF-8 and a message says so. **Save As** to a new file writes UTF-8.
- **Changes made by another program are not overwritten silently.** If the file on disk changed since the app last read or saved it, saving asks before overwriting. Autosave skips the file instead of asking.
- If `conf.user.json` cannot be parsed, the app still starts with default settings, but it now keeps the original as `conf.user.json.bak` and tells you; before, the next settings change replaced the file. Comments in the file no longer break values that contain `//` or `/*`.
- Problems that the app deliberately survives (a folder that cannot be watched, a list that cannot be saved) are written to `logs/main.log` in the settings folder.

### Markdown output
- **Loose lists stay loose.** A list written with blank lines between items was saved without them; each list now keeps its own spacing, including task lists.
- **Escaped characters stay escaped.** `\_text\_`, `\$x\$`, `\==text==`, `2\^3\^` and `\<b>` were saved without the backslash and came back as italics, math, highlight, superscript or bold the next time the file was opened. Only characters that would really start markup are escaped, so `snake_case`, `$5` and `a < b` are written as before.
- An escaped pipe inside inline code in a table cell (`` `a \| b` ``) gained one more backslash on every save.
- In a list that mixes task items and plain items, the `[ ]` of the task items was dropped.
- A link or image address that contains spaces is written as `[text](<my file.md>)` so it also works in other Markdown tools.
- Files opened from folder search results or Quick Open now remember the detected encoding.

### Faster editing in long documents
- **Only what changed is redrawn.** Every keystroke and every caret move used to rebuild the whole document on screen. Blocks that did not change now keep their elements, and moving the caret inside a block redraws nothing. In a 1,500-block test document the editor's own work per caret move went from about 95 ms to under 0.1 ms, and per keystroke from about 95 ms to about 5 ms.
- **Saving the text is no longer slower the longer the document gets.** Turning the document into Markdown (done after every edit) took about 115 ms for the same document and now takes about 5 ms.
- The outline and the word count are refreshed once per frame instead of twice per keystroke.
- An embedded `<iframe>` or `<video>` is no longer reloaded each time something else in the document changes.
- The rendered-formula and rendered-diagram caches are limited in size; they used to keep one image for every intermediate state of every formula or diagram typed in a session.

### Fixed
- **Find and Replace pointed at the wrong text** in a paragraph that contains an image, inline math, a line break or a footnote reference: every match after one was highlighted, and replaced, one character too early per such item.
- **Dropping an image file** onto the document stored the whole image inside the Markdown text as base64 instead of linking the file; the file path is used again.
- **Dropping a Markdown or text file** onto the window opens it in a tab.
- Renaming a file to the same name with different capitals (`notes.md` → `Notes.md`) was refused as "already exists" on Windows and macOS.
- Settings saved in one window now reach the other open windows.
- On Windows, changes inside `node_modules` and hidden folders refreshed the folder panel although they are not shown.
- `.mkdn` files are recognized everywhere `.md` files are (folder panel, open dialog, command line).
- The About text shown when the app runs without its main process had a fixed, outdated version number.
- **New file** in the folder panel rejected nothing: a name containing `\`, `/` or `..` could create a file outside the folder. Such names are now refused. Creating a file whose name already exists opens it; if it could not be read it was replaced by an empty file, which no longer happens.
- Folder search reads files with the same encoding detection as opening them (EUC-KR files were searched as garbage), and a slow regular expression can no longer freeze the app for more than a few seconds.

## [0.1.11] - 2026-11-30

### Code block titles
- Code blocks can have a **title**: write `title="fib.py"` after the language (```` ```python title="fib.py" ````). A title bar appears above the block; clicking it opens the options box so the title can be edited in place.
- Quotes allow spaces and braces in the title (`title="src/math helpers.ts"`); `title='…'` and unquoted `title=main.rs` also work. Options inside a quoted title are not read as options, and the first `title` wins.
- HTML export puts the title above the block as a caption; it survives "copy without theme styles" as plain text. PDF / print shows it as on screen.
- **Help → Code Blocks Guide** and **Markdown Reference** (Korean and English) show the title option, with the Markdown source and the rendered result side by side, and the export table lists where titles are kept.

### Fixed
- A line that starts with inline code made of backticks (`` ```` ```lang ```` `` text) was read as the start of a code block and swallowed the following lines. Following CommonMark, a backtick fence whose info string contains a backtick is no longer treated as a fence. This broke the code block bullet in **Help → Markdown Reference**.
- Windows Properties → Details showed the product version as 0.1.11.0; it is now the plain version, 0.1.11 (a build hook, `build/win-sign.cjs`, rewrites it; nothing is signed). The numeric "File version" row is always four parts in Windows.

## [0.1.10] - 2026-11-30

### Code block line numbers and highlighted lines
- Code blocks show **line numbers**. By default only blocks with a recognized language (python, js, ts, …) get them; plain text, blocks without a language and diagrams do not. Choose **Only code with a language / All code blocks / Off** under **Settings → Markdown Extensions → Code block line numbers**. The change applies to open documents right away.
- Per-block options after the language, in the GitHub / Docusaurus style: `{2,4-6}` highlights lines, `showLineNumbers` (or `linenums`) turns numbers on, `showLineNumbers=10` / `start=10` counts from 10, `noLineNumbers` turns them off. Example: ```` ```python {2,4-6} showLineNumbers=10 ````.
- The language box of a code block now edits the whole info string (language + options).
- While editing, the caret's line is lightly tinted inside the focused code block.
- HTML export keeps line numbers (drawn with CSS, so copied code stays clean) and highlighted lines; PDF / print shows them as on screen.
- New **Help → Code Blocks Guide** (Korean and English) covering languages, line numbers, highlight syntax, options, export and troubleshooting.

### macOS and Linux builds
- Releases now also include **macOS** (dmg + zip, Intel and Apple Silicon, ad-hoc signed) and **Linux** (AppImage + tar.gz, x64) builds, made by the Release workflow on each OS. Local builds: `npm run dist:mac` / `npm run dist:linux`.
- CI runs typecheck, tests and build on Ubuntu, Windows and macOS.
- macOS: the app menu is in its usual place, and `.md` files opened from Finder (double-click, Open With, drop on the Dock icon) open in the app.

### Fixed
- Text after the language on a fence line (```` ```python {1,3} title="a.py" ````) was dropped when a file was opened and saved. It is now kept exactly as written.

## [0.1.9] - 2026-11-29

### Folder tree
- Documents and folders created, renamed or deleted outside the app (Explorer, another editor) now show up in the folder tree automatically. Before, the tree only updated when the folder was opened or the refresh button was pressed.
- The tree is also re-checked when the window regains focus, for drives that do not report changes (network shares). It is redrawn only when something actually changed, so scroll position and collapsed folders stay as they were.

## [0.1.8] - 2026-11-29

### Front matter editing
- Clicking the YAML front matter (`--- … ---`) opened it for editing, but it closed again after the first keystroke, so it could hardly be edited. It now stays open while you type and closes only when you click elsewhere, press `Esc` or `Ctrl+Enter`.
- Korean / CJK input in the front matter no longer breaks mid-composition.
- Clicking the collapsed preview puts the caret at the clicked character.

### Footnotes
- Footnote definitions always show their label (`[^1]:`). With the caret inside, it becomes the editable marker (double-click opens the source panel).

## [0.1.7] - 2026-11-29

### Clean view (hide the UI)
- New **View → Clean View (Hide UI)** (`Ctrl+Alt+H`, "깔끔하게 보기" in the Korean UI) hides the toolbar, tab bar, status bar, sidebar and window menu bar at once, leaving only the document. Press `Ctrl+Alt+H` again, use the faint "Show UI" button at the bottom right, or right-click → View to bring everything back (the sidebar returns to how it was).
- Right-click → **View** (in the editor or on any empty area) toggles each part on its own: Toolbar, Tab Bar, Status Bar, Sidebar. The new **View → Tab Bar** menu item and the `showTabBar` setting hide the tab bar permanently.

### Double-click to edit source
- Double-click opens the Markdown source panel for elements a single click cannot edit: horizontal rules and the TOC, images (the full `![alt](src "title")` / `<img … width>` source, so title and size can be changed), footnote references (`[^1]`) and footnote labels, and the callout kind bar (`> [!NOTE]`). Inline elements keep showing and get the panel right below them.
- Places that already edit with a single click are unchanged, and a double-click on text still selects a word.
- Hovering such an element shows a dashed outline and a "Double-click to edit the Markdown source" tooltip ("더블클릭하여 원문 편집" in the Korean UI).
- The source panel closes by itself when you click outside it, keeping the edits (`Esc` still cancels).

### Alignment
- Images that stand alone in a paragraph are centered by default. Right-click an image → "이미지 정렬 / Align Image" → Left / Center (default) / Right. Left and right are saved as `<img … align="left|right">` (Markdown has no alignment syntax); Center removes the attribute.
- Tables are centered in the text column by default (column alignment is still set from the table toolbar or the right-click menu).
- Several images on one line are shown side by side, centered (two = halves, three or more = thirds); images on separate lines keep their size. Mixed alignments in one paragraph fall back to center.
- Tables written back to back (only a blank line between) are shown side by side (halves / thirds, wrapping when too wide); a paragraph between them keeps them stacked.
- The "Markdown Reference" and "Tables, Math & Code Blocks" guides (Korean and English) explain image alignment, images side by side and tables side by side.

### Opening documents
- A freshly opened document no longer puts the caret at the start: the first heading no longer shows the `# ` marker and h1 hint until you click into the document. Syntax markers and focused-block hints only show while the editor has focus.

### Code block editing
- Clicking inside a code block (e.g. ` ```text `) put the caret in the document instead of the code editor: typed characters did not go into the block, and Backspace deleted text elsewhere in the document (for example the paragraph above). The code editor is now its own editing area, so clicking places the caret where you click and typing, Backspace and arrow keys work like in normal text.
- Embedded editors (code blocks, math, HTML / YAML text areas, image fields) no longer lose focus after the first keystroke when the document re-renders.

### Backspace / Delete and undo in text
- Backspace sometimes moved the caret instead of deleting a character (next to bold / link markers, at line end, on empty lines). Caret positions reported by the browser are now mapped to the right place in the document.
- Backspace at the start of a paragraph after a list or quote joins it into the last item / quote paragraph; after a code block it selects the block (a second Backspace deletes it); after a table it moves into the last cell. On an empty line it removes the line. Table cells are never merged.
- Delete at the end of a paragraph joins the next paragraph, deletes a following rule, or pulls up the first line of a following list or quote (also from the last list item).
- Backspace / Delete remove whole emoji instead of half a character.
- Undoing back to the saved text clears the unsaved mark (`●` on the tab, "unsaved" in the status bar) and closing the tab no longer asks to save. The same applies in source mode, and switching the line ending back. Restored drafts stay unsaved until saved.
- `Ctrl+Z` / `Ctrl+Y` always use the editor's own undo history. The browser's built-in undo no longer runs when there is nothing left to undo (it changed the screen without changing the document). Joining and splitting lines undo and redo cleanly.

### Windows taskbar
- The taskbar button (click / right-click / pin) showed Electron's default icon and the name "Electron". The app now sets its AppUserModelID (matching the installer's `appId`; a development run uses a separate id) and per-window taskbar details, so the app icon and "Markdown Editor" / "마크다운 편집기" are shown. The multi-size `icon.ico` is now used for windows and shipped with the packaged app.

## [0.1.6] - 2026-11-29

### Source mode
- Switching between the rendered view and source mode (Ctrl+/) keeps your place: the same text stays at the same height on screen, the cursor moves to the matching character, and you can keep typing right away.
- Leaving source mode without changing anything restores the rendered document as it was, including undo history (it used to be rebuilt from the text, losing undo).
- Fixed: Ctrl+/ in source mode also toggled a `<!-- -->` comment around the current line, so just viewing the source changed the document and asked to save on close. Embedded editors (source mode, code blocks, math) no longer bind Ctrl+/.

### Easier editing in the rendered view
- **Edit block source** (Edit menu, `Ctrl+Alt+E`, right-click → "이 블록 원문 편집"): edits the Markdown of the block at the cursor in a panel shown in place, without switching the whole document to source mode. `Ctrl+Enter` applies (one undo step), `Esc` cancels. Tables have a "원문" button in the table toolbar; horizontal rules and the TOC open it on double-click.
- **Edit formatting as Markdown** (`Ctrl+Alt+M`, or click a syntax marker such as `**`, `[`, `## `): turns bold / italic / code / links / headings at the cursor back into Markdown text so the markers can be edited directly; the formatting is re-applied when the cursor leaves.

### Fixes
- Undo / Redo from the menu and the table toolbar buttons threw an error (the editor's `dispatch` was passed unbound).
- Undo / Redo from the menu now act on the focused code block, math editor or block source panel instead of the document behind it.

## [0.1.5] - 2026-11-29

### Code blocks
- ` ```text ` / ` ```plaintext ` blocks were highlighted as LaTeX (the fuzzy language match found `tex` inside `text`), so brackets and the first number in `[0.5, ...]` were coloured. Plain-text info strings (`text`, `plaintext`, `txt`, `plain`, `none`, `output`, ...) now get no highlighting, and an alias is only matched as a whole word.
- File-extension info strings such as ` ```py ` now resolve to their language (Python).

### Build
- New zip build: `npm run dist:zip` writes `dist/MarkdownEditor-<version>-win-x64.zip`. Extract it anywhere and run `MarkdownEditor.exe` — no installation, and unlike the portable exe it does not unpack itself to a temp folder on every start. File associations are not registered.
- `npm run dist` (and `build-exe.bat`) now builds the installer, the portable exe and the zip.
- The release workflow publishes the zip alongside the Setup / Portable exe.

## [0.1.4] - 2026-11-28

### Korean / English UI
- The menus, toolbar, dialogs and the built-in help guides are available in Korean and English. The language follows the operating system by default and can be changed under **Settings**.

## [0.1.3] - 2026-11-28

### Tables
- "표 소스 정렬" (Paragraph → Table menu and the table context menu): writes the table's Markdown source with padded, aligned columns. Column widths count Hangul/CJK as two columns, and alignment markers (`:---`, `---:`, `:---:`) are respected. Tables that are already aligned in the source stay aligned after editing.

### Images
- Image context menu: save image as (local copy, data URI or web download), copy image to the image folder, move / rename the image file (the Markdown path is updated), and upload with the configured uploader.

### Diagrams and math
- Right-click a mermaid / sequence / flowchart diagram or a math expression to copy it as an image (PNG on the clipboard) or save it as PNG or SVG. Rendering happens in an offscreen window, so diagrams with HTML labels export correctly.

### Tabs
- Tab context menu: "다른 이름으로 저장...".

### Internal
- GitHub Actions use `actions/checkout@v5` / `actions/setup-node@v5` (Node 24).
- Tests for table alignment, the new menu items and SVG export.

## [0.1.2] - 2026-11-28

### Sidebar
- Folder name in the sidebar footer opens a location popover: recent locations (current one marked) plus open folder, reveal in Explorer and refresh.
- With no folder open the footer shows only "폴더 열기..." and the ⋮ menu, and the file pane shows an empty state with an "open folder" button and recent locations.
- ⋮ menu sort row redrawn as icon buttons: group by folder (on/off), natural, name, modified and created order. Clicking the active order flips its direction (arrow up/down); the choice is remembered.
- Popovers restyled to match the context menu (rounded, soft shadow, hover colour) with a circled close button; Esc closes them.

### Toolbar
- New "링크" button (insert link by URL) next to "목차".
- New "삽입 ▾" dropdown: link, web image (URL), local image, footnote, horizontal rule, inline math, quote, task list, alerts, diagrams, HTML block, YAML front matter and comment.
- Tooltips for the insert buttons.

### Internal
- `sortFileTree` / `flattenMarkdownFiles` accept `{ reverse, groupFolders }` options (with tests).
- Release workflow (`.github/workflows/release.yml`): pushing a `v*` tag builds the Windows installer and portable exe and publishes them as a GitHub Release with the matching CHANGELOG section as notes.

## [0.1.1] - 2026-11-28

### Context menus
- Replaced the native Electron context menu with a context-aware HTML menu drawn by the renderer. The developer-only "Inspect Element" item is gone; right-clicking the toolbar, status bar or empty panes no longer shows a menu (DevTools stay available via View → Shift+F12).
- Editor menu: cut / copy / paste / delete icon row, Copy/Paste As submenu (Markdown, HTML code, without theme, plain text, MS Word, MathML/TeX on math, paste as plain text), a 2×4 format grid with active-state highlighting (bold, italic, code, link, quote, ordered/bullet/task list), list indent/outdent, Table submenu (insert/move/delete rows and columns, column alignment, copy, delete), Paragraph submenu (headings with a check on the current level, heading level up/down), Insert submenu (image, table, code fence, math block, diagrams, alerts, footnote, horizontal rule, TOC, YAML front matter, paragraph before/after), "Delete <block>" for code/table/quote/list/math blocks, spelling suggestions, link and image actions (zoom, Markdown/HTML syntax switch, delete), and web search for the selection.
- Source code mode, sidebar file panel (file / folder / blank area: open, open in new window, rename, duplicate, move to Recycle Bin, new file, new folder, properties, copy path, reveal, list/tree view), outline panel and document tab menus.
- Keyboard navigation (↑ ↓ ← → Enter Esc), viewport clamping, theme-aware styling (night theme included); shortcut hints follow user key bindings.

### UI
- Custom tooltips with shortcut chips replace native `title` bubbles in the toolbar, tabs, sidebar and status bar.
- New original SVG icon set for the status bar, sidebar footer, file tree and recent folders (replacing text/emoji glyphs).

### Fixes
- Renaming a file no longer retargets the window to that file when it is not the active document.

### Internal
- New file-system IPC: trash, create folder, rename/duplicate any path, open a file in a new window, native edit commands, spell-check replacement.
- Tests for menu definitions, the menu component and editor context info (`tests/context-menu.test.ts`).

## [0.1.0] - 2026-11-28

First public release.

### Editor
- Live-rendering Markdown viewer & editor: Markdown markers are hidden while reading and revealed when the cursor enters the formatted text.
- Self-implemented editor core (`src/core/editor/`): immutable document tree, selections, transactions, undo/redo history, decorations, input rules, list commands and a GFM table engine — no `prosemirror-*` dependency.
- Self-implemented Markdown parser and lossless serializer (`src/core/markdown/`): CommonMark, GFM tables and task lists, YAML front matter, `[toc]`, callouts (`> [!NOTE]` …), footnotes, inline/block math, underline, superscript/subscript, highlight, inline/block HTML.
- Korean / CJK IME-safe input (no broken Hangul composition).
- Per-tab undo history; source code mode (CodeMirror 6) with its own history.

### Math, code and diagrams
- MathJax 4 (TeX → SVG) bundled with its fonts and extensions, so math renders fully offline, including `\ce{}` (mhchem), `\boldsymbol`, `\cancel`, `array` rules and `aligned`.
- Equation auto-numbering in document order.
- Math blocks are edited in a highlighted LaTeX editor with a live preview card.
- CodeMirror 6 code blocks with language highlighting and automatic indentation.
- Diagrams: mermaid (flowchart, sequence, class, pie, gantt, …), sequence and flowchart blocks; diagrams follow the active theme.

### Menus
- File: new window/tab, open, open folder, quick open, recent files, reopen closed file, save/save as/save all, auto save, reload from disk, reopen with encoding (UTF-8/UTF-16/EUC-KR/Shift_JIS/GB18030/Big5/Windows-1252), open file location, duplicate, rename, move, properties, import/export (HTML, PDF, Pandoc formats), export with previous settings, print.
- Edit: copy as Markdown / HTML code / plain text, copy to MS Word, copy without theme styling, paste as plain text, select and delete by word, line/sentence, styled scope or block, jump to top/selection/bottom, find next/previous, smart punctuation and text replacement, spell check, emoji panel.
- Math tools: refresh all math, auto-numbering, copy as MathML, copy as TeX.
- Image tools: insert local images, image insert policy (keep path / copy to folder / upload), relative paths.
- Code tools: copy code content, auto-indent selection or whole block.
- Whitespace and line breaks: Unix (LF) / Windows (CRLF), final newline on save, first-line indent, preserve single line break, visible `<br/>`.
- Paragraph: headings, tables (insert, add/move/delete rows and columns, copy table), code fence, math block, HTML block, diagrams, quote, alerts, lists, task status, list indentation, insert paragraph before/after, link reference (insert link / web image by URL), footnotes, horizontal line, table of contents, YAML front matter.
- Format: bold, italic, underline, code, inline math, strikethrough, highlight, superscript, subscript, comment, hyperlink, image, clear format.
- View: sidebar (outline, document list, file tree, search), outline popover, focus/typewriter/read-only modes, status bar and toolbar toggles, word count popover, switch between documents, full screen, always on top, zoom.
- Themes: five built-in themes plus user themes from `%APPDATA%\markdown-editor\themes\*.css`.
- Help: built-in Korean guides, shortcut settings, change log, build guide, about.

### Customization
- Shortcut editor (Help → 단축키 설정…): change the shortcut of every menu command by pressing the keys, reset or remove shortcuts, search, conflict warnings. Keys are matched by physical position, so they work with the Korean IME. Stored in `conf.user.json` → `keyBinding`.
- Preferences dialog for fonts, themes, images, Markdown extensions, export and text replacement rules.

### Files and safety
- Prompt to save unsaved documents when closing a window or quitting.
- External change detection: unmodified documents reload automatically, edited ones show a banner.
- Encoding detection on open (BOM, strict UTF-8, EUC-KR/CP949 fallback); line endings are detected and preserved.
- Draft recovery for unsaved documents.

### Layout
- Sidebar footer with new file, folder name, actions menu (new file, search, open in Explorer, open folder, refresh), sort (natural, name, modified, created) and recent folders.
- Status bar with sidebar and source-mode toggles and word count.
- Default theme with bundled Open Sans, content-sized tables with a gray header row, classic CodeMirror code colours.

### Packaging
- Windows installer (NSIS) and portable exe via electron-builder, `.md` file association, single instance, opening files from the command line.
- `build-exe.bat` and `docs/BUILD.md`.
