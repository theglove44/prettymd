// Markdown → HTML conversion. Kept free of browser APIs so it can be unit
// tested in Node; the libraries are passed in by the caller.

const ESCAPES = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
export const escapeHtml = (s) => String(s).replace(/[&<>"']/g, (c) => ESCAPES[c]);

/** Split YAML front matter (--- … ---) from the top of a document. */
export function splitFrontMatter(source) {
  const text = source.replace(/^﻿/, '');
  const m = /^---[ \t]*\r?\n([\s\S]*?)\r?\n(?:---|\.\.\.)[ \t]*(?:\r?\n|$)/.exec(text);
  if (!m) return { meta: null, body: text };
  const meta = [];
  for (const line of m[1].split(/\r?\n/)) {
    const kv = /^([A-Za-z0-9_][\w .-]*):\s*(.*)$/.exec(line);
    if (kv) meta.push([kv[1].trim(), kv[2].replace(/^["']|["']$/g, '')]);
    else if (meta.length && line.trim()) meta[meta.length - 1][1] += ` ${line.trim().replace(/^- /, '· ')}`;
  }
  return { meta, body: text.slice(m[0].length) };
}

/** GitHub-style heading slugs: "Step 2: Install!" → "step-2-install". */
export function slugify(text) {
  return String(text)
    .toLowerCase()
    .trim()
    .replace(/<[^>]+>/g, '')
    .replace(/[^\p{L}\p{N}\s_-]/gu, '')
    .replace(/\s/g, '-');
}

/** Returns a function that hands out unique slugs for one document. */
export function createSlugger() {
  const seen = new Map();
  return (text) => {
    const base = slugify(text) || 'section';
    const n = seen.get(base) ?? 0;
    seen.set(base, n + 1);
    return n ? `${base}-${n}` : base;
  };
}

/**
 * Resolve a link or image path found in a document, relative to the folder the
 * document lives in. Returns an absolute filesystem path, or null for web URLs.
 */
export function resolveLocalPath(docDir, href) {
  if (!href || /^(?:[a-z][a-z0-9+.-]*:|\/\/|#)/i.test(href) && !href.startsWith('file:')) return null;
  let p = href.startsWith('file://') ? decodeURIComponent(href.slice(7)) : href;
  p = p.split('#')[0].split('?')[0];
  try { p = decodeURIComponent(p); } catch { /* keep as written */ }
  if (!p) return null;
  const parts = (p.startsWith('/') ? p : `${docDir}/${p}`).split('/');
  const out = [];
  for (const part of parts) {
    if (part === '..') out.pop();
    else if (part && part !== '.') out.push(part);
  }
  return `/${out.join('/')}`;
}

export const CALLOUTS = {
  note: 'Note', tip: 'Tip', important: 'Important', warning: 'Warning', caution: 'Caution',
};

/** Count words in plain text, for the reading-time estimate. */
export function countWords(text) {
  return (String(text).match(/[\p{L}\p{N}][\p{L}\p{N}'’-]*/gu) ?? []).length;
}

/**
 * Build a markdown renderer. `Marked` is the class from the marked package,
 * `hljs` is highlight.js (optional).
 */
export function createRenderer({ Marked, hljs }) {
  const marked = new Marked({
    gfm: true,
    breaks: false,
    renderer: {
      code({ text, lang }) {
        const language = (lang ?? '').trim().split(/\s+/)[0].toLowerCase();
        if (language === 'mermaid') {
          return `<div class="mermaid-block"><pre class="mermaid">${escapeHtml(text)}</pre></div>\n`;
        }
        let body = escapeHtml(text);
        let label = language;
        if (hljs && language && hljs.getLanguage(language)) {
          body = hljs.highlight(text, { language, ignoreIllegals: true }).value;
          label = hljs.getLanguage(language).name ?? language;
        } else if (hljs && !language && text.length < 20000) {
          const guess = hljs.highlightAuto(text);
          if (guess.relevance >= 8) body = guess.value;
        }
        const langAttr = language ? ` data-lang="${escapeHtml(language)}"` : '';
        return `<figure class="code"${langAttr}><figcaption><span class="code-lang">${escapeHtml(label || 'text')}</span>`
          + `<button type="button" class="code-copy" aria-label="Copy code">Copy</button></figcaption>`
          + `<pre><code class="hljs">${body}</code></pre></figure>\n`;
      },
    },
  });

  return function render(source) {
    const { meta, body } = splitFrontMatter(source);
    return { meta, html: marked.parse(body) };
  };
}
