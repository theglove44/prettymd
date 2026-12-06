// PrettyMD reader UI.

import { Marked } from '/vendor/marked/marked.esm.js';
import DOMPurify from '/vendor/dompurify/purify.es.mjs';
import hljs from '/vendor/hljs/highlight.min.js';
import {
  createRenderer, createSlugger, resolveLocalPath, countWords, escapeHtml, CALLOUTS,
} from '/render.js';

const render = createRenderer({ Marked, hljs });
const $ = (id) => document.getElementById(id);
const root = document.documentElement;

const els = {
  start: $('start'), article: $('article'), footer: $('docFooter'),
  docHeading: $('docHeading'), docName: $('docName'), docMeta: $('docMeta'),
  sidebar: $('sidebar'), sidebarToggle: $('sidebarToggle'), scrim: $('scrim'),
  toc: $('toc'), files: $('files'), tabToc: $('tabToc'), tabFiles: $('tabFiles'),
  progress: $('progress'), toast: $('toast'), dropOverlay: $('dropOverlay'),
  dialog: $('openDialog'), openInput: $('openInput'), openList: $('openList'),
  openCrumbs: $('openCrumbs'), openError: $('openError'),
  appearanceBtn: $('appearanceBtn'), appearance: $('appearance'),
  recent: $('recent'), recentWrap: $('recentWrap'),
};

const state = {
  doc: null,          // { path, name, dir, content, mtime } — path is null for uploaded files
  watcher: null,
  home: '/',
  browseDir: null,    // folder shown in the open dialog
  listing: null,      // last /api/list result for the dialog
  selected: 0,
  spy: null,
};

// ─────────────────────────── Small helpers ───────────────────────────

const store = {
  get(key, fallback) {
    try { const v = localStorage.getItem(`prettymd.${key}`); return v == null ? fallback : JSON.parse(v); }
    catch { return fallback; }
  },
  set(key, value) {
    try { localStorage.setItem(`prettymd.${key}`, JSON.stringify(value)); } catch { /* storage unavailable */ }
  },
};

async function api(route, params) {
  const res = await fetch(`/api/${route}?${new URLSearchParams(params)}`);
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(body.error || `Request failed (${res.status})`);
  return body;
}

let toastTimer;
function toast(message, ms = 2200) {
  els.toast.textContent = message;
  els.toast.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { els.toast.hidden = true; }, ms);
}

function timeAgo(ms) {
  const s = Math.round((Date.now() - ms) / 1000);
  if (s < 45) return 'just now';
  const units = [[60, 'minute'], [3600, 'hour'], [86400, 'day'], [604800, 'week'], [2629800, 'month'], [31557600, 'year']];
  let unit = units[0];
  for (const u of units) if (s >= u[0]) unit = u;
  const n = Math.round(s / unit[0]);
  return `${n} ${unit[1]}${n === 1 ? '' : 's'} ago`;
}

function prettyPath(p) {
  if (!p) return '';
  return state.home && (p === state.home || p.startsWith(`${state.home}/`)) ? `~${p.slice(state.home.length)}` : p;
}

