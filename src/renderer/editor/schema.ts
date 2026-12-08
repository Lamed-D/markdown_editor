/**
 * @fileoverview Editor document schema defining all Markdown block/inline node types
 * and inline marks, backed by our self-implemented {@link Schema} and {@link tableNodes}.
 */

import { safeLinkHref } from '../../shared/htmlSanitize';
import { hasMessage, t } from '../../shared/i18n';
import { MarkSpec, NodeSpec, Schema, tableNodes } from '../../core/editor';

/** Image alignment values kept on the image's align attribute (anything else means the default). */
export function normalizeImageAlign(value: unknown): 'left' | 'center' | 'right' | null {
  const v = String(value ?? '')
    .trim()
    .toLowerCase();
  return v === 'left' || v === 'center' || v === 'right' ? v : null;
}

/** Localized display header rendered on a GitHub-style Callout block (falls back to the kind). */
export function calloutLabel(kind: string): string {
  const key = `callout.${kind}`;
  return hasMessage(key) ? t(key) : kind;
}

/**
 * Splits a callout title into its heading and a trailing section reference (`§1.3`, `§3.3~3.5`),
 * which study-note cards show at the top right.
 */
export function splitCalloutTitle(title: string): { heading: string; ref: string } {
  const m = /^(.*?)\s*(§\S+)$/u.exec(title.trim());
  return m ? { heading: m[1], ref: m[2] } : { heading: title.trim(), ref: '' };
}

const baseTableNodes = tableNodes({
  tableGroup: 'block',
  cellContent: 'block+',
  cellAttributes: {
    align: {
      default: null,
      getFromDOM(dom) {
        const align = (dom as HTMLElement).style.textAlign;
        return align === 'left' || align === 'center' || align === 'right' ? align : null;
      },
      setDOMAttr(value, attrs) {
        if (value === 'left' || value === 'center' || value === 'right') {
          attrs.style = `${attrs.style ? `${attrs.style};` : ''}text-align:${value}`;
        }
      }
    }
  }
});

