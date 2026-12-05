/**
 * @fileoverview App tooltips replace the native title bubble; an icon-only control must keep an
 * accessible name after its title has been taken over.
 */

import { beforeAll, describe, expect, it } from 'vitest';
import { installTooltips } from '../src/renderer/ui/tooltip';

beforeAll(() => installTooltips());

function toolbarButton(html: string): HTMLButtonElement {
  document.body.innerHTML = `<div class="app-toolbar">${html}</div>`;
  return document.querySelector('button')!;
}

const hover = (el: Element) => el.dispatchEvent(new MouseEvent('mouseover', { bubbles: true }));

describe('tooltips', () => {
  it('give an icon-only button an aria-label when they take its title', () => {
    const btn = toolbarButton('<button title="소스 코드 모드 토글 (Ctrl+/)"><svg></svg></button>');
    hover(btn);
    expect(btn.hasAttribute('title')).toBe(false);
    expect(btn.dataset.tip).toBe('소스 코드 모드 토글');
    expect(btn.dataset.tipShortcut).toBe('Ctrl+/');
    expect(btn.getAttribute('aria-label')).toBe('소스 코드 모드 토글');
  });

  it('leave buttons with visible text or their own aria-label alone', () => {
    const text = toolbarButton('<button title="파일 열기 (Ctrl+O)">열기</button>');
    hover(text);
    expect(text.hasAttribute('aria-label')).toBe(false);

    const labelled = toolbarButton('<button title="더 보기" aria-label="메뉴"><svg></svg></button>');
    hover(labelled);
    expect(labelled.getAttribute('aria-label')).toBe('메뉴');
  });
});
