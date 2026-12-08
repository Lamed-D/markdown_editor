# Third-Party Open Source Notices

All document modeling, selection/transaction state, history, decorations, tables, input rules, and CommonMark/GFM/extended Markdown parsing & serialization in `src/core/` are self-implemented under this repository's [MIT License](./LICENSE).

The project uses the following third-party open-source packages (matching the CodeMirror + MathJax + Electron architecture):

| Package / Project | License | Role | Repository / Source |
| :--- | :--- | :--- | :--- |
| CodeMirror 6 (`@codemirror/commands`, `@codemirror/lang-*`, `@codemirror/language`, `@codemirror/language-data`, `@codemirror/state`, `@codemirror/view`) | MIT | Fenced code block & source mode editor | https://codemirror.net |
| Lezer (`@lezer/highlight`) | MIT | CodeMirror syntax highlighting tags | https://lezer.codemirror.net |
| MathJax 4 (`mathjax`) | Apache-2.0 | TeX/LaTeX math to SVG renderer | https://github.com/mathjax/MathJax |
| MathJax fonts (`@mathjax/mathjax-newcm-font`, `@mathjax/mathjax-mhchem-font-extension`) | Apache-2.0 / OFL-1.1 (font data) | Offline glyph data, `\ce{}` chemistry | https://github.com/mathjax/MathJax-fonts |
| mermaid (`mermaid`) | MIT | Diagram rendering | https://github.com/mermaid-js/mermaid |
| DOMPurify (`dompurify`) | Apache-2.0 OR MPL-2.0 | Sanitizes HTML written inside documents before it is rendered | https://github.com/cure53/DOMPurify |
| Open Sans (`@fontsource/open-sans`) | SIL Open Font License 1.1 | Default theme body font (bundled, offline) | https://github.com/fontsource/font-files |
| Gaegu (`@fontsource/gaegu`) | SIL Open Font License 1.1 | Handwritten card titles of the Study notes style (bundled, offline) | https://github.com/fontsource/font-files |
| electron-builder (`electron-builder`) | MIT | Windows installer / portable exe packaging | https://github.com/electron-userland/electron-builder |
| Electron (`electron`) | MIT | Desktop application runtime | https://github.com/electron/electron |
| electron-vite (`electron-vite`) | MIT | Electron Vite build tooling | https://github.com/alex8088/electron-vite |
| Vite (`vite`) | MIT | Frontend bundler | https://github.com/vitejs/vite |
| Vitest (`vitest`) | MIT | Unit & integration test runner | https://github.com/vitest-dev/vitest |
| TypeScript (`typescript`) | Apache-2.0 | Static type checker & compiler | https://github.com/microsoft/TypeScript |
| jsdom (`jsdom`) | MIT | Headless DOM test environment | https://github.com/jsdom/jsdom |

## Note on Apache-2.0 Dependencies

`mathjax` and `typescript` are licensed under the Apache License, Version 2.0 (https://www.apache.org/licenses/LICENSE-2.0). When distributing compiled or bundled builds that include MathJax assets, retain the MathJax `LICENSE` notice from `node_modules/mathjax/LICENSE`.
