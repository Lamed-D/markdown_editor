/**
 * @fileoverview Main-process rules that protect the user's files: which paths a window may
 * change without asking, network paths named by a document, per-window knowledge of what is
 * on disk, and the settings file that could not be read.
 */

import { mkdir, mkdtemp, readFile, rm, rmdir, stat, writeFile } from 'fs/promises';
import { tmpdir } from 'os';
import { join } from 'path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { WindowDiskStates, type DiskState } from '../src/main/diskState';
import {
  isNetworkPath,
  isNetworkPathAllowed,
  isPlainFileName,
  networkShareRoot,
  PathGrants,
  plainImageFileName,
  resolveImageCopyDir
} from '../src/main/pathPolicy';
import { SettingsFile } from '../src/main/settingsFile';
import { DEFAULT_SETTINGS, mergeAppSettings } from '../src/shared/settings';

let dir = '';

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'md-hardening-'));
});

afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

describe('isPlainFileName', () => {
  it('accepts ordinary names', () => {
    expect(isPlainFileName('notes.md')).toBe(true);
    expect(isPlainFileName('새 문서 (2).md')).toBe(true);
    expect(isPlainFileName('.hidden')).toBe(true);
  });

  it('rejects anything that could leave the folder', () => {
    for (const name of [
      '',
      '.',
      '..',
      '...',
      '..\\evil.md',
      '../evil.md',
      'a/b.md',
      'a\\b.md',
      'C:evil.md',
      'a\u0000b'
    ]) {
      expect(isPlainFileName(name), name).toBe(false);
    }
  });
});

describe('plainImageFileName', () => {
  it('keeps a plain name', () => {
    expect(plainImageFileName('photo.png', 'x.png')).toBe('photo.png');
  });

  it('drops folders and reserved characters', () => {
    expect(plainImageFileName('..\\..\\Startup\\evil.png', 'x.png')).toBe('evil.png');
    expect(plainImageFileName('../../evil.png', 'x.png')).toBe('evil.png');
    expect(plainImageFileName('a:b?.png', 'x.png')).toBe('a-b-.png');
  });

  it('uses the fallback when nothing usable is left', () => {
    expect(plainImageFileName('..', 'x.png')).toBe('x.png');
    expect(plainImageFileName('a/', 'x.png')).toBe('x.png');
    expect(plainImageFileName('', 'x.png')).toBe('x.png');
  });
});

describe('network paths', () => {
  it('recognizes UNC forms on Windows', () => {
    for (const p of [
      '\\\\host\\share\\a.png',
      '//host/share/a.png',
      '\\\\?\\UNC\\host\\share\\a.png',
      '\\/host/share/a.png'
    ]) {
      expect(isNetworkPath(p, 'win32'), p).toBe(true);
    }
  });

  it('treats drive paths as local, also in device syntax', () => {
    for (const p of ['C:\\docs\\a.png', 'C:/docs/a.png', '\\\\?\\C:\\docs\\a.png', '\\docs\\a.png', 'a\\\\b.png']) {
      expect(isNetworkPath(p, 'win32'), p).toBe(false);
    }
  });

  it('does not apply to other platforms', () => {
    expect(isNetworkPath('//host/share/a.png', 'linux')).toBe(false);
  });

  it('finds the share of a path', () => {
    expect(networkShareRoot('\\\\Host\\Share\\dir\\a.png', 'win32')).toBe('\\\\host\\share');
    expect(networkShareRoot('//host/share/a.png', 'win32')).toBe('\\\\host\\share');
    expect(networkShareRoot('\\\\?\\UNC\\host\\share\\a.png', 'win32')).toBe('\\\\host\\share');
    expect(networkShareRoot('C:\\a.png', 'win32')).toBeNull();
  });

  it('allows a network image only for a document on the same share', () => {
    const img = '\\\\host\\share\\img\\a.png';
    expect(isNetworkPathAllowed(img, 'C:\\docs\\a.md', 'win32')).toBe(false);
    expect(isNetworkPathAllowed(img, null, 'win32')).toBe(false);
    expect(isNetworkPathAllowed(img, '\\\\other\\share\\a.md', 'win32')).toBe(false);
    expect(isNetworkPathAllowed(img, '\\\\host\\other\\a.md', 'win32')).toBe(false);
    expect(isNetworkPathAllowed(img, '\\\\HOST\\share\\notes\\a.md', 'win32')).toBe(true);
    expect(isNetworkPathAllowed('C:\\docs\\a.png', null, 'win32')).toBe(true);
  });
});

