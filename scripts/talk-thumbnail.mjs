// Capture a talk's title slide as talks/<slug>/thumbnail.jpg (1280x720).
// Usage: npm run serve (in another shell), then: node scripts/talk-thumbnail.mjs <slug> [wait-ms]
import { chromium } from 'playwright';
import { execFileSync } from 'node:child_process';

const [slug, waitMs = '9000'] = process.argv.slice(2);
if (!slug) { console.error('Usage: node scripts/talk-thumbnail.mjs <slug> [wait-ms]'); process.exit(1); }

const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1920, height: 1080 } });
await page.goto(`http://localhost:8000/talks/${slug}/`);
await page.waitForTimeout(Number(waitMs)); // let cover animations settle
const png = `/tmp/${slug}-cover.png`;
await page.screenshot({ path: png });
await browser.close();

const out = `talks/${slug}/thumbnail.jpg`;
execFileSync('python3', ['-c', `from PIL import Image; Image.open('${png}').convert('RGB').resize((1280,720), Image.LANCZOS).save('${out}', quality=82, optimize=True, progressive=True)`]);
console.log(`Wrote ${out}`);
