/**
 * @fileoverview Small renderer helpers shared by the feature modules: locale, reading time, path
 * names, the initial document, HTML escaping, message boxes and clipboard writes.
 */
import { getHelpGuide, getSampleDoc, isHelpGuideId } from '../../shared/helpGuides';
import { t } from '../../shared/i18n';

/** Preferred OS/browser languages, used to resolve the `auto` language setting. */
export function systemLanguages(): string[] {
  return typeof navigator !== 'undefined' ? [...(navigator.languages ?? []), navigator.language] : [];
}

/** "1분 5초" / "1 min 5 s" (minutes omitted when zero). */
export function formatReadingTime(minutes: number, seconds: number): string {
  return minutes > 0 ? t('stats.minSec', { min: minutes, sec: seconds }) : t('stats.sec', { sec: seconds });
}

export function baseNameOf(filePath: string): string {
  const parts = filePath.split(/[\\/]/);
  return parts[parts.length - 1] || filePath;
}

export function resolveInitialDocument(): { title: string; label: string; content: string; isGuide: boolean } {
  const params = new URLSearchParams(window.location.search);
  const guideParam = params.get('guide');
  if (params.get('blank') === '1') {
    return { title: t('doc.untitled'), label: t('doc.untitled'), content: '', isGuide: false };
  }
  if (isHelpGuideId(guideParam)) {
    const guide = getHelpGuide(guideParam);
    document.title = t('doc.windowTitle', { title: guide.title, app: t('app.name') });
    return {
      title: guide.title,
      label: t('help.tabLabel', { title: guide.title }),
      content: guide.content,
      isGuide: true
    };
  }
  return {
    title: t('doc.untitled'),
    label: t('doc.untitled'),
    content: getSampleDoc(),
    isGuide: false
  };
}

export const copyText = async (text: string | null | undefined) => {
  if (!text) return;
  if (window.editorAPI?.writeClipboard) {
    await window.editorAPI.writeClipboard(text);
  } else {
    await navigator.clipboard?.writeText(text).catch(() => undefined);
  }
};

export const notify = (title: string, message: string, detail?: string) => {
  if (window.editorAPI?.showMessage) {
    void window.editorAPI.showMessage({ title, message, detail });
  } else {
    window.alert(`${message}${detail ? `\n\n${detail}` : ''}`);
  }
};

/** Writes HTML + plain text so Word/Outlook paste formatted content and plain editors get text. */
export const writeRichClipboard = async (html: string, text: string) => {
  try {
    await navigator.clipboard.write([
      new ClipboardItem({
        'text/html': new Blob([html], { type: 'text/html' }),
        'text/plain': new Blob([text], { type: 'text/plain' })
      })
    ]);
  } catch {
    await copyText(text);
    notify(t('notify.copy'), t('notify.richCopyFallback'));
  }
};

export function escapeHtml(str: string): string {
  return str.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}
