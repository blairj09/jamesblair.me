import { createHash, createHmac, timingSafeEqual } from 'node:crypto';
import Anthropic from '@anthropic-ai/sdk';

// The Writing desk (/writing/desk/). James signs in, sends photos of handwritten pages,
// gets a transcription back to review, and publishes. Publishing commits the scans and
// writing/<slug>/post.md to GitHub, and the Vercel deploy that follows builds the pages.
//
// Environment:
//   WRITING_ADMIN_KEY (or POLL_ADMIN_KEY)  password for the desk
//   ANTHROPIC_API_KEY                      transcription
//   WRITING_GITHUB_TOKEN                   fine-grained token, Contents read and write on this repo
//   WRITING_REPO (optional)                defaults to blairj09/jamesblair.me
// Production commits go to main. Preview deploys commit to their own branch, so testing
// a change never publishes to the live site.

const cookieName = '__Host-writing-desk';
const sessionLifetime = 30 * 24 * 60 * 60;
const MODEL = 'claude-opus-5-5';
const MAX_PAGES = 12;
const hash = (v) => createHash('sha256').update(v).digest('hex');
const same = (a, b) => typeof a === 'string' && typeof b === 'string' && a.length < 512 &&
  timingSafeEqual(Buffer.from(hash(a)), Buffer.from(hash(b)));
const sign = (v, secret) => createHmac('sha256', secret).update('writing-desk\0' + v).digest('base64url');

export function isSignedIn(req, secret) {
  if (!secret) return false;
  const pair = (req.headers.cookie || '').split(';').map((p) => p.trim()).find((p) => p.startsWith(cookieName + '='));
  if (!pair) return false;
  const [label, expires, signature, extra] = pair.slice(cookieName.length + 1).split('.');
  return extra === undefined && label === 'desk' && /^\d{10}$/.test(expires || '') &&
    Number(expires) > Math.floor(Date.now() / 1000) && same(signature, sign('desk.' + expires, secret));
}

