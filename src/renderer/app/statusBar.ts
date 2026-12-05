/**
 * @fileoverview Status bar word count and its popover.
 */
import { t } from '../../shared/i18n';
import { formatReadingTime } from './util';
import type { AppContext, StatusBarApi } from './context';

export function createStatusBar(ctx: AppContext): StatusBarApi {
  const { wordCountLabel, wordCountPopover } = ctx.els;
  const updateStats = () => {
    const stats = ctx.editor.getStats();
    if (wordCountLabel) {
      wordCountLabel.textContent = t('status.wordCount', { words: stats.words, chars: stats.charsNoSpace });
    }
    const setText = (id: string, val: string | number) => {
      const el = document.getElementById(id);
      if (el) el.textContent = String(val);
    };
    setText('wc-words', stats.words);
    setText('wc-chars-nospace', stats.charsNoSpace);
    setText('wc-chars', stats.chars);
    setText('wc-lines', stats.lines);
    setText('wc-reading-time', formatReadingTime(stats.minutes, stats.seconds));

    const selSec = document.getElementById('wc-selection-section');
    if (selSec) {
      const hasSel = stats.selectedChars > 0 || stats.selectedWords > 0;
      selSec.hidden = !hasSel;
      if (hasSel) {
        setText('wc-sel-words', stats.selectedWords);
        setText('wc-sel-chars', stats.selectedChars);
        setText('wc-sel-lines', stats.selectedLines);
      }
    }
  };

  // The outline and the word count walk the whole document. One edit reports both a content
  // and a selection change, and key repeat produces several edits per frame: refresh them once
  // per frame instead of two or more times per keystroke.
  let chromeRefreshQueued = false;
  const scheduleChromeRefresh = () => {
    if (chromeRefreshQueued) return;
    chromeRefreshQueued = true;
    requestAnimationFrame(() => {
      chromeRefreshQueued = false;
      ctx.outline.renderOutline();
      updateStats();
    });
  };

  const installWordCountPopover = () => {
    // Word count popover toggle
    wordCountLabel?.addEventListener('click', (e) => {
      e.stopPropagation();
      if (!wordCountPopover) return;
      updateStats();
      wordCountPopover.hidden = !wordCountPopover.hidden;
    });
    document.addEventListener('click', (e) => {
      if (
        wordCountPopover &&
        !wordCountPopover.hidden &&
        !wordCountPopover.contains(e.target as Node) &&
        e.target !== wordCountLabel
      ) {
        wordCountPopover.hidden = true;
      }
    });
  };

  return { updateStats, scheduleChromeRefresh, installWordCountPopover };
}
