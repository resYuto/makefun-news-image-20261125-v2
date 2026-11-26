// Draws the 25 Nov 2026 world-news image from news.json. Node 22, standard library only, no network.
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import { deflateSync, crc32 } from "node:zlib";

const ROOT = import.meta.dirname;
const W = 1024, H = 1024;

// ---------- TrueType ----------
type Pt = { x: number; y: number; on: boolean };
class Font {
  b: DataView; t: Record<string, number> = {}; upm: number; locLong: boolean; nh: number;
  cmap = new Map<number, number>(); cache = new Map<number, Pt[][]>();
  constructor(file: string) {
    const buf = readFileSync(join(ROOT, "fonts", file));
    this.b = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
    const n = this.b.getUint16(4);
    for (let i = 0; i < n; i++) {
      const o = 12 + i * 16;
      const tag = String.fromCharCode(...buf.subarray(o, o + 4));
      this.t[tag] = this.b.getUint32(o + 8);
    }
    this.upm = this.b.getUint16(this.t.head + 18);
    this.locLong = this.b.getInt16(this.t.head + 50) === 1;
    this.nh = this.b.getUint16(this.t.hhea + 34);
    this.readCmap();
  }
  readCmap() {
    const b = this.b, c = this.t.cmap, n = b.getUint16(c + 2);
    for (let i = 0; i < n; i++) {
      const pid = b.getUint16(c + 4 + i * 8), eid = b.getUint16(c + 6 + i * 8);
      const o = c + b.getUint32(c + 8 + i * 8);
      if (pid !== 3 || eid !== 1 || b.getUint16(o) !== 4) continue;
      const segs = b.getUint16(o + 6) / 2;
      const ends = o + 14, starts = ends + segs * 2 + 2, deltas = starts + segs * 2, ranges = deltas + segs * 2;
      for (let s = 0; s < segs; s++) {
        const end = b.getUint16(ends + s * 2), start = b.getUint16(starts + s * 2);
        const delta = b.getInt16(deltas + s * 2), ro = b.getUint16(ranges + s * 2);
        for (let ch = start; ch <= end && ch !== 0xffff; ch++) {
          let g = 0;
          if (ro === 0) g = (ch + delta) & 0xffff;
          else {
            g = b.getUint16(ranges + s * 2 + ro + (ch - start) * 2);
            if (g) g = (g + delta) & 0xffff;
          }
          if (g) this.cmap.set(ch, g);
        }
      }
      return;
    }
    throw new Error("font has no unicode BMP cmap");
  }
  glyph(ch: string): number {
    const g = this.cmap.get(ch.codePointAt(0)!);
    if (g === undefined) throw new Error(`font lacks glyph for ${JSON.stringify(ch)}`);
    return g;
  }
  advance(g: number) {
    return this.b.getUint16(this.t.hmtx + 4 * Math.min(g, this.nh - 1));
  }
  loc(g: number) {
    return this.locLong ? this.b.getUint32(this.t.loca + g * 4) : this.b.getUint16(this.t.loca + g * 2) * 2;
  }
  contours(g: number): Pt[][] {
    let r = this.cache.get(g);
    if (!r) this.cache.set(g, (r = this.parse(g)));
    return r;
  }
  parse(g: number): Pt[][] {
    const b = this.b, start = this.loc(g);
    if (this.loc(g + 1) === start) return [];
    let o = this.t.glyf + start;
    const nc = b.getInt16(o);
    o += 10;
    if (nc < 0) {
      // composite glyph: only x/y offset arguments are used by DejaVu's Latin accents
      const out: Pt[][] = [];
      for (;;) {
        const flags = b.getUint16(o), sub = b.getUint16(o + 2);
        o += 4;
        let dx: number, dy: number;
        if (flags & 1) { dx = b.getInt16(o); dy = b.getInt16(o + 2); o += 4; }
        else { dx = b.getInt8(o); dy = b.getInt8(o + 1); o += 2; }
        if (!(flags & 2)) throw new Error("composite point matching not supported");
        let a = 1, bb = 0, c = 0, d = 1;
        if (flags & 8) { a = d = b.getInt16(o) / 16384; o += 2; }
        else if (flags & 0x40) { a = b.getInt16(o) / 16384; d = b.getInt16(o + 2) / 16384; o += 4; }
        else if (flags & 0x80) { a = b.getInt16(o) / 16384; bb = b.getInt16(o + 2) / 16384; c = b.getInt16(o + 4) / 16384; d = b.getInt16(o + 6) / 16384; o += 8; }
        for (const ct of this.contours(sub))
          out.push(ct.map((p) => ({ x: a * p.x + c * p.y + dx, y: bb * p.x + d * p.y + dy, on: p.on })));
        if (!(flags & 0x20)) return out;
      }
    }
    const ends: number[] = [];
    for (let i = 0; i < nc; i++) ends.push(b.getUint16(o + i * 2));
    o += nc * 2;
    o += 2 + b.getUint16(o);
    const np = ends[nc - 1] + 1, fl: number[] = [];
    while (fl.length < np) {
      const f = b.getUint8(o++);
      fl.push(f);
      if (f & 8) for (let r = b.getUint8(o++); r > 0; r--) fl.push(f);
    }
    const coord = (short: number, same: number) => {
      const v: number[] = [];
      let cur = 0;
      for (const f of fl) {
        if (f & short) { const d = b.getUint8(o++); cur += f & same ? d : -d; }
        else if (!(f & same)) { cur += b.getInt16(o); o += 2; }
        v.push(cur);
      }
      return v;
    };
    const xs = coord(2, 16), ys = coord(4, 32);
    const out: Pt[][] = [];
    let s = 0;
    for (const e of ends) {
      const ct: Pt[] = [];
      for (let i = s; i <= e; i++) ct.push({ x: xs[i], y: ys[i], on: (fl[i] & 1) === 1 });
      out.push(ct);
      s = e + 1;
    }
    return out;
  }
  width(text: string, size: number) {
    let w = 0;
    for (const ch of text) w += this.advance(this.glyph(ch));
    return (w * size) / this.upm;
  }
  // Outline of a text run as polygons in pixel space (y down).
  outline(text: string, x: number, baseline: number, size: number): number[][] {
    const k = size / this.upm, polys: number[][] = [];
    for (const ch of text) {
      const g = this.glyph(ch);
      for (const ct of this.contours(g)) {
        const poly: number[] = [];
        const P = (p: { x: number; y: number }) => [x + p.x * k, baseline - p.y * k];
        const n = ct.length;
        // start from an on-curve point (or the midpoint of two off-curve points)
        let i0 = ct.findIndex((p) => p.on), first: { x: number; y: number };
        if (i0 < 0) { i0 = 0; first = mid(ct[n - 1], ct[0]); } else first = ct[i0];
        poly.push(...P(first));
        let prev = first;
        for (let j = 1; j <= n; j++) {
          const p = ct[(i0 + j) % n];
          if (p.on) { poly.push(...P(p)); prev = p; continue; }
          const nx = ct[(i0 + j + 1) % n];
          const end = nx.on ? nx : mid(p, nx);
          for (let s = 1; s <= 6; s++) {
            const t = s / 6, u = 1 - t;
            poly.push(...P({ x: u * u * prev.x + 2 * u * t * p.x + t * t * end.x, y: u * u * prev.y + 2 * u * t * p.y + t * t * end.y }));
          }
          prev = end;
          if (nx.on) j++;
        }
        polys.push(poly);
      }
      x += this.advance(g) * k;
    }
    return polys;
  }
}
const mid = (a: Pt, b: Pt) => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 });

