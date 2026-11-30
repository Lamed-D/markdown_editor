---
title: Live-Rendering Markdown Editor
author: markdown-editor
---

[toc]

# Live-Rendering Markdown Editor

In regular paragraphs, the Markdown markers for **bold**, *italic*, <u>underline</u>, `inline code`, ~~strikethrough~~, ==highlight==, superscript^2^, and subscript~2~ are hidden, and they reappear as soon as the cursor moves in.

IME input test: characters never break, even **while composing**, and markers are kept after composition ends.[^1]

> [!NOTE]
> Use `Ctrl+F` to find/replace in the document, `Ctrl+Shift+L` for the file tree and outline sidebar, and `F8`/`F9` for Focus and Typewriter modes.

## Feature Examples

- [x] Live inline marker show/hide (`**`, `*`, `` ` ``, `[text](url)`)
- [x] Multiple tabs, file tree and outline sidebar, HTML/PDF export
- [ ] IME-safe composition handling (Korean, Japanese, Chinese)

> Blockquotes, a [sample link](https://example.com), and inline math like $E = mc^2$ can all be edited in place.

```typescript {2}
function greet(name: string): string {
  return `Hello, ${name}!`;
}
```

| Item | Alignment | Notes |
| :--- | :---: | ---: |
| Custom core engine | Center | 100 |
| MathJax 4 | Center | 200 |

$$
\int_{0}^{\infty} e^{-x^2}\,dx = \frac{\sqrt{\pi}}{2}
$$

[^1]: Footnote definitions can also be edited right in the document.
