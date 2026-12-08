/**
 * @fileoverview Toolbar buttons, the help menu and the insert dropdown.
 */
import { getHelpGuide, getSampleDoc, isHelpGuideId, type HelpGuideId } from '../../shared/helpGuides';
import { t } from '../../shared/i18n';
import { isMenuOpen, item, openMenu, sep, submenu } from '../ui/menu';
import { baseNameOf } from './util';
import type { AppContext, ToolbarApi } from './context';

export function createToolbar(ctx: AppContext): ToolbarApi {
  const { btnSourceToggle, btnHelpMenu, helpDropdownMenu } = ctx.els;
  const openGuide = (guideId: HelpGuideId) => {
    if (window.editorAPI?.openHelpGuide) {
      void window.editorAPI.openHelpGuide(guideId);
      return;
    }
    const guide = getHelpGuide(guideId);
    ctx.tabsApi.openInTab({
      title: guide.title,
      filePath: null,
      content: guide.content,
      dirty: false,
      isGuide: true
    });
  };

  const closeHelpMenu = () => {
    if (helpDropdownMenu) helpDropdownMenu.hidden = true;
    btnHelpMenu?.setAttribute('aria-expanded', 'false');
  };

  const insertImageViaDialog = async () => {
    if (ctx.isSourceMode) ctx.source.toggleSourceMode();
    const picked = await window.editorAPI?.pickImage();
    if (!picked) return; // Dialog cancelled: insert nothing
    await ctx.editor.insertImageFromSource({ src: picked, alt: baseNameOf(picked).replace(/\.[^.]+$/, '') });
  };

  const install = () => {
    // Toolbar buttons
    document.getElementById('btn-new-tab')?.addEventListener('click', () => {
      ctx.tabsApi.openInTab({ title: t('doc.untitled'), filePath: null, content: '' });
    });
    document.getElementById('btn-find')?.addEventListener('click', () => ctx.find.openFindPanel(true));

    btnHelpMenu?.addEventListener('click', (e) => {
      e.stopPropagation();
      if (!helpDropdownMenu) return;
      const nextHidden = !helpDropdownMenu.hidden;
      helpDropdownMenu.hidden = nextHidden;
      btnHelpMenu.setAttribute('aria-expanded', String(!nextHidden));
    });
    document.addEventListener('click', (e) => {
      if (
        helpDropdownMenu &&
        !helpDropdownMenu.hidden &&
        !helpDropdownMenu.contains(e.target as Node) &&
        e.target !== btnHelpMenu
      ) {
        closeHelpMenu();
      }
    });
    helpDropdownMenu?.querySelectorAll<HTMLButtonElement>('[data-guide]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const guideId = btn.dataset.guide;
        closeHelpMenu();
        if (isHelpGuideId(guideId)) openGuide(guideId);
      });
    });
    document.getElementById('btn-help-sample')?.addEventListener('click', () => {
      closeHelpMenu();
      ctx.tabsApi.openInTab({ title: t('doc.sample'), filePath: null, content: getSampleDoc() });
    });
    document.getElementById('btn-help-about')?.addEventListener('click', () => {
      closeHelpMenu();
      if (window.editorAPI?.showAbout) {
        void window.editorAPI.showAbout();
      } else {
        window.alert(t('app.about', { version: __APP_VERSION__ }));
      }
    });

    document.getElementById('btn-open')?.addEventListener('click', async () => {
      const res = await window.editorAPI?.openFile();
      if (res) {
        ctx.tabsApi.openInTab({
          title: baseNameOf(res.filePath),
          filePath: res.filePath,
          content: res.content,
          encoding: res.encoding
        });
      }
    });
    document.getElementById('btn-save')?.addEventListener('click', () => void ctx.tabsApi.saveActiveTab(false));
    document.getElementById('btn-table')?.addEventListener('click', () => {
      if (ctx.isSourceMode) ctx.source.toggleSourceMode();
      ctx.editor.insertTable(3, 3);
    });
    document.getElementById('btn-code')?.addEventListener('click', () => {
      if (ctx.isSourceMode) ctx.source.toggleSourceMode();
      ctx.editor.applyFormatCommand('code_block');
    });
    document.getElementById('btn-math')?.addEventListener('click', () => {
      if (ctx.isSourceMode) ctx.source.toggleSourceMode();
      ctx.editor.applyFormatCommand('math_block');
    });
    document.getElementById('btn-toc')?.addEventListener('click', () => {
      if (ctx.isSourceMode) ctx.source.toggleSourceMode();
      ctx.editor.applyFormatCommand('toc');
    });

    document.getElementById('btn-image')?.addEventListener('click', () => void insertImageViaDialog());
    document.getElementById('btn-link')?.addEventListener('click', () => {
      if (ctx.isSourceMode) ctx.source.toggleSourceMode();
      void ctx.actions.dispatchAction('insertLinkByUrl');
    });
    // "삽입 ▾": the rest of the insert commands in one dropdown (same menu component as right-click)
    const btnInsertMore = document.getElementById('btn-insert-more');
    let insertMenuWasOpen = false;
    // window-capture runs before the menu's document-capture "outside click" closer
    window.addEventListener(
      'mousedown',
      (e) => {
        if (btnInsertMore?.contains(e.target as Node)) insertMenuWasOpen = isMenuOpen();
      },
      true
    );
    btnInsertMore?.addEventListener('click', () => {
      if (insertMenuWasOpen) return; // second click on the button closes the dropdown
      const r = btnInsertMore.getBoundingClientRect();
      const f = (cmd: string) => () => ctx.actions.dispatchFormat(cmd);
      const a = (name: string, arg?: unknown) => () => void ctx.actions.dispatchAction(name, arg);
      openMenu(
        [
          item(t('insert.link'), a('insertLinkByUrl'), { shortcut: 'Ctrl+Alt+K' }),
          item(t('insert.webImage'), a('insertImageByUrl'), { shortcut: 'Ctrl+Alt+I' }),
          item(t('insert.localImage'), () => void insertImageViaDialog(), { shortcut: 'Ctrl+Shift+I' }),
          sep(),
          item(t('insert.footnote'), a('insertFootnote')),
          item(t('insert.horizontalRule'), f('horizontal_rule')),
          item(t('insert.inlineMath'), f('inline_math'), { shortcut: 'Ctrl+Shift+E' }),
          item(t('insert.quote'), f('blockquote'), { shortcut: 'Ctrl+Shift+Q' }),
          item(t('insert.taskList'), f('task_list'), { shortcut: 'Ctrl+Shift+X' }),
          submenu(t('insert.callouts'), [
            item(t('insert.calloutNote'), f('callout:NOTE')),
            item(t('insert.calloutTip'), f('callout:TIP')),
            item(t('insert.calloutImportant'), f('callout:IMPORTANT')),
            item(t('insert.calloutWarning'), f('callout:WARNING')),
            item(t('insert.calloutCaution'), f('callout:CAUTION')),
            item(t('insert.calloutSummary'), f('callout:SUMMARY')),
            item(t('insert.calloutMemo'), f('callout:MEMO')),
            item(t('insert.calloutCheck'), f('callout:CHECK')),
            item(t('insert.calloutQuestion'), f('callout:QUESTION'))
          ]),
          submenu(t('insert.diagrams'), [
            item('mermaid', f('diagram:mermaid')),
            item(t('insert.diagramSequence'), f('diagram:sequence')),
            item(t('insert.diagramFlow'), f('diagram:flow'))
          ]),
          sep(),
          item(t('insert.htmlBlock'), f('html_block')),
          item(t('insert.frontMatter'), f('front_matter')),
          item(t('insert.comment'), a('insertComment'))
        ],
        r.left,
        r.bottom + 4
      );
    });
    btnSourceToggle?.addEventListener('click', ctx.source.toggleSourceMode);
  };

  return { openGuide, closeHelpMenu, insertImageViaDialog, install };
}
