import { readFileSync, writeFileSync, mkdirSync, readdirSync, existsSync } from 'node:fs';
import { join, basename, extname } from 'node:path';
import { deflateSync } from 'node:zlib';
import { readTxd } from '../web/rw.js';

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
  for (let y = 0; y < height; y++) raw.set(rgba.subarray(y * width * 4, (y + 1) * width * 4), y * (width * 4 + 1) + 1);
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', head), chunk('IDAT', deflateSync(raw, { level: 9 })), chunk('IEND', Buffer.alloc(0))]);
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
