import { languages } from '@codemirror/language-data';
import { isPlainTextLanguage, resolveCodeLanguage } from '../src/renderer/editor/codeLanguage';

const resolve = (name: string) => resolveCodeLanguage(languages, name)?.name ?? null;

describe('code block language resolution', () => {
  it('treats plain-text info strings as no highlighting (not LaTeX)', () => {
    for (const name of ['text', 'plaintext', 'Text', 'txt', 'plain', 'none', 'output']) {
      expect(isPlainTextLanguage(name)).toBe(true);
      expect(resolve(name)).toBeNull();
    }
  });

  it('still resolves real languages by name and alias', () => {
    expect(resolve('javascript')).toBe('JavaScript');
    expect(resolve('js')).toBe('JavaScript');
    expect(resolve('python')).toBe('Python');
    expect(resolve('py')).toBe('Python');
    expect(resolve('tex')).toBe('LaTeX');
    expect(resolve('latex')).toBe('LaTeX');
  });

  it('does not accept an alias that is only a substring of the info string', () => {
    expect(resolve('context')).toBeNull();
    expect(resolve('textfile')).toBeNull();
  });

  it('accepts a whole-word alias inside a longer info string', () => {
    expect(resolve('python title="x"')).toBe('Python');
  });

  it('returns null for empty or unknown names', () => {
    expect(resolve('')).toBeNull();
    expect(resolve('definitely-not-a-language')).toBeNull();
  });
});
