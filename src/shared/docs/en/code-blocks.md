# Code Blocks Guide

This guide covers creating code blocks, choosing a language, and using **line numbers** and **line highlighting**. Every example below is live, so click one and try changing it.

---

## 1. Creating a code block

| Method | How |
| :--- | :--- |
| Type it | On an empty line type ```` ``` ```` plus a language name (e.g. ```` ```python ````) and press `Space`. |
| Shortcut | `Ctrl+Shift+K` (**Paragraph → Code Fences**) |
| Right-click menu | **Insert → Code Fence** |
| Paste / open | Markdown fenced with ```` ``` ```` or `~~~` becomes a code block as is. |

Hover over or click a block to show the **language box in its bottom-right corner**. Change the language and options (section 3) there and press `Enter` to apply them.

### Language names

- Language names, aliases and file extensions all work: `python`/`py`, `javascript`/`js`, `typescript`/`ts`, `rust`/`rs`, `c++`/`cpp`, `csharp`/`cs`, `shell`/`bash`/`sh`, `json`, `yaml`, `sql`, `html`, `css`, `latex`/`tex`
- Case does not matter (`Python` = `python`).
- These names mean **plain text** (no colors): `text`, `plaintext`, `plain`, `txt`, `none`, `nohighlight`, `no-highlight`, `raw`, `output`
- `mermaid`, `sequence` and `flow` are drawn as **diagrams** (Settings → Markdown Extensions → Render diagrams live).

---

## 2. Line numbers

### Global setting

Pick one under **Settings → Markdown Extensions → Code block line numbers**.

| Setting | Blocks that show line numbers |
| :--- | :--- |
| **Only code with a language** (default) | Blocks whose language is **recognized**, such as `python` or `js` |
| **All code blocks** | Every block except diagrams (including no language and `text`) |
| **Off** | None |

A change applies to open documents right away. Per-block options (section 3) win over the setting.

### Which blocks get numbers

| Block info string | Only code with a language | All code blocks | Off |
| :--- | :---: | :---: | :---: |
| ```` ```python ```` | ✅ | ✅ | ❌ |
| ```` ```py ```` (extension) | ✅ | ✅ | ❌ |
| ```` ``` ```` (no language) | ❌ | ✅ | ❌ |
| ```` ```text ```` / ```` ```output ```` | ❌ | ✅ | ❌ |
| ```` ```abc ```` (unknown language) | ❌ | ✅ | ❌ |
| ```` ```mermaid ```` (diagram) | ❌ | ❌ | ❌ |
| ```` ```text showLineNumbers ```` | ✅ | ✅ | ✅ |
| ```` ```python noLineNumbers ```` | ❌ | ❌ | ❌ |

Line numbers are display only: they are **never part of copied or saved code.**

---

## 3. Per-block options

Write options **after** the language name, separated by spaces. They are saved in the Markdown file exactly as written.

````markdown
```python {2,4-6} showLineNumbers=10 title="fib.py"
```
````

| Option | Meaning | Example |
| :--- | :--- | :--- |
| `{line,line-line}` | Highlights those lines | `{3}`, `{1,3}`, `{2-5}`, `{1,4-6,9}` |
| `showLineNumbers` | Turns line numbers **on** for this block | ```` ```text showLineNumbers ```` |
| `showLineNumbers=N` | Counts lines **from N** (also turns numbers on) | ```` ```python showLineNumbers=42 ```` |
| `start=N` | Same as `showLineNumbers=N` | ```` ```js start=100 ```` |
| `linenums` | Alias of `showLineNumbers` | |
| `noLineNumbers` / `nolinenums` | Turns line numbers **off** for this block | ```` ```python noLineNumbers ```` |
| `title="name"` | Adds a **title bar** above the block. Quote it if it has spaces. Click the title bar to edit it | ```` ```python title="fib.py" ```` |
| Anything else | Not interpreted, kept as is | `filename=a.py` |

- Option names are case-insensitive (`showlinenumbers` works too).
- Order does not matter.
- Options need a language in front: the first word is always read as the language. With no language, use `text`: ```` ```text {2} ````

### Example: line numbers and highlighted lines

