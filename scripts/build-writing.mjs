#!/usr/bin/env node
// Builds the Writing section from writing/<slug>/post.md and its page scans.
//
// Each entry is a folder: writing/<slug>/post.md plus one image per handwritten page.
// post.md starts with front matter (title, date, pages, optional draft) and holds the
// typed transcription, one block per page, split by a line that reads <!-- page -->.
// This script writes writing/<slug>/index.html, writing/index.html, writing/feed.xml,
// writing/sitemap.xml, writing/posts.json and one page-N.ink.webp per page (the ink
// lifted off the photo, see writing-ink.mjs). Those outputs are generated and gitignored.
//
// Drafts (draft: true) build everywhere except Vercel production.
// node scripts/build-writing.mjs [--include-drafts]
import { readFileSync, writeFileSync, readdirSync, existsSync, statSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { liftInk, cropBox } from './writing-ink.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const dir = join(root, 'writing');
const SITE = 'https://www.jamesblair.me';
const includeDrafts = process.argv.includes('--include-drafts') || process.env.VERCEL_ENV !== 'production';

const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

export function parsePost(text) {
  const m = text.match(/^---\n([\s\S]*?)\n---\n?([\s\S]*)$/);
  if (!m) throw new Error('post.md needs front matter between --- lines');
  const meta = {};
  for (const line of m[1].split('\n')) {
    const kv = line.match(/^([a-z_]+):\s*(.*)$/i);
    if (kv) meta[kv[1]] = kv[2].trim().replace(/^"(.*)"$/, '$1');
  }
  meta.pages = (meta.pages || '').split(',').map((s) => s.trim()).filter(Boolean);
  meta.draft = meta.draft === 'true';
  const texts = m[2].split(/^\s*<!--\s*page\s*-->\s*$/m).map((t) => t.trim());
  return { meta, texts };
}

// Small Markdown subset: paragraphs, #/## headings, > quotes, - and 1. lists,
// **strong**, *em*, [links](url). [[word]] marks a word the transcriber was unsure
// of. The reviewer should fix those, and any left over render as plain text.
function inline(s) {
  return esc(s)
    .replace(/\[\[(.+?)\]\]/g, '$1')
    .replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>')
    .replace(/(^|[^*])\*(?!\s)(.+?)\*/g, '$1<em>$2</em>')
    .replace(/\[([^\]]+)\]\((https?:\/\/[^)\s]+|\/[^)\s]*)\)/g, '<a href="$2">$1</a>');
}
export function markdown(src) {
  const blocks = src.replace(/\r/g, '').split(/\n{2,}/).map((b) => b.trim()).filter(Boolean);
  return blocks.map((b) => {
    const lines = b.split('\n');
    if (/^#{1,3}\s/.test(b)) return `<h3>${inline(b.replace(/^#+\s*/, ''))}</h3>`;
    if (lines.every((l) => /^>\s?/.test(l))) return `<blockquote><p>${lines.map((l) => inline(l.replace(/^>\s?/, ''))).join(' ')}</p></blockquote>`;
    if (lines.every((l) => /^[-*]\s+/.test(l))) return `<ul>${lines.map((l) => `<li>${inline(l.replace(/^[-*]\s+/, ''))}</li>`).join('')}</ul>`;
    if (lines.every((l) => /^\d+[.)]\s+/.test(l))) return `<ol>${lines.map((l) => `<li>${inline(l.replace(/^\d+[.)]\s+/, ''))}</li>`).join('')}</ol>`;
    return `<p>${lines.map(inline).join(' ')}</p>`;
  }).join('\n');
}
// Lines of a page as they sit on paper: every non-blank line, Markdown markers removed.
export const pageLines = (src) => src.replace(/\r/g, '').split('\n').map((l) => l.trim()).filter(Boolean);
const lineText = (l) => l.replace(/^#{1,3}\s+|^>\s?|^[-*]\s+(?=\S)/, (m) => (/^[-*]/.test(m) ? '• ' : ''));
// layout.json holds one box per line, [x0, y0, x1, y1] as fractions of the scan.
// A page whose line count no longer matches its boxes falls back to flowing text.
export function alignedLines(src, boxes) {
  const lines = pageLines(src);
  if (!Array.isArray(boxes) || boxes.length !== lines.length || !lines.length) return null;
  return lines.map((l, i) => ({ text: lineText(l), heading: /^#{1,3}\s/.test(l), box: boxes[i] }));
}
const median = (xs) => { const a = [...xs].sort((x, y) => x - y); return a[Math.floor(a.length / 2)]; };
const plain = (src) => src.replace(/\[\[(.+?)\]\]/g, '$1').replace(/[#>*_[\]()]/g, '').replace(/\s+/g, ' ').trim();

function excerpt(texts, words = 32) {
  const all = plain(texts.join(' ')).split(' ');
  return all.slice(0, words).join(' ') + (all.length > words ? '…' : '');
}
function longDate(iso) {
  const d = new Date(iso + 'T12:00:00Z');
  return d.toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric', timeZone: 'UTC' });
}

const ARROW = '<svg class="arrow-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" aria-hidden="true"><path d="M5 19 19 5M5 5h14v14"/></svg>';
function head({ title, description, canonical, image, noindex = false, extra = '' }) {
  return `<!doctype html><html lang="en"><head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(title)}</title>
<meta name="description" content="${esc(description)}">
<meta name="theme-color" content="#e8ed62">
<link rel="canonical" href="${canonical}">${noindex ? '\n<meta name="robots" content="noindex">' : ''}
<meta property="og:url" content="${canonical}">
<meta property="og:title" content="${esc(title)}">
<meta property="og:description" content="${esc(description)}">
<meta property="og:type" content="article">
<meta property="og:image" content="${image}">
<meta name="twitter:card" content="summary_large_image">
<link rel="alternate" type="application/rss+xml" title="Writing by James Blair" href="/writing/feed.xml">
<link rel="icon" href="/favicon.svg" type="image/svg+xml"><link rel="icon" href="/favicon-32.png" sizes="32x32" type="image/png"><link rel="apple-touch-icon" href="/apple-touch-icon.png">
<link rel="preconnect" href="https://fonts.googleapis.com">
<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link href="https://fonts.googleapis.com/css2?family=Archivo:wght@400;500;600;700;800&display=swap" rel="stylesheet">
<link rel="stylesheet" href="/style.css?v=writing-20261214">
<script src="/theme.js"></script>
<script src="/script.js?v=bold-carousel-20261023" defer></script>
<script src="/analytics.js" defer></script>${extra}
</head><body><a class="skip-link" href="#main">Skip to content</a>
<header class="header">
<nav class="nav-container" aria-label="Main navigation"><a class="wordmark" href="/" aria-label="James Blair — home"><span class="wordmark-mark" aria-hidden="true"></span><span class="wordmark-text"><span class="wordmark-name">James Blair.</span><span class="wordmark-tag">Less friction. More human.</span></span></a>
<div class="nav-right"><button class="nav-toggle" id="nav-toggle" aria-controls="nav-menu" aria-expanded="false" type="button">Menu <span aria-hidden="true">+</span></button>
<ul class="nav-menu" id="nav-menu">
<li><a href="/projects/">Projects</a></li>
<li><a href="/writing/" aria-current="page">Writing</a></li>
<li><a href="/talks/">Talks</a></li>
<li><a href="/#selected-work">Work</a></li>
<li><a href="/#about">About</a></li>
<li><a href="/stat-121/">Teaching</a></li>
<li><a href="/#contact">Get in touch ${ARROW}</a></li>
</ul>
<button class="theme-toggle" type="button" aria-label="Switch to dark mode" aria-pressed="false"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" aria-hidden="true"><circle cx="12" cy="12" r="8"/><path d="M12 4a8 8 0 0 1 0 16Z" fill="currentColor"/></svg></button></div>
</nav>
</header>`;
}
const FOOT = `<footer class="footer container">
<p>James Blair © ${new Date().getFullYear()}<span>Based in Utah. Curious everywhere.</span></p>
<nav aria-label="Social links"><a href="https://www.linkedin.com/in/blairjm">LinkedIn</a><a href="https://github.com/blairj09">GitHub</a><a href="https://www.strava.com/athletes/114569653">Strava</a><a href="mailto:james@jamesblair.me">Email</a></nav>
</footer>
</body></html>
`;

function imageSize(file) {
  // Width and height from a JPEG, PNG or WebP header, so pages reserve their space.
  const b = readFileSync(file);
  if (b[0] === 0x89 && b[1] === 0x50) return [b.readUInt32BE(16), b.readUInt32BE(20)];
  if (b.toString('ascii', 0, 4) === 'RIFF' && b.toString('ascii', 12, 16) === 'VP8 ') return [b.readUInt16LE(26) & 0x3fff, b.readUInt16LE(28) & 0x3fff];
  let i = 2;
  while (i < b.length) {
    if (b[i] !== 0xff) { i++; continue; }
    const marker = b[i + 1];
    if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker)) return [b.readUInt16BE(i + 7), b.readUInt16BE(i + 5)];
    i += 2 + b.readUInt16BE(i + 2);
  }
  return [1700, 2200];
}

function postPage(post, prev, next) {
  const { slug, meta, texts } = post;
  const n = meta.pages.length;
  const layoutFile = join(dir, slug, 'layout.json');
  const layout = existsSync(layoutFile) ? JSON.parse(readFileSync(layoutFile, 'utf8')) : { pages: [] };
  const pages = meta.pages.map((img, i) => {
    const ink = post.inks?.[i];
    const [w, h] = ink ? [ink.width, ink.height] : imageSize(join(dir, slug, img));
    const boxes = layout.pages?.[i];
    const lines = alignedLines(texts[i] || '', ink && Array.isArray(boxes) ? boxes.map((b) => cropBox(b, ink.crop)) : boxes);
    const pct = (v) => (v * 100).toFixed(2) + '%';
    const typed = lines
      ? `<div class="scan-typed is-aligned" lang="en"><div class="scan-flow">${markdown(texts[i] || '')}</div>
<div class="scan-lines" aria-hidden="true" style="--line-h:${median(lines.map((l) => l.box[3] - l.box[1])).toFixed(4)}">${lines.map(({ text, heading, box: [x0, y0, x1, y1] }) =>
          `<span${heading ? ' class="is-heading"' : ''} style="left:${pct(x0)};top:${pct(y0)};width:${pct(x1 - x0)};height:${pct(y1 - y0)}">${inline(text)}</span>`).join('')}</div></div>`
      : `<div class="scan-typed" lang="en">${markdown(texts[i] || '')}</div>`;
    const label = n > 1 ? `Page ${i + 1} of ${n}` : 'The page';
    return `<figure class="scan-compare" data-page="${i + 1}" style="--scan-ratio:${w} / ${h};--scan-ar:${(h / w).toFixed(4)}">
<div class="scan-stage">
${typed}
${ink ? `<div class="scan-hand is-ink" aria-hidden="true"><div class="scan-ink" style="--ink-src:url('/writing/${slug}/${esc(ink.file)}')"></div>${lines ? `<div class="ink-text">${lines.map(({ text, box: [x0, y0, x1, y1] }) =>
          `<span style="left:${pct(x0)};top:${pct(y0)};width:${pct(x1 - x0)};height:${pct(y1 - y0)}">${esc(text.replace(/\[\[(.+?)\]\]/g, '$1').replace(/\*/g, ''))} </span>`).join('')}</div>` : ''}</div>`
      : `<div class="scan-hand" aria-hidden="true"><img src="/writing/${slug}/${esc(img)}" width="${w}" height="${h}" alt="" ${i ? 'loading="lazy" ' : ''}decoding="async"></div>`}
<div class="scan-divider" aria-hidden="true"><span class="scan-grip"></span></div>
</div>
<figcaption><span>${label}</span><label class="scan-range"><span class="sr-only">Handwritten or typed, ${label.toLowerCase()}</span><input type="range" min="0" max="100" step="1" value="50" aria-valuetext="Half handwritten, half typed"></label><a href="/writing/${slug}/${esc(img)}">Full scan</a></figcaption>
</figure>`;
  }).join('\n');
  const desc = excerpt(texts, 28);
  const nav = [
    prev ? `<a class="text-link" href="/writing/${prev.slug}/" rel="prev"><span>Earlier<b>${esc(prev.meta.title)}</b></span></a>` : '<span></span>',
    next ? `<a class="text-link" href="/writing/${next.slug}/" rel="next"><span>Later<b>${esc(next.meta.title)}</b></span></a>` : '<span></span>',
  ].join('');
  return head({
    title: `${meta.title} | James Blair`, description: desc,
    canonical: `${SITE}/writing/${slug}/`, image: `${SITE}/writing/${slug}/${meta.pages[0]}`, noindex: !!meta.draft,
    extra: '\n<script src="/writing/writing.js?v=20261214" defer></script>',
  }) + `
<main id="main" class="container writing-post">
<article>
<header class="writing-head">
<p class="row-meta"><a href="/writing/">Writing</a> · <time datetime="${meta.date}">${longDate(meta.date)}</time>${meta.draft ? ' · Draft' : ''}</p>
<h1>${esc(meta.title)}</h1>
<p class="writing-note">Written by hand first. Slide across a page to see it typed, or pick one view for every page.</p>
<div class="scan-modes" role="group" aria-label="Show every page as">
<button type="button" data-mode="100">Handwritten</button><button type="button" data-mode="50" aria-pressed="true">Both</button><button type="button" data-mode="0">Typed</button>
</div>
</header>
${pages}
</article>
<nav class="writing-pager" aria-label="More writing">${nav}</nav>
</main>
` + FOOT;
}

function indexPage(posts) {
  const rows = posts.map((p) => `<a class="work-row thumb-row writing-row" href="/writing/${p.slug}/">${p.inks?.[0] ? `<span class="row-thumb ink-thumb" style="--ink-src:url('/writing/${p.slug}/${esc(p.inks[0].file)}')"></span>` : `<img class="row-thumb" src="/writing/${p.slug}/${esc(p.meta.pages[0])}" alt="" loading="lazy" decoding="async">`}
<div>
<span class="row-meta"><time datetime="${p.meta.date}">${longDate(p.meta.date)}</time> · ${p.meta.pages.length} ${p.meta.pages.length === 1 ? 'page' : 'pages'}${p.meta.draft ? ' · Draft' : ''}</span>
<h3>${esc(p.meta.title)}</h3>
<p>${esc(excerpt(p.texts))}</p>
</div>
${ARROW}</a>`).join('\n');
  return head({
    title: 'Writing | James Blair',
    description: 'Notes I write by hand with a fountain pen, then type up. Writing slowly is how I figure out what I think.',
    canonical: `${SITE}/writing/`, image: `${SITE}/images/og-card.png`,
  }) + `
<main id="main" class="container directory-page">
<section class="hero directory-hero">
<h1>Written by hand.<br><span>Thought through.</span></h1>
<p>I write these with a fountain pen before anything gets typed. Writing slowly is how I work out what I actually think. Every entry shows the scan and the typed version side by side.</p>
</section>
<section class="directory-section" aria-labelledby="directory-title">
<div class="directory-heading">
<h2 id="directory-title">From the notebook.</h2>
<a class="text-link" href="/writing/feed.xml">RSS feed ${ARROW}</a>
</div>
<div class="work-list">
${rows || '<p class="writing-empty">The first entry is on its way.</p>'}
</div>
</section>
</main>
` + FOOT;
}

function feed(posts) {
  const items = posts.slice(0, 30).map((p) => `<item><title>${esc(p.meta.title)}</title><link>${SITE}/writing/${p.slug}/</link><guid>${SITE}/writing/${p.slug}/</guid><pubDate>${new Date(p.meta.date + 'T12:00:00Z').toUTCString()}</pubDate><description>${esc(p.texts.map(markdown).join('\n'))}</description></item>`).join('\n');
  return `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0"><channel><title>Writing by James Blair</title><link>${SITE}/writing/</link><description>Notes written by hand, then typed.</description>
${items}
</channel></rss>
`;
}

export function sitemap(posts) {
  const live = posts.filter((p) => !p.meta.draft);
  const urls = [`  <url><loc>${SITE}/writing/</loc>${live[0] ? `<lastmod>${live[0].meta.date}</lastmod>` : ''}</url>`]
    .concat(live.map((p) => `  <url><loc>${SITE}/writing/${p.slug}/</loc><lastmod>${p.meta.date}</lastmod></url>`));
  return `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${urls.join('\n')}
</urlset>
`;
}

export function loadPosts() {
  if (!existsSync(dir)) return [];
  return readdirSync(dir).filter((d) => !d.startsWith('_') && !d.startsWith('.') && statSync(join(dir, d)).isDirectory() && existsSync(join(dir, d, 'post.md')))
    .map((slug) => {
      const post = { slug, ...parsePost(readFileSync(join(dir, slug, 'post.md'), 'utf8')) };
      if (!post.meta.title || !/^\d{4}-\d{2}-\d{2}$/.test(post.meta.date || '') || !post.meta.pages.length) throw new Error(`writing/${slug}/post.md needs title, date (YYYY-MM-DD) and pages`);
      for (const img of post.meta.pages) if (!existsSync(join(dir, slug, img))) throw new Error(`writing/${slug}: missing ${img}`);
      return post;
    })
    .sort((a, b) => (b.meta.date + b.slug).localeCompare(a.meta.date + a.slug));
}

// Lift the ink off every page. A page that fails keeps its photo.
export async function addInk(post) {
  post.inks = [];
  for (const img of post.meta.pages) {
    const file = img.replace(/\.\w+$/, '') + '.ink.webp';
    try {
      post.inks.push({ file, ...(await liftInk(join(dir, post.slug, img), join(dir, post.slug, file))) });
    } catch (e) {
      console.warn(`writing/${post.slug}/${img}: kept the photo (${e.message})`);
      post.inks.push(null);
    }
  }
  return post;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const posts = loadPosts().filter((p) => includeDrafts || !p.meta.draft);
  for (const p of posts) await addInk(p);
  posts.forEach((p, i) => writeFileSync(join(dir, p.slug, 'index.html'), postPage(p, posts[i + 1], posts[i - 1])));
  writeFileSync(join(dir, 'index.html'), indexPage(posts));
  writeFileSync(join(dir, 'feed.xml'), feed(posts));
  writeFileSync(join(dir, 'sitemap.xml'), sitemap(posts));
  writeFileSync(join(dir, 'posts.json'), JSON.stringify(posts.map((p) => ({ slug: p.slug, title: p.meta.title, date: p.meta.date, pages: p.meta.pages, draft: p.meta.draft })), null, 1));
  console.log(`writing: ${posts.length} entr${posts.length === 1 ? 'y' : 'ies'}${includeDrafts ? ' (drafts included)' : ''}`);
}
