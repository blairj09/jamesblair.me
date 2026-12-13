// Writing desk: scans in, transcription out, review, publish. Talks to /api/writing.
const $ = (id) => document.getElementById(id);
const panels = ['signin', 'start', 'review', 'done'];
let hasEntries = false;
const show = (...ids) => { panels.forEach((p) => { $(p).hidden = !ids.includes(p); }); $('entries').hidden = !(hasEntries && ids.includes('start')); };
const status = (msg = '') => { $('status').textContent = msg; };
const today = () => { const d = new Date(); return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10); };

// One draft survives a reload or a phone killing the tab, kept in IndexedDB.
const db = new Promise((resolve) => {
  const open = indexedDB.open('writing-desk', 1);
  open.onupgradeneeded = () => open.result.createObjectStore('kv');
  open.onsuccess = () => resolve(open.result);
  open.onerror = () => resolve(null);
});
async function store(value) {
  const d = await db; if (!d) return;
  const tx = d.transaction('kv', 'readwrite');
  value === undefined ? tx.objectStore('kv').delete('draft') : tx.objectStore('kv').put(value, 'draft');
}
async function load() {
  const d = await db; if (!d) return null;
  return new Promise((r) => { const q = d.transaction('kv').objectStore('kv').get('draft'); q.onsuccess = () => r(q.result || null); q.onerror = () => r(null); });
}

const fresh = () => ({ mode: 'new', pages: [], texts: [], layout: [], title: '', date: today(), slug: '' });
let state = fresh();
const save = () => store(state);

async function api(action, body) {
  const r = await fetch('/api/writing?action=' + action, body === undefined ? { credentials: 'same-origin' } : {
    method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
  });
  const data = await r.json().catch(() => ({ error: `The server answered ${r.status}.` }));
  if (!r.ok) throw Object.assign(new Error(data.error || 'Something went wrong.'), { status: r.status });
  return data;
}

// The size Claude Opus 5.5 reads an image at (long edge 2576, 4784 visual tokens of
// 28 x 28 px). Sending pages at or under it means Claude never resizes them, so the
// line boxes it returns are in this image's own pixels.
function claudeSize(width, height, maxEdge = 2576, maxTokens = 4784) {
  const fits = (w, h) => Math.ceil(w / 28) * 28 <= maxEdge && Math.ceil(h / 28) * 28 <= maxEdge && Math.ceil(w / 28) * Math.ceil(h / 28) <= maxTokens;
  if (fits(width, height)) return [width, height];
  if (height > width) { const [h, w] = claudeSize(height, width, maxEdge, maxTokens); return [w, h]; }
  const aspect = width / height;
  let lo = 1, hi = width;
  while (lo + 1 < hi) { const mid = (lo + hi) >> 1; if (fits(mid, Math.max(Math.round(mid / aspect), 1))) lo = mid; else hi = mid; }
  return [lo, Math.max(Math.round(lo / aspect), 1)];
}

// Images: sized for Claude, and small enough for the 4.5 MB request limit.
async function encode(source, edge = 2576, quality = 0.82) {
  const bmp = source instanceof Blob ? await createImageBitmap(source, { imageOrientation: 'from-image' }) : source;
  const scale = Math.min(1, edge / Math.max(bmp.width, bmp.height));
  const [w, h] = claudeSize(Math.round(bmp.width * scale), Math.round(bmp.height * scale));
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  c.getContext('2d').drawImage(bmp, 0, 0, c.width, c.height);
  return c.toDataURL('image/jpeg', quality);
}
async function pdfPages(file) {
  const pdfjs = await import('/writing/desk/vendor/pdfjs/pdf.min.mjs');
  pdfjs.GlobalWorkerOptions.workerSrc = '/writing/desk/vendor/pdfjs/pdf.worker.min.mjs';
  const doc = await pdfjs.getDocument({ data: await file.arrayBuffer() }).promise;
  const out = [];
  for (let n = 1; n <= doc.numPages; n++) {
    const page = await doc.getPage(n);
    const base = page.getViewport({ scale: 1 });
    const [w] = claudeSize(Math.round(base.width * 4), Math.round(base.height * 4));
    const viewport = page.getViewport({ scale: w / base.width });
    const c = document.createElement('canvas');
    c.width = Math.round(viewport.width); c.height = Math.round(viewport.height);
    await page.render({ canvas: c, canvasContext: c.getContext('2d'), viewport }).promise;
    out.push(await encode(c));
  }
  return out;
}
const size = () => state.pages.reduce((n, p) => n + p.length, 0);
async function shrinkToFit() {
  // Base64 adds a third, so keep the pages under about 3.8 MB of text in total.
  for (const [edge, q] of [[1800, 0.75], [1500, 0.68], [1200, 0.6]]) {
    if (size() < 3.8e6) return;
    state.pages = await Promise.all(state.pages.map(async (p) => {
      const img = new Image(); img.src = p; await img.decode();
      return encode(await createImageBitmap(img), edge, q);
    }));
  }
}

