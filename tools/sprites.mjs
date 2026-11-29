import { readFileSync, writeFileSync, mkdirSync, readdirSync, existsSync } from 'node:fs';
import { join, basename, extname } from 'node:path';
import { deflateSync } from 'node:zlib';

const CRC = new Uint32Array(256).map((_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});

function crc32(buf) {
  let c = 0xffffffff;
  for (const b of buf) c = CRC[(c ^ b) & 255] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function chunk(type, data) {
  const out = Buffer.alloc(12 + data.length);
  out.writeUInt32BE(data.length, 0);
  out.write(type, 4, 'ascii');
  data.copy(out, 8);
  out.writeUInt32BE(crc32(out.subarray(4, 8 + data.length)), 8 + data.length);
  return out;
}

export function png(width, height, rgba) {
  const head = Buffer.alloc(13);
  head.writeUInt32BE(width, 0);
  head.writeUInt32BE(height, 4);
  head[8] = 8;
  head[9] = 6;
  const raw = Buffer.alloc((width * 4 + 1) * height);
  for (let y = 0; y < height; y++) rgba.copy(raw, y * (width * 4 + 1) + 1, y * width * 4, (y + 1) * width * 4);
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', head), chunk('IDAT', deflateSync(raw, { level: 9 })), chunk('IEND', Buffer.alloc(0))]);
}

const c565 = (v) => [((v >> 11) & 31) * 255 / 31, ((v >> 5) & 63) * 255 / 63, (v & 31) * 255 / 31];

function dxt(data, w, h, kind) {
  const out = Buffer.alloc(w * h * 4);
  const block = kind === 1 ? 8 : 16;
  let p = 0;
  for (let by = 0; by < h; by += 4) {
    for (let bx = 0; bx < w; bx += 4) {
      const alpha = new Array(16).fill(255);
      let o = p;
      if (kind === 3) {
        for (let i = 0; i < 8; i++) { alpha[i * 2] = (data[o + i] & 15) * 17; alpha[i * 2 + 1] = (data[o + i] >> 4) * 17; }
        o += 8;
      } else if (kind === 5) {
        const a0 = data[o];
        const a1 = data[o + 1];
        const pal = [a0, a1];
        if (a0 > a1) for (let i = 1; i < 7; i++) pal.push(((7 - i) * a0 + i * a1) / 7);
        else { for (let i = 1; i < 5; i++) pal.push(((5 - i) * a0 + i * a1) / 5); pal.push(0, 255); }
        let bits = 0n;
        for (let i = 0; i < 6; i++) bits |= BigInt(data[o + 2 + i]) << BigInt(8 * i);
        for (let i = 0; i < 16; i++) alpha[i] = pal[Number((bits >> BigInt(3 * i)) & 7n)];
        o += 8;
      }
      const v0 = data[o] | (data[o + 1] << 8);
      const v1 = data[o + 2] | (data[o + 3] << 8);
      const a = c565(v0);
      const b = c565(v1);
      const cols = [[...a, 255], [...b, 255]];
      if (kind !== 1 || v0 > v1) {
        cols.push([0, 1, 2].map((i) => (2 * a[i] + b[i]) / 3).concat(255), [0, 1, 2].map((i) => (a[i] + 2 * b[i]) / 3).concat(255));
      } else {
        cols.push([0, 1, 2].map((i) => (a[i] + b[i]) / 2).concat(255), [0, 0, 0, 0]);
      }
      const idx = data.readUInt32LE(o + 4);
      for (let i = 0; i < 16; i++) {
        const x = bx + (i & 3);
        const y = by + (i >> 2);
        if (x >= w || y >= h) continue;
        const c = cols[(idx >> (2 * i)) & 3];
        const q = (y * w + x) * 4;
        out[q] = c[0];
        out[q + 1] = c[1];
        out[q + 2] = c[2];
        out[q + 3] = kind === 1 ? c[3] : alpha[i];
      }
      p += block;
    }
  }
  return out;
}

function plain(data, w, h, fmt, palette) {
  const out = Buffer.alloc(w * h * 4);
  for (let i = 0; i < w * h; i++) {
    const q = i * 4;
    if (palette) {
      const k = (palette.bits === 8 ? data[i] : (data[i >> 1] >> ((i & 1) * 4)) & 15) * 4;
      out[q] = palette.data[k]; out[q + 1] = palette.data[k + 1]; out[q + 2] = palette.data[k + 2]; out[q + 3] = palette.data[k + 3];
    } else if (fmt === 0x500 || fmt === 0x600) {
      out[q] = data[i * 4 + 2]; out[q + 1] = data[i * 4 + 1]; out[q + 2] = data[i * 4]; out[q + 3] = fmt === 0x600 ? 255 : data[i * 4 + 3];
    } else if (fmt === 0x200) {
      const [r, g, b] = c565(data.readUInt16LE(i * 2));
      out[q] = r; out[q + 1] = g; out[q + 2] = b; out[q + 3] = 255;
    } else if (fmt === 0x100 || fmt === 0xa00) {
      const v = data.readUInt16LE(i * 2);
      out[q] = ((v >> 10) & 31) * 255 / 31; out[q + 1] = ((v >> 5) & 31) * 255 / 31; out[q + 2] = (v & 31) * 255 / 31; out[q + 3] = fmt === 0xa00 || v & 0x8000 ? 255 : 0;
    } else if (fmt === 0x300) {
      const v = data.readUInt16LE(i * 2);
      out[q] = ((v >> 8) & 15) * 17; out[q + 1] = ((v >> 4) & 15) * 17; out[q + 2] = (v & 15) * 17; out[q + 3] = (v >> 12) * 17;
    } else if (fmt === 0x400) {
      out[q] = out[q + 1] = out[q + 2] = data[i]; out[q + 3] = 255;
    }
  }
  return out;
}

const FOURCC = { DXT1: 1, DXT3: 3, DXT5: 5 };

export function readTxd(buf) {
  const textures = [];
  const walk = (start, end) => {
    let o = start;
    while (o + 12 <= end) {
      const type = buf.readUInt32LE(o);
      const size = buf.readUInt32LE(o + 4);
      const body = o + 12;
      if (type === 0x16) walk(body, body + size);
      else if (type === 0x15) {
        const s = body + 12;
        const platform = buf.readUInt32LE(s);
        const name = buf.toString('latin1', s + 8, s + 40).replace(/\0.*$/s, '');
        const raster = buf.readUInt32LE(s + 72);
        const d3d = buf.readUInt32LE(s + 76);
        const w = buf.readUInt16LE(s + 80);
        const h = buf.readUInt16LE(s + 82);
        const depth = buf[s + 84];
        const flags = buf[s + 87];
        let p = s + 88;
        let palette = null;
        if (raster & 0x2000) { palette = { bits: 8, data: buf.subarray(p, p + 1024) }; p += 1024; }
        else if (raster & 0x4000) { palette = { bits: 4, data: buf.subarray(p, p + 64) }; p += 64; }
        const len = buf.readUInt32LE(p);
        const data = buf.subarray(p + 4, p + 4 + len);
        const four = platform === 9 ? FOURCC[Buffer.from([d3d & 255, (d3d >> 8) & 255, (d3d >> 16) & 255, d3d >>> 24]).toString('latin1')] : (flags && [1, 3, 5].includes(flags) ? flags : 0);
        let rgba;
        if (four) rgba = dxt(data, w, h, four);
        else if (palette || depth >= 8) rgba = plain(data, w, h, raster & 0xf00, palette);
        if (rgba) textures.push({ name, w, h, rgba });
      }
      o = body + size;
    }
  };
  walk(0, buf.length);
  return textures;
}

function txdFiles(gta) {
  const files = [];
  const txdDir = join(gta, 'models', 'txd');
  for (const f of readdirSync(txdDir)) if (extname(f).toLowerCase() === '.txd') files.push(join(txdDir, f));
  for (const f of readdirSync(join(gta, 'models'))) if (/^(hud|particle|fronten1|fronten2|fronten3|fronten_pc)\.txd$/i.test(f)) files.push(join(gta, 'models', f));
  const samp = join(gta, 'SAMP');
  if (existsSync(samp)) for (const f of readdirSync(samp)) if (f.toLowerCase() === 'samaps.txd') files.push(join(samp, f));
  return files;
}

function main() {
  const args = process.argv.slice(2);
  const out = args.pop();
  if (!args.length || !out) {
    console.error('uso: node tools/sprites.mjs <pasta do GTA> [outra pasta do GTA...] <pasta de saída>');
    process.exit(1);
  }
  const best = new Map();
  for (const gta of args) {
    for (const file of txdFiles(gta)) {
      const lib = basename(file, extname(file)).toLowerCase();
      for (const t of readTxd(readFileSync(file))) {
        const key = `${lib}/${t.name.toLowerCase()}`;
        const prev = best.get(key);
        let clear = 0;
        for (let i = 3; i < t.rgba.length; i += 4) if (t.rgba[i] < 255) clear++;
        const score = [t.w * t.h, clear];
        if (!prev || score[0] > prev.score[0] || (score[0] === prev.score[0] && score[1] > prev.score[1])) best.set(key, { lib, name: t.name.toLowerCase(), score, ...t });
      }
    }
  }
  const index = {};
  for (const t of best.values()) {
    mkdirSync(join(out, t.lib), { recursive: true });
    writeFileSync(join(out, t.lib, `${t.name}.png`), png(t.w, t.h, t.rgba));
    (index[t.lib] ||= {})[t.name] = [t.w, t.h];
  }
  writeFileSync(join(out, 'index.json'), JSON.stringify(index));
  console.log(`${best.size} texturas em ${Object.keys(index).length} bibliotecas`);
}

if (process.argv[1] && import.meta.url.endsWith(basename(process.argv[1]))) main();
