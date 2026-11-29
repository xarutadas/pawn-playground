import { readDff, readTxd } from './rw.js';

const DEFAULT_BASE = 'https://xarutadas.github.io/pawn-playground-assets/';
const available = typeof document !== 'undefined' && typeof fetch !== 'undefined';
const base = (() => {
  if (!available) return DEFAULT_BASE;
  const q = new URLSearchParams(location.search).get('assets');
  return q ? (q.endsWith('/') ? q : `${q}/`) : DEFAULT_BASE;
})();

export const CAMERA = { fov: 22, pad: 0.05, scale: 1.06, lift: 0.035, ped: 1.1 };

const state = { index: null, indexing: null, models: new Map(), txds: new Map(), out: new Map(), listeners: new Set(), gl: null };

export function onModels(fn) {
  state.listeners.add(fn);
}

const notify = () => state.listeners.forEach((fn) => fn());

function loadIndex() {
  if (!available || state.indexing) return state.indexing;
  state.indexing = fetch(`${base}models.json`)
    .then((r) => (r.ok ? r.json() : null))
    .catch(() => null)
    .then((j) => { state.index = j || { models: {}, colors: [] }; notify(); return state.index; });
  return state.indexing;
}

function loadTxd(name) {
  if (!state.txds.has(name)) {
    state.txds.set(name, fetch(`${base}txd/${name}.txd`)
      .then((r) => (r.ok ? r.arrayBuffer() : null))
      .then((b) => new Map((b ? readTxd(b) : []).map((t) => [t.name.toLowerCase(), t])))
      .catch(() => new Map()));
  }
  return state.txds.get(name);
}

function loadModel(id) {
  if (state.models.has(id)) return state.models.get(id);
  const entry = { ready: false, failed: false, data: null };
  state.models.set(id, entry);
  loadIndex().then(async (index) => {
    const info = index.models[id];
    if (!info) { entry.failed = true; return; }
    const [dff, txd, kind = 'o', r, cx, cy, cz] = info;
    try {
      const buf = await fetch(`${base}dff/${dff}.dff`).then((r) => (r.ok ? r.arrayBuffer() : Promise.reject()));
      const model = readDff(buf);
      const textures = await loadTxd(txd);
      const shared = kind === 'c' ? await loadTxd('vehicle') : new Map();
      entry.data = { model, kind, col: r ? { radius: r, center: [cx, cy, cz] } : null, textures: (name) => textures.get(name) || shared.get(name) || null };
      entry.ready = true;
    } catch {
      entry.failed = true;
    }
    notify();
  });
  return entry;
}

const VS = `
attribute vec3 p; attribute vec3 n; attribute vec2 uv;
uniform mat4 mvp; uniform mat3 nm;
varying vec2 vuv; varying vec3 vn;
void main() { vuv = uv; vn = nm * n; gl_Position = mvp * vec4(p, 1.0); }`;

const FS = `
precision mediump float;
uniform sampler2D tex; uniform vec4 color; uniform float textured;
varying vec2 vuv; varying vec3 vn;
void main() {
  vec4 t = textured > 0.5 ? texture2D(tex, vuv) : vec4(1.0);
  vec4 c = t * color;
  if (c.a < 0.08) discard;
  float l = 0.62 + 0.45 * max(dot(normalize(vn), normalize(vec3(-0.3, 0.8, 0.6))), 0.0);
  gl_FragColor = vec4(c.rgb * l, c.a);
}`;

function context() {
  if (state.gl) return state.gl;
  const canvas = document.createElement('canvas');
  const gl = canvas.getContext('webgl', { premultipliedAlpha: false, preserveDrawingBuffer: true, antialias: true });
  if (!gl) return null;
  const sh = (type, src) => { const s = gl.createShader(type); gl.shaderSource(s, src); gl.compileShader(s); return s; };
  const prog = gl.createProgram();
  gl.attachShader(prog, sh(gl.VERTEX_SHADER, VS));
  gl.attachShader(prog, sh(gl.FRAGMENT_SHADER, FS));
  gl.linkProgram(prog);
  gl.useProgram(prog);
  const loc = (n) => gl.getUniformLocation(prog, n);
  state.gl = {
    gl, canvas,
    attr: { p: gl.getAttribLocation(prog, 'p'), n: gl.getAttribLocation(prog, 'n'), uv: gl.getAttribLocation(prog, 'uv') },
    u: { mvp: loc('mvp'), nm: loc('nm'), color: loc('color'), textured: loc('textured'), tex: loc('tex') },
    textures: new WeakMap(),
    buffers: new WeakMap(),
  };
  return state.gl;
}

