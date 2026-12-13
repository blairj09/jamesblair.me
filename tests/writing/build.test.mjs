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

import { shapePage } from '../../api/writing.js';
import { alignedLines } from '../../scripts/build-writing.mjs';

test('transcribed lines keep their handwritten breaks and line up with their boxes', () => {
  const { text, boxes } = shapePage([
    { text: '# Title', new_paragraph: false, box: [100, 50, 400, 100], words: [[100, 400], [100, 400]] },
    { text: 'First line of the', new_paragraph: true, box: [100, 150, 900, 200], words: [[100, 300], [320, 500], [520, 600], [620, 900]] },
    { text: 'paragraph.', new_paragraph: false, box: [100, 200, 500, 250], words: [[100, 500], [0, 0]] },
  ], [1000, 1250]);
  assert.equal(text, '# Title\n\nFirst line of the\nparagraph.');
  assert.deepEqual(boxes[1].b, [0.1, 0.12, 0.9, 0.16]);
  assert.deepEqual(boxes[0].w, [[0.1, 0.4]]);
  assert.equal(boxes[2].w, undefined); // word count did not match its text, so no word spans
  const lines = alignedLines(text, boxes);
  assert.equal(lines.length, 3);
  assert.equal(lines[0].text, 'Title');
  assert.equal(lines[0].heading, true);
  assert.deepEqual(lines[1].words.map((w) => w.x), [[0.1, 0.3], [0.32, 0.5], [0.52, 0.6], [0.62, 0.9]]);
  // Without word spans, words are spread over the line by letter count.
  assert.equal(lines[2].words.length, 1);
  assert.deepEqual(lines[2].words[0].x, [0.1, 0.5]);
  assert.match(markdown(text), /<p>First line of the paragraph\.<\/p>/);
  // An edit that joins two lines turns alignment off for that page.
  assert.equal(alignedLines('# Title\n\nFirst line of the paragraph.', boxes), null);
});