// ---------- Canvas: flat colours, antialiasing quantised so the image fits a 256-colour palette ----------
type RGB = [number, number, number];
const hex = (h: string): RGB => [parseInt(h.slice(1, 3), 16), parseInt(h.slice(3, 5), 16), parseInt(h.slice(5, 7), 16)];
const px = new Uint8Array(W * H * 3);
const SS = 5, LEVELS = 8;

function rect(x: number, y: number, w: number, h: number, c: RGB) {
  for (let j = Math.max(0, y); j < Math.min(H, y + h); j++)
    for (let i = Math.max(0, x); i < Math.min(W, x + w); i++) px.set(c, (j * W + i) * 3);
}

// Nonzero-winding polygon fill with 5 sub-scanlines and exact horizontal coverage.
function fill(polys: number[][], c: RGB) {
  let y0 = H, y1 = 0;
  const edges: number[] = [];
  for (const p of polys)
    for (let i = 0; i < p.length; i += 2) {
      const j = (i + 2) % p.length;
      if (p[i + 1] === p[j + 1]) continue;
      edges.push(p[i], p[i + 1], p[j], p[j + 1]);
      y0 = Math.min(y0, p[i + 1]); y1 = Math.max(y1, p[i + 1]);
    }
  const cov = new Float32Array(W + 1);
  for (let y = Math.max(0, Math.floor(y0)); y < Math.min(H, Math.ceil(y1)); y++) {
    cov.fill(0);
    let lo = W, hi = 0;
    for (let s = 0; s < SS; s++) {
      const sy = y + (s + 0.5) / SS, xs: number[] = [];
      for (let e = 0; e < edges.length; e += 4) {
        const ay = edges[e + 1], by = edges[e + 3];
        if ((sy >= ay && sy < by) || (sy >= by && sy < ay)) {
          const ax = edges[e], bx = edges[e + 2];
          xs.push(ax + ((sy - ay) * (bx - ax)) / (by - ay), by > ay ? 1 : -1);
        }
      }
      const order = [...Array(xs.length / 2).keys()].sort((a, b) => xs[a * 2] - xs[b * 2]);
      let wind = 0, from = 0;
      for (const k of order) {
        const was = wind;
        wind += xs[k * 2 + 1];
        if (was === 0 && wind !== 0) from = xs[k * 2];
        else if (was !== 0 && wind === 0) {
          const a = Math.max(0, from), b = Math.min(W, xs[k * 2]);
          if (b <= a) continue;
          const ia = Math.floor(a), ib = Math.floor(b);
          lo = Math.min(lo, ia); hi = Math.max(hi, ib);
          if (ia === ib) cov[ia] += (b - a) / SS;
          else {
            cov[ia] += (ia + 1 - a) / SS;
            for (let i = ia + 1; i < ib; i++) cov[i] += 1 / SS;
            cov[ib] += (b - ib) / SS;
          }
        }
      }
    }
    for (let i = lo; i <= Math.min(hi, W - 1); i++) {
      const a = Math.round(Math.min(1, cov[i]) * LEVELS) / LEVELS;
      if (a <= 0) continue;
      const o = (y * W + i) * 3;
      for (let ch = 0; ch < 3; ch++) px[o + ch] = Math.round(px[o + ch] * (1 - a) + c[ch] * a);
    }
  }
}

