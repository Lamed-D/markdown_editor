/**
 * @fileoverview Built-in help guides (Quick Start, Markdown Reference, Shortcuts, and
 * Tables/Math/Code guide) and the sample document, in Korean and English.
 *
 * The documents are plain Markdown files under `docs/<locale>/` bundled with `?raw`, so they
 * work in Main, Renderer and tests without any file I/O. The UI language picks the file.
 */

import { getLocale, type Locale } from './i18n';
import koQuickStart from './docs/ko/quick-start.md?raw';
import koMarkdownReference from './docs/ko/markdown-reference.md?raw';
import koShortcuts from './docs/ko/shortcuts.md?raw';
import koTableMathCode from './docs/ko/table-math-code.md?raw';
import koCodeBlocks from './docs/ko/code-blocks.md?raw';
import koSample from './docs/ko/sample.md?raw';
import enQuickStart from './docs/en/quick-start.md?raw';
import enMarkdownReference from './docs/en/markdown-reference.md?raw';
import enShortcuts from './docs/en/shortcuts.md?raw';
import enTableMathCode from './docs/en/table-math-code.md?raw';
import enCodeBlocks from './docs/en/code-blocks.md?raw';
import enSample from './docs/en/sample.md?raw';

export type HelpGuideId = 'quick-start' | 'markdown-reference' | 'shortcuts' | 'table-math-code' | 'code-blocks';

export interface HelpGuide {
  id: HelpGuideId;
  title: string;
  description: string;
  content: string;
}

interface GuideMeta {
  title: string;
  description: string;
}

const META: Record<Locale, Record<HelpGuideId, GuideMeta>> = {
  ko: {
    'quick-start': {
      title: '빠른 시작 가이드',
      description: '실시간 렌더링 마크다운 에디터, 사이드바, 다중 탭, 보기 모드 사용법'
    },
    'markdown-reference': {
      title: '마크다운 문법 안내',
      description: '지원하는 모든 마크다운 블록, 확장 문법 및 인라인 서식 요약'
    },
    shortcuts: {
      title: '단축키 안내',
      description: '파일, 탭, 검색, 서식, 보기 모드, 목록, 표, 코드 및 수식 편집 단축키 모음'
    },
    'table-math-code': {
      title: '표·수식·코드 블록 가이드',
      description: '표, MathJax 4 수식, CodeMirror 6 코드 블록 상세 사용법'
    },
    'code-blocks': {
      title: '코드 블록 가이드',
      description: '언어 지정, 줄 번호, 줄 강조, 블록별 옵션과 내보내기'
    }
  },
  en: {
    'quick-start': {
      title: 'Quick Start Guide',
      description: 'Live-rendering Markdown editor, sidebar, multiple tabs and view modes'
    },
    'markdown-reference': {
      title: 'Markdown Reference',
      description: 'Every supported Markdown block, extended syntax and inline format at a glance'
    },
    shortcuts: {
      title: 'Keyboard Shortcuts',
      description: 'Shortcuts for files, tabs, search, formatting, view modes, lists, tables, code and math'
    },
    'table-math-code': {
      title: 'Tables, Math & Code Blocks',
      description: 'Tables, MathJax 4 math and CodeMirror 6 code blocks in detail'
    },
    'code-blocks': {
      title: 'Code Blocks Guide',
      description: 'Languages, line numbers, highlighted lines, per-block options and export'
    }
  }
};

const CONTENT: Record<Locale, Record<HelpGuideId | 'sample', string>> = {
  ko: {
    'quick-start': koQuickStart,
    'markdown-reference': koMarkdownReference,
    shortcuts: koShortcuts,
    'table-math-code': koTableMathCode,
    'code-blocks': koCodeBlocks,
    sample: koSample
  },
  en: {
    'quick-start': enQuickStart,
    'markdown-reference': enMarkdownReference,
    shortcuts: enShortcuts,
    'table-math-code': enTableMathCode,
    'code-blocks': enCodeBlocks,
    sample: enSample
  }
};

export const HELP_GUIDE_ORDER: HelpGuideId[] = [
  'quick-start',
  'markdown-reference',
  'shortcuts',
  'table-math-code',
  'code-blocks'
];

/** A help guide in the given language (defaults to the current UI language). */
export function getHelpGuide(id: HelpGuideId, locale: Locale = getLocale()): HelpGuide {
  return { id, ...META[locale][id], content: CONTENT[locale][id] };
}

/**
 * Stable command id of a guide's Help-menu item: its Korean title. User shortcuts in
 * `conf.user.json` → `keyBinding` are keyed by it, so it must not change with the UI language.
 */
export function helpGuideCommandId(id: HelpGuideId): string {
  return META.ko[id].title;
}

/** The sample document shown on first launch and via Help → Sample document. */
export function getSampleDoc(locale: Locale = getLocale()): string {
  return CONTENT[locale].sample;
}

/** Korean guides (kept for callers that predate localization). */
export const HELP_GUIDES: Record<HelpGuideId, HelpGuide> = Object.fromEntries(
  HELP_GUIDE_ORDER.map((id) => [id, getHelpGuide(id, 'ko')])
) as Record<HelpGuideId, HelpGuide>;

export function isHelpGuideId(value: string | null | undefined): value is HelpGuideId {
  return Boolean(value && (HELP_GUIDE_ORDER as string[]).includes(value));
}