const ICONS = {
  file: '<svg class="file-icon" viewBox="0 0 24 24" aria-hidden="true"><path d="M6.5 3.5h7l4 4v12a1 1 0 0 1-1 1h-10a1 1 0 0 1-1-1v-15a1 1 0 0 1 1-1z"/><path d="M13.5 3.5v4h4M8.5 12.5h7M8.5 15.5h5"/></svg>',
  folder: '<svg class="file-icon" viewBox="0 0 24 24" aria-hidden="true"><path d="M3.5 7.5a2 2 0 0 1 2-2h4l2 2h7a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2h-13a2 2 0 0 1-2-2z"/></svg>',
  up: '<svg class="file-icon" viewBox="0 0 24 24" aria-hidden="true"><path d="M12 19V5M6 11l6-6 6 6"/></svg>',
  note: '<circle cx="12" cy="12" r="9"/><path d="M12 11v5M12 8h.01"/>',
  tip: '<path d="M9 18h6M10 21h4M12 3a6 6 0 0 0-3.5 10.9c.6.4 1 1.1 1 1.9V16h5v-.2c0-.8.4-1.5 1-1.9A6 6 0 0 0 12 3z"/>',
  important: '<path d="M4 5.5A1.5 1.5 0 0 1 5.5 4h13A1.5 1.5 0 0 1 20 5.5v10a1.5 1.5 0 0 1-1.5 1.5H9l-5 4z"/><path d="M12 8v4M12 14.5h.01"/>',
  warning: '<path d="M10.3 4.2 2.6 17.5A2 2 0 0 0 4.3 20.5h15.4a2 2 0 0 0 1.7-3L13.7 4.2a2 2 0 0 0-3.4 0z"/><path d="M12 9.5v4M12 17h.01"/>',
  caution: '<path d="M8.2 3h7.6L21 8.2v7.6L15.8 21H8.2L3 15.8V8.2z"/><path d="M12 8v4.5M12 16h.01"/>',
};

// ─────────────────────────── Appearance settings ───────────────────────────

const settings = { theme: 'auto', font: 'serif', width: 'medium', size: 18, ...store.get('settings', {}) };

function applySettings() {
  root.dataset.theme = settings.theme;
  root.dataset.font = settings.font;
  root.dataset.width = settings.width;
  root.style.setProperty('--text-size', `${settings.size}px`);
  $('sizeValue').textContent = settings.size;
  for (const group of document.querySelectorAll('.segmented')) {
    for (const b of group.querySelectorAll('button')) {
      b.setAttribute('aria-pressed', String(b.dataset.value === settings[group.dataset.setting]));
    }
  }
  store.set('settings', settings);
  if (state.doc && els.article.querySelector('pre.mermaid')) renderDiagrams(true);
}

function setupAppearance() {
  for (const group of document.querySelectorAll('.segmented')) {
    group.addEventListener('click', (e) => {
      const b = e.target.closest('button');
      if (!b) return;
      settings[group.dataset.setting] = b.dataset.value;
      applySettings();
    });
  }
  $('sizeDown').addEventListener('click', () => { settings.size = Math.max(14, settings.size - 1); applySettings(); });
  $('sizeUp').addEventListener('click', () => { settings.size = Math.min(26, settings.size + 1); applySettings(); });

  const toggle = (open = els.appearance.hidden) => {
    els.appearance.hidden = !open;
    els.appearanceBtn.setAttribute('aria-expanded', String(open));
  };
  els.appearanceBtn.addEventListener('click', (e) => { e.stopPropagation(); toggle(); });
  document.addEventListener('click', (e) => {
    if (!els.appearance.hidden && !els.appearance.contains(e.target)) toggle(false);
  });
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape') toggle(false); });

  matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => {
    if (settings.theme === 'auto' && els.article.querySelector('pre.mermaid')) renderDiagrams(true);
  });
  applySettings();
}

function isDark() {
  return settings.theme === 'dark' || (settings.theme === 'auto' && matchMedia('(prefers-color-scheme: dark)').matches);
}

// ─────────────────────────── Sidebar ───────────────────────────

const wide = () => matchMedia('(min-width: 1100px)').matches;

function setSidebar(open, remember = true) {
  root.classList.toggle('sidebar-open', open);
  els.scrim.hidden = !open || wide();
  if (remember && wide()) store.set('sidebar', open);
}

function setTab(which) {
  const toc = which === 'toc';
  els.tabToc.setAttribute('aria-selected', String(toc));
  els.tabFiles.setAttribute('aria-selected', String(!toc));
  els.toc.hidden = !toc;
  els.files.hidden = toc;
  store.set('tab', which);
}