function glTexture(ctx, t) {
  const { gl } = ctx;
  let tex = ctx.textures.get(t);
  if (tex) return tex;
  tex = gl.createTexture();
  gl.bindTexture(gl.TEXTURE_2D, tex);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, t.w, t.h, 0, gl.RGBA, gl.UNSIGNED_BYTE, t.rgba);
  const pot = (v) => (v & (v - 1)) === 0;
  if (pot(t.w) && pot(t.h)) {
    gl.generateMipmap(gl.TEXTURE_2D);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.REPEAT);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.REPEAT);
  } else {
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  }
  ctx.textures.set(t, tex);
  return tex;
}

const apply = (m, x, y, z) => [x * m[0] + y * m[3] + z * m[6] + m[9], x * m[1] + y * m[4] + z * m[7] + m[10], x * m[2] + y * m[5] + z * m[8] + m[11]];
const rotate = (m, x, y, z) => [x * m[0] + y * m[3] + z * m[6], x * m[1] + y * m[4] + z * m[7], x * m[2] + y * m[5] + z * m[8]];

const SPECIAL = new Set(['255,175,0', '0,255,200', '185,255,0', '255,60,0']);

function skinned(geo, model, pose) {
  const { index, weights, inverse } = geo.skin;
  const n = geo.positions.length / 3;
  const positions = new Float32Array(n * 3);
  const normals = geo.normals ? new Float32Array(n * 3) : null;
  const mats = model.bones.map((f, b) => {
    const w = pose(f);
    const v = inverse[b];
    const row = (x, y, z, t) => apply(w, x * v[0] + y * v[4] + z * v[8] + t * v[12], x * v[1] + y * v[5] + z * v[9] + t * v[13], x * v[2] + y * v[6] + z * v[10] + t * v[14]).map((q, k) => q - (t ? 0 : w[9 + k]));
    return { at: (x, y, z) => row(x, y, z, 1), dir: (x, y, z) => row(x, y, z, 0) };
  });
  for (let i = 0; i < n; i++) {
    const p = [0, 0, 0];
    const q = [0, 0, 0];
    for (let k = 0; k < 4; k++) {
      const wgt = weights[i * 4 + k];
      if (!wgt) continue;
      const m = mats[index[i * 4 + k]];
      if (!m) continue;
      const a = m.at(geo.positions[i * 3], geo.positions[i * 3 + 1], geo.positions[i * 3 + 2]);
      for (let c = 0; c < 3; c++) p[c] += a[c] * wgt;
      if (normals) {
        const d = m.dir(geo.normals[i * 3], geo.normals[i * 3 + 1], geo.normals[i * 3 + 2]);
        for (let c = 0; c < 3; c++) q[c] += d[c] * wgt;
      }
    }
    positions.set(p, i * 3);
    if (normals) normals.set(q, i * 3);
  }
  return { ...geo, positions, normals };
}

function quatRows([x, y, z, w]) {
  return [
    1 - 2 * (y * y + z * z), 2 * (x * y + z * w), 2 * (x * z - y * w),
    2 * (x * y - z * w), 1 - 2 * (x * x + z * z), 2 * (y * z + x * w),
    2 * (x * z + y * w), 2 * (y * z - x * w), 1 - 2 * (x * x + y * y),
  ];
}

function posed(model, pose) {
  const world = [];
  const at = (i) => {
    if (world[i]) return world[i];
    const f = model.frames[i];
    const local = pose && f.bone !== undefined && pose[f.bone] ? [...quatRows(pose[f.bone]), ...f.local.slice(9, 12)] : f.local;
    const p = f.parent >= 0 ? at(f.parent) : [1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0];
    const mul = (v) => [0, 1, 2].map((k) => v[0] * p[k] + v[1] * p[3 + k] + v[2] * p[6 + k]);
    world[i] = [...mul(local.slice(0, 3)), ...mul(local.slice(3, 6)), ...mul(local.slice(6, 9)), ...mul(local.slice(9, 12)).map((v, k) => v + p[9 + k])];
    return world[i];
  };
  return (i) => (model.frames[i] ? at(i) : [1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0]);
}

