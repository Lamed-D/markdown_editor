# Markdown Reference

This page lists the basic and extended block elements and inline formatting syntax supported by the editor. Place the cursor on any element to see how it works.

---

## 1. Block Elements

### Headings

Type one to six `#` characters at the start of a line, then press `Space`.

# Heading 1 (`# `)
## Heading 2 (`## `)
### Heading 3 (`### `)

### Blockquotes & Callouts

- Blockquote: type `> ` at the start of a line
- GitHub-style callouts: type `> [!NOTE]`, `> [!TIP]`, `> [!IMPORTANT]`, `> [!WARNING]`, or `> [!CAUTION]`, then press Space

> [!NOTE]
> A callout for supplementary information.

> [!TIP]
> Use this to highlight a helpful tip.

- Study cards: `> [!SUMMARY]`, `> [!MEMO]`, `> [!CHECK]`, `> [!QUESTION]`. For these four, the text after the marker is the card's **title**; a trailing `§1.3` is shown top right as a section reference.
- Badge text: `> [!SUMMARY|Big picture]` (works for every callout)

> [!SUMMARY|Big picture] Classic programming vs machine learning §1.3
> From writing the rules yourself to learning them from data and answers.

> [!QUESTION]
> What does the gap between training and test accuracy tell you?

### Study notes style (document style)

Choose **Study notes** as the **Document style** in Settings or in the export window, and a study-guide design is used on screen and in HTML, PDF and Word exports: a heavy rule above Heading 1, an orange square before Heading 2, lime table headers, code blocks with a blue rule, `==highlighter==` bands and handwritten card titles. The handwriting font (Gaegu) can be turned off in Settings.

Set it in the front matter and the style travels with the file. `cover: true` adds a title page, and `|` in the title breaks the line. The PDF footer shows this title and the page number.

```yaml
---
style: study
cover: true
eyebrow: Deep Learning with Python · 20 chapters
title: Deep Learning | Study Guide
subtitle: One book, in figures, notes and code.
---
```

### Lists & Task Lists

- Unordered list: `- `, `* `, `+ ` (`Tab` to indent, `Shift+Tab` to outdent)
- Ordered list: `1. `

- [x] Completed task (`- [x] `)
- [ ] Open task (`- [ ] `; click the checkbox to toggle it)

### Code Blocks

- Type ```` ```language ```` and press Space (or `Ctrl+Shift+K`). Files may use both ```` ``` ```` and `~~~` fences.
- Options after the language: `{2,4-6}` highlights lines, `showLineNumbers` / `showLineNumbers=10` shows line numbers (from 10), `noLineNumbers` hides them, `title="app.py"` adds a title bar above the block → **Help → Code Blocks Guide**

Markdown:

````markdown
```python title="app.py"
print("hello")
```
````

Result:

```python title="app.py"
print("hello")
```

### YAML Front Matter · Table of Contents · Footnotes · Horizontal Rules

- **YAML front matter**: Type `---` at the very top of the document and write your metadata (or use **Paragraph → YAML Front Matter**)
- **Table of contents**: Type `[toc]` and press Space to generate a live table of contents from all headings in the document.
- **Footnotes**: Type `[^1]` in the text, then add `[^1]: Description` at the bottom
- **Horizontal rule**: Type `---`, `***`, or `___`, then press Space

---

## 2. Inline Styles

| Style | Markdown Syntax | Shortcut | Result |
| :--- | :--- | :--- | :--- |
| Bold | `**text**` or `__text__` | `Ctrl+B` | **Bold text** |
| Italic | `*text*` or `_text_` | `Ctrl+I` | *Italic text* |
| Underline | `<u>text</u>` | `Ctrl+U` | <u>Underlined text</u> |
| Inline code | `` `code` `` | `` Ctrl+` `` | `const x = 1;` |
| Strikethrough | `~~text~~` | `Alt+Shift+5` | ~~Strikethrough text~~ |
| Highlight | `==text==` | `Ctrl+Shift+H` | ==Highlighted text== |
| Superscript | `^text^` | Menu: Format → Superscript | X^2^ |
| Subscript | `~text~` | Menu: Format → Subscript | H~2~O |
| Hyperlink | `[name](URL)` | `Ctrl+K` | [Example link](https://example.com) |
| Footnote reference | `[^1]` | - | Example[^1] |
| Inline math | `$LaTeX$` | Menu: Format → Inline Math | $E = mc^2$ |
| Emoji | `:smile:`, `:rocket:`, `:fire:` | - | 😄 🚀 🔥 |

- Press `Shift+Backspace` to instantly remove the inline style at the cursor.
- Press `Ctrl+\` (or use **Format → Clear Format**) to remove all inline styles from the selection.

## 3. Image Alignment · Images Side by Side

- An image that is **alone in a paragraph** is **centered** by default. An image inside running text stays on the text line.
- Right-click an image → **Align Image → Left / Center (default) / Right**. Markdown has no alignment syntax, so left and right are saved as HTML like `<img src="a.png" align="right" />`; going back to center saves it as `![alt](a.png)` again.
- Write several images **on one line** and they are shown side by side, centered: two take half the width each, three or more a third (three per row).

```markdown
![Front](front.png) ![Side](side.png)
```

- To put one image per row, end the line with two spaces (line break) or separate them with a blank line; they then keep their size.
- If the images in one paragraph have different alignments, they are centered.
- **Double-click** an image to edit its full source (`![alt](src "title")` / `<img …>`), including title and size.

[^1]: An example footnote definition.