function setupSidebar() {
  els.sidebarToggle.addEventListener('click', () => setSidebar(!root.classList.contains('sidebar-open')));
  els.scrim.addEventListener('click', () => setSidebar(false, false));
  els.tabToc.addEventListener('click', () => setTab('toc'));
  els.tabFiles.addEventListener('click', () => setTab('files'));
  els.toc.addEventListener('click', (e) => {
    const a = e.target.closest('a');
    if (!a) return;
    e.preventDefault();
    document.getElementById(a.dataset.target)?.scrollIntoView({ behavior: 'smooth' });
    history.replaceState(history.state, '', `${location.pathname}${location.search}#${a.dataset.target}`);
    if (!wide()) setSidebar(false, false);
  });
  els.files.addEventListener('click', (e) => {
    const a = e.target.closest('a[data-path]');
    if (!a) return;
    e.preventDefault();
    openPath(a.dataset.path);
    if (!wide()) setSidebar(false, false);
  });
  addEventListener('resize', () => { els.scrim.hidden = !root.classList.contains('sidebar-open') || wide(); });
}

function buildToc() {
  const headings = [...els.article.querySelectorAll('h1, h2, h3, h4')];
  const h1s = headings.filter((h) => h.tagName === 'H1').length;
  // A single H1 is the title; listing it adds noise.
  const items = headings.filter((h) => !(h.tagName === 'H1' && h1s === 1));
  const minDepth = Math.min(...items.map((h) => Number(h.tagName[1])));
  els.toc.innerHTML = items.length
    ? items.map((h) => {
      const depth = Number(h.tagName[1]) - minDepth + 1;
      const text = h.textContent.replace(/^#\s*/, '').trim();
      return `<a href="#${h.id}" data-target="${h.id}" class="depth-${Math.min(depth + (minDepth > 1 ? 1 : 0), 4)}">${escapeHtml(text)}</a>`;
    }).join('')
    : '<p class="toc-empty">This document has no headings.</p>';

  state.spy?.disconnect();
  if (!items.length) return 0;
  const links = new Map([...els.toc.querySelectorAll('a')].map((a) => [a.dataset.target, a]));
  const visible = new Set();
  state.spy = new IntersectionObserver((entries) => {
    for (const en of entries) en.isIntersecting ? visible.add(en.target) : visible.delete(en.target);
    // Highlight the last heading above the middle of the screen.
    let current = items[0];
    for (const h of items) { if (h.getBoundingClientRect().top < innerHeight * 0.35) current = h; else break; }
    for (const a of links.values()) a.classList.remove('active');
    const link = links.get(current.id);
    if (link) {
      link.classList.add('active');
      if (!els.toc.hidden) link.scrollIntoView({ block: 'nearest' });
    }
  }, { rootMargin: '0px 0px -60% 0px' });
  items.forEach((h) => state.spy.observe(h));
  return items.length;
}

async function buildFileList() {
  if (!state.doc?.path) {
    els.files.innerHTML = '<p class="files-empty">Uploaded files aren\'t linked to a folder. Open a file by its path to see its neighbours.</p>';
    return;
  }
  try {
    const list = await api('list', { path: state.doc.dir });
    els.files.innerHTML = `<div class="files-folder" title="${escapeHtml(list.path)}">${escapeHtml(list.name)}</div>`
      + (list.files.length
        ? list.files.map((f) => `<a href="?file=${encodeURIComponent(f.path)}" data-path="${escapeHtml(f.path)}" title="${escapeHtml(f.name)}"${f.path === state.doc.path ? ' class="current" aria-current="page"' : ''}>${escapeHtml(f.name.replace(/\.(md|markdown|mdown|mkdn?|mdx)$/i, ''))}</a>`).join('')
        : '<p class="files-empty">No other Markdown files here.</p>');
  } catch {
    els.files.innerHTML = '<p class="files-empty">Couldn\'t read this folder.</p>';
  }
}

function markCurrentFile() {
  for (const a of els.files.querySelectorAll('a[data-path]')) {
    const current = a.dataset.path === state.doc?.path;
    a.classList.toggle('current', current);
    current ? a.setAttribute('aria-current', 'page') : a.removeAttribute('aria-current');
  }
}

// ─────────────────────────── Rendering ───────────────────────────

DOMPurify.addHook('afterSanitizeAttributes', (node) => {
  if (node.tagName === 'A' && /^https?:/i.test(node.getAttribute('href') ?? '')) {
    node.setAttribute('target', '_blank');
    node.setAttribute('rel', 'noopener noreferrer');
  }
});

function enhance(article, doc) {
  // Heading ids and hover anchors.
  const slug = createSlugger();
  for (const h of article.querySelectorAll('h1, h2, h3, h4, h5, h6')) {
    h.id = slug(h.textContent);
    if (/^H[1-4]$/.test(h.tagName)) {
      const a = document.createElement('a');
      a.className = 'heading-anchor';
      a.href = `#${h.id}`;
      a.textContent = '#';
      a.setAttribute('aria-hidden', 'true');
      a.tabIndex = -1;
      h.prepend(a);
    }
  }

  // Tables scroll sideways inside a framed wrapper.
  for (const t of article.querySelectorAll('table')) {
    const wrap = document.createElement('div');
    wrap.className = 'table-wrap';
    t.replaceWith(wrap);
    wrap.append(t);
  }

  // GitHub-style callouts: > [!NOTE], > [!WARNING] …
  for (const bq of article.querySelectorAll('blockquote')) {
    const p = bq.firstElementChild;
    const m = p?.tagName === 'P' && /^\s*\[!(\w+)\][ \t]*(.*)/.exec(p.firstChild?.textContent ?? '');
    const kind = m && m[1].toLowerCase();
    if (!kind || !CALLOUTS[kind]) continue;
    p.firstChild.textContent = p.firstChild.textContent.replace(/^\s*\[!\w+\][ \t]*\n?/, '');
    if (p.firstChild.textContent === '' && p.childNodes[1]?.tagName === 'BR') p.childNodes[1].remove();
    if (!p.textContent.trim() && !p.querySelector('img')) p.remove();
    bq.classList.add('callout', `callout-${kind}`);
    const title = document.createElement('div');
    title.className = 'callout-title';
    title.innerHTML = `<svg viewBox="0 0 24 24" aria-hidden="true">${ICONS[kind]}</svg>${CALLOUTS[kind]}`;
    bq.prepend(title);
  }

  // Local images and links are resolved relative to the document's folder.
  for (const img of article.querySelectorAll('img[src]')) {
    img.loading = 'lazy';
    const local = doc.dir && resolveLocalPath(doc.dir, img.getAttribute('src'));
    if (local) img.src = `/api/asset?path=${encodeURIComponent(local)}`;
  }
  for (const a of article.querySelectorAll('a[href]')) {
    const href = a.getAttribute('href');
    if (href.startsWith('#')) continue;
    const local = doc.dir && resolveLocalPath(doc.dir, href);
    if (local && /\.(md|markdown|mdown|mkdn?|mdx|txt)$/i.test(local)) {
      a.dataset.open = local;
      a.dataset.hash = href.includes('#') ? href.slice(href.indexOf('#') + 1) : '';
      a.href = `?file=${encodeURIComponent(local)}`;
    }
  }
}

let mermaidModule;
async function renderDiagrams(rerender = false) {
  const blocks = [...els.article.querySelectorAll('pre.mermaid')];
  if (!blocks.length) return;
  try {
    mermaidModule ??= (await import('/vendor/mermaid/mermaid.esm.min.mjs')).default;
    mermaidModule.initialize({
      startOnLoad: false,
      securityLevel: 'strict',
      theme: isDark() ? 'dark' : 'neutral',
      fontFamily: getComputedStyle(root).getPropertyValue('--sans'),
    });
    for (const b of blocks) {
      if (rerender && b.dataset.source) { b.textContent = b.dataset.source; b.removeAttribute('data-processed'); }
      b.dataset.source ??= b.textContent;
    }
    await mermaidModule.run({ nodes: blocks, suppressErrors: true });
  } catch (err) {
    console.warn('Diagram rendering failed', err);
  }
}

function showDocument(doc, { keepScroll = false } = {}) {
  const ratio = keepScroll ? scrollY / Math.max(1, document.documentElement.scrollHeight - innerHeight) : 0;
  const { meta, html } = render(doc.content);
  const clean = DOMPurify.sanitize(html, { ADD_ATTR: ['target'], FORBID_TAGS: ['style'] });

  const article = els.article;
  article.innerHTML = clean;
  if (meta?.length) {
    const fm = document.createElement('div');
    fm.className = 'front-matter';
    fm.innerHTML = `<dl>${meta.map(([k, v]) => `<dt>${escapeHtml(k)}</dt><dd>${escapeHtml(v)}</dd>`).join('')}</dl>`;
    const h1 = article.querySelector(':scope > h1:first-child');
    h1 ? h1.after(fm) : article.prepend(fm);
  }
  enhance(article, doc);

  const titleMeta = meta?.find(([k]) => k.toLowerCase() === 'title')?.[1];
  const title = article.querySelector('h1')?.textContent.replace(/^#\s*/, '').trim() || titleMeta || doc.name;
  document.title = `${title} · PrettyMD`;

  const words = countWords(article.textContent);
  const minutes = Math.max(1, Math.round(words / 230));
  els.docName.textContent = doc.name;
  els.docName.title = doc.path ?? doc.name;
  els.docMeta.textContent = `${doc.path ? prettyPath(doc.dir) : 'Uploaded file'} · ${minutes} min read`;
  els.footer.innerHTML = `<span>${words.toLocaleString()} words · ${minutes} min read${doc.mtime ? ` · edited ${timeAgo(doc.mtime)}` : ''}</span>`
    + `<span><button type="button" data-action="top">Back to top ↑</button></span>`;

  els.start.hidden = true;
  article.hidden = false;
  els.footer.hidden = false;
  els.docHeading.hidden = false;
  els.sidebarToggle.hidden = false;
  root.classList.add('reading');

  const tocCount = buildToc();
  if (!keepScroll) {
    if (els.files.dataset.dir !== (doc.dir ?? '')) buildFileList();
    else markCurrentFile();
    els.files.dataset.dir = doc.dir ?? '';
    const pref = store.get('sidebar', null);
    setSidebar(wide() && (pref ?? tocCount >= 3), false);
    setTab(store.get('tab', 'toc'));
  } else {
    buildFileList();
  }
  renderDiagrams();

  if (keepScroll) scrollTo(0, ratio * (document.documentElement.scrollHeight - innerHeight));
  else if (location.hash) document.getElementById(decodeURIComponent(location.hash.slice(1)))?.scrollIntoView();
  else scrollTo(0, 0);
  updateProgress();
}

function showStart() {
  stopWatching();
  state.doc = null;
  document.title = 'PrettyMD';
  els.start.hidden = false;
  els.article.hidden = true;
  els.footer.hidden = true;
  els.docHeading.hidden = true;
  els.sidebarToggle.hidden = true;
  root.classList.remove('reading');
  setSidebar(false, false);
  renderRecent();
  scrollTo(0, 0);
}

// ─────────────────────────── Opening files ───────────────────────────

function addRecent(doc) {
  const list = store.get('recent', []).filter((r) => r.path !== doc.path);
  list.unshift({ path: doc.path, name: doc.name, opened: Date.now() });
  store.set('recent', list.slice(0, 12));
}

function renderRecent() {
  const list = store.get('recent', []);
  els.recentWrap.hidden = !list.length;
  els.recent.innerHTML = list.map((r) => `<li><a href="?file=${encodeURIComponent(r.path)}" data-path="${escapeHtml(r.path)}">`
    + `${ICONS.file}<span class="r-text"><span class="r-name">${escapeHtml(r.name)}</span><span class="r-path">${escapeHtml(prettyPath(r.path.slice(0, r.path.lastIndexOf('/'))))}</span></span>`
    + `<span class="r-when">${timeAgo(r.opened)}</span></a></li>`).join('');
}

async function openPath(path, { push = true, hash = '' } = {}) {
  let data;
  try {
    data = await api('file', { path });
  } catch (err) {
    toast(err.message, 4000);
    if (!state.doc) showStart();
    return false;
  }
  if (data.kind === 'dir') {
    openDialog(data.path);
    return false;
  }
  state.doc = data;
  if (push) history.pushState({ file: data.path }, '', `?file=${encodeURIComponent(data.path)}${hash ? `#${hash}` : ''}`);
  addRecent(data);
  store.set('lastDir', data.dir);
  showDocument(data);
  watch(data.path);
  return true;
}

function openUploaded(name, content) {
  stopWatching();
  state.doc = { path: null, dir: null, name, content, mtime: null };
  history.pushState({ upload: true }, '', '/');
  showDocument(state.doc);
  toast('Opened a copy. Changes to the original won\'t appear here.', 3500);
}

function watch(path) {
  stopWatching();
  const es = new EventSource(`/api/watch?${new URLSearchParams({ path })}`);
  es.addEventListener('change', async () => {
    if (state.doc?.path !== path) return;
    try {
      const data = await api('file', { path });
      if (data.content === state.doc.content) return;
      state.doc = data;
      showDocument(data, { keepScroll: true });
      toast('Updated from disk');
    } catch {
      toast('The file was moved or deleted.', 3500);
    }
  });
  state.watcher = es;
}

function stopWatching() {
  state.watcher?.close();
  state.watcher = null;
}

// ─────────────────────────── Open dialog ───────────────────────────

function openDialog(dir) {
  els.openError.hidden = true;
  els.openInput.value = '';
  if (!els.dialog.open) els.dialog.showModal();
  els.openInput.focus();
  browse(dir || state.doc?.dir || store.get('lastDir', null) || state.home);
}

async function browse(dir) {
  try {
    state.listing = await api('list', { path: dir });
    state.browseDir = state.listing.path;
    els.openError.hidden = true;
  } catch (err) {
    showOpenError(err.message);
    return;
  }
  renderCrumbs();
  renderListing();
}

function renderCrumbs() {
  const parts = state.browseDir.split('/').filter(Boolean);
  const crumbs = [`<button type="button" data-dir="/">/</button>`];
  let acc = '';
  for (const p of parts) {
    acc += `/${p}`;
    const label = acc === state.home ? '~' : p;
    crumbs.push(`<span class="sep">›</span><button type="button" data-dir="${escapeHtml(acc)}">${escapeHtml(label)}</button>`);
  }
  // Start breadcrumbs from ~ when inside the home folder, to keep them short.
  const homeIdx = state.browseDir.startsWith(state.home) ? state.home.split('/').filter(Boolean).length : -1;
  els.openCrumbs.innerHTML = homeIdx > 0 ? crumbs.slice(homeIdx).join('').replace(/^<span class="sep">›<\/span>/, '') : crumbs.join('');
}

function listingItems() {
  const q = els.openInput.value.trim().toLowerCase();
  const isPath = /^[~/.]/.test(q) || q.includes('/');
  const match = (name) => !q || isPath || name.toLowerCase().includes(q);
  const { files, folders, parent } = state.listing;
  const items = [];
  if (parent && !q) items.push({ type: 'up', path: parent, name: '..' });
  for (const f of files) if (match(f.name)) items.push({ type: 'file', ...f });
  for (const d of folders) if (match(d.name)) items.push({ type: 'folder', ...d });
  return { items, isPath };
}

function renderListing() {
  const { items, isPath } = listingItems();
  state.items = items;
  state.selected = Math.min(state.selected, Math.max(0, items.length - 1));
  if (isPath) {
    els.openList.innerHTML = `<li class="empty">Press Enter to open <strong>&nbsp;${escapeHtml(els.openInput.value.trim())}</strong></li>`;
    return;
  }
  if (!items.length) {
    els.openList.innerHTML = `<li class="empty">${els.openInput.value ? 'Nothing matches' : 'No Markdown files or folders here'}</li>`;
    return;
  }
  els.openList.innerHTML = items.map((it, i) => {
    const icon = it.type === 'up' ? ICONS.up : it.type === 'folder' ? ICONS.folder : ICONS.file;
    const label = it.type === 'up' ? 'Up one folder' : it.name;
    const when = it.type === 'file' ? `<span class="when">${timeAgo(it.mtime)}</span>` : '';
    return `<li role="option" class="${it.type}" data-i="${i}" aria-selected="${i === state.selected}">${icon}<span class="name">${escapeHtml(label)}</span>${when}</li>`;
  }).join('');
  els.openList.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: 'nearest' });
}

function showOpenError(message) {
  els.openError.textContent = message;
  els.openError.hidden = false;
}

async function activate(item) {
  if (!item) return;
  if (item.type === 'file') {
    if (await openPath(item.path)) els.dialog.close();
  } else {
    state.selected = 0;
    els.openInput.value = '';
    browse(item.path);
  }
}

function setupDialog() {
  els.openInput.addEventListener('input', () => { state.selected = 0; els.openError.hidden = true; renderListing(); });
  els.openInput.addEventListener('keydown', async (e) => {
    const n = state.items?.length ?? 0;
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      if (!n) return;
      state.selected = (state.selected + (e.key === 'ArrowDown' ? 1 : -1) + n) % n;
      renderListing();
    } else if (e.key === 'Enter') {
      e.preventDefault();
      const value = els.openInput.value.trim();
      if (listingItems().isPath) {
        const full = value.startsWith('/') || value.startsWith('~') ? value : `${state.browseDir}/${value}`;
        try {
          const data = await api('file', { path: full });
          if (data.kind === 'dir') { els.openInput.value = ''; browse(data.path); } else if (await openPath(data.path)) els.dialog.close();
        } catch (err) { showOpenError(err.message); }
      } else {
        activate(state.items[state.selected]);
      }
    } else if (e.key === 'Backspace' && !els.openInput.value && state.listing?.parent) {
      e.preventDefault();
      browse(state.listing.parent);
    }
  });
  els.openList.addEventListener('click', (e) => {
    const li = e.target.closest('li[data-i]');
    if (li) activate(state.items[Number(li.dataset.i)]);
  });
  els.openList.addEventListener('mousemove', (e) => {
    const li = e.target.closest('li[data-i]');
    if (li && Number(li.dataset.i) !== state.selected) {
      els.openList.querySelector('[aria-selected="true"]')?.setAttribute('aria-selected', 'false');
      li.setAttribute('aria-selected', 'true');
      state.selected = Number(li.dataset.i);
    }
  });
  els.openCrumbs.addEventListener('click', (e) => {
    const b = e.target.closest('button[data-dir]');
    if (b) { els.openInput.value = ''; browse(b.dataset.dir); els.openInput.focus(); }
  });
  els.dialog.addEventListener('click', (e) => { if (e.target === els.dialog) els.dialog.close(); });
}