```python {3,5-6} showLineNumbers
def fib(n: int) -> list[int]:
    """The first n Fibonacci numbers."""
    a, b = 0, 1
    out = []
    for _ in range(n):
        out.append(a)
        a, b = b, a + b
    return out
```

### Example: start at line 10 (quoting part of a longer file)

```typescript showLineNumbers=10 {11}
export function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}
```

### Example: numbers on plain text

```text showLineNumbers
first line
second line
third line
```

### Example: adding a title

Write a file name or caption as `title="..."` to get a title bar above the block. Click the title bar to open the options box and edit it.

Markdown:

````markdown
```python title="fib.py"
def fib(n):
    return n if n < 2 else fib(n - 1) + fib(n - 2)
```
````

Result:

```python title="fib.py"
def fib(n):
    return n if n < 2 else fib(n - 1) + fib(n - 2)
```

Quote titles that contain spaces. Titles combine with other options.

Markdown:

````markdown
```typescript title="src/utils/math helpers.ts" showLineNumbers {2}
export function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}
```
````

Result:

```typescript title="src/utils/math helpers.ts" showLineNumbers {2}
export function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}
```

---

## 4. Highlight `{...}` syntax

| Written | Highlighted lines |
| :--- | :--- |
| `{4}` | 4 |
| `{1,3}` | 1, 3 |
| `{2-4}` | 2, 3, 4 |
| `{1, 3-5, 8}` | 1, 3, 4, 5, 8 (spaces allowed) |
| `{5-2}` | 2, 3, 4, 5 (reversed ranges work) |
| `{1}{4}` | 1, 4 (several groups are merged) |

- Numbers count **lines within the block**. Even with `showLineNumbers=10`, `{1}` is the block's first line.
- Numbers past the end of the code and non-numbers (`{a}`) are silently ignored.
- Highlights are tied to **line numbers**, so they do not move when you add or remove lines. Update the `{...}` after editing.

---

## 5. While editing

- **Current line**: while you edit a code block, the caret's line is lightly tinted and its line number (if shown) is emphasized. It disappears when you leave the block.
- **`Tab` / `Shift+Tab`**: indent / outdent
- **Arrow-key exit**: `↑`/`←` on the first line or `↓`/`→` on the last line moves out to the surrounding paragraph.
- **`Ctrl+Enter`**: jumps to a new paragraph right below the block.
- **`Backspace` in an empty block**: turns the code block back into a paragraph.
- **Code Tools → Auto-Indent Selection / Auto-Indent All Code**: re-indents using the language's rules.

---

## 6. Export and compatibility

| Target | Line numbers | Highlighted lines | Title |
| :--- | :---: | :---: | :---: |
| PDF | ✅ (long lines wrap to the page width) | ✅ | ✅ |
| Print | ✅ as on screen | ✅ | ✅ |
| HTML export | ✅ drawn by CSS (copying the code leaves them out) | ✅ | ✅ caption above the block |
| Word (.docx) export | ✅ number before each line | ✅ shaded line | ✅ caption above the block |
| Copy as / save to Markdown | option text kept | option text kept | option text kept |
| GitHub, GitLab, … | ignored (language colors only) | ignored | ignored |
| Docusaurus, rehype-pretty-code, Expressive Code | mostly the same syntax | mostly the same syntax | mostly the same syntax |

Options come **after** the language in the info string, so Markdown viewers that do not know them still recognize the language and show the code unchanged.

---

## 7. Troubleshooting (FAQ)

**I don't see line numbers.**
1. Check that Settings → Markdown Extensions → **Code block line numbers** is not "Off".
2. With the default ("Only code with a language") the language must be **recognized**. Check the name for typos, or add `showLineNumbers`.
3. Make sure the block does not have `noLineNumbers`.

**Numbers on every block are distracting.**
Switch the setting to "Only code with a language" or "Off", or add `noLineNumbers` to that one block.

**I want numbers on a diagram (mermaid).**
Diagram blocks hide numbers by default. Write ```` ```mermaid showLineNumbers ```` to see them while editing.

**I wrote `{...}` but nothing is highlighted.**
The first word is the language. ```` ```{2} ```` makes `{2}` the language name. Put a language first: ```` ```text {2} ````
