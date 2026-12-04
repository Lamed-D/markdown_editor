import { describe, expect, it } from 'vitest';
import {
  computeRelativeFolderPath,
  flattenMarkdownFiles,
  isMarkdownFile,
  splitFileNameAndExt,
  type FileTreeEntry
} from '../src/shared/fileView';

describe('Markdown-only folder-path file view helpers', () => {
  it('accepts only markdown extensions and excludes .txt or other files', () => {
    expect(isMarkdownFile('README.md')).toBe(true);
    expect(isMarkdownFile('C:\\docs\\Guide.MARKDOWN')).toBe(true);
    expect(isMarkdownFile('/notes/draft.mdown')).toBe(true);
    expect(isMarkdownFile('/notes/spec.mkd')).toBe(true);
    expect(isMarkdownFile('/notes/alt.mkdn')).toBe(true);

    expect(isMarkdownFile('/notes/plain.txt')).toBe(false);
    expect(isMarkdownFile('/notes/image.png')).toBe(false);
    expect(isMarkdownFile('/notes/.hidden')).toBe(false);
    expect(isMarkdownFile('/notes/README')).toBe(false);
  });

  it('computes clean relative folder paths on Windows and POSIX', () => {
    expect(computeRelativeFolderPath('C:\\Users\\user\\notes', 'C:\\Users\\user\\notes\\index.md')).toBe('/');
    expect(
      computeRelativeFolderPath('C:\\Users\\user\\notes\\', 'C:\\Users\\user\\notes\\docs\\api\\spec.md')
    ).toBe('docs/api');
    expect(computeRelativeFolderPath('/home/user/vault', '/home/user/vault/daily/2026.md')).toBe('daily');
    expect(computeRelativeFolderPath('/home/user/vault', '/home/user/vault/root.md')).toBe('/');
  });

  it('splits filename stems and extensions cleanly', () => {
    expect(splitFileNameAndExt('문서.md')).toEqual({ stem: '문서', ext: '.md' });
    expect(splitFileNameAndExt('my.note.markdown')).toEqual({ stem: 'my.note', ext: '.markdown' });
    expect(splitFileNameAndExt('README')).toEqual({ stem: 'README', ext: '' });
  });

  it('flattens directory trees to markdown-only path items without folder rows', () => {
    const root = 'C:\\workspace\\docs';
    const tree: FileTreeEntry[] = [
      {
        name: 'empty-dir',
        path: 'C:\\workspace\\docs\\empty-dir',
        isDirectory: true,
        children: []
      },
      {
        name: 'guides',
        path: 'C:\\workspace\\docs\\guides',
        isDirectory: true,
        children: [
          {
            name: 'sub',
            path: 'C:\\workspace\\docs\\guides\\sub',
            isDirectory: true,
            children: [
              { name: 'deep.markdown', path: 'C:\\workspace\\docs\\guides\\sub\\deep.markdown', isDirectory: false }
            ]
          },
          { name: 'intro.md', path: 'C:\\workspace\\docs\\guides\\intro.md', isDirectory: false },
          { name: 'notes.txt', path: 'C:\\workspace\\docs\\guides\\notes.txt', isDirectory: false }
        ]
      },
      { name: 'README.md', path: 'C:\\workspace\\docs\\README.md', isDirectory: false },
      { name: 'todo.txt', path: 'C:\\workspace\\docs\\todo.txt', isDirectory: false }
    ];

    const items = flattenMarkdownFiles(tree, root);
    expect(items.map((item) => ({ name: item.name, folderPath: item.folderPath }))).toEqual([
      { name: 'README.md', folderPath: '/' },
      { name: 'intro.md', folderPath: 'guides' },
      { name: 'deep.markdown', folderPath: 'guides/sub' }
    ]);
  });
});

describe('isDocumentFile', () => {
  it('accepts Markdown and plain-text extensions in any case', async () => {
    const { isDocumentFile } = await import('../src/shared/fileView');
    for (const name of ['a.md', 'A.MD', 'notes.markdown', 'x.mkdn', 'C:\\docs\\read.me.txt', '/home/u/a.mdown']) {
      expect(isDocumentFile(name)).toBe(true);
    }
  });

  it('rejects other files, folders with dots, hidden files and names without an extension', async () => {
    const { isDocumentFile } = await import('../src/shared/fileView');
    for (const name of ['a.png', 'a.md.bak', 'README', 'C:\\my.md\\file', '/srv/site.md/index', '.md', '/home/u/.txt']) {
      expect(isDocumentFile(name)).toBe(false);
    }
  });
});
