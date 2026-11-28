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

### Lists & Task Lists

- Unordered list: `- `, `* `, `+ ` (`Tab` to indent, `Shift+Tab` to outdent)
- Ordered list: `1. `

- [x] Completed task (`- [x] `)
- [ ] Open task (`- [ ] `; click the checkbox to toggle it)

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

[^1]: An example footnote definition.