const circle = (cx: number, cy: number, r: number, n = 48) =>
  Array.from({ length: n }, (_, i) => [cx + r * Math.cos((i / n) * 2 * Math.PI), cy - r * Math.sin((i / n) * 2 * Math.PI)]).flat();
function roundRect(x: number, y: number, w: number, h: number, r: number) {
  const p: number[] = [];
  const corner = (cx: number, cy: number, a0: number) => {
    for (let i = 0; i <= 8; i++) { const a = a0 + (i / 8) * (Math.PI / 2); p.push(cx + r * Math.cos(a), cy + r * Math.sin(a)); }
  };
  corner(x + w - r, y + h - r, 0); corner(x + r, y + h - r, Math.PI / 2);
  corner(x + r, y + r, Math.PI); corner(x + w - r, y + r, (3 * Math.PI) / 2);
  return p;
}
// Pictograms on a unit square, scaled to (x, y, s).
const ICONS: Record<string, number[][]> = {
  flame: [[0.5, 0.05, 0.78, 0.4, 0.85, 0.65, 0.7, 0.88, 0.5, 0.95, 0.3, 0.88, 0.15, 0.65, 0.25, 0.42, 0.38, 0.55, 0.42, 0.3]],
  fire: [[0.5, 0.05, 0.78, 0.4, 0.85, 0.65, 0.7, 0.88, 0.5, 0.95, 0.3, 0.88, 0.15, 0.65, 0.25, 0.42, 0.38, 0.55, 0.42, 0.3]],
  percent: [circle(0.28, 0.28, 0.14, 24), circle(0.72, 0.72, 0.14, 24), [0.7, 0.12, 0.84, 0.18, 0.3, 0.88, 0.16, 0.82]],
  chart: [[0.06, 0.92, 0.06, 0.3, 0.28, 0.3, 0.28, 0.92], [0.39, 0.92, 0.39, 0.62, 0.61, 0.62, 0.61, 0.92], [0.72, 0.92, 0.72, 0.08, 0.94, 0.08, 0.94, 0.92]],
  star: [Array.from({ length: 10 }, (_, i) => { const r = i % 2 ? 0.2 : 0.46, a = Math.PI / 2 + (i * Math.PI) / 5; return [0.5 + r * Math.cos(a), 0.54 - r * Math.sin(a)]; }).flat()],
  shield: [[0.5, 0.06, 0.88, 0.2, 0.84, 0.55, 0.5, 0.94, 0.16, 0.55, 0.12, 0.2]],
  factory: [[0.08, 0.9, 0.08, 0.45, 0.35, 0.6, 0.35, 0.45, 0.62, 0.6, 0.62, 0.12, 0.8, 0.12, 0.8, 0.45, 0.92, 0.45, 0.92, 0.9]],
  ship: [[0.06, 0.6, 0.94, 0.6, 0.78, 0.86, 0.22, 0.86], [0.3, 0.6, 0.3, 0.36, 0.7, 0.36, 0.7, 0.6], [0.44, 0.36, 0.44, 0.14, 0.56, 0.14, 0.56, 0.36]],
  ball: [circle(0.5, 0.5, 0.44)],
};
function icon(name: string, x: number, y: number, s: number, bg: RGB, fg: RGB) {
  const shapes = ICONS[name];
  if (!shapes) throw new Error(`unknown icon ${name}`);
  fill([circle(x + s / 2, y + s / 2, s / 2)], bg);
  const ix = x + s * 0.2, iy = y + s * 0.2, is = s * 0.6;
  fill(shapes.map((p) => p.map((v, i) => (i % 2 ? iy : ix) + v * is)), fg);
  if (name === "ball") fill([Array.from({ length: 5 }, (_, i) => { const a = Math.PI / 2 + (i * 2 * Math.PI) / 5; return [ix + is * (0.5 + 0.24 * Math.cos(a)), iy + is * (0.5 - 0.24 * Math.sin(a))]; }).flat()], bg);
}

