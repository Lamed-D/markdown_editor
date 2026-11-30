import { describe, expect, it } from 'vitest';
import { HELP_GUIDES, HELP_GUIDE_ORDER, isHelpGuideId } from '../src/shared/helpGuides';
import { parseMarkdown } from '../src/renderer/editor/markdown/parser';
import { serializeMarkdown } from '../src/renderer/editor/markdown/serializer';

describe('Korean Help guides', () => {
  it('provides Quick Start, Markdown Reference, Shortcuts, and Table/Math/Code guides in Korean', () => {
    expect(HELP_GUIDE_ORDER).toEqual([
      'quick-start',
      'markdown-reference',
      'shortcuts',
      'table-math-code',
      'code-blocks'
    ]);
    expect(HELP_GUIDES['code-blocks'].title).toBe('코드 블록 가이드');
    expect(HELP_GUIDES['quick-start'].title).toBe('빠른 시작 가이드');
    expect(HELP_GUIDES['markdown-reference'].title).toBe('마크다운 문법 안내');
    expect(isHelpGuideId('quick-start')).toBe(true);
    expect(isHelpGuideId('unknown')).toBe(false);
  });

  it('parses and serializes every built-in Korean Help guide without error', () => {
    for (const id of HELP_GUIDE_ORDER) {
      const guide = HELP_GUIDES[id];
      const doc = parseMarkdown(guide.content);
      expect(doc.childCount).toBeGreaterThan(2);
      const serialized = serializeMarkdown(doc);
      expect(serialized).toContain(guide.title);
    }
  });
});