async function addFiles(files) {
  status('Preparing pages…');
  try {
    for (const f of files) {
      if (f.type === 'application/pdf' || /\.pdf$/i.test(f.name)) state.pages.push(...await pdfPages(f));
      else if (f.type.startsWith('image/') || /\.(heic|jpe?g|png|webp)$/i.test(f.name)) state.pages.push(await encode(f));
    }
    if (state.pages.length > 12) { state.pages = state.pages.slice(0, 12); status('Kept the first 12 pages.'); } else status('');
    await shrinkToFit();
  } catch (e) {
    console.error(e);
    status('One of those files could not be read. Try a JPEG, PNG or PDF.');
  }
  save(); renderThumbs();
}

function renderThumbs() {
  const list = $('thumbs');
  list.replaceChildren(...state.pages.map((src, i) => {
    const li = document.createElement('li');
    li.innerHTML = `<img alt="Page ${i + 1}"><span>Page ${i + 1}</span><div class="desk-thumb-actions">
<button type="button" class="desk-quiet" data-move="-1" ${i ? '' : 'disabled'} aria-label="Move page ${i + 1} earlier">Earlier</button>
<button type="button" class="desk-quiet" data-move="1" ${i < state.pages.length - 1 ? '' : 'disabled'} aria-label="Move page ${i + 1} later">Later</button>
<button type="button" class="desk-quiet" data-remove aria-label="Remove page ${i + 1}">Remove</button></div>`;
    li.querySelector('img').src = src;
    li.addEventListener('click', (e) => {
      const b = e.target.closest('button'); if (!b) return;
      if (b.dataset.remove !== undefined) state.pages.splice(i, 1);
      else { const j = i + Number(b.dataset.move); [state.pages[i], state.pages[j]] = [state.pages[j], state.pages[i]]; }
      save(); renderThumbs();
    });
    return li;
  }));
  $('start-actions').hidden = !state.pages.length;
  $('date').value = state.date;
}

