const latin1 = (u8, start, end) => {
  let s = '';
  for (let i = start; i < end && u8[i]; i++) s += String.fromCharCode(u8[i]);
  return s;
};

const c565 = (v) => [((v >> 11) & 31) * 255 / 31, ((v >> 5) & 63) * 255 / 63, (v & 31) * 255 / 31];

function dxt(u8, dv, start, w, h, kind) {
  const out = new Uint8Array(w * h * 4);
  const block = kind === 1 ? 8 : 16;
  const alpha = new Array(16);
  let p = start;
  for (let by = 0; by < h; by += 4) {
    for (let bx = 0; bx < w; bx += 4) {
      alpha.fill(255);
      let o = p;
      if (kind === 3) {
        for (let i = 0; i < 8; i++) { alpha[i * 2] = (u8[o + i] & 15) * 17; alpha[i * 2 + 1] = (u8[o + i] >> 4) * 17; }
        o += 8;
      } else if (kind === 5) {
        const a0 = u8[o];
        const a1 = u8[o + 1];
        const pal = [a0, a1];
        if (a0 > a1) for (let i = 1; i < 7; i++) pal.push(((7 - i) * a0 + i * a1) / 7);
        else { for (let i = 1; i < 5; i++) pal.push(((5 - i) * a0 + i * a1) / 5); pal.push(0, 255); }
        const lo = u8[o + 2] | (u8[o + 3] << 8) | (u8[o + 4] << 16);
        const hi = u8[o + 5] | (u8[o + 6] << 8) | (u8[o + 7] << 16);
        for (let i = 0; i < 16; i++) alpha[i] = pal[i < 8 ? (lo >> (3 * i)) & 7 : (hi >> (3 * (i - 8))) & 7];
        o += 8;
      }
      const v0 = u8[o] | (u8[o + 1] << 8);
      const v1 = u8[o + 2] | (u8[o + 3] << 8);
      const a = c565(v0);
      const b = c565(v1);
      const cols = [[...a, 255], [...b, 255]];
      if (kind !== 1 || v0 > v1) cols.push([0, 1, 2].map((i) => (2 * a[i] + b[i]) / 3).concat(255), [0, 1, 2].map((i) => (a[i] + 2 * b[i]) / 3).concat(255));
      else cols.push([0, 1, 2].map((i) => (a[i] + b[i]) / 2).concat(255), [0, 0, 0, 0]);
      const idx = dv.getUint32(o + 4, true);
      for (let i = 0; i < 16; i++) {
        const x = bx + (i & 3);
        const y = by + (i >> 2);
        if (x >= w || y >= h) continue;
        const c = cols[(idx >>> (2 * i)) & 3];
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

function plain(u8, dv, start, w, h, fmt, palette) {
  const out = new Uint8Array(w * h * 4);
  for (let i = 0; i < w * h; i++) {
    const q = i * 4;
    if (palette) {
      const k = (palette.bits === 8 ? u8[start + i] : (u8[start + (i >> 1)] >> ((i & 1) * 4)) & 15) * 4;
      out[q] = u8[palette.at + k]; out[q + 1] = u8[palette.at + k + 1]; out[q + 2] = u8[palette.at + k + 2]; out[q + 3] = u8[palette.at + k + 3];
    } else if (fmt === 0x500 || fmt === 0x600) {
      const s = start + i * 4;
      out[q] = u8[s + 2]; out[q + 1] = u8[s + 1]; out[q + 2] = u8[s]; out[q + 3] = fmt === 0x600 ? 255 : u8[s + 3];
    } else if (fmt === 0x200) {
      const [r, g, b] = c565(dv.getUint16(start + i * 2, true));
      out[q] = r; out[q + 1] = g; out[q + 2] = b; out[q + 3] = 255;
    } else if (fmt === 0x100 || fmt === 0xa00) {
      const v = dv.getUint16(start + i * 2, true);
      out[q] = ((v >> 10) & 31) * 255 / 31; out[q + 1] = ((v >> 5) & 31) * 255 / 31; out[q + 2] = (v & 31) * 255 / 31; out[q + 3] = fmt === 0xa00 || v & 0x8000 ? 255 : 0;
    } else if (fmt === 0x300) {
      const v = dv.getUint16(start + i * 2, true);
      out[q] = ((v >> 8) & 15) * 17; out[q + 1] = ((v >> 4) & 15) * 17; out[q + 2] = (v & 15) * 17; out[q + 3] = (v >> 12) * 17;
    } else if (fmt === 0x400) {
      out[q] = out[q + 1] = out[q + 2] = u8[start + i]; out[q + 3] = 255;
    }
  }
  return out;
}

const FOURCC = { 0x31545844: 1, 0x33545844: 3, 0x35545844: 5 };

const view = (buf) => {
  const u8 = buf instanceof Uint8Array ? buf : new Uint8Array(buf);
  return { u8, dv: new DataView(u8.buffer, u8.byteOffset, u8.byteLength) };
};

export function readTxd(buf) {
  const { u8, dv } = view(buf);
  const textures = [];
  const walk = (start, end) => {
    let o = start;
    while (o + 12 <= end) {
      const type = dv.getUint32(o, true);
      const size = dv.getUint32(o + 4, true);
      const body = o + 12;
      if (type === 0x16) walk(body, body + size);
      else if (type === 0x15) {
        const s = body + 12;
        const platform = dv.getUint32(s, true);
        const name = latin1(u8, s + 8, s + 40);
        const raster = dv.getUint32(s + 72, true);
        const d3d = dv.getUint32(s + 76, true);
        const w = dv.getUint16(s + 80, true);
        const h = dv.getUint16(s + 82, true);
        const depth = u8[s + 84];
        const flags = u8[s + 87];
        let p = s + 88;
        let palette = null;
        if (raster & 0x2000) { palette = { bits: 8, at: p }; p += 1024; }
        else if (raster & 0x4000) { palette = { bits: 4, at: p }; p += 64; }
        const four = platform === 9 ? FOURCC[d3d] : ([1, 3, 5].includes(flags) ? flags : 0);
        let rgba = null;
        if (four) rgba = dxt(u8, dv, p + 4, w, h, four);
        else if (palette || depth >= 8) rgba = plain(u8, dv, p + 4, w, h, raster & 0xf00, palette);
        if (rgba) textures.push({ name, w, h, rgba });
      }
      o = body + size;
    }
  };
  walk(0, u8.length);
  return textures;
}

export function readImg(buf) {
  const { u8, dv } = view(buf);
  if (latin1(u8, 0, 4) !== 'VER2') return [];
  const n = dv.getUint32(4, true);
  const entries = [];
  for (let i = 0; i < n; i++) {
    const o = 8 + i * 32;
    const sectors = dv.getUint16(o + 6, true) || dv.getUint16(o + 4, true);
    entries.push({ offset: dv.getUint32(o, true) * 2048, size: sectors * 2048, name: latin1(u8, o + 8, o + 32).toLowerCase() });
  }
  return entries;
}

function children(dv, start, end) {
  const list = [];
  let o = start;
  while (o + 12 <= end) {
    const type = dv.getUint32(o, true);
    const size = dv.getUint32(o + 4, true);
    if (size > end - o - 12) break;
    list.push({ type, start: o + 12, end: o + 12 + size });
    o += 12 + size;
  }
  return list;
}

function readGeometry(u8, dv, c) {
  const parts = children(dv, c.start, c.end);
  const st = parts.find((p) => p.type === 1);
  let o = st.start;
  const flags = dv.getUint32(o, true);
  const numTris = dv.getUint32(o + 4, true);
  const numVerts = dv.getUint32(o + 8, true);
  o += 16;
  const native = (flags >> 24) & 255;
  let numUV = (flags >> 16) & 255;
  if (!numUV) numUV = flags & 0x80 ? 2 : flags & 4 ? 1 : 0;
  const geo = { colors: null, uvs: null, tris: [], positions: null, normals: null, sphere: null, materials: [] };
  if (native) return geo;
  if (flags & 8) { geo.colors = u8.slice(o, o + numVerts * 4); o += numVerts * 4; }
  if (numUV) {
    geo.uvs = new Float32Array(numVerts * 2);
    for (let i = 0; i < numVerts * 2; i++) geo.uvs[i] = dv.getFloat32(o + i * 4, true);
    o += numVerts * 8 * numUV;
  }
  for (let i = 0; i < numTris; i++) {
    const t = o + i * 8;
    geo.tris.push([dv.getUint16(t + 2, true), dv.getUint16(t, true), dv.getUint16(t + 4, true), dv.getUint16(t + 6, true)]);
  }
  o += numTris * 8;
  geo.sphere = [0, 1, 2, 3].map((k) => dv.getFloat32(o + k * 4, true));
  const hasVerts = dv.getUint32(o + 16, true);
  const hasNormals = dv.getUint32(o + 20, true);
  o += 24;
  if (hasVerts) {
    geo.positions = new Float32Array(numVerts * 3);
    for (let i = 0; i < numVerts * 3; i++) geo.positions[i] = dv.getFloat32(o + i * 4, true);
    o += numVerts * 12;
  }
  if (hasNormals) {
    geo.normals = new Float32Array(numVerts * 3);
    for (let i = 0; i < numVerts * 3; i++) geo.normals[i] = dv.getFloat32(o + i * 4, true);
  }
  const ml = parts.find((p) => p.type === 8);
  if (ml) {
    const mats = children(dv, ml.start, ml.end).filter((p) => p.type === 7);
    for (const m of mats) {
      const mp = children(dv, m.start, m.end);
      const ms = mp.find((p) => p.type === 1);
      const color = [u8[ms.start + 4], u8[ms.start + 5], u8[ms.start + 6], u8[ms.start + 7]];
      let texture = null;
      const tex = mp.find((p) => p.type === 6);
      if (tex) {
        const strs = children(dv, tex.start, tex.end).filter((p) => p.type === 2);
        if (strs[0]) texture = latin1(u8, strs[0].start, strs[0].end).toLowerCase();
      }
      geo.materials.push({ color, texture });
    }
  }
  const gext = parts.find((p) => p.type === 3);
  const skin = gext && children(dv, gext.start, gext.end).find((p) => p.type === 0x116);
  if (skin) {
    let k = skin.start;
    const bones = u8[k];
    const used = u8[k + 1];
    k += 4 + used;
    const index = u8.slice(k, k + numVerts * 4);
    k += numVerts * 4;
    const weights = new Float32Array(numVerts * 4);
    for (let i = 0; i < numVerts * 4; i++) weights[i] = dv.getFloat32(k + i * 4, true);
    k += numVerts * 16;
    const inverse = [];
    for (let b = 0; b < bones; b++) {
      const m = [];
      for (let i = 0; i < 16; i++) m.push(dv.getFloat32(k + i * 4, true));
      inverse.push(m);
      k += 64;
    }
    geo.skin = { index, weights, inverse };
  }
  if (!geo.tris.length) {
    const ext = gext;
    const bin = ext && children(dv, ext.start, ext.end).find((p) => p.type === 0x50e);
    if (bin) {
      let b = bin.start;
      const strip = dv.getUint32(b, true) === 1;
      const splits = dv.getUint32(b + 4, true);
      b += 12;
      for (let s = 0; s < splits; s++) {
        const n = dv.getUint32(b, true);
        const mat = dv.getUint32(b + 4, true);
        const idx = [];
        for (let k = 0; k < n; k++) idx.push(dv.getUint32(b + 8 + k * 4, true));
        b += 8 + n * 4;
        if (strip) {
          for (let k = 0; k + 2 < n; k++) {
            const [x, y, z] = k & 1 ? [idx[k + 1], idx[k], idx[k + 2]] : [idx[k], idx[k + 1], idx[k + 2]];
            if (x !== y && y !== z && x !== z) geo.tris.push([x, y, mat, z]);
          }
        } else for (let k = 0; k + 2 < n; k += 3) geo.tris.push([idx[k], idx[k + 1], mat, idx[k + 2]]);
      }
    }
  }
  return geo;
}

export function readDff(buf) {
  const { u8, dv } = view(buf);
  const top = children(dv, 0, u8.length).find((c) => c.type === 0x10);
  if (!top) return null;
  const parts = children(dv, top.start, top.end);
  const frames = [];
  let hierarchy = null;
  const fl = parts.find((p) => p.type === 0x0e);
  if (fl) {
    const fp = children(dv, fl.start, fl.end);
    const st = fp.find((p) => p.type === 1);
    const n = dv.getUint32(st.start, true);
    for (let i = 0; i < n; i++) {
      const o = st.start + 4 + i * 56;
      const m = [];
      for (let k = 0; k < 12; k++) m.push(dv.getFloat32(o + k * 4, true));
      frames.push({ m, parent: dv.getInt32(o + 48, true), name: '' });
    }
    fp.filter((p) => p.type === 3).forEach((ext, i) => {
      const kids = children(dv, ext.start, ext.end);
      const nm = kids.find((p) => p.type === 0x253f2fe);
      if (nm && frames[i]) frames[i].name = latin1(u8, nm.start, nm.end).trim().toLowerCase();
      const ha = kids.find((p) => p.type === 0x11e);
      if (ha && frames[i]) {
        frames[i].bone = dv.getUint32(ha.start + 4, true);
        const n = dv.getUint32(ha.start + 8, true);
        if (n) {
          hierarchy = [];
          for (let b = 0; b < n; b++) hierarchy.push(dv.getUint32(ha.start + 20 + b * 12, true));
        }
      }
    });
  }
  const gl = parts.find((p) => p.type === 0x1a);
  const geometries = gl ? children(dv, gl.start, gl.end).filter((p) => p.type === 0x0f).map((g) => readGeometry(u8, dv, g)) : [];
  const atomics = parts.filter((p) => p.type === 0x14).map((a) => {
    const st = children(dv, a.start, a.end).find((p) => p.type === 1);
    return { frame: dv.getUint32(st.start, true), geometry: dv.getUint32(st.start + 4, true) };
  });
  const world = frames.map(() => null);
  const worldOf = (i) => {
    if (i < 0 || !frames[i]) return [1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0];
    if (world[i]) return world[i];
    const f = frames[i].m;
    const p = worldOf(frames[i].parent);
    const mul = (v) => [0, 1, 2].map((k) => v[0] * p[k] + v[1] * p[3 + k] + v[2] * p[6 + k]);
    const r = mul(f.slice(0, 3));
    const u = mul(f.slice(3, 6));
    const a = mul(f.slice(6, 9));
    const t = mul(f.slice(9, 12)).map((v, k) => v + p[9 + k]);
    world[i] = [...r, ...u, ...a, ...t];
    return world[i];
  };
  return {
    frames: frames.map((f, i) => ({ name: f.name, parent: f.parent, local: f.m, bone: f.bone, matrix: worldOf(i) })),
    bones: hierarchy ? hierarchy.map((id) => frames.findIndex((f) => f.bone === id)) : null,
    meshes: atomics.map((a) => ({ geometry: geometries[a.geometry], matrix: worldOf(a.frame), frame: frames[a.frame]?.name || '' })).filter((m) => m.geometry?.positions),
  };
}
