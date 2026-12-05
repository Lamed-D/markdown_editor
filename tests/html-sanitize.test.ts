/**
 * @fileoverview Sanitizer regression tests: payloads that must never survive into the live DOM,
 * and the rich HTML that must keep rendering.
 */

import { describe, expect, it } from 'vitest';
import { safeLinkHref, sanitizeRichHtml } from '../src/shared/htmlSanitize';

function mount(html: string): HTMLElement {
  const host = document.createElement('div');
  host.innerHTML = sanitizeRichHtml(html);
  return host;
}

function hasEventHandler(host: HTMLElement): boolean {
  return Array.from(host.querySelectorAll('*')).some((el) =>
    Array.from(el.attributes).some((attr) => /^on/i.test(attr.name))
  );
}

function hasScriptUrl(host: HTMLElement): boolean {
  return Array.from(host.querySelectorAll('*')).some((el) =>
    Array.from(el.attributes).some((attr) =>
      /^\s*(javascript|vbscript)\s*:/i.test(attr.value.replace(/[\u0000-\u0020]/g, ''))
    )
  );
}

describe('sanitizeRichHtml blocks script execution', () => {
  it.each([
    ['slash-separated handler', '<img/src="x"/onerror=alert(1)>'],
    ['quoted handler', '<img src="x" onerror="alert(1)">'],
    ['svg onload', '<svg onload=alert(1)></svg>'],
    ['details ontoggle', '<details open ontoggle=alert(1)>x</details>'],
    ['newline before handler', '<img src=x\nonerror=alert(1)>']
  ])('strips event handlers: %s', (_name, payload) => {
    expect(hasEventHandler(mount(payload))).toBe(false);
  });

  it.each([
    ['unquoted', '<a href=javascript:alert(1)>x</a>'],
    ['quoted', '<a href="javascript:alert(1)">x</a>'],
    ['entity-encoded', '<a href="&#106;avascript:alert(1)">x</a>'],
    ['tab-split', '<a href="java\tscript:alert(1)">x</a>'],
    ['iframe src', '<iframe src="javascript:alert(1)"></iframe>']
  ])('neutralizes javascript: URLs: %s', (_name, payload) => {
    expect(hasScriptUrl(mount(payload))).toBe(false);
  });

  it('removes script, style, link, form, object and base elements', () => {
    const host = mount(
      '<script>alert(1)</script><style>*{display:none}</style><link rel="stylesheet" href="x.css">' +
        '<form action="https://evil.example"><input name="a"></form><object data="x"></object><base href="//evil.example/">'
    );
    expect(host.querySelector('script, style, link, form, object, embed, base, meta')).toBeNull();
  });

  it('removes frames that carry inline content instead of a web address', () => {
    const host = mount(
      '<p>before</p><iframe srcdoc="&lt;script&gt;parent.editorAPI.saveFile()&lt;/script&gt;"></iframe>'
    );
    expect(host.querySelector('iframe')).toBeNull();
    expect(host.querySelector('p')?.textContent).toBe('before');
  });

  it('sandboxes embedded iframes so they cannot reach the app origin', () => {
    const host = mount(
      '<iframe src="https://www.youtube.com/embed/abc" sandbox="allow-same-origin allow-top-navigation"></iframe>'
    );
    const frame = host.querySelector('iframe');
    expect(frame).not.toBeNull();
    const tokens = (frame?.getAttribute('sandbox') ?? '').split(/\s+/);
    expect(tokens).not.toContain('allow-top-navigation');
    expect(tokens).not.toContain('allow-popups-to-escape-sandbox');
    expect(frame?.getAttribute('src')).toBe('https://www.youtube.com/embed/abc');
  });

  it('removes frames with non-web sources', () => {
    const host = mount(
      '<iframe src="file:///C:/Windows/win.ini"></iframe><iframe src="mdlocal://local?path=C:/x"></iframe><iframe></iframe>'
    );
    expect(host.querySelector('iframe')).toBeNull();
  });
});

describe('sanitizeRichHtml keeps legitimate rich HTML', () => {
  it('keeps styled spans, kbd, details and tables', () => {
    const host = mount(
      '<span style="color: red">red</span><kbd>Ctrl</kbd><details><summary>more</summary>body</details>' +
        '<table><tr><td align="center">cell</td></tr></table>'
    );
    expect(host.querySelector('span')?.getAttribute('style')).toContain('color');
    expect(host.querySelector('kbd')?.textContent).toBe('Ctrl');
    expect(host.querySelector('details summary')?.textContent).toBe('more');
    expect(host.querySelector('td')?.textContent).toBe('cell');
  });

  it('keeps media elements and their sources', () => {
    const host = mount(
      '<video src="clip.mp4" controls poster="p.png"></video><audio controls><source src="a.mp3" type="audio/mpeg"></audio>' +
        '<img src="./pic.png" alt="pic" width="120">'
    );
    expect(host.querySelector('video')?.getAttribute('src')).toBe('clip.mp4');
    expect(host.querySelector('video')?.hasAttribute('controls')).toBe(true);
    expect(host.querySelector('audio source')?.getAttribute('src')).toBe('a.mp3');
    expect(host.querySelector('img')?.getAttribute('width')).toBe('120');
  });

  it('keeps ordinary links', () => {
    const host = mount('<a href="https://example.com/a?b=1#c">link</a><a href="#section">jump</a>');
    const links = host.querySelectorAll('a');
    expect(links[0]?.getAttribute('href')).toBe('https://example.com/a?b=1#c');
    expect(links[1]?.getAttribute('href')).toBe('#section');
  });

  it('returns an empty string for empty input', () => {
    expect(sanitizeRichHtml('')).toBe('');
  });
});

describe('safeLinkHref', () => {
  it.each([
    'https://example.com',
    'http://example.com/a b',
    'mailto:someone@example.com',
    '#heading',
    './notes/other.md',
    '../a.md',
    'notes/with:colon.md'.replace(':', '%3A'),
    'C:/notes/a.md',
    'file:///C:/notes/a.md'
  ])('keeps %s', (href) => {
    expect(safeLinkHref(href)).toBe(href);
  });

  it.each([
    'javascript:alert(1)',
    'JaVaScRiPt:alert(1)',
    ' javascript:alert(1)',
    'java	script:alert(1)',
    'vbscript:x',
    'data:text/html,<script>1</script>'
  ])('drops %s', (href) => {
    expect(safeLinkHref(href)).toBeNull();
  });

  it('returns null for empty or non-string values', () => {
    expect(safeLinkHref('')).toBeNull();
    expect(safeLinkHref(undefined)).toBeNull();
  });
});