// Review: each scan beside its text. [[word]] marks a guess to check.
const unsure = (t) => [...t.matchAll(/\[\[(.*?)\]\]/g)];
function grow(t) { t.style.height = 'auto'; t.style.height = t.scrollHeight + 2 + 'px'; }
function renderReview() {
  const edit = state.mode === 'edit';
  $('review-title').textContent = edit ? 'Edit the entry.' : 'Check the transcription.';
  $('publish').textContent = edit ? 'Save changes' : 'Publish';
  $('title').value = state.title; $('review-date').value = state.date;
  $('pages').replaceChildren(...state.pages.map((src, i) => {
    const wrap = document.createElement('section');
    wrap.className = 'desk-page';
    wrap.innerHTML = `<a class="desk-scan" target="_blank" rel="noopener"><img alt="Scan of page ${i + 1}"></a>
<div class="desk-text"><label for="text-${i}">Page ${i + 1} of ${state.pages.length}</label><textarea id="text-${i}" spellcheck="true" wrap="off"></textarea><p class="desk-align" aria-live="polite"></p><div class="desk-chips" aria-label="Hard to read on page ${i + 1}"></div></div>`;
    const img = wrap.querySelector('img'); img.src = src;
    const link = wrap.querySelector('a');
    link.href = src.startsWith('data:') ? '#' : src;
    link.addEventListener('click', (e) => { if (src.startsWith('data:')) { e.preventDefault(); img.classList.toggle('is-zoomed'); } });
    const ta = wrap.querySelector('textarea'); ta.value = state.texts[i] || '';
    const chips = wrap.querySelector('.desk-chips');
    const align = wrap.querySelector('.desk-align');
    const boxes = state.layout?.[i];
    const paintAlign = () => {
      if (!Array.isArray(boxes)) { align.textContent = state.mode === 'edit' ? '' : 'Shows as flowing text beside the scan.'; align.className = 'desk-align'; return; }
      const n = ta.value.split('\n').filter((l) => l.trim()).length;
      const ok = n === boxes.length;
      align.textContent = ok ? `Lined up with the page, ${n} lines.` : `This page has ${boxes.length} handwritten lines and the text has ${n}. Keep one text line per handwritten line, or this page shows as flowing text.`;
      align.className = 'desk-align' + (ok ? '' : ' is-off');
    };
    const paint = () => {
      paintAlign();
      chips.replaceChildren(...unsure(ta.value).map((m) => {
        const b = document.createElement('button'); b.type = 'button'; b.className = 'desk-chip'; b.textContent = m[1] || '?';
        b.addEventListener('click', () => { ta.focus(); ta.setSelectionRange(m.index, m.index + m[0].length); });
        return b;
      }));
      warn();
    };
    ta.addEventListener('input', () => { state.texts[i] = ta.value; grow(ta); paint(); save(); });
    requestAnimationFrame(() => grow(ta)); paint();
    return wrap;
  }));
}
function warn() {
  const n = state.texts.reduce((s, t) => s + unsure(t || '').length, 0);
  const w = $('warning');
  w.hidden = !n;
  w.textContent = n ? `${n} ${n === 1 ? 'word is' : 'words are'} still marked as a guess. Brackets are removed when it publishes.` : '';
}
$('title').addEventListener('input', (e) => { state.title = e.target.value; save(); });
$('review-date').addEventListener('input', (e) => { state.date = e.target.value; save(); });
$('date').addEventListener('input', (e) => { state.date = e.target.value; save(); });

$('files').addEventListener('change', async (e) => { await addFiles([...e.target.files]); e.target.value = ''; });
const drop = $('drop');
drop.addEventListener('dragover', (e) => { e.preventDefault(); drop.classList.add('is-over'); });
drop.addEventListener('dragleave', () => drop.classList.remove('is-over'));
drop.addEventListener('drop', (e) => { e.preventDefault(); drop.classList.remove('is-over'); addFiles([...e.dataTransfer.files]); });

let busy = false;
$('transcribe').addEventListener('click', async () => {
  if (busy || !state.pages.length) return;
  busy = true; $('transcribe').disabled = true;
  const started = Date.now();
  const tick = setInterval(() => status(`Reading your handwriting… ${Math.round((Date.now() - started) / 1000)}s. This usually takes under a minute.`), 1000);
  status('Reading your handwriting…');
  try {
    const out = await api('transcribe', { pages: state.pages });
    state.texts = out.pages; state.layout = out.layout || []; state.title = state.title || out.title; state.mode = 'new';
    save(); status(''); renderReview(); show('review'); $('title').focus();
  } catch (e) {
    status(e.message);
    if (e.status === 401) show('signin');
  } finally { clearInterval(tick); busy = false; $('transcribe').disabled = false; }
});
$('skip').addEventListener('click', () => {
  state.texts = state.pages.map((_, i) => state.texts[i] || ''); state.layout = []; state.mode = 'new';
  save(); renderReview(); show('review'); $('title').focus();
});

