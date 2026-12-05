/**
 * @fileoverview Markdown source mode: swaps the rendered editor for a CodeMirror view of the
 * Markdown text and back, keeping the cursor and the scroll position.
 */
import { history as cmHistory, historyKeymap } from '@codemirror/commands';
import { appDefaultKeymap } from '../editor/cmKeymaps';
import { markdown as cmMarkdown } from '@codemirror/lang-markdown';
import { EditorState as CMState } from '@codemirror/state';
import { EditorView as CMView, keymap as cmKeymap, lineNumbers } from '@codemirror/view';
import { t } from '../../shared/i18n';
import type { EditorState } from '../../core/editor';
import { closeBlockSourceEditor, isBlockSourceEditorOpen } from '../editor/blockSourceEditor';
import {
  docPosToSourceOffset,
  parseMarkdownWithLines,
  serializeDocumentWithMap,
  sourceOffsetToDocPos,
  sourceOffsetToParsedDocPos,
  type SourceMap
} from '../editor/markdown/sourceMap';
import { getSourceSnapshot } from '../editor/plugins/sourceSnapshotPlugin';
import type { AppContext, SourceModeApi } from './context';

export function createSourceMode(ctx: AppContext): SourceModeApi {
  const { writeEl, sourceHost, editorScrollEl, btnSourceToggle } = ctx.els;
  /** Rendered state and source map captured when entering source mode (restored if unedited). */
  let sourceEntry: { state: EditorState; map: SourceMap } | null = null;

  /**
   * Selected text in source mode, or the whole text with nothing selected. Read from the editor
   * state: CodeMirror only renders the lines near the screen, so the browser's own selection
   * misses the rest of a long selection.
   */
  const sourceSelectionText = (): string => {
    if (!ctx.sourceCm) return '';
    const { state } = ctx.sourceCm;
    const parts = state.selection.ranges.filter((r) => !r.empty).map((r) => state.sliceDoc(r.from, r.to));
    return parts.length ? parts.join(state.lineBreak) : state.doc.toString();
  };

  /**
   * Runs `align` now and once more after async content (CodeMirror measuring, MathJax, mermaid,
   * images) has settled — unless the view was scrolled in between (e.g. an outline jump).
   */
  const alignScrollTwice = (align: () => void) => {
    align();
    const settled = editorScrollEl?.scrollTop ?? 0;
    requestAnimationFrame(() => {
      if ((editorScrollEl?.scrollTop ?? 0) !== settled) return;
      align();
      const again = editorScrollEl?.scrollTop ?? 0;
      window.setTimeout(() => {
        if ((editorScrollEl?.scrollTop ?? 0) === again) align();
      }, 300);
    });
  };

  const toggleSourceMode = () => {
    // Keep edits made in a block source panel before the document is re-read.
    if (isBlockSourceEditorOpen()) closeBlockSourceEditor(true);
    ctx.isSourceMode = !ctx.isSourceMode;
    if (ctx.isSourceMode) {
      // Remember what is on screen and where the cursor is, in rendered terms.
      const anchor = ctx.editor.getViewportAnchor();
      const entryState = ctx.editor.getState();
      // The text a save writes: unedited blocks as they were read, not the normalized form.
      const map = serializeDocumentWithMap(entryState.doc, getSourceSnapshot(entryState));
      const md = map.markdown;
      sourceEntry = { state: entryState, map };
      const cursorOffset = docPosToSourceOffset(map, entryState.selection.head);
      ctx.tabsApi.getActiveTab().content = md;
      writeEl.style.display = 'none';
      sourceHost.style.display = 'block';
      ctx.sourceCm?.destroy();
      ctx.sourceCm = new CMView({
        parent: sourceHost,
        state: CMState.create({
          doc: md,
          selection: { anchor: Math.min(cursorOffset, md.length) },
          extensions: [
            lineNumbers(),
            cmMarkdown(),
            cmHistory(),
            CMView.lineWrapping,
            cmKeymap.of([...historyKeymap, ...appDefaultKeymap]),
            CMView.updateListener.of((u) => {
              if (u.docChanged) {
                const tab = ctx.tabsApi.getActiveTab();
                tab.content = u.state.doc.toString();
                ctx.tabsApi.refreshDirty(tab, tab.content);
                ctx.tabsApi.syncWindowContext(tab);
                ctx.tabsApi.renderTabs();
                ctx.drafts.scheduleDraftPersist();
              }
            })
          ]
        })
      });
      ctx.sourceCm.focus();
      if (anchor && editorScrollEl) {
        const anchorOffset = Math.min(docPosToSourceOffset(map, anchor.pos), md.length);
        const cm = ctx.sourceCm;
        alignScrollTwice(() => {
          if (ctx.sourceCm !== cm) return;
          const lineTop = cm.lineBlockAt(anchorOffset).top + cm.documentTop;
          editorScrollEl.scrollTop += lineTop - editorScrollEl.getBoundingClientRect().top - anchor.offsetPx;
        });
      }
      if (btnSourceToggle) btnSourceToggle.textContent = t('toolbar.renderedMode');
    } else {
      const md = ctx.sourceCm ? ctx.sourceCm.state.doc.toString() : ctx.editor.getMarkdown();
      // Cursor and the source line shown at the top, in source terms.
      let cursorOffset = 0;
      let topOffset: number | null = null;
      let topPx = 0;
      if (ctx.sourceCm && editorScrollEl) {
        cursorOffset = ctx.sourceCm.state.selection.main.head;
        const containerTop = editorScrollEl.getBoundingClientRect().top;
        const block = ctx.sourceCm.lineBlockAtHeight(Math.max(0, containerTop - ctx.sourceCm.documentTop + 2));
        topOffset = block.from;
        topPx = block.top + ctx.sourceCm.documentTop - containerTop;
      }
      ctx.sourceCm?.destroy();
      ctx.sourceCm = null;
      sourceHost.style.display = 'none';
      writeEl.style.display = 'block';

      let toDocPos: (offset: number) => number;
      const entry = sourceEntry;
      sourceEntry = null;
      if (entry && md === entry.map.markdown) {
        // Unedited: restore the exact rendered state (keeps undo history and node views).
        ctx.editor.setState(entry.state);
        toDocPos = (offset) => sourceOffsetToDocPos(entry.map, offset);
      } else {
        ctx.editor.setMarkdown(md);
        const parsed = parseMarkdownWithLines(md);
        toDocPos = (offset) => sourceOffsetToParsedDocPos(parsed.doc, parsed.topLines, md, offset);
      }
      ctx.tabsApi.getActiveTab().content = md;
      ctx.status.updateStats();
      ctx.outline.renderOutline();
      ctx.editor.setCursor(toDocPos(cursorOffset));
      if (topOffset !== null) {
        const topPos = toDocPos(topOffset);
        alignScrollTwice(() => ctx.editor.scrollPosToOffset(topPos, topPx));
      }
      if (btnSourceToggle) btnSourceToggle.textContent = t('toolbar.sourceMode');
    }
    document.getElementById('btn-status-source')?.classList.toggle('is-active', ctx.isSourceMode);
    ctx.tabsApi.syncUiState();
  };

  const ensureRenderedView = () => {
    if (ctx.isSourceMode) toggleSourceMode();
  };

  return { sourceSelectionText, toggleSourceMode, ensureRenderedView };
}
