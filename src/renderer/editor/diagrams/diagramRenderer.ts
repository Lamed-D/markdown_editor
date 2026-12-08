/**
 * @fileoverview Diagram renderer supporting `mermaid`, `sequence` (js-sequence),
 * and `flow` / `flowchart` (flowchart.js) fenced code blocks.
 */

import { BoundedMap } from '../../../shared/boundedMap';
import { t } from '../../../shared/i18n';
import { DARK_THEMES, normalizeThemeId } from '../../../shared/settings';

// Keyed by the full diagram source: without a limit every keystroke in a diagram adds an SVG
const diagramCache = new BoundedMap<string, string>(200);
let mermaidInitializedTheme: string | null = null;
let renderCounter = 0;
let mermaidQueue: Promise<unknown> = Promise.resolve();

function enqueueMermaid<T>(job: () => Promise<T>): Promise<T> {
  const next = mermaidQueue.then(job, job);
  mermaidQueue = next.catch(() => undefined);
  return next;
}

/** True when the active theme has a dark editor background (a built-in dark theme or a dark user theme). */
export function isDarkThemeActive(): boolean {
  if (typeof document === 'undefined') return false;
  const root = document.documentElement;
  if (DARK_THEMES.has(normalizeThemeId(root.getAttribute('data-theme')))) return true;
  const host = document.getElementById('write') ?? document.body;
  if (!host || typeof getComputedStyle !== 'function') return false;
  const m = /rgba?\((\d+),\s*(\d+),\s*(\d+)/.exec(getComputedStyle(host).backgroundColor || '');
  if (!m) return false;
  const [r, g, b] = [Number(m[1]), Number(m[2]), Number(m[3])];
  return 0.2126 * r + 0.7152 * g + 0.0722 * b < 96;
}

export function isDiagramLanguage(lang: string): boolean {
  const norm = lang.trim().toLowerCase();
  return norm === 'mermaid' || norm === 'sequence' || norm === 'flow' || norm === 'flowchart';
}

export function clearDiagramCache(): void {
  diagramCache.clear();
}

function escapeXml(str: string): string {
  return str.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

// ---------------------------------------------------------------------------
// 1. js-sequence SVG Renderer
// ---------------------------------------------------------------------------

interface SeqStep {
  kind: 'msg' | 'note';
  from: string;
  to: string;
  text: string;
  dashed?: boolean;
  openArrow?: boolean;
  pos?: 'left' | 'right' | 'over';
}

export function renderSequenceDiagramSvg(code: string): string {
  const participants: string[] = [];
  const ensureParticipant = (name: string) => {
    const clean = name.trim();
    if (clean && !participants.includes(clean)) {
      participants.push(clean);
    }
    return clean;
  };

  let title = '';
  const steps: SeqStep[] = [];

  for (const rawLine of code.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#') || line.startsWith('//')) continue;

    const titleMatch = /^Title\s*:\s*(.+)$/i.exec(line);
    if (titleMatch) {
      title = titleMatch[1].trim();
      continue;
    }

    const partMatch = /^participant\s+(.+)$/i.exec(line);
    if (partMatch) {
      const aliasSplit = partMatch[1].split(/\s+as\s+/i);
      ensureParticipant(aliasSplit[0]);
      continue;
    }

    const noteMatch = /^Note\s+(left of|right of|over)\s+([^:]+):\s*(.*)$/i.exec(line);
    if (noteMatch) {
      const posWord = noteMatch[1].toLowerCase();
      const targets = noteMatch[2].split(',').map((t) => ensureParticipant(t));
      steps.push({
        kind: 'note',
        from: targets[0],
        to: targets[targets.length - 1],
        text: noteMatch[3].trim(),
        pos: posWord.startsWith('left') ? 'left' : posWord.startsWith('right') ? 'right' : 'over'
      });
      continue;
    }

    const msgMatch = /^([^->]+?)\s*(--?>>?)\s*([^:]+?)\s*:\s*(.*)$/.exec(line);
    if (msgMatch) {
      const from = ensureParticipant(msgMatch[1]);
      const arrow = msgMatch[2];
      const to = ensureParticipant(msgMatch[3]);
      steps.push({
        kind: 'msg',
        from,
        to,
        text: msgMatch[4].trim(),
        dashed: arrow.startsWith('--'),
        openArrow: arrow.endsWith('>>')
      });
    }
  }

  if (participants.length === 0) {
    return `<svg xmlns="http://www.w3.org/2000/svg" width="320" height="60"><text x="16" y="34" fill="#64748b" font-size="13">${escapeXml(t('diagram.sequenceHint'))}</text></svg>`;
  }

  const colGap = 170;
  const padX = 80;
  const topOffset = title ? 46 : 18;
  const boxW = 120;
  const boxH = 36;
  const stepH = 50;
  const width = Math.max(360, padX * 2 + (participants.length - 1) * colGap + boxW);
  const bodyHeight = Math.max(1, steps.length) * stepH + 30;
  const bottomBoxY = topOffset + boxH + bodyHeight;
  const height = bottomBoxY + boxH + 20;

  const centerX = (name: string) => padX + boxW / 2 + participants.indexOf(name) * colGap;

  const parts: string[] = [
    `<svg xmlns="http://www.w3.org/2000/svg" class="pm-diagram-svg pm-sequence-svg" viewBox="0 0 ${width} ${height}" width="${width}" height="${height}">`,
    `<defs><marker id="seq-arrow" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M 0 1 L 10 5 L 0 9 z" fill="currentColor"/></marker></defs>`
  ];

  if (title) {
    parts.push(
      `<text x="${width / 2}" y="26" text-anchor="middle" font-size="15" font-weight="700" fill="currentColor">${escapeXml(title)}</text>`
    );
  }

  for (const p of participants) {
    const cx = centerX(p);
    parts.push(
      `<line x1="${cx}" y1="${topOffset + boxH}" x2="${cx}" y2="${bottomBoxY}" stroke="#94a3b8" stroke-width="1.5" stroke-dasharray="4 4"/>`
    );
    for (const y of [topOffset, bottomBoxY]) {
      parts.push(
        `<rect x="${cx - boxW / 2}" y="${y}" width="${boxW}" height="${boxH}" rx="6" fill="var(--surface-color, #f8fafc)" stroke="var(--border-color, #cbd5e1)" stroke-width="1.5"/>`,
        `<text x="${cx}" y="${y + 23}" text-anchor="middle" font-size="13" font-weight="600" fill="currentColor">${escapeXml(p)}</text>`
      );
    }
  }

  steps.forEach((step, idx) => {
    const y = topOffset + boxH + 34 + idx * stepH;
    const x1 = centerX(step.from);
    const x2 = centerX(step.to);
    if (step.kind === 'note') {
      const noteW = Math.max(110, Math.min(200, step.text.length * 7.5 + 24));
      let nx: number;
      if (step.pos === 'left') nx = x1 - noteW - 14;
      else if (step.pos === 'right') nx = x1 + 14;
      else nx = (x1 + x2) / 2 - noteW / 2;
      nx = Math.max(8, Math.min(width - noteW - 8, nx));
      parts.push(
        `<rect x="${nx}" y="${y - 16}" width="${noteW}" height="28" rx="4" fill="#fef3c7" stroke="#f59e0b" stroke-width="1.2"/>`,
        `<text x="${nx + noteW / 2}" y="${y + 2}" text-anchor="middle" font-size="12" fill="#92400e">${escapeXml(step.text)}</text>`
      );
      return;
    }

    if (step.from === step.to) {
      const loopW = 36;
      parts.push(
        `<path d="M ${x1} ${y - 8} H ${x1 + loopW} V ${y + 12} H ${x1 + 2}" fill="none" stroke="currentColor" stroke-width="1.5"${step.dashed ? ' stroke-dasharray="5 3"' : ''} marker-end="url(#seq-arrow)"/>`,
        `<text x="${x1 + loopW + 6}" y="${y + 4}" font-size="12" fill="currentColor">${escapeXml(step.text)}</text>`
      );
    } else {
      const dir = x2 > x1 ? 1 : -1;
      const sx = x1 + dir * 2;
      const ex = x2 - dir * 2;
      parts.push(
        `<line x1="${sx}" y1="${y}" x2="${ex}" y2="${y}" stroke="currentColor" stroke-width="1.6"${step.dashed ? ' stroke-dasharray="5 4"' : ''} marker-end="url(#seq-arrow)"/>`,
        `<text x="${(x1 + x2) / 2}" y="${y - 7}" text-anchor="middle" font-size="12" fill="currentColor">${escapeXml(step.text)}</text>`
      );
    }
  });

  parts.push('</svg>');
  return parts.join('');
}

// ---------------------------------------------------------------------------
// 2. flowchart.js SVG Renderer
// ---------------------------------------------------------------------------

interface FlowNodeDef {
  id: string;
  kind: 'start' | 'end' | 'operation' | 'subroutine' | 'condition' | 'inputoutput' | 'parallel';
  label: string;
  col: number;
  row: number;
}

interface FlowEdgeDef {
  from: string;
  to: string;
  label?: string;
}

export function renderFlowchartSvg(code: string): string {
  const nodes = new Map<string, FlowNodeDef>();
  const edges: FlowEdgeDef[] = [];

  for (const rawLine of code.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#') || line.startsWith('//')) continue;

    const defMatch =
      /^([a-zA-Z0-9_-]+)\s*=>\s*(start|end|operation|subroutine|condition|inputoutput|parallel)\s*:\s*(.*)$/i.exec(
        line
      );
    if (defMatch) {
      const id = defMatch[1];
      const kind = defMatch[2].toLowerCase() as FlowNodeDef['kind'];
      const label = defMatch[3].split('|')[0].trim() || id;
      nodes.set(id, { id, kind, label, col: 0, row: 0 });
      continue;
    }

    if (line.includes('->')) {
      const segments = line
        .split('->')
        .map((s) => s.trim())
        .filter(Boolean);
      for (let i = 0; i < segments.length - 1; i++) {
        const fromRaw = segments[i];
        const toRaw = segments[i + 1];
        const branchMatch = /^([a-zA-Z0-9_-]+)\(([^)]+)\)$/.exec(fromRaw);
        const fromId = branchMatch ? branchMatch[1] : fromRaw.replace(/\([^)]*\)$/, '');
        const label = branchMatch ? branchMatch[2].split(',')[0].trim() : undefined;
        const toId = toRaw.replace(/\([^)]*\)$/, '');
        if (!nodes.has(fromId)) nodes.set(fromId, { id: fromId, kind: 'operation', label: fromId, col: 0, row: 0 });
        if (!nodes.has(toId)) nodes.set(toId, { id: toId, kind: 'operation', label: toId, col: 0, row: 0 });
        edges.push({ from: fromId, to: toId, label });
      }
    }
  }

  if (nodes.size === 0) {
    return `<svg xmlns="http://www.w3.org/2000/svg" width="320" height="60"><text x="16" y="34" fill="#64748b" font-size="13">${escapeXml(t('diagram.flowHint'))}</text></svg>`;
  }

  // Simple BFS/topological grid placement
  const ordered = Array.from(nodes.values());
  const levelMap = new Map<string, number>();
  const colUsedInRow = new Map<number, number>();
  const root = ordered.find((n) => n.kind === 'start') ?? ordered[0];
  const queue: Array<{ id: string; row: number }> = [{ id: root.id, row: 0 }];
  levelMap.set(root.id, 0);

  while (queue.length > 0) {
    const cur = queue.shift()!;
    for (const e of edges) {
      if (e.from === cur.id && !levelMap.has(e.to)) {
        const nextRow = cur.row + 1;
        levelMap.set(e.to, nextRow);
        queue.push({ id: e.to, row: nextRow });
      }
    }
  }
  let fallbackRow = Math.max(0, ...Array.from(levelMap.values())) + 1;
  for (const n of ordered) {
    const r = levelMap.get(n.id) ?? fallbackRow++;
    const c = colUsedInRow.get(r) ?? 0;
    n.row = r;
    n.col = c;
    colUsedInRow.set(r, c + 1);
  }

  const cellW = 190;
  const cellH = 92;
  const nodeW = 144;
  const nodeH = 44;
  const maxCols = Math.max(1, ...ordered.map((n) => n.col + 1));
  const maxRows = Math.max(1, ...ordered.map((n) => n.row + 1));
  const width = Math.max(300, maxCols * cellW + 40);
  const height = Math.max(120, maxRows * cellH + 30);

  const centerOf = (n: FlowNodeDef) => {
    const rowCols = colUsedInRow.get(n.row) ?? 1;
    const rowWidth = rowCols * cellW;
    const startX = (width - rowWidth) / 2 + cellW / 2;
    return {
      x: startX + n.col * cellW,
      y: 44 + n.row * cellH
    };
  };

  const parts: string[] = [
    `<svg xmlns="http://www.w3.org/2000/svg" class="pm-diagram-svg pm-flow-svg" viewBox="0 0 ${width} ${height}" width="${width}" height="${height}">`,
    `<defs><marker id="flow-arrow" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto"><path d="M 0 1 L 10 5 L 0 9 z" fill="currentColor"/></marker></defs>`
  ];

  // Draw edges
  for (const e of edges) {
    const fromNode = nodes.get(e.from);
    const toNode = nodes.get(e.to);
    if (!fromNode || !toNode) continue;
    const a = centerOf(fromNode);
    const b = centerOf(toNode);
    if (b.y > a.y) {
      const sy = a.y + nodeH / 2;
      const ey = b.y - nodeH / 2 - 2;
      const midY = (sy + ey) / 2;
      parts.push(
        `<path d="M ${a.x} ${sy} C ${a.x} ${midY}, ${b.x} ${midY}, ${b.x} ${ey}" fill="none" stroke="currentColor" stroke-width="1.5" marker-end="url(#flow-arrow)"/>`
      );
      if (e.label) {
        parts.push(
          `<text x="${(a.x + b.x) / 2 + 8}" y="${midY}" font-size="11" fill="var(--accent-color, #2563eb)" font-weight="600">${escapeXml(e.label)}</text>`
        );
      }
    } else {
      // Back-edge curve on the side
      const sideX = Math.max(a.x, b.x) + nodeW / 2 + 28;
      parts.push(
        `<path d="M ${a.x + nodeW / 2} ${a.y} C ${sideX} ${a.y}, ${sideX} ${b.y}, ${b.x + nodeW / 2 + 2} ${b.y}" fill="none" stroke="currentColor" stroke-width="1.4" stroke-dasharray="4 3" marker-end="url(#flow-arrow)"/>`
      );
      if (e.label) {
        parts.push(
          `<text x="${sideX - 6}" y="${(a.y + b.y) / 2}" font-size="11" fill="var(--accent-color, #2563eb)" font-weight="600">${escapeXml(e.label)}</text>`
        );
      }
    }
  }

  // Draw nodes
  for (const n of ordered) {
    const c = centerOf(n);
    const x = c.x - nodeW / 2;
    const y = c.y - nodeH / 2;
    if (n.kind === 'condition') {
      const rx = nodeW / 2 + 8;
      const ry = nodeH / 2 + 6;
      parts.push(
        `<polygon points="${c.x},${c.y - ry} ${c.x + rx},${c.y} ${c.x},${c.y + ry} ${c.x - rx},${c.y}" fill="var(--surface-color, #f8fafc)" stroke="var(--accent-color, #2563eb)" stroke-width="1.6"/>`
      );
    } else if (n.kind === 'start' || n.kind === 'end') {
      parts.push(
        `<rect x="${x}" y="${y}" width="${nodeW}" height="${nodeH}" rx="22" fill="var(--surface-color, #f8fafc)" stroke="var(--accent-color, #2563eb)" stroke-width="1.8"/>`
      );
    } else if (n.kind === 'inputoutput') {
      parts.push(
        `<polygon points="${x + 12},${y} ${x + nodeW},${y} ${x + nodeW - 12},${y + nodeH} ${x},${y + nodeH}" fill="var(--surface-color, #f8fafc)" stroke="var(--border-color, #64748b)" stroke-width="1.5"/>`
      );
    } else {
      parts.push(
        `<rect x="${x}" y="${y}" width="${nodeW}" height="${nodeH}" rx="6" fill="var(--surface-color, #f8fafc)" stroke="var(--border-color, #64748b)" stroke-width="1.5"/>`
      );
    }
    parts.push(
      `<text x="${c.x}" y="${c.y + 4}" text-anchor="middle" font-size="12.5" font-weight="500" fill="currentColor">${escapeXml(n.label)}</text>`
    );
  }

  parts.push('</svg>');
  return parts.join('');
}

