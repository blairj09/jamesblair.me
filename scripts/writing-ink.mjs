// Lifts the ink off a photographed notebook page, so the page can paint James's
// handwriting in the site's text colour (CSS mask) instead of showing a photo.
//
// The paper is estimated tile by tile (a bright percentile, smoothed), so uneven light
// from a phone photo doesn't turn into grey smudges. Anything a little darker than the
// paper around it becomes ink. Faint ruled lines and the margin rule fall under the
// threshold. The result is trimmed to the writing plus a margin.
//
// Returns { file, width, height, crop: [x0, y0, x1, y1] } with crop as fractions of the
// original photo, so the transcription's line boxes can be moved onto the trimmed page.
import sharp from 'sharp';

const MAX_WIDTH = 1600;
const TILE = 32;
// Darkness relative to the paper: below LOW is paper, above HIGH is solid ink.
const LOW = 0.3;
const HIGH = 0.6;

export async function liftInk(src, out) {
  const base = sharp(src).rotate();
  const meta = await base.metadata();
  const portrait = (meta.orientation || 1) >= 5;
  const srcW = portrait ? meta.height : meta.width;
  const width = Math.min(MAX_WIDTH, srcW);
  const { data: grey, info } = await base.clone().resize({ width }).greyscale().raw().toBuffer({ resolveWithObject: true });
  const w = info.width, h = info.height;

  // Paper level per tile: the 80th percentile is paper even where the writing is dense.
  const tw = Math.ceil(w / TILE), th = Math.ceil(h / TILE);
  const tiles = Buffer.alloc(tw * th);
  const hist = new Uint32Array(256);
  for (let ty = 0; ty < th; ty++) for (let tx = 0; tx < tw; tx++) {
    hist.fill(0);
    let n = 0;
    for (let y = ty * TILE; y < Math.min(h, ty * TILE + TILE); y++) for (let x = tx * TILE; x < Math.min(w, tx * TILE + TILE); x++) { hist[grey[y * w + x]]++; n++; }
    let k = 0, v = 255;
    for (let i = 0; i < 256; i++) { k += hist[i]; if (k >= n * 0.8) { v = i; break; } }
    tiles[ty * tw + tx] = v;
  }
  const paper = await sharp(tiles, { raw: { width: tw, height: th, channels: 1 } })
    .blur(0.8).resize(w, h, { kernel: 'cubic' }).extractChannel(0).raw().toBuffer();

  const alpha = Buffer.alloc(w * h);
  for (let i = 0; i < w * h; i++) {
    const p = Math.max(paper[i], 40);
    const d = (p - grey[i]) / p;
    alpha[i] = d <= LOW ? 0 : d >= HIGH ? 255 : Math.round(((d - LOW) / (HIGH - LOW)) * 255);
  }

  // Trim to the writing. Ignore rows and columns with only a speck or two of ink.
  const rows = new Uint32Array(h), cols = new Uint32Array(w);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if (alpha[y * w + x] > 160) { rows[y]++; cols[x]++; }
  const span = (counts, len, min) => {
    let a = 0, b = len - 1;
    while (a < len && counts[a] < min) a++;
    while (b > a && counts[b] < min) b--;
    return a >= b ? [0, len] : [a, b + 1];
  };
  const pad = Math.round(w * 0.04);
  let [y0, y1] = span(rows, h, 3);
  let [x0, x1] = span(cols, w, 3);
  x0 = Math.max(0, x0 - pad); x1 = Math.min(w, x1 + pad);
  y0 = Math.max(0, y0 - pad); y1 = Math.min(h, y1 + pad);
  const cw = x1 - x0, ch = y1 - y0;

  // Grey 0 with the ink as alpha. CSS masks read the alpha channel.
  const pixels = Buffer.alloc(cw * ch * 2);
  for (let y = 0; y < ch; y++) for (let x = 0; x < cw; x++) pixels[(y * cw + x) * 2 + 1] = alpha[(y + y0) * w + x + x0];
  await sharp(pixels, { raw: { width: cw, height: ch, channels: 2 } }).webp({ quality: 85, alphaQuality: 90, effort: 5 }).toFile(out);
  return { width: cw, height: ch, crop: [x0 / w, y0 / h, x1 / w, y1 / h] };
}

// Moves a line box [x0, y0, x1, y1] (fractions of the photo) onto the trimmed page.
export function cropBox([a, b, c, d], [x0, y0, x1, y1]) {
  const fx = (v) => Math.min(1, Math.max(0, (v - x0) / (x1 - x0)));
  const fy = (v) => Math.min(1, Math.max(0, (v - y0) / (y1 - y0)));
  return [fx(a), fy(b), fx(c), fy(d)];
}