const nodes: Record<string, NodeSpec> = {
  doc: {
    content: 'block+'
  },

  front_matter: {
    attrs: { yaml: { default: '' } },
    group: 'block',
    atom: true,
    selectable: true,
    defining: true,
    parseDOM: [
      {
        tag: 'pre[data-front-matter]',
        getAttrs(dom) {
          return { yaml: (dom as HTMLElement).getAttribute('data-yaml') ?? '' };
        }
      }
    ],
    toDOM(node) {
      return [
        'pre',
        {
          class: 'pm-block pm-front-matter',
          'data-front-matter': 'true',
          'data-yaml': node.attrs.yaml,
          contenteditable: 'false'
        },
        String(node.attrs.yaml ?? '')
      ];
    }
  },

  toc: {
    group: 'block',
    atom: true,
    selectable: true,
    parseDOM: [{ tag: 'div[data-toc]' }],
    toDOM() {
      return ['div', { class: 'pm-block pm-toc', 'data-toc': 'true', contenteditable: 'false' }, t('toc.title')];
    }
  },

  paragraph: {
    content: 'inline*',
    group: 'block',
    parseDOM: [{ tag: 'p' }],
    toDOM() {
      return ['p', { class: 'pm-block pm-p' }, 0];
    }
  },

  heading: {
    attrs: { level: { default: 1 } },
    content: 'inline*',
    group: 'block',
    defining: true,
    parseDOM: [1, 2, 3, 4, 5, 6].map((level) => ({
      tag: `h${level}`,
      attrs: { level }
    })),
    toDOM(node) {
      const level = Math.min(6, Math.max(1, Number(node.attrs.level) || 1));
      return [`h${level}`, { class: `pm-block pm-heading pm-h${level}`, 'data-level': String(level) }, 0];
    }
  },

  blockquote: {
    content: 'block+',
    group: 'block',
    defining: true,
    parseDOM: [{ tag: 'blockquote' }],
    toDOM() {
      return ['blockquote', { class: 'pm-block pm-blockquote' }, 0];
    }
  },

  callout: {
    // label: custom badge text (`[!KIND|label]`); title: card title of the study-note kinds.
    attrs: { kind: { default: 'NOTE' }, label: { default: '' }, title: { default: '' } },
    content: 'block+',
    group: 'block',
    defining: true,
    parseDOM: [
      {
        tag: 'div[data-callout]',
        getAttrs(dom) {
          const el = dom as HTMLElement;
          return {
            kind: el.getAttribute('data-callout') ?? 'NOTE',
            label: el.getAttribute('data-callout-label') ?? '',
            title: el.getAttribute('data-callout-title') ?? ''
          };
        }
      }
    ],
    toDOM(node) {
      const kind = String(node.attrs.kind ?? 'NOTE').toUpperCase();
      const label = String(node.attrs.label ?? '');
      const title = String(node.attrs.title ?? '');
      const { heading, ref } = splitCalloutTitle(title);
      // The whole head bar stays `.pm-callout-title` (double-click opens the block source).
      const head: [string, ...unknown[]] = [
        'div',
        { class: 'pm-callout-title', contenteditable: 'false' },
        ['span', { class: 'pm-callout-badge' }, label || calloutLabel(kind)]
      ];
      if (heading) head.push(['span', { class: 'pm-callout-heading' }, heading]);
      if (ref) head.push(['span', { class: 'pm-callout-ref' }, ref]);
      return [
        'div',
        {
          class: `pm-block pm-callout pm-callout-${kind.toLowerCase()}${title ? ' pm-callout-has-title' : ''}`,
          'data-callout': kind,
          ...(label ? { 'data-callout-label': label } : {}),
          ...(title ? { 'data-callout-title': title } : {})
        },
        head,
        ['div', { class: 'pm-callout-body' }, 0]
      ];
    }
  },

  horizontal_rule: {
    group: 'block',
    parseDOM: [{ tag: 'hr' }],
    toDOM() {
      return ['div', { class: 'pm-block pm-hr', contenteditable: 'false' }, ['hr']];
    }
  },

  code_block: {
    /** `language` is the first word of the fence info string; `meta` keeps the rest verbatim. */
    attrs: { language: { default: '' }, meta: { default: '' } },
    content: 'text*',
    marks: '',
    group: 'block',
    code: true,
    defining: true,
    isolating: true,
    parseDOM: [
      {
        tag: 'pre:not([data-front-matter])',
        preserveWhitespace: 'full',
        getAttrs(dom) {
          const el = dom as HTMLElement;
          const codeEl = el.querySelector('code');
          const langClass = codeEl?.className ?? el.className ?? '';
          const match = /language-([^\s]+)/.exec(langClass);
          return {
            language: el.getAttribute('data-language') ?? (match ? match[1] : ''),
            meta: el.getAttribute('data-meta') ?? ''
          };
        }
      }
    ],
    toDOM(node) {
      return [
        'pre',
        {
          class: 'pm-block pm-fences',
          'data-language': node.attrs.language || '',
          ...(node.attrs.meta ? { 'data-meta': String(node.attrs.meta) } : {})
        },
        ['code', { class: node.attrs.language ? `language-${node.attrs.language}` : '' }, 0]
      ];
    }
  },

  math_block: {
    attrs: { latex: { default: '' } },
    group: 'block',
    atom: true,
    selectable: true,
    defining: true,
    parseDOM: [
      {
        tag: 'div[data-math-block]',
        getAttrs(dom) {
          return { latex: (dom as HTMLElement).getAttribute('data-latex') ?? '' };
        }
      }
    ],
    toDOM(node) {
      return [
        'div',
        {
          class: 'pm-block pm-math-block',
          'data-math-block': 'true',
          'data-latex': node.attrs.latex,
          contenteditable: 'false'
        },
        node.attrs.latex
      ];
    }
  },

  footnote_def: {
    attrs: { label: { default: '1' } },
    content: 'inline*',
    group: 'block',
    defining: true,
    parseDOM: [
      {
        tag: 'div[data-footnote-def]',
        getAttrs(dom) {
          return { label: (dom as HTMLElement).getAttribute('data-footnote-def') ?? '1' };
        }
      }
    ],
    toDOM(node) {
      return [
        'div',
        {
          class: 'pm-block pm-footnote-def',
          'data-footnote-def': String(node.attrs.label ?? '1')
        },
        0
      ];
    }
  },

  bullet_list: {
    content: 'list_item+',
    group: 'block',
    attrs: { tight: { default: true } },
    parseDOM: [
      {
        tag: 'ul:not([data-task-list])',
        getAttrs: (dom) => ({ tight: (dom as HTMLElement).hasAttribute('data-tight') })
      }
    ],
    toDOM(node) {
      return ['ul', { class: 'pm-list pm-ul', 'data-tight': node.attrs.tight ? 'true' : null }, 0];
    }
  },

  ordered_list: {
    content: 'list_item+',
    group: 'block',
    attrs: {
      order: { default: 1 },
      tight: { default: true }
    },
    parseDOM: [
      {
        tag: 'ol',
        getAttrs(dom) {
          const el = dom as HTMLElement;
          return {
            order: el.hasAttribute('start') ? Number(el.getAttribute('start')) : 1,
            tight: el.hasAttribute('data-tight')
          };
        }
      }
    ],
    toDOM(node) {
      return [
        'ol',
        {
          class: 'pm-list pm-ol',
          start: node.attrs.order === 1 ? null : String(node.attrs.order),
          'data-tight': node.attrs.tight ? 'true' : null
        },
        0
      ];
    }
  },

  list_item: {
    // `checked` is null for a plain item. A `[ ]` / `[x]` item in a list that also has plain
    // items stays a list_item (a task_list holds only task items) but still gets its checkbox.
    attrs: { checked: { default: null } },
    content: 'paragraph block*',
    defining: true,
    parseDOM: [
      {
        tag: 'li:not([data-task-item])',
        getAttrs(dom) {
          const v = (dom as HTMLElement).getAttribute('data-list-task');
          return { checked: v === null ? null : v === 'true' };
        }
      }
    ],
    toDOM(node) {
      if (node.attrs.checked === null || node.attrs.checked === undefined) {
        return ['li', { class: 'pm-list-item' }, 0];
      }
      const checked = Boolean(node.attrs.checked);
      return [
        'li',
        { class: `pm-list-item pm-task-item ${checked ? 'is-checked' : ''}`, 'data-list-task': String(checked) },
        [
          'span',
          { class: 'pm-task-checkbox-wrap', contenteditable: 'false' },
          ['input', { type: 'checkbox', class: 'pm-task-checkbox', ...(checked ? { checked: 'checked' } : {}) }]
        ],
        ['div', { class: 'pm-task-content' }, 0]
      ];
    }
  },

  task_list: {
    attrs: { tight: { default: true } },
    content: 'task_item+',
    group: 'block',
    parseDOM: [
      {
        tag: 'ul[data-task-list]',
        getAttrs: (dom) => ({ tight: (dom as HTMLElement).getAttribute('data-tight') !== 'false' })
      }
    ],
    toDOM(node) {
      return [
        'ul',
        {
          class: 'pm-list pm-task-list',
          'data-task-list': 'true',
          'data-tight': node.attrs.tight === false ? 'false' : null
        },
        0
      ];
    }
  },

  task_item: {
    attrs: { checked: { default: false } },
    content: 'paragraph block*',
    defining: true,
    parseDOM: [
      {
        tag: 'li[data-task-item]',
        getAttrs(dom) {
          return { checked: (dom as HTMLElement).getAttribute('data-checked') === 'true' };
        }
      }
    ],
    toDOM(node) {
      return [
        'li',
        {
          class: `pm-task-item ${node.attrs.checked ? 'is-checked' : ''}`,
          'data-task-item': 'true',
          'data-checked': String(Boolean(node.attrs.checked))
        },
        [
          'span',
          { class: 'pm-task-checkbox-wrap', contenteditable: 'false' },
          [
            'input',
            {
              type: 'checkbox',
              class: 'pm-task-checkbox',
              ...(node.attrs.checked ? { checked: 'checked' } : {})
            }
          ]
        ],
        ['div', { class: 'pm-task-content' }, 0]
      ];
    }
  },

  ...baseTableNodes,

  text: {
    group: 'inline'
  },

  hard_break: {
    inline: true,
    group: 'inline',
    selectable: false,
    parseDOM: [{ tag: 'br' }],
    toDOM() {
      return ['br'];
    }
  },

  image: {
    inline: true,
    attrs: {
      src: { default: '' },
      alt: { default: '' },
      title: { default: '' },
      width: { default: null },
      zoom: { default: null },
      /** 'left' | 'center' | 'right' | null (null = default, shown centered when alone in a paragraph) */
      align: { default: null },
      useHtml: { default: false }
    },
    group: 'inline',
    draggable: true,
    parseDOM: [
      {
        tag: 'img[src]',
        getAttrs(dom) {
          const el = dom as HTMLElement;
          const styleZoom = el.style?.zoom || null;
          return {
            src: el.getAttribute('src') ?? '',
            alt: el.getAttribute('alt') ?? '',
            title: el.getAttribute('title') ?? '',
            width: el.getAttribute('width') ?? (el.style?.width || null),
            zoom: styleZoom,
            align: normalizeImageAlign(el.getAttribute('align')),
            useHtml: Boolean(el.getAttribute('width') || el.style?.width || styleZoom || el.getAttribute('align'))
          };
        }
      }
    ],
    toDOM(node) {
      const styleParts: string[] = [];
      if (node.attrs.zoom) styleParts.push(`zoom:${String(node.attrs.zoom)}`);
      if (node.attrs.width && /%|px|em|rem$/i.test(String(node.attrs.width))) {
        styleParts.push(`width:${String(node.attrs.width)}`);
      }
      return [
        'img',
        {
          class: 'pm-inline-image',
          src: node.attrs.src,
          alt: node.attrs.alt,
          title: node.attrs.title || null,
          width: node.attrs.width && /^\d+$/.test(String(node.attrs.width)) ? String(node.attrs.width) : null,
          align: node.attrs.align || null,
          style: styleParts.length > 0 ? styleParts.join(';') : null
        }
      ];
    }
  },

  html_block: {
    attrs: { html: { default: '' } },
    group: 'block',
    atom: true,
    selectable: true,
    defining: true,
    parseDOM: [
      {
        tag: 'div[data-html-block]',
        getAttrs(dom) {
          return { html: (dom as HTMLElement).getAttribute('data-html') ?? '' };
        }
      }
    ],
    toDOM(node) {
      return [
        'div',
        {
          class: 'pm-block pm-html-block',
          'data-html-block': 'true',
          'data-html': String(node.attrs.html ?? ''),
          contenteditable: 'false'
        },
        String(node.attrs.html ?? '')
      ];
    }
  },

  html_inline: {
    inline: true,
    attrs: { html: { default: '' } },
    group: 'inline',
    atom: true,
    selectable: true,
    parseDOM: [
      {
        tag: 'span[data-html-inline]',
        getAttrs(dom) {
          return { html: (dom as HTMLElement).getAttribute('data-html') ?? '' };
        }
      }
    ],
    toDOM(node) {
      return [
        'span',
        {
          class: 'pm-html-inline',
          'data-html-inline': 'true',
          'data-html': String(node.attrs.html ?? ''),
          contenteditable: 'false'
        },
        String(node.attrs.html ?? '')
      ];
    }
  },

  inline_math: {
    inline: true,
    attrs: { latex: { default: '' } },
    group: 'inline',
    atom: true,
    selectable: true,
    parseDOM: [
      {
        tag: 'span[data-inline-math]',
        getAttrs(dom) {
          return { latex: (dom as HTMLElement).getAttribute('data-latex') ?? '' };
        }
      }
    ],
    toDOM(node) {
      return [
        'span',
        {
          class: 'pm-inline-math',
          'data-inline-math': 'true',
          'data-latex': node.attrs.latex,
          contenteditable: 'false'
        },
        `$${node.attrs.latex}$`
      ];
    }
  },

  footnote_ref: {
    inline: true,
    attrs: { label: { default: '1' } },
    group: 'inline',
    atom: true,
    selectable: true,
    parseDOM: [
      {
        tag: 'sup[data-footnote-ref]',
        getAttrs(dom) {
          return { label: (dom as HTMLElement).getAttribute('data-footnote-ref') ?? '1' };
        }
      }
    ],
    toDOM(node) {
      return [
        'sup',
        {
          class: 'pm-footnote-ref',
          'data-footnote-ref': String(node.attrs.label ?? '1'),
          contenteditable: 'false'
        },
        `[${String(node.attrs.label ?? '1')}]`
      ];
    }
  }
};

