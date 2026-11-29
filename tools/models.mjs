import { readFileSync, writeFileSync, mkdirSync, readdirSync, existsSync, openSync, readSync, closeSync } from 'node:fs';
import { join } from 'node:path';
import { readImg, readTxd } from '../web/rw.js';

const KIND = { peds: 'p', cars: 'c', weap: 'w' };

function findCase(dir, name) {
  if (!existsSync(dir)) return null;
  const hit = readdirSync(dir).find((f) => f.toLowerCase() === name.toLowerCase());
  return hit ? join(dir, hit) : null;
}

function ideFiles(gta) {
  const out = [];
  const walk = (d) => {
    for (const f of readdirSync(d, { withFileTypes: true })) {
      const p = join(d, f.name);
      if (f.isDirectory()) walk(p);
      else if (/\.ide$/i.test(f.name)) out.push(p);
    }
  };
  walk(join(gta, 'data'));
  for (const f of ['SAMP.ide', 'CUSTOM.ide']) {
    const p = findCase(join(gta, 'SAMP'), f);
    if (p) out.push(p);
  }
  return out;
}

function readIde(file, models) {
  let sec = '';
  for (const line of readFileSync(file, 'latin1').split(/\r?\n/)) {
    const s = line.replace(/#.*/, '').trim().toLowerCase();
    if (!s) continue;
    if (/^[a-z0-9]+$/.test(s)) { sec = s; continue; }
    const p = s.split(',').map((x) => x.trim());
    if (!/^\d+$/.test(p[0]) || !p[1] || !p[2]) continue;
    if (!['objs', 'tobj', 'peds', 'cars', 'weap', 'anim'].includes(sec)) continue;
    models.set(+p[0], [p[1], p[2], KIND[sec] || 'o']);
  }
}

function carColors(gta) {
  const file = join(gta, 'data', 'carcols.dat');
  if (!existsSync(file)) return [];
  const colors = [];
  let on = false;
  for (const line of readFileSync(file, 'latin1').split(/\r?\n/)) {
    const s = line.replace(/#.*/, '').trim().toLowerCase();
    if (s === 'col') { on = true; continue; }
    if (s === 'end') on = false;
    if (!on) continue;
    for (const m of s.matchAll(/(\d+)\s*,\s*(\d+)\s*,\s*(\d+)/g)) colors.push([+m[1], +m[2], +m[3]]);
  }
  return colors;
}

function halve(t) {
  const w = Math.max(1, t.w >> 1);
  const h = Math.max(1, t.h >> 1);
  const out = new Uint8Array(w * h * 4);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      for (let c = 0; c < 4; c++) {
        let sum = 0;
        for (const [dx, dy] of [[0, 0], [1, 0], [0, 1], [1, 1]]) sum += t.rgba[(Math.min(t.h - 1, y * 2 + dy) * t.w + Math.min(t.w - 1, x * 2 + dx)) * 4 + c];
        out[(y * w + x) * 4 + c] = sum / 4;
      }
    }
  }
  return { w, h, rgba: out };
}

const to565 = (r, g, b) => ((r >> 3) << 11) | ((g >> 2) << 5) | (b >> 3);
const from565 = (v) => [((v >> 11) & 31) * 255 / 31, ((v >> 5) & 63) * 255 / 63, (v & 31) * 255 / 31];

function encode(t, withAlpha) {
  const bw = Math.max(1, Math.ceil(t.w / 4));
  const bh = Math.max(1, Math.ceil(t.h / 4));
  const out = Buffer.alloc(bw * bh * (withAlpha ? 16 : 8));
  let o = 0;
  for (let by = 0; by < bh; by++) {
    for (let bx = 0; bx < bw; bx++) {
      const px = [];
      for (let i = 0; i < 16; i++) {
        const x = Math.min(t.w - 1, bx * 4 + (i & 3));
        const y = Math.min(t.h - 1, by * 4 + (i >> 2));
        const q = (y * t.w + x) * 4;
        px.push([t.rgba[q], t.rgba[q + 1], t.rgba[q + 2], t.rgba[q + 3]]);
      }
      if (withAlpha) {
        for (let i = 0; i < 8; i++) out[o + i] = (px[i * 2][3] >> 4) | ((px[i * 2 + 1][3] >> 4) << 4);
        o += 8;
      }
      const lo = [0, 1, 2].map((c) => Math.min(...px.map((p) => p[c])));
      const hi = [0, 1, 2].map((c) => Math.max(...px.map((p) => p[c])));
      let c0 = to565(...hi);
      let c1 = to565(...lo);
      if (c0 < c1) [c0, c1] = [c1, c0];
      const a = from565(c0);
      const b = from565(c1);
      const pal = [a, b, a.map((v, k) => (2 * v + b[k]) / 3), a.map((v, k) => (v + 2 * b[k]) / 3)];
      let idx = 0;
      if (c0 !== c1) {
        px.forEach((p, i) => {
          let best = 0;
          let bd = Infinity;
          pal.forEach((c, k) => {
            const d = (p[0] - c[0]) ** 2 + (p[1] - c[1]) ** 2 + (p[2] - c[2]) ** 2;
            if (d < bd) { bd = d; best = k; }
          });
          idx |= best << (2 * i);
        });
      }
      out.writeUInt16LE(c0, o);
      out.writeUInt16LE(c1, o + 2);
      out.writeUInt32LE(idx >>> 0, o + 4);
      o += 8;
    }
  }
  return out;
}

