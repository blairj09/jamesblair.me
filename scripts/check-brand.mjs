#!/usr/bin/env node
// Keeps the site on the brand sheet. Runs before every build (npm run build) and in CI.
//
// 1. brand/brand.css matches brand/tokens.json.
// 2. Core site CSS (css/*.css) has no colour literals: use the tokens.
// 3. No file gains colour literals. Older pages and apps that still carry their own
//    colours are listed in brand/legacy-colors.json with their current count. The count
//    can only go down. A new file starts at zero.
// 4. Every page loads the brand (style.css, css/classroom.css, css/tokens.css or
//    brand/brand.css, directly or through a stylesheet that imports one), unless
//    brand/legacy-colors.json lists it under unbrandedPages with a reason.
// 5. A branded page either runs theme.js or pins data-theme on <html>, so the
//    system dark setting never half-themes it.
//
// node scripts/check-brand.mjs --write-baseline rewrites the legacy counts after a
// cleanup. It refuses to raise a count or add a file.
import { readFileSync, writeFileSync, existsSync, readdirSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { dirname, join, posix } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const read = (p) => readFileSync(join(root, p), 'utf8');
const baselinePath = 'brand/legacy-colors.json';
const baseline = JSON.parse(read(baselinePath));
const errors = [];

// 1. Generated sheet is current.
try {
  execFileSync(process.execPath, [join(root, 'scripts/build-brand.mjs'), '--check'], { stdio: 'pipe' });
} catch (e) {
  errors.push(String(e.stderr || e.message).trim());
}

// Walk the tree rather than ask git: Vercel builds may run without a .git folder.
const SKIP = new Set(['.git', 'node_modules', '.vercel', 'brand', 'tests']);
function walk(dir = '') {
  return readdirSync(join(root, dir), { withFileTypes: true }).flatMap((d) => {
    const rel = dir ? `${dir}/${d.name}` : d.name;
    if (d.isDirectory()) return SKIP.has(d.name) || d.name.startsWith('.') ? [] : walk(rel);
    return /\.(css|html)$/.test(d.name) && rel !== 'style.css' ? [rel] : [];
  });
}
const files = walk().sort();

const COLOR = /#[0-9a-fA-F]{3,8}\b|\b(?:rgba?|hsla?|hwb|lab|lch|oklab|oklch|color)\(/g;
const stripComments = (css) => css.replace(/\/\*[\s\S]*?\*\//g, '');
function styleText(file, text) {
  if (file.endsWith('.css')) return stripComments(text);
  const blocks = [...text.matchAll(/<style[^>]*>([\s\S]*?)<\/style>/gi)].map((m) => m[1]);
  const attrs = [...text.matchAll(/\sstyle="([^"]*)"/gi)].map((m) => m[1]);
  return stripComments([...blocks, ...attrs].join('\n'));
}
const counts = Object.fromEntries(files.map((f) => [f, (styleText(f, read(f)).match(COLOR) || []).length]));

// 2. Core CSS is token-only.
const core = files.filter((f) => /^css\/[^/]+\.css$/.test(f) && f !== 'css/classroom.css');
for (const f of core) {
  if (counts[f]) errors.push(`${f}: ${counts[f]} colour literal(s). Core site CSS must use brand tokens (var(--ink), var(--citron), ...).`);
}

// 3. Ratchet on everything else.
const legacy = baseline.colors;
for (const f of files) {
  if (core.includes(f)) continue;
  const allowed = legacy[f] ?? 0;
  if (counts[f] > allowed) {
    errors.push(`${f}: ${counts[f]} colour literal(s), ${allowed} allowed. Use brand tokens for new colours.`);
  }
}

// 4 and 5. Pages load the brand.
const BRAND_SHEETS = ['style.css', 'css/classroom.css', 'css/tokens.css', 'brand/brand.css'];
function resolveHref(page, href) {
  const clean = href.split(/[?#]/)[0];
  if (/^(https?:)?\/\//.test(clean)) return null;
  return clean.startsWith('/') ? clean.slice(1) : posix.normalize(posix.join(posix.dirname(page), clean));
}
function importsBrand(css, seen = new Set()) {
  if (BRAND_SHEETS.includes(css)) return true;
  if (seen.has(css) || !existsSync(join(root, css))) return false;
  seen.add(css);
  const text = read(css);
  return [...text.matchAll(/@import\s+(?:url\()?['"]?([^'")\s;]+)/g)]
    .some((m) => { const r = resolveHref(css, m[1]); return r && importsBrand(r, seen); });
}
const unbranded = baseline.unbrandedPages ?? {};
for (const page of files.filter((f) => f.endsWith('.html'))) {
  const html = read(page);
  const sheets = [...html.matchAll(/<link[^>]+>/gi)].map((m) => m[0])
    .filter((tag) => /rel=["']?stylesheet/i.test(tag))
    .map((tag) => (/href=["']([^"']+)/i.exec(tag) || [])[1])
    .filter(Boolean).map((h) => resolveHref(page, h)).filter(Boolean);
  const branded = sheets.some((s) => importsBrand(s));
  if (!branded) {
    if (!unbranded[page]) errors.push(`${page}: does not load the brand. Link /style.css (site pages) or /css/classroom.css (classroom apps).`);
    continue;
  }
  if (unbranded[page]) errors.push(`${page}: now loads the brand, remove it from unbrandedPages in ${baselinePath}.`);
  const themed = /theme\.js/.test(html) || /<html[^>]*\sdata-theme=/i.test(html);
  if (!themed) errors.push(`${page}: load /theme.js or set data-theme="light" on <html>.`);
}

if (process.argv.includes('--write-baseline')) {
  const next = {};
  for (const [f, n] of Object.entries(counts)) {
    if (core.includes(f) || !n) continue;
    if (n > (legacy[f] ?? 0)) { console.error(`Refusing to raise ${f} to ${n}.`); process.exit(1); }
    next[f] = n;
  }
  baseline.colors = Object.fromEntries(Object.entries(next).sort());
  writeFileSync(join(root, baselinePath), JSON.stringify(baseline, null, 2) + '\n');
  console.log(`Updated ${baselinePath}`);
  process.exit(0);
}

if (errors.length) {
  console.error(`Brand check failed:\n- ${errors.join('\n- ')}`);
  process.exit(1);
}
const legacyTotal = Object.values(legacy).reduce((a, b) => a + b, 0);
console.log(`Brand check passed. ${legacyTotal} legacy colour literal(s) left in ${Object.keys(legacy).length} file(s).`);
