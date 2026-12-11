#!/usr/bin/env node
// Builds brand/brand.css from brand/tokens.json, the tokens exported from the
// James Blair design system. Run `npm run build:brand` after updating tokens.json.
// `--check` exits non-zero when brand/brand.css is out of date.
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const tokensPath = join(root, 'brand/tokens.json');
const outPath = join(root, 'brand/brand.css');

export function buildBrandCss(tokens) {
  const colors = tokens.color.tokens;
  const flat = ['spacing', 'radius', 'stroke', 'layout', 'theme']
    .flatMap((family) => tokens[family]?.tokens ?? []);
  // Token values may reference another token as {name}.
  const ref = (value) => String(value).replace(/\{([\w-]+)\}/g, 'var(--$1)');
  const decl = (name, value, indent = '  ') => `${indent}--${name}: ${ref(value)};`;
  const theme = (mode, indent) => [
    `${indent}color-scheme: ${mode};`,
    ...colors.map((t) => decl(t.name, t.value[mode], indent)),
  ].join('\n');

  const families = tokens.type.families;
  const styles = tokens.type.groups.flatMap((g) => g.styles.map((s) => ({ ...s, family: s.family ?? g.family })));

  return `@import url('https://fonts.googleapis.com/css2?family=Archivo:wght@400;500;600;700;800&display=swap');
/*
 * James Blair brand sheet. Generated from brand/tokens.json by scripts/build-brand.mjs.
 * Do not edit by hand: change the design system, export tokens.json, run npm run build:brand.
 *
 * The site loads this through css/tokens.css. Open tools link /brand/brand.css with a
 * root-relative URL: proxied under jamesblair.me it resolves here and they pick up the
 * brand through the --tool-* contract; on their own domain it 404s and their neutral
 * defaults stay. The Archivo import must stay first, so tools that load only this
 * sheet get the brand font.
 */
:root, [data-theme="light"] {
${theme('light', '  ')}
}
[data-theme="dark"] {
${theme('dark', '  ')}
}
/* Pages without theme.js (open tools) follow the system setting. */
@media (prefers-color-scheme: dark) {
  :root:not([data-theme]) {
${theme('dark', '    ')}
  }
}
:root {
${flat.map((t) => decl(t.name, t.value)).join('\n')}
${Object.entries(families).map(([k, v]) => decl(`font-${k}`, v)).join('\n')}
  --tool-font: var(--font-sans);
${styles.map((s) => decl(`text-${s.name}`, `${s.fontWeight} ${s.fontSize}/${s.lineHeight} var(--font-${s.family})`)).join('\n')}
}
`;
}

const css = buildBrandCss(JSON.parse(readFileSync(tokensPath, 'utf8')));
if (process.argv.includes('--check')) {
  let current = '';
  try { current = readFileSync(outPath, 'utf8'); } catch {}
  if (current !== css) {
    console.error('brand/brand.css is out of date with brand/tokens.json. Run: npm run build:brand');
    process.exit(1);
  }
  console.log('brand/brand.css matches brand/tokens.json');
} else {
  writeFileSync(outPath, css);
  console.log('Wrote brand/brand.css');
}