function placements(model, kind, pose) {
  const list = [];
  const wheel = model.meshes.find((m) => m.frame === 'wheel');
  for (const m of model.meshes) {
    if (/_(dam|vlo)$/.test(m.frame) || m.frame === 'wheel') continue;
    if (m.geometry.skin && model.bones) {
      list.push({ mesh: { ...m, geometry: skinned(m.geometry, model, posed(model, pose)) }, matrix: pose ? [1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0] : [0, 1, 0, -1, 0, 0, 0, 0, 1, 0, 0, 0], mirror: false });
      continue;
    }
    list.push({ mesh: m, matrix: m.matrix, mirror: false });
  }
  if (kind === 'c' && wheel) {
    for (const f of model.frames) {
      const hit = /^wheel_(l|r)(f|b|m)_dummy$/.exec(f.name);
      if (!hit) continue;
      const t = f.matrix;
      const mirror = hit[1] === 'l';
      list.push({ mesh: wheel, matrix: [mirror ? -1 : 1, 0, 0, 0, 1, 0, 0, 0, 1, t[9], t[10], t[11]], mirror });
    }
  } else if (wheel) list.push({ mesh: wheel, matrix: wheel.matrix, mirror: false });
  return list;
}

function buildBuffers(ctx, entry) {
  let built = ctx.buffers.get(entry);
  if (built) return built;
  const { gl } = ctx;
  const { model, kind, textures } = entry.data;
  const groups = [];
  const lo = [Infinity, Infinity, Infinity];
  const hi = [-Infinity, -Infinity, -Infinity];
  for (const pl of placements(model, kind, state.index?.pose)) {
    const g = pl.mesh.geometry;
    const byMat = new Map();
    for (const [a, b, mat, c] of g.tris) {
      if (!byMat.has(mat)) byMat.set(mat, []);
      byMat.get(mat).push(a, b, c);
    }
    for (const [mat, idx] of byMat) {
      const pos = new Float32Array(idx.length * 3);
      const nor = new Float32Array(idx.length * 3);
      const uv = new Float32Array(idx.length * 2);
      idx.forEach((v, k) => {
        const w = apply(pl.matrix, g.positions[v * 3], g.positions[v * 3 + 1], g.positions[v * 3 + 2]);
        pos.set(w, k * 3);
        for (let i = 0; i < 3; i++) { lo[i] = Math.min(lo[i], w[i]); hi[i] = Math.max(hi[i], w[i]); }
        if (g.normals) nor.set(rotate(pl.matrix, g.normals[v * 3], g.normals[v * 3 + 1], g.normals[v * 3 + 2]), k * 3);
        else nor.set([0, 0, 1], k * 3);
        if (g.uvs) uv.set([g.uvs[v * 2], g.uvs[v * 2 + 1]], k * 2);
      });
      const m = g.materials[mat] || { color: [255, 255, 255, 255], texture: null };
      const key = m.color.slice(0, 3).join(',');
      const role = kind === 'c' ? (key === '60,255,0' ? 1 : key === '255,0,175' ? 2 : SPECIAL.has(key) ? 3 : 0) : 0;
      const t = m.texture ? textures(m.texture) : null;
      const buf = (data) => { const b = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, b); gl.bufferData(gl.ARRAY_BUFFER, data, gl.STATIC_DRAW); return b; };
      groups.push({ count: idx.length, pos: buf(pos), nor: buf(nor), uv: buf(uv), color: m.color, role, texture: t });
    }
  }
  const col = entry.data.col;
  const center = col ? col.center : lo.map((v, i) => (v + hi[i]) / 2);
  const radius = col ? col.radius : (Math.hypot(hi[0] - lo[0], hi[1] - lo[1], hi[2] - lo[2]) / 2 || 1) * (kind === 'p' ? CAMERA.ped : 1);
  built = { groups, center, radius, lift: kind === 'p' ? 0 : CAMERA.lift };
  ctx.buffers.set(entry, built);
  return built;
}

const mat4mul = (a, b) => {
  const o = new Array(16).fill(0);
  for (let r = 0; r < 4; r++) for (let c = 0; c < 4; c++) for (let k = 0; k < 4; k++) o[c * 4 + r] += a[k * 4 + r] * b[c * 4 + k];
  return o;
};

