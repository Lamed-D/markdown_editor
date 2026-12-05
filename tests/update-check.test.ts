import { describe, expect, it } from 'vitest';
import {
  checkForUpdate,
  compareVersions,
  isUpdateCheckDue,
  parseLatestRelease,
  RELEASES_PAGE
} from '../src/main/updateCheck';

describe('compareVersions', () => {
  it('orders by major, minor, patch', () => {
    expect(compareVersions('0.2.1', '0.2.2')).toBeLessThan(0);
    expect(compareVersions('0.10.0', '0.9.9')).toBeGreaterThan(0);
    expect(compareVersions('v1.0.0', '1.0.0')).toBe(0);
  });
  it('puts a pre-release before its release', () => {
    expect(compareVersions('1.0.0-beta.1', '1.0.0')).toBeLessThan(0);
    expect(compareVersions('1.0.0', '1.0.0-rc.1')).toBeGreaterThan(0);
  });
  it('treats unparsable versions as equal', () => {
    expect(compareVersions('nightly', '1.0.0')).toBe(0);
  });
});

describe('parseLatestRelease', () => {
  it('reads tag and page', () => {
    expect(parseLatestRelease({ tag_name: 'v0.2.2', html_url: `${RELEASES_PAGE}/tag/v0.2.2` })).toEqual({
      version: '0.2.2',
      url: `${RELEASES_PAGE}/tag/v0.2.2`
    });
  });
  it('never opens a foreign page', () => {
    expect(parseLatestRelease({ tag_name: 'v0.3.0', html_url: 'https://evil.example/x' })?.url).toBe(RELEASES_PAGE);
  });
  it('ignores drafts, pre-releases and junk', () => {
    expect(parseLatestRelease({ tag_name: 'v1.0.0', draft: true })).toBeNull();
    expect(parseLatestRelease({ tag_name: 'v1.0.0', prerelease: true })).toBeNull();
    expect(parseLatestRelease({ tag_name: 'latest' })).toBeNull();
    expect(parseLatestRelease(null)).toBeNull();
  });
});

describe('checkForUpdate', () => {
  const release = (tag: string) => async () => ({ tag_name: tag, html_url: `${RELEASES_PAGE}/tag/${tag}` });
  it('reports a newer release', async () => {
    expect((await checkForUpdate('0.2.2', release('v0.2.3'))).status).toBe('update');
  });
  it('reports up to date for the same or older release', async () => {
    expect((await checkForUpdate('0.2.2', release('v0.2.2'))).status).toBe('current');
    expect((await checkForUpdate('0.2.2', release('v0.2.1'))).status).toBe('current');
  });
  it('reports network and data errors', async () => {
    const failing = async () => {
      throw new Error('offline');
    };
    expect(await checkForUpdate('0.2.2', failing)).toMatchObject({ status: 'error', message: 'offline' });
    expect((await checkForUpdate('0.2.2', async () => ({}))).status).toBe('error');
  });
});

describe('isUpdateCheckDue', () => {
  const day = 24 * 60 * 60 * 1000;
  it('is due when never checked, after a day, or when the clock went back', () => {
    expect(isUpdateCheckDue(0, 1000)).toBe(true);
    expect(isUpdateCheckDue(1000, 1000 + day)).toBe(true);
    expect(isUpdateCheckDue(5000, 1000)).toBe(true);
    expect(isUpdateCheckDue(1000, 1000 + day - 1)).toBe(false);
  });
});