function shrinkTxd(buf, cap) {
  const dv = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  const textures = [];
  const decoded = readTxd(buf);
  const walk = (start, end) => {
    let o = start;
    while (o + 12 <= end) {
      const type = dv.getUint32(o, true);
      const size = dv.getUint32(o + 4, true);
      const body = o + 12;
      if (type === 0x16) walk(body, body + size);
      else if (type === 0x15) {
        const s = body + 12;
        const raster = dv.getUint32(s + 72, true);
        let w = dv.getUint16(s + 80, true);
        let h = dv.getUint16(s + 82, true);
        const levels = buf[s + 85] || 1;
        let p = s + 88;
        const palLen = raster & 0x2000 ? 1024 : raster & 0x4000 ? 64 : 0;
        const palette = buf.subarray(p, p + palLen);
        p += palLen;
        let pick = null;
        for (let l = 0; l < levels; l++) {
          const len = dv.getUint32(p, true);
          const data = buf.subarray(p + 4, p + 4 + len);
          p += 4 + len;
          if (!pick || Math.max(pick.w, pick.h) > cap) pick = { w, h, data };
          w = Math.max(1, w >> 1);
          h = Math.max(1, h >> 1);
        }
        const head = Buffer.from(buf.subarray(s, s + 88));
        let pal = palette;
        const src = decoded.find((d) => d.name === buf.toString('latin1', s + 8, s + 40).replace(/\0.*$/s, ''));
        if (Math.max(pick.w, pick.h) > cap && src) {
          let t = src;
          while (Math.max(t.w, t.h) > cap) t = halve(t);
          let alpha = false;
          for (let i = 3; i < t.rgba.length; i += 4) if (t.rgba[i] < 250) { alpha = true; break; }
          pick = { w: t.w, h: t.h, data: encode(t, alpha) };
          head.writeUInt32LE(9, 0);
          head.writeUInt32LE(alpha ? 0x300 : 0x200, 72);
          head.writeUInt32LE(alpha ? 0x33545844 : 0x31545844, 76);
          head[84] = 16;
          head[87] = (alpha ? 1 : 0) | 8;
          pal = Buffer.alloc(0);
        }
        head.writeUInt16LE(pick.w, 80);
        head.writeUInt16LE(pick.h, 82);
        head[85] = 1;
        head[87] &= ~4;
        const len = Buffer.alloc(4);
        len.writeUInt32LE(pick.data.length);
        textures.push(Buffer.concat([head, pal, len, pick.data]));
      }
      o = body + size;
    }
  };
  walk(0, buf.length);
  const rw = (type, data) => {
    const h = Buffer.alloc(12);
    h.writeUInt32LE(type, 0);
    h.writeUInt32LE(data.length, 4);
    h.writeUInt32LE(0x1803ffff, 8);
    return Buffer.concat([h, data]);
  };
  const count = Buffer.alloc(4);
  count.writeUInt16LE(textures.length, 0);
  count.writeUInt16LE(2, 2);
  return rw(0x16, Buffer.concat([rw(1, count), ...textures.map((t) => rw(0x15, Buffer.concat([rw(1, t), rw(3, Buffer.alloc(0))]))), rw(3, Buffer.alloc(0))]));
}

function archives(gta) {
  const list = [];
  for (const [dir, name] of [['models', 'gta3.img'], ['models', 'gta_int.img'], ['SAMP', 'SAMP.img'], ['SAMP', 'custom.img'], ['SAMP', 'SAMPCOL.img']]) {
    const p = findCase(join(gta, dir), name);
    if (!p) continue;
    const fd = openSync(p, 'r');
    const head = Buffer.alloc(8);
    readSync(fd, head, 0, 8, 0);
    const dir2 = Buffer.alloc(8 + head.readUInt32LE(4) * 32);
    readSync(fd, dir2, 0, dir2.length, 0);
    list.push({ fd, entries: new Map(readImg(dir2).map((e) => [e.name, e])) });
  }
  return list;
}

function readCol(buf, into) {
  let o = 0;
  while (o + 32 <= buf.length) {
    const tag = buf.toString('latin1', o, o + 4);
    if (!/^COL[L234]$/.test(tag)) break;
    const size = buf.readUInt32LE(o + 4);
    const name = buf.toString('latin1', o + 8, o + 30).replace(/\0.*$/s, '').toLowerCase();
    const b = o + 32;
    const f = (k) => buf.readFloatLE(b + k * 4);
    const sphere = tag === 'COLL' ? [f(0), f(1), f(2), f(3)] : [f(9), f(6), f(7), f(8)];
    if (name && !into.has(name)) into.set(name, sphere.map((v) => Math.round(v * 1000) / 1000));
    o += 8 + size;
  }
}

