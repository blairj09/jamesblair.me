// Keeps sitemap.xml in step with the site's pages, and checks the tags Google reads.
//
//   node scripts/sitemap.mjs          rewrite sitemap.xml from the pages in the repo
//   node scripts/sitemap.mjs --check  fail if sitemap.xml is stale or a page is missing
//                                     its title, description, or canonical
//
// A page is any index.html outside dot folders. Pages with <meta name="robots"
// content="noindex"> are left out of the sitemap. lastmod is the date of the
// last commit that touched the page's own files (not its subfolders).
import { execFileSync } from 'node:child_process';
import { readFileSync, readdirSync, writeFileSync, statSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

export const ORIGIN = 'https://www.jamesblair.me';
const root = fileURLToPath(new URL('..', import.meta.url));
const SKIP_DIRS = new Set(['node_modules', 'mockups', 'scripts', 'tests', 'api', 'brand']);

// Tools served from their own Vercel apps through rewrites in vercel.json.
const PROXIED = ['/tools/tool-tracer/', '/tools/health-tracker/', '/tools/sticker-holder/'];

// Sections whose pages are generated at build time and listed in their own
// sitemap (named in robots.txt). Their tags are still checked when built.
const OWN_SITEMAP = ['/writing/'];

function findPages(dir = root) {
  const pages = [];
  for (const name of readdirSync(dir)) {
    if (name.startsWith('.') || SKIP_DIRS.has(name)) continue;
    const full = join(dir, name);
    if (statSync(full).isDirectory()) pages.push(...findPages(full));
    else if (name === 'index.html') pages.push(full);
  }
  return pages;
}

function pathFor(file) {
  const dir = relative(root, file).split(sep).slice(0, -1).join('/');
  return dir ? `/${dir}/` : '/';
}

const attr = (html, re) => (html.match(re) || [])[1];
const isNoindex = (html) => /<meta\s+name="robots"\s+content="[^"]*noindex/i.test(html);

function lastmod(file) {
  const dir = relative(root, file).split(sep).slice(0, -1).join('/') || '.';
  const files = readdirSync(join(root, dir))
    .filter((n) => !n.startsWith('.') && statSync(join(root, dir, n)).isFile())
    .map((n) => (dir === '.' ? n : `${dir}/${n}`));
  // The homepage's look comes from the shared stylesheets too.
  if (dir === '.') files.push('css', 'images');
  try {
    return execFileSync('git', ['log', '-1', '--format=%cs', '--', ...files], { cwd: root, encoding: 'utf8' }).trim() || null;
  } catch {
    return null;
  }
}

export function collect() {
  const pages = findPages().map((file) => {
    const html = readFileSync(file, 'utf8');
    return {
      file: relative(root, file),
      path: pathFor(file),
      html,
      noindex: isNoindex(html),
      title: attr(html, /<title>([^<]*)<\/title>/i),
      description: attr(html, /<meta\s+name="description"\s+content="([^"]*)"/i),
      canonical: attr(html, /<link\s+rel="canonical"\s+href="([^"]*)"/i),
    };
  });
  pages.sort((a, b) => (a.path === '/' ? -1 : b.path === '/' ? 1 : a.path.localeCompare(b.path)));
  return pages;
}

function render(pages) {
  const entries = [
    ...pages.filter((p) => !p.noindex && !OWN_SITEMAP.some((s) => p.path.startsWith(s))).map((p) => ({ loc: ORIGIN + p.path, lastmod: lastmod(join(root, p.file)) })),
    ...PROXIED.map((path) => ({ loc: ORIGIN + path })),
  ];
  const urls = entries
    .map((e) => `  <url>\n    <loc>${e.loc}</loc>\n${e.lastmod ? `    <lastmod>${e.lastmod}</lastmod>\n` : ''}  </url>`)
    .join('\n');
  return `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls}\n</urlset>\n`;
}

const locs = (xml) => [...xml.matchAll(/<loc>([^<]+)<\/loc>/g)].map((m) => m[1]).sort();

export function check(pages = collect()) {
  const problems = [];
  const titles = new Map();
  for (const p of pages) {
    if (p.noindex) continue;
    if (!p.title) problems.push(`${p.file}: no <title>`);
    if (!p.description) problems.push(`${p.file}: no meta description`);
    if (p.canonical !== ORIGIN + p.path) problems.push(`${p.file}: canonical should be ${ORIGIN + p.path} (found ${p.canonical || 'none'})`);
    if (p.title) {
      if (titles.has(p.title)) problems.push(`${p.file}: same <title> as ${titles.get(p.title)}`);
      titles.set(p.title, p.file);
    }
  }
  const want = locs(render(pages));
  const have = locs(readFileSync(join(root, 'sitemap.xml'), 'utf8'));
  for (const loc of want.filter((l) => !have.includes(l))) problems.push(`sitemap.xml: missing ${loc}`);
  for (const loc of have.filter((l) => !want.includes(l))) problems.push(`sitemap.xml: lists ${loc}, which is not an indexable page`);
  return problems;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  if (process.argv.includes('--check')) {
    const problems = check();
    if (problems.length) {
      console.error(`${problems.length} search indexing problem(s):\n- ${problems.join('\n- ')}\nRun npm run build:sitemap after adding a page.`);
      process.exit(1);
    }
    console.log('Sitemap and page tags look good.');
  } else {
    writeFileSync(join(root, 'sitemap.xml'), render(collect()));
    console.log('Wrote sitemap.xml');
  }
}