function rotation(rx, ry, rz) {
  const [x, y, z] = [rx, ry, rz].map((d) => (d * Math.PI) / 180);
  const X = [1, 0, 0, 0, 0, Math.cos(x), Math.sin(x), 0, 0, -Math.sin(x), Math.cos(x), 0, 0, 0, 0, 1];
  const Y = [Math.cos(y), 0, -Math.sin(y), 0, 0, 1, 0, 0, Math.sin(y), 0, Math.cos(y), 0, 0, 0, 0, 1];
  const Z = [Math.cos(z), Math.sin(z), 0, 0, -Math.sin(z), Math.cos(z), 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
  return mat4mul(Z, mat4mul(Y, X));
}

function render(ctx, built, td, size, colors) {
  const { gl, canvas, attr, u } = ctx;
  if (canvas.width !== size) { canvas.width = size; canvas.height = size; }
  gl.viewport(0, 0, size, size);
  gl.clearColor(0, 0, 0, 0);
  gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
  gl.enable(gl.DEPTH_TEST);
  gl.enable(gl.BLEND);
  gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
  const { center, radius } = built;
  const fov = (CAMERA.fov * Math.PI) / 180;
  const dist = ((radius + CAMERA.pad) / Math.sin(fov / 2) / CAMERA.scale) / Math.max(0.05, td.zoom || 1);
  const f = 1 / Math.tan(fov / 2);
  const near = Math.max(0.01, dist - radius * 4);
  const far = dist + radius * 4;
  const P = [f, 0, 0, 0, 0, f, 0, 0, 0, 0, (far + near) / (near - far), -1, 0, 0, (2 * far * near) / (near - far), 0];
  const view = [-1, 0, 0, 0, 0, 0, 1, 0, 0, 1, 0, 0, 0, -built.lift * 2 * dist * Math.tan(fov / 2), -dist, 1];
  const T = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, -center[0], -center[1], -center[2], 1];
  const R = rotation(td.rotX || 0, td.rotY || 0, td.rotZ || 0);
  const model = mat4mul(R, T);
  const mvp = mat4mul(P, mat4mul(view, model));
  gl.uniformMatrix4fv(u.mvp, false, new Float32Array(mvp));
  gl.uniformMatrix3fv(u.nm, false, new Float32Array([R[0], R[1], R[2], R[4], R[5], R[6], R[8], R[9], R[10]]));
  gl.uniform1i(u.tex, 0);
  const pick = (i) => (colors[((i % colors.length) + colors.length) % colors.length] || [255, 255, 255]);
  for (const g of built.groups) {
    let c = g.color;
    if (g.role === 1) c = [...pick(td.vc1 < 0 ? 1 : td.vc1), 255];
    else if (g.role === 2) c = [...pick(td.vc2 < 0 ? 1 : td.vc2), 255];
    else if (g.role === 3) c = [30, 30, 30, 255];
    gl.uniform4f(u.color, c[0] / 255, c[1] / 255, c[2] / 255, c[3] / 255);
    if (g.texture) {
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, glTexture(ctx, g.texture));
      gl.uniform1f(u.textured, 1);
    } else gl.uniform1f(u.textured, 0);
    for (const [name, b, n] of [['p', g.pos, 3], ['n', g.nor, 3], ['uv', g.uv, 2]]) {
      gl.bindBuffer(gl.ARRAY_BUFFER, b);
      gl.enableVertexAttribArray(attr[name]);
      gl.vertexAttribPointer(attr[name], n, gl.FLOAT, false, 0, 0);
    }
    gl.drawArrays(gl.TRIANGLES, 0, g.count);
  }
  const out = document.createElement('canvas');
  out.width = size;
  out.height = size;
  out.getContext('2d').drawImage(canvas, 0, 0);
  return out;
}

export function modelPreview(td, px) {
  if (!available) return null;
  const id = td.model | 0;
  const entry = loadModel(id);
  if (!entry.ready) return null;
  const size = Math.min(512, Math.max(32, 2 ** Math.ceil(Math.log2(Math.max(1, px)))));
  const key = [id, td.rotX, td.rotY, td.rotZ, td.zoom, td.vc1, td.vc2, size, CAMERA.fov, CAMERA.pad, CAMERA.scale, CAMERA.lift, CAMERA.ped].join('|');
  let out = state.out.get(key);
  if (out) return out;
  const ctx = context();
  if (!ctx) return null;
  out = render(ctx, buildBuffers(ctx, entry), td, size, state.index?.colors || []);
  if (state.out.size > 300) state.out.clear();
  state.out.set(key, out);
  return out;
}

export function clearPreviews() {
  state.out.clear();
}

export function modelState(id) {
  const e = state.models.get(id | 0);
  return e ? (e.ready ? 'ready' : e.failed ? 'failed' : 'loading') : 'none';
}
