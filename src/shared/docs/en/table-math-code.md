# Tables, Math & Code Blocks

## 1. Tables

### Creating a Table
- In an empty paragraph, type `|Title1|Title2|Title3|` and press `Space` to create a table instantly.
- Or click the **Table** button on the toolbar (menu: **Paragraph → Insert Table**) to insert a default 3×3 table.

### Table Editing Toolbar
Click a cell inside a table to show a floating toolbar above it.

- **+Row / -Row**: Add a row below the current row, or delete the current row.
- **+Col / -Col**: Add a column to the right of the current column, or delete the current column.
- **Left / Center / Right**: Set the alignment of the current column to left (`:---`), center (`:---:`), or right (`---:`).
- **Delete Table**: Delete the entire table.
- **`Tab` / `Shift+Tab`**: Move quickly to the next or previous cell.

| Feature | Alignment | Description |
| :--- | :---: | ---: |
| Left-aligned | Centered | Right-aligned |
| `:---` | `:---:` | `---:` |

### Table Position and Tables Side by Side
- Tables sit **centered** in the text column by default. Text alignment inside cells is set with the **Left / Center / Right** buttons above or right-click → **Table → Align Left / Center / Right**.
- Write two or more tables **back to back with just a blank line between** and they are shown side by side: two take half the width each, three or more a third, and a table that does not fit moves to the next row.
- To keep tables stacked, put a paragraph (a caption line, for example) between them.

```markdown
| Metric | Jan |
| --- | --- |
| Visits | 120 |

| Metric | Feb |
| --- | --- |
| Visits | 150 |
```

| Metric | Jan |
| --- | --- |
| Visits | 120 |

| Metric | Feb |
| --- | --- |
| Visits | 150 |

---

## 2. Math (MathJax 4)

### Inline Math
- Wrap an expression in `$` signs, like `$E = mc^2$`, and it is rendered instantly as SVG math.
- Click rendered math to open a `$ ... $` edit box with a **live preview popover** below it.

Example: The area of a circle is $A = \pi r^2$, and Euler's identity is $e^{i\pi} + 1 = 0$.

### Math Blocks
- On an empty line, type `$$` and press Space, or click the **Math** button on the toolbar.
- Press `Escape` or `Ctrl+Enter` to finish editing.

$$
\int_{-\infty}^{\infty} e^{-x^2}\,dx = \sqrt{\pi}
$$

---

## 3. Code Blocks (CodeMirror 6)

- On an empty line, type three backticks followed by a language name, such as ```` ```typescript ````, and press Space.
- Click the language field in the top-right corner to change the language at any time.
- On the first or last line of a code block, use the arrow keys (`↑`, `↓`, `←`, `→`) to move out to the surrounding paragraphs, or press `Ctrl+Enter` to jump to the paragraph right below.
- **Line numbers**: blocks with a recognized language (python, js, …) get line numbers automatically. Change this under **Settings → Markdown Extensions → Code block line numbers**.
- **Highlighted lines / per-block options**: after the language write `{2,4-6}` (highlight), `showLineNumbers=10` (number from 10) or `noLineNumbers` (hide numbers). See **Help → Code Blocks Guide** for details.

```python {3} showLineNumbers
def fib(n: int) -> list[int]:
    a, b = 0, 1
    out = []
    for _ in range(n):
        out.append(a)
        a, b = b, a + b
    return out
```