// ─────────────────────────── Drag and drop / upload ───────────────────────────

function readUpload(file) {
  if (!/\.(md|markdown|mdown|mkdn?|mdx|txt)$/i.test(file.name) && !/^text\//.test(file.type)) {
    toast(`${file.name} doesn't look like a Markdown file.`, 3500);
    return;
  }
  file.text().then((text) => openUploaded(file.name, text));
}

function setupDrop() {
  let depth = 0;
  addEventListener('dragenter', (e) => {
    if (![...e.dataTransfer.types].includes('Files')) return;
    depth++;
    els.dropOverlay.hidden = false;
  });
  addEventListener('dragleave', () => { if (--depth <= 0) { depth = 0; els.dropOverlay.hidden = true; } });
  addEventListener('dragover', (e) => e.preventDefault());
  addEventListener('drop', (e) => {
    e.preventDefault();
    depth = 0;
    els.dropOverlay.hidden = true;
    const file = e.dataTransfer.files[0];
    if (file) readUpload(file);
  });
  $('fileInput').addEventListener('change', (e) => {
    const file = e.target.files[0];
    if (file) readUpload(file);
    e.target.value = '';
  });
}

// ─────────────────────────── Scroll, keys, routing ───────────────────────────

function updateProgress() {
  const max = document.documentElement.scrollHeight - innerHeight;
  const reading = !els.article.hidden;
  els.progress.style.width = reading && max > 0 ? `${Math.min(100, (scrollY / max) * 100)}%` : '0';
  root.classList.toggle('scrolled', scrollY > 4);
}