describe('resolveImageCopyDir', () => {
  it('uses the configured folder when the page asks for nothing', () => {
    expect(resolveImageCopyDir({ configured: 'assets', baseDir: dir })).toBe(join(dir, 'assets'));
  });

  it('accepts a requested folder inside the document folder', () => {
    expect(resolveImageCopyDir({ requested: 'img/2024', configured: 'assets', baseDir: dir })).toBe(
      join(dir, 'img', '2024')
    );
  });

  it('accepts a requested folder inside a folder the window opened', () => {
    const docDir = join(dir, 'root', 'notes');
    const requested = join(dir, 'root', 'media');
    expect(
      resolveImageCopyDir({ requested, configured: 'assets', baseDir: docDir, folderRoots: [join(dir, 'root')] })
    ).toBe(requested);
  });

  it('falls back to the configured folder for a requested folder outside', () => {
    const docDir = join(dir, 'notes');
    const expected = join(docDir, 'assets');
    expect(resolveImageCopyDir({ requested: '../../elsewhere', configured: 'assets', baseDir: docDir })).toBe(expected);
    expect(resolveImageCopyDir({ requested: join(dir, 'other'), configured: 'assets', baseDir: docDir })).toBe(
      expected
    );
  });

  it('accepts the folder from the user settings even when it is elsewhere', () => {
    const configured = join(dir, 'all-images');
    expect(resolveImageCopyDir({ requested: configured, configured, baseDir: join(dir, 'notes') })).toBe(configured);
  });

  it.runIf(process.platform === 'win32')('never follows a requested network folder', () => {
    const docDir = join(dir, 'notes');
    for (const requested of ['\\\\host\\share\\in', '//host/share/in', '\\\\?\\UNC\\host\\share\\in']) {
      expect(resolveImageCopyDir({ requested, configured: 'assets', baseDir: docDir })).toBe(join(docDir, 'assets'));
    }
  });
});

describe('PathGrants', () => {
  it('grants only the window that was given the path', () => {
    const grants = new PathGrants();
    const file = join(dir, 'a.md');
    grants.grantFile(1, file);
    expect(grants.isGranted(1, file)).toBe(true);
    expect(grants.isGranted(2, file)).toBe(false);
    expect(grants.isGranted(1, join(dir, 'b.md'))).toBe(false);
  });

  it('covers everything inside an opened folder, and nothing outside it', () => {
    const grants = new PathGrants();
    const root = join(dir, 'root');
    grants.grantFolder(1, root);
    expect(grants.isGranted(1, join(root, 'sub', 'a.md'))).toBe(true);
    expect(grants.isGranted(1, join(root, '..', 'a.md'))).toBe(false);
    expect(grants.isGranted(1, join(dir, 'root-other', 'a.md'))).toBe(false);
    expect(grants.hasFolder(1, root)).toBe(true);
    expect(grants.hasFolder(2, root)).toBe(false);
  });

  it('moves file grants along with a renamed file or folder', () => {
    const grants = new PathGrants();
    grants.grantFile(1, join(dir, 'old', 'a.md'));
    grants.grantFile(1, join(dir, 'older', 'b.md'));
    grants.movePath(1, join(dir, 'old'), join(dir, 'new'));
    expect(grants.isGranted(1, join(dir, 'new', 'a.md'))).toBe(true);
    expect(grants.isGranted(1, join(dir, 'old', 'a.md'))).toBe(false);
    expect(grants.isGranted(1, join(dir, 'older', 'b.md'))).toBe(true);
  });

  it('forgets a closed window', () => {
    const grants = new PathGrants();
    grants.grantFile(1, join(dir, 'a.md'));
    grants.grantFolder(1, dir);
    grants.dropWindow(1);
    expect(grants.isGranted(1, join(dir, 'a.md'))).toBe(false);
  });

  it('knows which network shares the user works on', () => {
    const grants = new PathGrants();
    expect(grants.coversNetworkShare('\\\\host\\share\\a.png', 'win32')).toBe(false);
    grants.grantFile(1, '\\\\host\\share\\notes\\a.md');
    expect(grants.coversNetworkShare('\\\\host\\share\\img\\a.png', 'win32')).toBe(process.platform === 'win32');
    expect(grants.coversNetworkShare('\\\\host\\private\\a.png', 'win32')).toBe(false);
  });
});