// ---------------------------------------------------------------------------
// 3. Unified Entrypoint (Mermaid + Sequence + Flowchart)
// ---------------------------------------------------------------------------

export async function renderDiagramToSvg(
  lang: string,
  code: string,
  theme: 'default' | 'dark' = 'default'
): Promise<{ svg: string; error?: string }> {
  const normLang = lang.trim().toLowerCase();
  const trimmed = code.trim();
  if (!trimmed) {
    return { svg: `<div class="pm-diagram-empty">&lt;${escapeXml(t('diagram.empty'))}&gt;</div>` };
  }

  const key = `${theme}:${normLang}:${trimmed}`;
  const cached = diagramCache.get(key);
  if (cached) return { svg: cached };

  if (normLang === 'sequence') {
    const svg = renderSequenceDiagramSvg(trimmed);
    diagramCache.set(key, svg);
    return { svg };
  }

  if (normLang === 'flow' || normLang === 'flowchart') {
    const svg = renderFlowchartSvg(trimmed);
    diagramCache.set(key, svg);
    return { svg };
  }

  if (normLang === 'mermaid') {
    // mermaid.render() uses shared global state (config, temp DOM nodes, id counters) and is
    // not safe to call concurrently. Opening a document with several diagrams used to fire
    // renders in parallel, producing random "Syntax error"/blank diagrams. Serialize them.
    return enqueueMermaid(async () => {
      const again = diagramCache.get(key);
      if (again) return { svg: again };
      const id = `pm-mermaid-${++renderCounter}`;
      try {
        const mermaidMod = await import('mermaid');
        const mermaid = mermaidMod.default;
        if (mermaidInitializedTheme !== theme) {
          mermaid.initialize({
            startOnLoad: false,
            // Diagram source is document content: no click handlers, no raw HTML in labels
            securityLevel: 'strict',
            theme: theme === 'dark' ? 'dark' : 'default',
            fontFamily: 'inherit'
          });
          mermaidInitializedTheme = theme;
        }
        // Validate first so syntax errors don't leave mermaid's "bomb" SVG in <body>.
        await mermaid.parse(trimmed);
        const { svg } = await mermaid.render(id, trimmed);
        diagramCache.set(key, svg);
        return { svg };
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        return {
          svg: `<pre class="pm-diagram-error">${escapeXml(t('diagram.mermaidError'))}\n${escapeXml(msg)}</pre>`,
          error: msg
        };
      } finally {
        // mermaid leaves temp containers (#id / #d<id>) behind when rendering fails
        document.getElementById(id)?.remove();
        document.getElementById(`d${id}`)?.remove();
      }
    });
  }

  return { svg: '' };
}
