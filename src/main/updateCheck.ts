/**
 * @fileoverview Update check: asks GitHub for the newest release and compares it with the
 * running version. It only tells; the user downloads the new build from the release page.
 * No installer is run, so it works the same for the installer, portable and zip builds
 * (none of them is code-signed, which silent self-updating would need).
 */

export const RELEASES_API = 'https://api.github.com/repos/Lamed-D/markdown_editor/releases/latest';
export const RELEASES_PAGE = 'https://github.com/Lamed-D/markdown_editor/releases';

export interface LatestRelease {
  version: string;
  url: string;
}

export type UpdateCheckResult =
  | { status: 'update'; current: string; latest: LatestRelease }
  | { status: 'current'; current: string; latest: LatestRelease }
  | { status: 'error'; current: string; message: string };

function parts(v: string): { nums: number[]; pre: string } | null {
  const m = /^v?(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?(?:\+.*)?$/.exec(v.trim());
  if (!m) return null;
  return { nums: [Number(m[1]), Number(m[2]), Number(m[3])], pre: m[4] ?? '' };
}

/** Semver order: negative when `a` is older than `b`. Unparsable versions compare equal. */
export function compareVersions(a: string, b: string): number {
  const pa = parts(a);
  const pb = parts(b);
  if (!pa || !pb) return 0;
  for (let i = 0; i < 3; i++) {
    if (pa.nums[i] !== pb.nums[i]) return pa.nums[i] - pb.nums[i];
  }
  // A pre-release is older than its release; two pre-releases compare as text
  if (pa.pre === pb.pre) return 0;
  if (!pa.pre) return 1;
  if (!pb.pre) return -1;
  return pa.pre < pb.pre ? -1 : 1;
}

/** The release in a GitHub "latest release" response, or null when it is not one. */
export function parseLatestRelease(json: unknown): LatestRelease | null {
  if (!json || typeof json !== 'object') return null;
  const r = json as Record<string, unknown>;
  if (r.draft === true || r.prerelease === true) return null;
  const tag = typeof r.tag_name === 'string' ? r.tag_name : '';
  if (!parts(tag)) return null;
  const html = typeof r.html_url === 'string' ? r.html_url : '';
  // Only ever open this project's own release pages
  const url = html.startsWith(`${RELEASES_PAGE}/`) ? html : RELEASES_PAGE;
  return { version: tag.replace(/^v/, ''), url };
}

export async function checkForUpdate(
  current: string,
  fetchJson: (url: string) => Promise<unknown>
): Promise<UpdateCheckResult> {
  let json: unknown;
  try {
    json = await fetchJson(RELEASES_API);
  } catch (err) {
    return { status: 'error', current, message: err instanceof Error ? err.message : String(err) };
  }
  const latest = parseLatestRelease(json);
  if (!latest) return { status: 'error', current, message: 'No release information' };
  return { status: compareVersions(current, latest.version) < 0 ? 'update' : 'current', current, latest };
}

/** Whether a scheduled (not user-asked) check is due: at most once per `intervalMs`. */
export function isUpdateCheckDue(lastCheck: number, now: number, intervalMs = 24 * 60 * 60 * 1000): boolean {
  return !Number.isFinite(lastCheck) || lastCheck <= 0 || now - lastCheck >= intervalMs || now < lastCheck;
}