function setupGlobal() {
  addEventListener('scroll', updateProgress, { passive: true });

  $('openBtn').addEventListener('click', () => openDialog());
  $('startOpen').addEventListener('click', () => openDialog());
  $('clearRecent').addEventListener('click', () => { store.set('recent', []); renderRecent(); });
  $('brand').addEventListener('click', (e) => {
    e.preventDefault();
    history.pushState({}, '', '/');
    showStart();
  });

  els.recent.addEventListener('click', (e) => {
    const a = e.target.closest('a[data-path]');
    if (!a || e.metaKey || e.ctrlKey) return;
    e.preventDefault();
    openPath(a.dataset.path);
  });

  els.footer.addEventListener('click', (e) => {
    if (e.target.closest('[data-action="top"]')) scrollTo({ top: 0, behavior: 'smooth' });
  });

  els.article.addEventListener('click', async (e) => {
    const copy = e.target.closest('.code-copy');
    if (copy) {
      const code = copy.closest('figure').querySelector('code').innerText;
      try {
        await navigator.clipboard.writeText(code);
        copy.textContent = 'Copied';
        copy.classList.add('copied');
        setTimeout(() => { copy.textContent = 'Copy'; copy.classList.remove('copied'); }, 1600);
      } catch { toast('Couldn\'t copy. Your browser blocked clipboard access.'); }
      return;
    }
    const a = e.target.closest('a');
    if (!a || e.metaKey || e.ctrlKey || e.shiftKey) return;
    if (a.dataset.open) {
      e.preventDefault();
      openPath(a.dataset.open, { hash: a.dataset.hash });
    } else if (a.getAttribute('href')?.startsWith('#')) {
      const target = document.getElementById(decodeURIComponent(a.getAttribute('href').slice(1)));
      if (target) {
        e.preventDefault();
        target.scrollIntoView({ behavior: 'smooth' });
        history.replaceState(history.state, '', `${location.pathname}${location.search}${a.getAttribute('href')}`);
      }
    }
  });

  addEventListener('keydown', (e) => {
    const mod = e.metaKey || e.ctrlKey;
    if (mod && e.key.toLowerCase() === 'o') { e.preventDefault(); openDialog(); }
    else if (mod && e.key.toLowerCase() === 'b' && state.doc) { e.preventDefault(); setSidebar(!root.classList.contains('sidebar-open')); }
  });

  addEventListener('popstate', () => route(false));
}

async function route(push) {
  const params = new URLSearchParams(location.search);
  const file = params.get('file');
  const dir = params.get('dir');
  if (file) {
    if (state.doc?.path !== file) await openPath(file, { push, hash: location.hash.slice(1) });
  } else {
    showStart();
    if (dir) openDialog(dir);
  }
}

async function init() {
  try { state.home = (await api('ping', {})).home; } catch { /* server unreachable; errors will show on open */ }
  setupAppearance();
  setupSidebar();
  setupDialog();
  setupDrop();
  setupGlobal();
  await route(false);
}

init();