// ---------- Text ----------
const BOLD = new Font("DejaVuSansCondensed-Bold.ttf");
const REG = new Font("DejaVuSansCondensed.ttf");
const WIDE = new Font("DejaVuSans-Bold.ttf");

function wrap(f: Font, text: string, size: number, maxW: number, maxLines: number, what: string): string[] {
  const lines: string[] = [];
  let cur = "";
  for (const word of text.split(/ +/)) {
    const next = cur ? `${cur} ${word}` : word;
    if (f.width(next, size) <= maxW) { cur = next; continue; }
    if (!cur) throw new Error(`${what}: word "${word}" wider than ${maxW}px`);
    lines.push(cur);
    cur = word;
    if (f.width(cur, size) > maxW) throw new Error(`${what}: word "${word}" wider than ${maxW}px`);
  }
  if (cur) lines.push(cur);
  if (lines.length > maxLines) throw new Error(`${what}: needs ${lines.length} lines, box holds ${maxLines}: ${JSON.stringify(text)}`);
  return lines;
}
function text(f: Font, s: string, x: number, baseline: number, size: number, c: RGB, maxW = W) {
  if (f.width(s, size) > maxW + 0.01) throw new Error(`text overflows ${maxW}px: ${JSON.stringify(s)}`);
  fill(f.outline(s, x, baseline, size), c);
}
function block(f: Font, s: string, x: number, top: number, size: number, lh: number, maxW: number, maxH: number, c: RGB, what: string) {
  const lines = wrap(f, s, size, maxW, Math.floor((maxH - size) / lh) + 1, what);
  lines.forEach((l, i) => text(f, l, x, top + size * 0.93 + i * lh, size, c, maxW));
  return top + (lines.length - 1) * lh + size * 1.2;
}

// ---------- Layout ----------
type Story = { tag: string; icon: string; color: string; headline: string; detail: string };
const news: { kicker: string; date: string; lead: Story; stories: Story[]; footer: string } =
  JSON.parse(readFileSync(join(ROOT, "news.json"), "utf8"));
if (news.stories.length !== 8) throw new Error("news.json needs exactly 8 stories under the lead");

const PAPER = hex("#EFEBE3"), INK = hex("#151515"), GREY = hex("#4A4A4A"), WHITE = hex("#FFFFFF"), NAVY = hex("#12213B");
rect(0, 0, W, H, PAPER);

