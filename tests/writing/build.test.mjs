import test from 'node:test';
import assert from 'node:assert/strict';
import { parsePost, markdown } from '../../scripts/build-writing.mjs';
import { slugify, postFile } from '../../api/writing.js';

test('post.md round-trips through the desk and the build', () => {
  const file = postFile({ title: 'Why I write: by hand', date: '2026-12-13', pages: ['page-1.jpg', 'page-2.jpg'], texts: ['First page.\n\nSecond para.', 'Page two.'] });
  const { meta, texts } = parsePost(file);
  assert.equal(meta.title, 'Why I write: by hand');
  assert.equal(meta.date, '2026-12-13');
  assert.deepEqual(meta.pages, ['page-1.jpg', 'page-2.jpg']);
  assert.equal(meta.draft, false);
  assert.deepEqual(texts, ['First page.\n\nSecond para.', 'Page two.']);
});

test('markdown escapes HTML and drops leftover guess brackets', () => {
  const html = markdown('# Title\n\nA <script> and [[maybe]] *this*.\n\n- one\n- two');
  assert.match(html, /<h3>Title<\/h3>/);
  assert.match(html, /&lt;script&gt;/);
  assert.match(html, /and maybe <em>this<\/em>/);
  assert.match(html, /<ul><li>one<\/li><li>two<\/li><\/ul>/);
  assert.doesNotMatch(html, /javascript:/);
  assert.doesNotMatch(markdown('[x](javascript:alert(1))'), /href="javascript/);
});

test('slugs are short and safe', () => {
  assert.equal(slugify('Why I’m writing — by hand!'), 'why-im-writing-by-hand');
  assert.equal(slugify('   '), 'entry');
});
