/**
 * @fileoverview Global keyboard shortcuts (browser fallback + Esc).
 */
import type { AppContext } from './context';

export function installGlobalKeys(ctx: AppContext): void {
  const { wordCountPopover, quickOpenBackdrop, settingsModal } = ctx.els;
  // Global keyboard shortcuts (browser fallback + Esc)
  window.addEventListener('keydown', (e) => {
    if ((e.ctrlKey || e.metaKey) && e.key === '/') {
      e.preventDefault();
      ctx.source.toggleSourceMode();
    } else if ((e.ctrlKey || e.metaKey) && !e.shiftKey && e.key.toLowerCase() === 'p') {
      e.preventDefault();
      void ctx.quickOpen.openQuickOpenModal();
    } else if ((e.ctrlKey || e.metaKey) && e.key === ',') {
      e.preventDefault();
      void ctx.settingsUi.openSettingsModal();
    } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'f') {
      e.preventDefault();
      ctx.find.openFindPanel(false);
    } else if ((e.ctrlKey || e.metaKey) && e.altKey && !e.shiftKey && e.code === 'KeyH') {
      // Clean view. Handled here because the Ctrl+H branch below would otherwise swallow it
      // (a prevented key never reaches the menu accelerator).
      e.preventDefault();
      ctx.view.toggleCleanView();
    } else if ((e.ctrlKey || e.metaKey) && !e.altKey && e.key.toLowerCase() === 'h') {
      e.preventDefault();
      ctx.find.openFindPanel(true);
    } else if (e.key === 'F8') {
      e.preventDefault();
      ctx.focusMode = !ctx.focusMode;
      ctx.editor.setFocusMode(ctx.focusMode);
      ctx.view.syncModeBadges();
    } else if (e.key === 'F9') {
      e.preventDefault();
      ctx.typewriterMode = !ctx.typewriterMode;
      ctx.editor.setTypewriterMode(ctx.typewriterMode);
      ctx.view.syncModeBadges();
    } else if (e.key === 'F1' && !window.editorAPI?.openHelpGuide) {
      e.preventDefault();
      ctx.toolbar.openGuide('quick-start');
    } else if (e.key === 'Escape') {
      ctx.toolbar.closeHelpMenu();
      if (wordCountPopover) wordCountPopover.hidden = true;
      if (quickOpenBackdrop && !quickOpenBackdrop.hidden) quickOpenBackdrop.hidden = true;
      if (settingsModal && !settingsModal.hidden) settingsModal.hidden = true;
    }
  });
}