const marks: Record<string, MarkSpec> = {
  strong: {
    parseDOM: [
      { tag: 'strong' },
      {
        tag: 'b',
        getAttrs: (dom) => ((dom as HTMLElement).style.fontWeight !== 'normal' ? null : false)
      },
      {
        style: 'font-weight=400',
        clearMark: (m) => m.type.name === 'strong'
      },
      {
        style: 'font-weight',
        getAttrs: (val) => (/^(bold(er)?|[5-9]\d{2,})$/.test(String(val)) ? null : false)
      }
    ],
    toDOM() {
      return ['strong', 0];
    }
  },

  em: {
    parseDOM: [
      { tag: 'i' },
      { tag: 'em' },
      { style: 'font-style=italic' },
      { style: 'font-style=normal', clearMark: (m) => m.type.name === 'em' }
    ],
    toDOM() {
      return ['em', 0];
    }
  },

  underline: {
    parseDOM: [{ tag: 'u' }, { style: 'text-decoration=underline' }],
    toDOM() {
      return ['u', 0];
    }
  },

  strike: {
    parseDOM: [{ tag: 'del' }, { tag: 's' }, { tag: 'strike' }, { style: 'text-decoration=line-through' }],
    toDOM() {
      return ['del', 0];
    }
  },

  highlight: {
    parseDOM: [{ tag: 'mark' }],
    toDOM() {
      return ['mark', 0];
    }
  },

  sup: {
    excludes: 'sub',
    parseDOM: [{ tag: 'sup:not([data-footnote-ref])' }],
    toDOM() {
      return ['sup', { class: 'pm-sup' }, 0];
    }
  },

  sub: {
    excludes: 'sup',
    parseDOM: [{ tag: 'sub' }],
    toDOM() {
      return ['sub', { class: 'pm-sub' }, 0];
    }
  },

  code: {
    excludes: '_',
    parseDOM: [{ tag: 'code' }],
    toDOM() {
      return ['code', { class: 'pm-inline-code' }, 0];
    }
  },

  link: {
    attrs: {
      href: { default: '' },
      title: { default: '' }
    },
    inclusive: false,
    parseDOM: [
      {
        tag: 'a[href]',
        getAttrs(dom) {
          const el = dom as HTMLElement;
          return {
            href: el.getAttribute('href') ?? '',
            title: el.getAttribute('title') ?? ''
          };
        }
      }
    ],
    toDOM(node) {
      return [
        'a',
        {
          class: 'pm-link',
          href: safeLinkHref(node.attrs.href),
          title: node.attrs.title || null
        },
        0
      ];
    }
  }
};

/** Singleton schema instance shared across parser, serializer, plugins, and EditorView. */
export const editorSchema = new Schema({ nodes, marks });
export type EditorSchema = typeof editorSchema;