export const slugify = (title) => String(title).toLowerCase().normalize('NFKD').replace(/[̀-ͯ]/g, '')
  .replace(/['’]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60).replace(/-+$/, '') || 'entry';
const RESERVED = new Set(['desk', 'feed', 'index', 'posts']);
const isDate = (d) => /^\d{4}-\d{2}-\d{2}$/.test(d) && !Number.isNaN(Date.parse(d));
const oneLine = (s) => String(s || '').replace(/[\r\n]+/g, ' ').trim();

export function postFile({ title, date, pages, texts }) {
  const body = texts.map((t) => String(t).replace(/\r/g, '').trim()).join('\n\n<!-- page -->\n\n');
  return `---\ntitle: ${oneLine(title).replace(/^"|"$/g, '')}\ndate: ${date}\npages: ${pages.join(', ')}\n---\n${body}\n`;
}

const PROMPT = `These are photos of handwritten pages from James Blair's notebook, in order. He writes with a fountain pen and his handwriting is hard to read. Transcribe them for his website.

Rules:
- Transcribe exactly what he wrote. Do not fix grammar, reword, finish a thought, or add anything. Keep his spelling unless a slip is obvious (a doubled or dropped letter).
- Leave out words he crossed out.
- Keep his paragraph breaks. Separate paragraphs with a blank line. Join lines that only wrap because the page ran out of room.
- If a page opens with a title or heading line, keep it as a Markdown heading ("# ..."). Use "- " for bulleted lists, "1. " for numbered ones, and *asterisks* for underlined words.
- When you are not sure of a word, give your best guess wrapped in double brackets, like [[guess]]. Use this for every word you would not bet on. James reviews these before anything is published.
- If something cannot be read at all, write [[?]].
- Return one entry in "pages" for each photo, in the same order.
- For "title", use the heading he wrote if there is one. Otherwise suggest a short, plain title (2 to 6 words) built from his own words, in sentence case.`;

const SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['title', 'pages'],
  properties: {
    title: { type: 'string' },
    pages: { type: 'array', items: { type: 'string' } },
  },
};

async function transcribe(images) {
  const client = new Anthropic();
  const content = [];
  images.forEach((img, i) => {
    content.push({ type: 'text', text: `Page ${i + 1}:` });
    content.push({ type: 'image', source: { type: 'base64', media_type: img.type, data: img.data } });
  });
  content.push({ type: 'text', text: PROMPT });
  const response = await client.beta.messages.create({
    model: MODEL,
    max_tokens: 16000,
    betas: ['server-side-fallback-2026-07-01'],
    fallbacks: 'default',
    output_config: { effort: 'high', format: { type: 'json_schema', schema: SCHEMA } },
    messages: [{ role: 'user', content }],
  });
  if (response.stop_reason === 'refusal') throw Object.assign(new Error('The transcription was declined. Try again, or type this one by hand.'), { status: 422 });
  if (response.stop_reason === 'max_tokens') throw Object.assign(new Error('That was too much to transcribe at once. Try fewer pages.'), { status: 413 });
  const text = response.content.filter((b) => b.type === 'text').map((b) => b.text).join('');
  const out = JSON.parse(text);
  const pages = images.map((_, i) => String(out.pages?.[i] ?? ''));
  return { title: String(out.title || '').trim(), pages };
}

// GitHub, through the Git Data API so one publish is one commit.
function github(token) {
  const repo = process.env.WRITING_REPO || 'blairj09/jamesblair.me';
  return async (path, init = {}) => {
    const r = await fetch(`${process.env.WRITING_GITHUB_API || 'https://api.github.com'}/repos/${repo}${path}`, {
      ...init,
      headers: { Authorization: `Bearer ${token}`, Accept: 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28', 'User-Agent': 'jamesblair-writing-desk', ...(init.body ? { 'Content-Type': 'application/json' } : {}) },
    });
    if (r.status === 404 && init.allow404) return null;
    const data = await r.json().catch(() => ({}));
    if (!r.ok) throw Object.assign(new Error(`GitHub ${r.status}: ${data.message || 'request failed'}`), { status: 502 });
    return data;
  };
}
const refPath = (b) => b.split('/').map(encodeURIComponent).join('/');
const targetBranch = () => (process.env.VERCEL_ENV === 'production' ? 'main' : process.env.VERCEL_GIT_COMMIT_REF || 'main');

async function commit(gh, branch, files, message) {
  const ref = await gh(`/git/ref/heads/${refPath(branch)}`);
  const parent = await gh(`/git/commits/${ref.object.sha}`);
  const tree = [];
  for (const f of files) {
    const blob = await gh('/git/blobs', { method: 'POST', body: JSON.stringify(f.base64 ? { content: f.base64, encoding: 'base64' } : { content: f.text, encoding: 'utf-8' }) });
    tree.push({ path: f.path, mode: '100644', type: 'blob', sha: blob.sha });
  }
  const newTree = await gh('/git/trees', { method: 'POST', body: JSON.stringify({ base_tree: parent.tree.sha, tree }) });
  const c = await gh('/git/commits', { method: 'POST', body: JSON.stringify({ message, tree: newTree.sha, parents: [ref.object.sha] }) });
  await gh(`/git/refs/heads/${refPath(branch)}`, { method: 'PATCH', body: JSON.stringify({ sha: c.sha }) });
  return c.sha;
}

function cleanImages(list) {
  if (!Array.isArray(list) || !list.length || list.length > MAX_PAGES) throw Object.assign(new Error(`Send between 1 and ${MAX_PAGES} pages.`), { status: 400 });
  return list.map((img) => {
    const m = /^data:(image\/(?:jpeg|png|webp));base64,([A-Za-z0-9+/=]+)$/.exec(img || '');
    if (!m) throw Object.assign(new Error('Pages must be JPEG, PNG or WebP images.'), { status: 400 });
    return { type: m[1], data: m[2], ext: m[1] === 'image/jpeg' ? 'jpg' : m[1].slice(6) };
  });
}

export default async function handler(req, res) {
  res.setHeader('Cache-Control', 'private, no-store, max-age=0');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Robots-Tag', 'noindex, nofollow');
  const fail = (status, error) => res.status(status).json({ error });
  const secret = process.env.WRITING_ADMIN_KEY || process.env.POLL_ADMIN_KEY;
  if (!secret) return fail(503, 'The writing desk is not configured. Set WRITING_ADMIN_KEY in Vercel.');
  const action = req.query?.action;
  const body = typeof req.body === 'string' ? JSON.parse(req.body || '{}') : (req.body || {});

  if (req.method === 'GET' && action === 'session') {
    return res.status(200).json({ signedIn: isSignedIn(req, secret), branch: targetBranch(),
      ready: { transcribe: Boolean(process.env.ANTHROPIC_API_KEY), publish: Boolean(process.env.WRITING_GITHUB_TOKEN) } });
  }
  if (req.method !== 'POST') return fail(405, 'Method not allowed.');
  // Same-origin only. The cookie is SameSite=Strict too.
  let originHost = '';
  try { originHost = new URL(req.headers.origin || '').host; } catch {}
  if (!originHost || originHost !== req.headers.host) return fail(403, 'Open the desk on jamesblair.me.');

  if (action === 'signin') {
    if (!same(typeof body.key === 'string' ? body.key.trim() : '', secret)) {
      await new Promise((r) => setTimeout(r, 600));
      return fail(401, 'That key is not correct.');
    }
    const expires = String(Math.floor(Date.now() / 1000) + sessionLifetime);
    res.setHeader('Set-Cookie', `${cookieName}=desk.${expires}.${sign('desk.' + expires, secret)}; Path=/; Max-Age=${sessionLifetime}; Secure; HttpOnly; SameSite=Strict`);
    return res.status(200).json({ signedIn: true });
  }
  if (!isSignedIn(req, secret)) return fail(401, 'Sign in first.');

  try {
    if (action === 'transcribe') {
      if (!process.env.ANTHROPIC_API_KEY) return fail(503, 'ANTHROPIC_API_KEY is not set.');
      return res.status(200).json(await transcribe(cleanImages(body.pages)));
    }

    if (action === 'publish' || action === 'save') {
      const token = process.env.WRITING_GITHUB_TOKEN;
      if (!token) return fail(503, 'WRITING_GITHUB_TOKEN is not set, so the desk cannot publish yet.');
      const title = oneLine(body.title);
      const date = String(body.date || '');
      const texts = Array.isArray(body.texts) ? body.texts.map(String) : [];
      if (!title || title.length > 140) return fail(400, 'Give the entry a title.');
      if (!isDate(date)) return fail(400, 'The date should look like 2026-12-13.');
      const gh = github(token);
      const branch = targetBranch();

      if (action === 'save') {
        // Edit an existing entry's title, date or text. The scans stay as they are.
        const slug = String(body.slug || '');
        if (!/^[a-z0-9-]{1,60}$/.test(slug)) return fail(400, 'Unknown entry.');
        const current = await gh(`/contents/writing/${slug}/post.md?ref=${encodeURIComponent(branch)}`, { allow404: true });
        if (!current) return fail(404, 'That entry was not found.');
        const pages = (/^pages:\s*(.*)$/m.exec(Buffer.from(current.content, 'base64').toString('utf8'))?.[1] || '').split(',').map((s) => s.trim()).filter(Boolean);
        if (texts.length !== pages.length) return fail(400, 'Each page needs its text.');
        const sha = await commit(gh, branch, [{ path: `writing/${slug}/post.md`, text: postFile({ title, date, pages, texts }) }], `Writing: edit "${title}"`);
        return res.status(200).json({ slug, url: `/writing/${slug}/`, branch, commit: sha });
      }

      const images = cleanImages(body.pages);
      if (texts.length !== images.length) return fail(400, 'Each page needs its text.');
      let slug = slugify(body.slug || title);
      if (RESERVED.has(slug)) slug += '-' + date;
      for (let n = 2; await gh(`/contents/writing/${slug}?ref=${encodeURIComponent(branch)}`, { allow404: true }); n++) {
        slug = slugify(body.slug || title) + '-' + n;
        if (n > 20) return fail(409, 'Pick a different title.');
      }
      const pages = images.map((img, i) => `page-${i + 1}.${img.ext}`);
      const files = images.map((img, i) => ({ path: `writing/${slug}/${pages[i]}`, base64: img.data }));
      files.push({ path: `writing/${slug}/post.md`, text: postFile({ title, date, pages, texts }) });
      const sha = await commit(gh, branch, files, `Writing: "${title}"`);
      return res.status(200).json({ slug, url: `/writing/${slug}/`, branch, commit: sha });
    }
    return fail(404, 'Unknown action.');
  } catch (e) {
    console.error('writing desk', e);
    if (e instanceof Anthropic.APIError) return fail(502, `Transcription failed (${e.status ?? 'network'}). Try again in a minute.`);
    if (e instanceof SyntaxError) return fail(502, 'The transcription came back garbled. Try again.');
    return fail(e.status || 500, e.message || 'Something went wrong.');
  }
}