describe('WindowDiskStates', () => {
  const state = (hash: string): DiskState => ({ mtimeMs: 1, size: 1, hash, encoding: 'utf-8', bom: false });

  it('keeps what each window saw apart', () => {
    const states = new WindowDiskStates();
    const file = join(dir, 'a.md');
    states.set(1, file, state('v1'));
    states.set(2, file, state('v1'));
    // Window 1 saves: window 2 must still compare against what it read itself
    states.set(1, file, state('v2'));
    expect(states.get(1, file)?.hash).toBe('v2');
    expect(states.get(2, file)?.hash).toBe('v1');
    expect(states.get(3, file)).toBeUndefined();
  });

  it('silences the watcher only for the window that wrote', () => {
    const states = new WindowDiskStates();
    const file = join(dir, 'a.md');
    states.markSelfWrite(1, file, 1000);
    expect(states.isRecentSelfWrite(1, file, 1200)).toBe(true);
    expect(states.isRecentSelfWrite(2, file, 1200)).toBe(false);
    expect(states.isRecentSelfWrite(1, file, 3000)).toBe(false);
  });

  it('moves the state of a renamed file', () => {
    const states = new WindowDiskStates();
    states.set(1, join(dir, 'a.md'), state('a'));
    states.movePath(1, join(dir, 'a.md'), join(dir, 'b.md'));
    expect(states.get(1, join(dir, 'a.md'))).toBeUndefined();
    expect(states.get(1, join(dir, 'b.md'))?.hash).toBe('a');
  });

  it('moves the state of every document under a renamed folder', () => {
    const states = new WindowDiskStates();
    states.set(1, join(dir, 'old', 'a.md'), state('a'));
    states.set(1, join(dir, 'old', 'sub', 'b.md'), state('b'));
    states.set(1, join(dir, 'older', 'c.md'), state('c'));
    states.set(2, join(dir, 'old', 'a.md'), state('other window'));
    states.movePath(1, join(dir, 'old'), join(dir, 'new'));
    expect(states.get(1, join(dir, 'new', 'a.md'))?.hash).toBe('a');
    expect(states.get(1, join(dir, 'new', 'sub', 'b.md'))?.hash).toBe('b');
    expect(states.get(1, join(dir, 'old', 'a.md'))).toBeUndefined();
    expect(states.get(1, join(dir, 'older', 'c.md'))?.hash).toBe('c');
    expect(states.get(2, join(dir, 'old', 'a.md'))?.hash).toBe('other window');
  });

  it('forgets a closed window', () => {
    const states = new WindowDiskStates();
    const file = join(dir, 'a.md');
    states.set(1, file, state('a'));
    states.markSelfWrite(1, file);
    states.dropWindow(1);
    expect(states.get(1, file)).toBeUndefined();
    expect(states.isRecentSelfWrite(1, file)).toBe(false);
  });
});

describe('SettingsFile', () => {
  const makeStore = (file: string, log: string[] = []) =>
    new SettingsFile(
      () => file,
      (scope) => log.push(scope)
    );

  it('starts with defaults when there is no file, and saves normally', async () => {
    const file = join(dir, 'conf.user.json');
    const store = makeStore(file);
    const loaded = await store.load();
    expect(loaded).toEqual(mergeAppSettings(DEFAULT_SETTINGS));
    expect(store.unreadable).toBe(false);
    const res = await store.save(loaded, { autoSave: true });
    expect(res.written).toBe(true);
    expect(JSON.parse(await readFile(file, 'utf8')).autoSave).toBe(true);
  });

  it('backs up a file that cannot be parsed', async () => {
    const file = join(dir, 'conf.user.json');
    await writeFile(file, '{ "theme": ');
    const store = makeStore(file);
    await store.load();
    expect(store.backupPath).toBe(`${file}.bak`);
    expect(await readFile(`${file}.bak`, 'utf8')).toBe('{ "theme": ');
  });

  it('does not write over a file it could not read', async () => {
    const file = join(dir, 'conf.user.json');
    // A folder in place of the file: reading fails with something other than "not found"
    await mkdir(file);
    const log: string[] = [];
    const store = makeStore(file, log);
    const loaded = await store.load();
    expect(loaded).toEqual(mergeAppSettings(DEFAULT_SETTINGS));
    expect(store.unreadable).toBe(true);
    expect(log).toContain('settings:read');

    const res = await store.save(loaded, { autoSave: true });
    expect(res.written).toBe(false);
    // The change still applies to the running app
    expect(res.settings.autoSave).toBe(true);
    expect((await stat(file)).isDirectory()).toBe(true);
    expect(log).toContain('settings:save');
  });

  it('merges into the real file once it can be read again', async () => {
    const file = join(dir, 'conf.user.json');
    await mkdir(file);
    const store = makeStore(file);
    const loaded = await store.load();
    expect(store.unreadable).toBe(true);

    await rmdir(file);
    await writeFile(file, JSON.stringify({ fontSize: 21, imageCopyFolder: 'my-images' }));
    const res = await store.save(loaded, { autoSave: true });
    expect(res.written).toBe(true);
    expect(store.unreadable).toBe(false);
    const onDisk = JSON.parse(await readFile(file, 'utf8'));
    expect(onDisk.imageCopyFolder).toBe('my-images');
    expect(onDisk.autoSave).toBe(true);
    expect(res.settings.imageCopyFolder).toBe('my-images');
  });
});