function embeddedCol(dff) {
  let o = 12;
  const end = Math.min(dff.length, 12 + dff.readUInt32LE(4));
  while (o + 12 <= end) {
    const type = dff.readUInt32LE(o);
    const size = dff.readUInt32LE(o + 4);
    if (type === 0x253f2fa) {
      const m = new Map();
      readCol(dff.subarray(o + 12, o + 12 + size), m);
      return [...m.values()][0] || null;
    }
    if (type === 3) {
      const inner = dff.subarray(o + 12, o + 12 + size);
      let k = 0;
      while (k + 12 <= inner.length) {
        const t = inner.readUInt32LE(k);
        const z = inner.readUInt32LE(k + 4);
        if (t === 0x253f2fa) {
          const m = new Map();
          readCol(inner.subarray(k + 12, k + 12 + z), m);
          return [...m.values()][0] || null;
        }
        k += 12 + z;
      }
    }
    o += 12 + size;
  }
  return null;
}

function idlePose(gta) {
  const file = join(gta, 'anim', 'ped.ifp');
  if (!existsSync(file)) return null;
  const b = readFileSync(file);
  if (b.toString('latin1', 0, 4) !== 'ANP3') return null;
  let o = 36;
  const n = b.readUInt32LE(32);
  for (let a = 0; a < n; a++) {
    const name = b.toString('latin1', o, o + 24).replace(/\0.*$/s, '').toLowerCase();
    const objs = b.readUInt32LE(o + 24);
    o += 36;
    const pose = {};
    for (let k = 0; k < objs; k++) {
      const type = b.readUInt32LE(o + 24);
      const frames = b.readUInt32LE(o + 28);
      const bone = b.readInt32LE(o + 32);
      o += 36;
      if (frames) pose[bone] = [0, 1, 2, 3].map((i) => Math.round((b.readInt16LE(o + i * 2) / 4096) * 10000) / 10000);
      o += frames * (type === 4 ? 16 : 10);
    }
    if (name === 'idle_stance') return pose;
  }
  return null;
}

function main() {
  const args = process.argv.slice(2);
  const out = args.pop();
  if (!args.length || !out) {
    console.error('uso: node tools/models.mjs <pasta do GTA> [outra pasta do GTA...] <pasta de saída>');
    process.exit(1);
  }
  const cap = 128;
  const models = new Map();
  for (const gta of [...args].reverse()) for (const f of ideFiles(gta)) readIde(f, models);
  const sources = args.flatMap(archives);
  const extra = args.map((g) => join(g, 'models', 'generic', 'vehicle.txd')).find(existsSync);
  const read = (name) => {
    for (const s of sources) {
      const e = s.entries.get(name);
      if (!e) continue;
      const b = Buffer.alloc(e.size);
      readSync(s.fd, b, 0, e.size, e.offset);
      return b;
    }
    return null;
  };
  const cols = new Map();
  for (const src of sources) {
    for (const [name, e] of src.entries) {
      if (!name.endsWith('.col')) continue;
      const b = Buffer.alloc(e.size);
      readSync(src.fd, b, 0, e.size, e.offset);
      readCol(b, cols);
    }
  }
  mkdirSync(join(out, 'dff'), { recursive: true });
  mkdirSync(join(out, 'txd'), { recursive: true });
  const index = {};
  const done = new Set();
  let bytes = 0;
  const people = new Set([...models.values()].filter((m) => m[2] !== 'o').map((m) => m[1]));
  for (const [id, [dff, txd, kind]] of [...models].sort((a, b) => a[0] - b[0])) {
    const d = read(`${dff}.dff`);
    if (!d) continue;
    if (!done.has(`d:${dff}`)) {
      writeFileSync(join(out, 'dff', `${dff}.dff`), d);
      bytes += d.length;
      done.add(`d:${dff}`);
    }
    if (!done.has(`t:${txd}`)) {
      const t = read(`${txd}.txd`);
      if (t) {
        const small = shrinkTxd(t, people.has(txd) ? cap : cap / 2);
        writeFileSync(join(out, 'txd', `${txd}.txd`), small);
        bytes += small.length;
      }
      done.add(`t:${txd}`);
    }
    const col = kind === 'c' ? embeddedCol(d) : cols.get(dff);
    index[id] = col ? [dff, txd, kind, ...col] : kind === 'o' ? [dff, txd] : [dff, txd, kind];
  }
  if (extra) {
    const small = shrinkTxd(readFileSync(extra), cap);
    writeFileSync(join(out, 'txd', 'vehicle.txd'), small);
    bytes += small.length;
  }
  writeFileSync(join(out, 'models.json'), JSON.stringify({ models: index, colors: args.map(carColors).find((c) => c.length) || [], pose: args.map(idlePose).find(Boolean) || null }));
  console.log(`${Object.keys(index).length} modelos, ${(bytes / 1048576).toFixed(1)} MB`);
}

main();