$('publish').addEventListener('click', async () => {
  if (busy) return;
  state.title = $('title').value.trim(); state.date = $('review-date').value;
  if (!state.title) { status('Give it a title first.'); $('title').focus(); return; }
  if (state.texts.some((t) => !String(t || '').trim())) { status('Every page needs its typed text.'); return; }
  busy = true; $('publish').disabled = true;
  status(state.mode === 'edit' ? 'Saving…' : 'Publishing…');
  try {
    const texts = state.texts.map((t) => t.replace(/\[\[(.*?)\]\]/g, '$1'));
    const out = state.mode === 'edit'
      ? await api('save', { slug: state.slug, title: state.title, date: state.date, texts })
      : await api('publish', { title: state.title, date: state.date, texts, pages: state.pages, layout: state.layout });
    await store(undefined);
    $('done-text').textContent = `It goes live in about a minute, once the site finishes deploying${out.branch !== 'main' ? ` from the ${out.branch} branch (this is a preview, not the live site)` : ''}.`;
    $('done-link').href = out.url;
    $('done').querySelector('h1').textContent = state.mode === 'edit' ? 'Saved.' : 'Published.';
    state = fresh();
    status(''); show('done');
  } catch (e) {
    status(e.message);
    if (e.status === 401) show('signin');
  } finally { busy = false; $('publish').disabled = false; }
});
$('discard').addEventListener('click', async () => {
  if ($('discard').dataset.armed !== '1') { $('discard').dataset.armed = '1'; $('discard').textContent = 'Tap again to throw this away'; return; }
  $('discard').dataset.armed = ''; $('discard').textContent = 'Start over';
  state = fresh();
  await store(undefined); renderThumbs(); status(''); show('start');
});
$('again').addEventListener('click', () => { renderThumbs(); show('start'); });

// Earlier entries, for fixing a word after it is live.
async function listEntries() {
  try {
    const posts = await (await fetch('/writing/posts.json', { cache: 'no-store' })).json();
    if (!posts.length) return;
    $('entry-list').replaceChildren(...posts.slice(0, 20).map((p) => {
      const li = document.createElement('li');
      const b = document.createElement('button'); b.type = 'button'; b.className = 'desk-quiet';
      b.textContent = 'Edit'; b.setAttribute('aria-label', `Edit ${p.title}`);
      li.append(Object.assign(document.createElement('span'), { textContent: `${p.date} · ${p.title}` }), b);
      b.addEventListener('click', () => editEntry(p));
      return li;
    }));
    hasEntries = true; $('entries').hidden = $('start').hidden;
  } catch { /* No entries yet. */ }
}
async function editEntry(p) {
  const text = await (await fetch(`/writing/${p.slug}/post.md`, { cache: 'no-store' })).text();
  const body = text.replace(/^---\n[\s\S]*?\n---\n?/, '');
  const layout = await fetch(`/writing/${p.slug}/layout.json`, { cache: 'no-store' }).then((r) => (r.ok ? r.json() : { pages: [] })).catch(() => ({ pages: [] }));
  state = { mode: 'edit', slug: p.slug, title: p.title, date: p.date,
    pages: p.pages.map((f) => `/writing/${p.slug}/${f}`),
    texts: body.split(/^\s*<!--\s*page\s*-->\s*$/m).map((t) => t.trim()), layout: layout.pages || [] };
  save(); renderReview(); show('review'); scrollTo(0, 0);
}

$('signin-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  try { await api('signin', { key: $('key').value }); $('key').value = ''; status(''); boot(); } catch (err) { status(err.message); }
});

async function boot() {
  let session;
  try { session = await api('session'); } catch (e) { status(e.message); return; }
  if (!session.signedIn) { show('signin'); $('key').focus(); return; }
  const missing = [!session.ready.transcribe && 'transcription (ANTHROPIC_API_KEY)', !session.ready.publish && 'publishing (WRITING_GITHUB_TOKEN)'].filter(Boolean);
  if (missing.length) status(`Not set up yet: ${missing.join(' and ')}.`);
  const draft = await load();
  if (draft && draft.pages?.length) {
    state = { ...state, ...draft };
    if (draft.texts?.length) { renderReview(); show('review'); status('Picked up your unfinished entry.'); }
    else { renderThumbs(); show('start'); }
  } else { renderThumbs(); show('start'); }
  listEntries();
}
boot();
