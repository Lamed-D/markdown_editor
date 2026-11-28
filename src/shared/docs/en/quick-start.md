# Quick Start Guide

Welcome! This app is a **live-rendering Markdown viewer and editor**. There is no separate preview pane: Markdown formatting is rendered instantly, right inside the document you are writing.

---

## 1. Live Inline Editing

- **Hidden markers**: When the cursor is outside a formatted span, syntax markers such as `**`, `*`, `` ` ``, `[text](url)`, `^`, and `~` are hidden so you see only the clean result.
- **Markers appear on focus**: Move the cursor into a heading, **bold text**, *italics*, or a [link](https://example.com) and the hidden Markdown markers reappear instantly so you can edit them.
- **IME-safe input (Korean, Japanese, Chinese)**: Markers are not touched while characters are being composed; they are updated only after composition ends, so characters never break and the cursor never jumps while you type.

## 2. Sidebar · Multiple Tabs · Find/Replace

- **Sidebar (`Ctrl+Shift+L`)**: Use the **Files**, **Outline**, and **Search** tabs in the left sidebar to browse Markdown documents in a folder, jump to headings in the document outline, and search the whole folder by text or regular expression.
- **Multiple tabs (`Ctrl+T` / `Ctrl+W`)**: Open several documents at once in the tab bar and switch between them as you edit. If you quit without saving, a banner offers to restore your auto-saved drafts the next time you launch the app.
- **Find and Replace (`Ctrl+F` / `Ctrl+H`)**: Supports match case (`Aa`), whole word (`W`), and regular expression (`.*`) search, plus Replace All.

## 3. Focus Mode · Typewriter Mode · Themes

- **Focus Mode (`F8`)**: Highlights only the paragraph or block under the cursor and dims the rest, so you can concentrate on writing.
- **Typewriter Mode (`F9`)**: Keeps the current line near the vertical center of the screen as you type.
- **Switching themes**: Use the **Themes** menu or the status bar at the bottom to switch instantly between the **Default (GitHub)**, **Sepia (Newsprint)**, and **Dark (Night)** themes.

## 4. Opening, Saving, Exporting, and Source Code Mode

- **New Window / New Tab**: `Ctrl+N` / `Ctrl+T`
- **Open / Open Folder**: `Ctrl+O` / `Ctrl+Shift+O`
- **Save / Save As**: `Ctrl+S` / `Ctrl+Shift+S`
- **Export**: Use **File → Export** to export a standalone **HTML** or **PDF** file, or **Print (`Ctrl+Shift+P`)** the document.
- **Source Code Mode (`Ctrl+/`)**: Switch instantly between the raw Markdown editor (CodeMirror 6) and the rendered view.