// Masthead
const MAST = 96;
rect(0, 0, W, MAST, NAVY);
text(WIDE, news.kicker, 22, 28, 17, hex("#F2C14E"), W - 44);
text(WIDE, news.date, 22, 79, 48, WHITE, W - 44);

function card(s: Story, x: number, y: number, w: number, h: number, sizes: { head: number; det: number; ico: number }) {
  const col = hex(s.color);
  fill([roundRect(x, y, w, h, 10)], WHITE);
  fill([roundRect(x, y, 8, h, 4)], col);
  const pad = 18, ico = sizes.ico, tx = x + pad + 4, tw = w - pad * 2 - 4;
  // big leads keep the icon beside the headline; small cards put it at the start of the tag row
  const tagX = ico > 40 ? tx : tx + ico + 8;
  if (ico > 40) icon(s.icon, x + w - pad - ico + 6, y + 10, ico, col, WHITE);
  else icon(s.icon, tx, y + 7, ico, col, WHITE);
  text(BOLD, s.tag, tagX, y + 26, 18, col, tw - ico);
  const bottom = y + h - 10, headTop = y + 34, detH = sizes.det * 2.2 + 2 + sizes.head * 0.2;
  let cy = block(BOLD, s.headline, tx, headTop, sizes.head, sizes.head * 1.04, tw - (sizes.head > 40 ? ico : 0), bottom - headTop - detH, INK, `${s.tag} headline`);
  cy += 2;
  block(REG, s.detail, tx, cy, sizes.det, sizes.det * 1.2, tw, bottom - cy, GREY, `${s.tag} detail`);
}

const M = 14, G = 10, LEAD = 196;
card(news.lead, M, MAST + M, W - 2 * M, LEAD, { head: 44, det: 22, ico: 76 });
const top = MAST + M + LEAD + G, colW = (W - 2 * M - G) / 2, footH = 46;
const rowH = (H - top - footH - 3 * G) / 4;
news.stories.forEach((s, i) => card(s, Math.round(M + (i % 2) * (colW + G)), Math.round(top + Math.floor(i / 2) * (rowH + G)), Math.floor(colW), Math.floor(rowH), { head: 32, det: 18, ico: 26 }));

// Footer: when the reports were read and the main sources
block(REG, news.footer, M, H - footH + 4, 14, 17, W - 2 * M, footH - 8, GREY, "footer");

// ---------- PNG (palette) ----------
const index = new Map<number, number>(), palette: number[] = [];
const raw = Buffer.alloc(H * (W + 1));
for (let y = 0; y < H; y++)
  for (let x = 0; x < W; x++) {
    const o = (y * W + x) * 3, key = (px[o] << 16) | (px[o + 1] << 8) | px[o + 2];
    let k = index.get(key);
    if (k === undefined) {
      k = palette.length / 3;
      if (k > 255) throw new Error("more than 256 colours: palette PNG impossible");
      index.set(key, k);
      palette.push(px[o], px[o + 1], px[o + 2]);
    }
    raw[y * (W + 1) + 1 + x] = k;
  }
const chunk = (type: string, data: Buffer) => {
  const len = Buffer.alloc(4), crc = Buffer.alloc(4), td = Buffer.concat([Buffer.from(type, "ascii"), data]);
  len.writeUInt32BE(data.length);
  crc.writeUInt32BE(crc32(td));
  return Buffer.concat([len, td, crc]);
};
const ihdr = Buffer.alloc(13);
ihdr.writeUInt32BE(W, 0); ihdr.writeUInt32BE(H, 4); ihdr[8] = 8; ihdr[9] = 3;
const png = Buffer.concat([
  Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
  chunk("IHDR", ihdr), chunk("PLTE", Buffer.from(palette)),
  chunk("IDAT", deflateSync(raw, { level: 9 })), chunk("IEND", Buffer.alloc(0)),
]);
if (png.length > 1048576) throw new Error(`PNG is ${png.length} bytes, over 1 MiB`);
const outDir = process.env.MAKEFUN_OUTPUT_DIR ?? "/output";
mkdirSync(outDir, { recursive: true });
writeFileSync(join(outDir, "entry.png"), png);
console.log(`wrote ${join(outDir, "entry.png")}: ${png.length} bytes, ${palette.length / 3} colours`);
