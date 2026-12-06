import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Marked } from 'marked';
import hljs from '@highlightjs/cdn-assets/es/highlight.min.js';
import {
  createRenderer, splitFrontMatter, createSlugger, resolveLocalPath, countWords,
} from '../public/render.js';

const render = createRenderer({ Marked, hljs });

test('front matter is split off and parsed', () => {
  const { meta, body } = splitFrontMatter('---\ntitle: "Plan"\ntags: [a, b]\n---\n# Hi\n');
  assert.deepEqual(meta, [['title', 'Plan'], ['tags', '[a, b]']]);
  assert.equal(body, '# Hi\n');
});

test('documents without front matter are untouched', () => {
  const src = '# Title\n\n---\n\ntext';
  assert.deepEqual(splitFrontMatter(src), { meta: null, body: src });
});

test('slugs are GitHub-style and unique', () => {
  const slug = createSlugger();
  assert.equal(slug('Step 2: Install!'), 'step-2-install');
  assert.equal(slug('Step 2: Install!'), 'step-2-install-1');
  assert.equal(slug('Café & résumé'), 'café--résumé');
});

test('local paths resolve relative to the document folder', () => {
  assert.equal(resolveLocalPath('/home/a/notes', 'img/x.png'), '/home/a/notes/img/x.png');
  assert.equal(resolveLocalPath('/home/a/notes', '../other.md#top'), '/home/a/other.md');
  assert.equal(resolveLocalPath('/home/a/notes', 'my%20file.md'), '/home/a/notes/my file.md');
  assert.equal(resolveLocalPath('/home/a/notes', 'https://example.com/x.png'), null);
  assert.equal(resolveLocalPath('/home/a/notes', '#section'), null);
  assert.equal(resolveLocalPath('/home/a/notes', 'mailto:x@y.z'), null);
});

test('code blocks are highlighted and labelled', () => {
  const { html } = render('```python\ndef f():\n    return 1\n```');
  assert.match(html, /<figure class="code" data-lang="python">/);
  assert.match(html, /<span class="code-lang">Python<\/span>/);
  assert.match(html, /hljs-keyword">def</);
});

test('code is escaped, never executed as HTML', () => {
  const { html } = render('```\n<script>alert(1)</script>\n```');
  assert.doesNotMatch(html, /<script>/);
  assert.match(html, /&lt;script&gt;/);
});

test('mermaid blocks are left for the diagram renderer', () => {
  const { html } = render('```mermaid\ngraph LR\n A-->B\n```');
  assert.match(html, /<pre class="mermaid">graph LR\n A--&gt;B\n?<\/pre>/);
});

test('GitHub tables and task lists render', () => {
  const { html } = render('| a | b |\n|---|---|\n| 1 | 2 |\n\n- [x] done\n- [ ] todo');
  assert.match(html, /<table>/);
  assert.match(html, /checked="" disabled="" type="checkbox"/);
});

test('word count ignores punctuation', () => {
  assert.equal(countWords("It's a well-known fact — 42 times."), 6);
});
