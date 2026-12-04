/**
 * @fileoverview Reading and writing `conf.user.json` without ever replacing a file the app
 * could not understand: a file that cannot be parsed is backed up first, and a file that
 * cannot be read at all (locked, no permission) is never written over.
 */

import { copyFile, mkdir, readFile } from 'fs/promises';
import { dirname } from 'path';
import { DEFAULT_SETTINGS, mergeAppSettings, stripJsonComments, type AppSettings } from '../shared/settings';
import { writeFileAtomic } from './fsSafe';

type LogFn = (scope: string, err: unknown) => void;

export class SettingsFile {
  /** Set when the file exists but reading it failed: saving is held back until it can be read. */
  unreadable = false;
  /** Set when the file could not be parsed; holds the backup that was made. */
  backupPath: string | null = null;

  constructor(
    private readonly getPath: () => string,
    private readonly log: LogFn = () => undefined
  ) {}

  /** Settings from the file, or null when there is nothing usable (missing, unreadable, corrupt). */
  private async read(): Promise<Partial<AppSettings> | null> {
    const settingsPath = this.getPath();
    let raw: string;
    try {
      raw = await readFile(settingsPath, 'utf8');
    } catch (err) {
      this.unreadable = (err as NodeJS.ErrnoException).code !== 'ENOENT';
      if (this.unreadable) this.log('settings:read', err);
      return null;
    }
    this.unreadable = false;
    try {
      return JSON.parse(stripJsonComments(raw)) as Partial<AppSettings>;
    } catch (err) {
      // The next save would overwrite the user's file with defaults: keep a copy of it first
      this.log('settings:parse', err);
      const backup = `${settingsPath}.bak`;
      try {
        await copyFile(settingsPath, backup);
        this.backupPath = backup;
      } catch (copyErr) {
        this.log('settings:backup', copyErr);
      }
      return null;
    }
  }

  async load(): Promise<AppSettings> {
    return mergeAppSettings((await this.read()) ?? DEFAULT_SETTINGS);
  }

  /**
   * Merges `next` into `current` and writes the result. While the file is unreadable nothing
   * is written (the change only applies to this session); once it can be read again, `next`
   * is merged into what the file holds rather than into the defaults used meanwhile.
   */
  async save(current: AppSettings, next: Partial<AppSettings>): Promise<{ settings: AppSettings; written: boolean }> {
    let base: Partial<AppSettings> = current;
    if (this.unreadable) {
      const fromFile = await this.read();
      if (this.unreadable) {
        this.log('settings:save', new Error('conf.user.json could not be read; settings were not written'));
        return { settings: mergeAppSettings({ ...current, ...next }), written: false };
      }
      if (fromFile) base = fromFile;
    }
    const settings = mergeAppSettings({ ...base, ...next });
    const settingsPath = this.getPath();
    await mkdir(dirname(settingsPath), { recursive: true });
    await writeFileAtomic(settingsPath, JSON.stringify(settings, null, 2));
    return { settings, written: true };
  }
}
