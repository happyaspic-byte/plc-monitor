// Base CAD geometry for `make models`. The Blender pass adds equipment details,
// finishes and occlusion before publication. Local Y-up units, with roots
// positioned on the same floor plan as the browser for editing in Blender.
import {mkdirSync, writeFileSync} from 'node:fs';
import {dirname, resolve} from 'node:path';
import {MACHINE_SPECS} from '../internal/web/static/machine-layout.js';

const ACCENT = 'machine-accent';
const mats = Object.freeze({
  steel: 'painted-blue-steel',
  steelDark: 'deep-blue-steel',
  steelLight: 'galvanized-steel',
  bright: 'machined-steel',
  iron: 'cast-iron',
  rubber: 'rubber',
  wood: 'pallet-wood',
  kraft: 'kraft-carton',
  kraftLight: 'light-kraft',
  carton: 'neutral-carton',
  tote: 'blue-tote',
  yellow: 'safety-yellow',
  screen: 'hmi-glass',
});

// Only machine-accent is replaced at runtime, per machine ID.
const MATERIAL_SPECS = [
  ['painted-blue-steel', {color: 0x4d7396, roughness: 0.42, metalness: 0.48}],
  ['deep-blue-steel', {color: 0x2d4a65, roughness: 0.46, metalness: 0.5}],
  ['galvanized-steel', {color: 0x9eb3c6, roughness: 0.36, metalness: 0.64}],
  ['machined-steel', {color: 0xd4e0ea, roughness: 0.28, metalness: 0.76}],
  ['cast-iron', {color: 0x273746, roughness: 0.6, metalness: 0.58}],
  ['rubber', {color: 0x1a222b, roughness: 0.88, metalness: 0.04}],
  ['pallet-wood', {color: 0x987956, roughness: 0.84, metalness: 0.02}],
  ['kraft-carton', {color: 0xbc8d58, roughness: 0.82, metalness: 0.02}],
  ['light-kraft', {color: 0xd3ad7a, roughness: 0.84, metalness: 0.02}],
  ['neutral-carton', {color: 0xd8d5ca, roughness: 0.8, metalness: 0.03}],
  ['blue-tote', {color: 0x688ba9, roughness: 0.55, metalness: 0.08}],
  ['safety-yellow', {color: 0xd7a52d, roughness: 0.5, metalness: 0.16}],
  ['hmi-glass', {color: 0x17334a, roughness: 0.16, metalness: 0.35, emissive: 0x0a2235, emissiveIntensity: 0.35}],
  [ACCENT, {color: 0x4b96ed, roughness: 0.3, metalness: 0.3, emissive: 0x1b5fae, emissiveIntensity: 0.65, role: 'accent'}],
];

// ---------------------------------------------------------------------------
// Small dependency-free geometry kernel. Every primitive is indexed.
// ---------------------------------------------------------------------------

const TAU = Math.PI * 2;

function rotateVec(q, x, y, z) {
  const tx = 2 * (q.y * z - q.z * y);
  const ty = 2 * (q.z * x - q.x * z);
  const tz = 2 * (q.x * y - q.y * x);
  return [
    x + q.w * tx + (q.y * tz - q.z * ty),
    y + q.w * ty + (q.z * tx - q.x * tz),
    z + q.w * tz + (q.x * ty - q.y * tx),
  ];
}

function quatFromEuler(rx, ry, rz) {
  const c1 = Math.cos(rx / 2), c2 = Math.cos(ry / 2), c3 = Math.cos(rz / 2);
  const s1 = Math.sin(rx / 2), s2 = Math.sin(ry / 2), s3 = Math.sin(rz / 2);
  return {
    x: s1 * c2 * c3 + c1 * s2 * s3,
    y: c1 * s2 * c3 - s1 * c2 * s3,
    z: c1 * c2 * s3 + s1 * s2 * c3,
    w: c1 * c2 * c3 - s1 * s2 * s3,
  };
}

function quatFromUnitVectors(ax, ay, az, bx, by, bz) {
  const dot = ax * bx + ay * by + az * bz;
  if (dot < -0.999999) {
    // 180 degrees around an axis perpendicular to a.
    if (Math.abs(ax) < 0.9) return {x: 0, y: -az, z: ay, w: 0};
    return {x: az, y: 0, z: -ax, w: 0};
  }
  const cx = ay * bz - az * by;
  const cy = az * bx - ax * bz;
  const cz = ax * by - ay * bx;
  const w = 1 + dot;
  const len = Math.hypot(cx, cy, cz, w) || 1;
  return {x: cx / len, y: cy / len, z: cz / len, w: w / len};
}

const IDENTITY = {x: 0, y: 0, z: 0, w: 1};

function makeUnitBox() {
  const pos = [], nor = [], uv = [], index = [];
  const faces = [
    {n: [1, 0, 0], u: [0, 0, -1], v: [0, 1, 0]},
    {n: [-1, 0, 0], u: [0, 0, 1], v: [0, 1, 0]},
    {n: [0, 1, 0], u: [0, 0, 1], v: [1, 0, 0]},
    {n: [0, -1, 0], u: [1, 0, 0], v: [0, 0, 1]},
    {n: [0, 0, 1], u: [1, 0, 0], v: [0, 1, 0]},
    {n: [0, 0, -1], u: [-1, 0, 0], v: [0, 1, 0]},
  ];
  const corners = [[-0.5, -0.5], [0.5, -0.5], [0.5, 0.5], [-0.5, 0.5]];
  for (const f of faces) {
    const base = pos.length / 3;
    for (const [s, t] of corners) {
      pos.push(
        f.n[0] * 0.5 + f.u[0] * s + f.v[0] * t,
        f.n[1] * 0.5 + f.u[1] * s + f.v[1] * t,
        f.n[2] * 0.5 + f.u[2] * s + f.v[2] * t,
      );
      nor.push(f.n[0], f.n[1], f.n[2]);
      uv.push(s + 0.5, t + 0.5);
    }
    index.push(base, base + 1, base + 2, base, base + 2, base + 3);
  }
  return {
    position: new Float32Array(pos),
    normal: new Float32Array(nor),
    uv: new Float32Array(uv),
    index: new Uint32Array(index),
  };
}

function makeUnitSphere(widthSegments = 16, heightSegments = 10) {
  const pos = [], nor = [], uv = [], index = [];
  const grid = [];
  for (let iy = 0; iy <= heightSegments; iy++) {
    const row = [];
    const v = iy / heightSegments;
    const theta = v * Math.PI;
    const sinT = Math.sin(theta), cosT = Math.cos(theta);
    for (let ix = 0; ix <= widthSegments; ix++) {
      const u = ix / widthSegments;
      const phi = u * TAU;
      const x = -Math.cos(phi) * sinT;
      const y = cosT;
      const z = Math.sin(phi) * sinT;
      row.push(pos.length / 3);
      pos.push(x, y, z);
      nor.push(x, y, z);
      uv.push(u, 1 - v);
    }
    grid.push(row);
  }
  for (let iy = 0; iy < heightSegments; iy++) {
    for (let ix = 0; ix < widthSegments; ix++) {
      const a = grid[iy][ix + 1];
      const b = grid[iy][ix];
      const c = grid[iy + 1][ix];
      const d = grid[iy + 1][ix + 1];
      if (iy !== 0) index.push(a, b, d);
      if (iy !== heightSegments - 1) index.push(b, c, d);
    }
  }
  return {
    position: new Float32Array(pos),
    normal: new Float32Array(nor),
    uv: new Float32Array(uv),
    index: new Uint32Array(index),
  };
}

function makeUnitCylinder(segments) {
  const pos = [], nor = [], uv = [], index = [];
  // Side wall.
  for (let i = 0; i <= segments; i++) {
    const u = i / segments;
    const theta = u * TAU;
    const sx = Math.sin(theta), cz = Math.cos(theta);
    pos.push(sx, 0.5, cz, sx, -0.5, cz);
    nor.push(sx, 0, cz, sx, 0, cz);
    uv.push(u, 1, u, 0);
  }
  for (let i = 0; i < segments; i++) {
    const ti = i * 2, bi = i * 2 + 1, tn = (i + 1) * 2, bn = (i + 1) * 2 + 1;
    index.push(ti, bi, bn, ti, bn, tn);
  }
  // Top cap (+Y).
  const topCenter = pos.length / 3;
  pos.push(0, 0.5, 0); nor.push(0, 1, 0); uv.push(0.5, 0.5);
  const topStart = pos.length / 3;
  for (let i = 0; i < segments; i++) {
    const theta = (i / segments) * TAU;
    const sx = Math.sin(theta), cz = Math.cos(theta);
    pos.push(sx, 0.5, cz); nor.push(0, 1, 0); uv.push(0.5 + sx * 0.5, 0.5 + cz * 0.5);
  }
  for (let i = 0; i < segments; i++) {
    index.push(topCenter, topStart + i, topStart + ((i + 1) % segments));
  }
  // Bottom cap (-Y).
  const bottomCenter = pos.length / 3;
  pos.push(0, -0.5, 0); nor.push(0, -1, 0); uv.push(0.5, 0.5);
  const bottomStart = pos.length / 3;
  for (let i = 0; i < segments; i++) {
    const theta = (i / segments) * TAU;
    const sx = Math.sin(theta), cz = Math.cos(theta);
    pos.push(sx, -0.5, cz); nor.push(0, -1, 0); uv.push(0.5 - sx * 0.5, 0.5 + cz * 0.5);
  }
  for (let i = 0; i < segments; i++) {
    index.push(bottomCenter, bottomStart + ((i + 1) % segments), bottomStart + i);
  }
  return {
    position: new Float32Array(pos),
    normal: new Float32Array(nor),
    uv: new Float32Array(uv),
    index: new Uint32Array(index),
  };
}

const UNIT_BOX = makeUnitBox();
const UNIT_SPHERE = makeUnitSphere(16, 10);
const CYLINDERS = new Map();
function unitCylinder(segments) {
  let geometry = CYLINDERS.get(segments);
  if (!geometry) {
    geometry = makeUnitCylinder(segments);
    CYLINDERS.set(segments, geometry);
  }
  return geometry;
}

const BEVELS = new Map();
function bevelBoxGeometry(w, h, d, radius, segments = 2) {
  const key = `${w.toFixed(4)}|${h.toFixed(4)}|${d.toFixed(4)}|${radius.toFixed(4)}|${segments}`;
  let geometry = BEVELS.get(key);
  if (geometry) return geometry;

  const r = Math.min(radius, w * 0.24, h * 0.24, d * 0.24);
  const hw = w / 2, hh = h / 2, hd = d / 2;
  const cs = 3;
  const N = 4 * (cs + 1);
  const rings = [];
  // Bottom bevel: flat face ring -> outer wall ring.
  for (let i = 0; i <= segments; i++) {
    const phi = (i / segments) * Math.PI / 2;
    rings.push({
      inset: r * (1 - Math.sin(phi)),
      z: -hd + r * (1 - Math.cos(phi)),
      sign: -1,
      phi,
    });
  }
  // Top bevel: outer wall ring -> flat face ring.
  for (let i = 0; i <= segments; i++) {
    const phi = (Math.PI / 2) * (1 - i / segments);
    rings.push({
      inset: r * (1 - Math.sin(phi)),
      z: hd - r * (1 - Math.cos(phi)),
      sign: 1,
      phi,
    });
  }

  const pos = [], nor = [], uv = [], index = [];
  for (const ring of rings) {
    const Rc = Math.max(r - ring.inset, 0.01);
    const bx = hw - ring.inset - Rc;
    const by = hh - ring.inset - Rc;
    const corners = [
      {cx: bx, cy: -by, a0: -Math.PI / 2, a1: 0},
      {cx: bx, cy: by, a0: 0, a1: Math.PI / 2},
      {cx: -bx, cy: by, a0: Math.PI / 2, a1: Math.PI},
      {cx: -bx, cy: -by, a0: Math.PI, a1: Math.PI * 1.5},
    ];
    const sinP = Math.sin(ring.phi), cosP = Math.cos(ring.phi);
    for (const c of corners) {
      for (let j = 0; j <= cs; j++) {
        const a = c.a0 + (c.a1 - c.a0) * (j / cs);
        const ca = Math.cos(a), sa = Math.sin(a);
        const x = c.cx + Rc * ca;
        const y = c.cy + Rc * sa;
        pos.push(x, y, ring.z);
        const nx = ca * sinP, ny = sa * sinP, nz = ring.sign * cosP;
        const len = Math.hypot(nx, ny, nz) || 1;
        nor.push(nx / len, ny / len, nz / len);
        uv.push(x / w + 0.5, y / h + 0.5);
      }
    }
  }
  const bottomCenter = pos.length / 3;
  pos.push(0, 0, -hd); nor.push(0, 0, -1); uv.push(0.5, 0.5);
  const topCenter = pos.length / 3;
  pos.push(0, 0, hd); nor.push(0, 0, 1); uv.push(0.5, 0.5);

  for (let k = 0; k < rings.length - 1; k++) {
    for (let i = 0; i < N; i++) {
      const i2 = (i + 1) % N;
      const l0 = k * N + i, l1 = k * N + i2;
      const u0 = (k + 1) * N + i, u1 = (k + 1) * N + i2;
      index.push(l0, l1, u1, l0, u1, u0);
    }
  }
  const last = (rings.length - 1) * N;
  for (let i = 0; i < N; i++) {
    const i2 = (i + 1) % N;
    index.push(bottomCenter, i2, i);
    index.push(topCenter, last + i, last + i2);
  }
  geometry = {
    position: new Float32Array(pos),
    normal: new Float32Array(nor),
    uv: new Float32Array(uv),
    index: new Uint32Array(index),
  };
  BEVELS.set(key, geometry);
  return geometry;
}

// ---------------------------------------------------------------------------
// Merged indexed builder: one bucket per material per node part.
// ---------------------------------------------------------------------------

class Builder {
  constructor() {
    this.buckets = new Map();
  }

  _bucket(material) {
    let bucket = this.buckets.get(material);
    if (!bucket) {
      bucket = {position: [], normal: [], uv: [], index: []};
      this.buckets.set(material, bucket);
    }
    return bucket;
  }

  addRaw(geometry, material, tx, ty, tz, q, sx, sy, sz) {
    const bucket = this._bucket(material);
    const base = bucket.position.length / 3;
    const pos = geometry.position, nor = geometry.normal, uv = geometry.uv, idx = geometry.index;
    const isx = 1 / sx, isy = 1 / sy, isz = 1 / sz;
    for (let i = 0, j = 0; i < pos.length; i += 3, j += 2) {
      const p = rotateVec(q, pos[i] * sx, pos[i + 1] * sy, pos[i + 2] * sz);
      bucket.position.push(p[0] + tx, p[1] + ty, p[2] + tz);
      const n = rotateVec(q, nor[i] * isx, nor[i + 1] * isy, nor[i + 2] * isz);
      const len = Math.hypot(n[0], n[1], n[2]) || 1;
      bucket.normal.push(n[0] / len, n[1] / len, n[2] / len);
      bucket.uv.push(uv[j], uv[j + 1]);
    }
    for (let i = 0; i < idx.length; i++) bucket.index.push(base + idx[i]);
  }

  box(material, w, h, d, x, y, z, rx = 0, ry = 0, rz = 0) {
    const q = rx || ry || rz ? quatFromEuler(rx, ry, rz) : IDENTITY;
    this.addRaw(UNIT_BOX, material, x, y, z, q, w, h, d);
  }

  cyl(material, radius, height, x, y, z, segments = 12, rx = 0, ry = 0, rz = 0) {
    const q = rx || ry || rz ? quatFromEuler(rx, ry, rz) : IDENTITY;
    this.addRaw(unitCylinder(segments), material, x, y, z, q, radius, height, radius);
  }

  ball(material, radius, x, y, z, squash = 1) {
    this.addRaw(UNIT_SPHERE, material, x, y, z, IDENTITY, radius, radius * squash, radius);
  }

  beam(material, ax, ay, az, bx, by, bz, width, depth) {
    const dx = bx - ax, dy = by - ay, dz = bz - az;
    const length = Math.hypot(dx, dy, dz);
    if (length < 1e-4) return;
    const q = quatFromUnitVectors(0, 1, 0, dx / length, dy / length, dz / length);
    this.addRaw(UNIT_BOX, material, (ax + bx) / 2, (ay + by) / 2, (az + bz) / 2, q, width, length, depth);
  }

  flatBar(material, x1, z1, x2, z2, y, width, height) {
    const dx = x2 - x1, dz = z2 - z1;
    const length = Math.hypot(dx, dz);
    this.box(material, length, height, width, (x1 + x2) / 2, y, (z1 + z2) / 2, 0, Math.atan2(-dz, dx), 0);
  }

  bevel(material, w, h, d, radius, x, y, z, rx = 0, ry = 0, rz = 0, segments = 2) {
    const geometry = bevelBoxGeometry(w, h, d, radius, segments);
    const q = rx || ry || rz ? quatFromEuler(rx, ry, rz) : IDENTITY;
    this.addRaw(geometry, material, x, y, z, q, 1, 1, 1);
  }

  finish() {
    const out = [];
    for (const [material, b] of this.buckets) {
      if (!b.position.length) continue;
      out.push({
        material,
        positions: new Float32Array(b.position),
        normals: new Float32Array(b.normal),
        uvs: new Float32Array(b.uv),
        indices: new Uint32Array(b.index),
      });
    }
    this.buckets.clear();
    return out;
  }
}

function addBolt(B, material, x, y, z, radius = 0.4, height = 0.35, axis = 'y') {
  if (axis === 'z') B.cyl(material, radius, height, x, y, z, 6, Math.PI / 2, 0, 0);
  else if (axis === 'x') B.cyl(material, radius, height, x, y, z, 6, 0, 0, Math.PI / 2);
  else B.cyl(material, radius, height, x, y, z, 6);
}

function hazardX(B, matA, matB, x0, x1, y, z, height, depth, segments = 6) {
  const width = (x1 - x0) / segments;
  for (let i = 0; i < segments; i++) {
    B.box(i % 2 ? matB : matA, width, height, depth, x0 + (i + 0.5) * width, y, z);
  }
}

function hazardZ(B, matA, matB, z0, z1, y, x, height, width, segments = 6) {
  const depth = (z1 - z0) / segments;
  for (let i = 0; i < segments; i++) {
    B.box(i % 2 ? matB : matA, width, height, depth, x, y, z0 + (i + 0.5) * depth);
  }
}

function hazardWrap(B, m, cx, y, cz, w, d, height, segX = 6, segZ = 4, t = 0.22) {
  hazardX(B, m.yellow, m.iron, cx - w / 2, cx + w / 2, y, cz + d / 2 + t / 2, height, t, segX);
  hazardX(B, m.yellow, m.iron, cx - w / 2, cx + w / 2, y, cz - d / 2 - t / 2, height, t, segX);
  hazardZ(B, m.yellow, m.iron, cz - d / 2, cz + d / 2, y, cx - w / 2 - t / 2, height, t, segZ);
  hazardZ(B, m.yellow, m.iron, cz - d / 2, cz + d / 2, y, cx + w / 2 + t / 2, height, t, segZ);
}

function addBollard(B, m, x, z, height = 8.5, radius = 1.15) {
  B.cyl(m.steelDark, radius + 1.0, 0.8, x, 0.4, z, 12);
  B.cyl(m.yellow, radius, height, x, 0.8 + height / 2, z, 12);
  B.cyl(m.iron, radius + 0.04, height * 0.14, x, 0.8 + height * 0.3, z, 12);
  B.cyl(m.iron, radius + 0.04, height * 0.14, x, 0.8 + height * 0.68, z, 12);
  B.ball(m.yellow, radius, x, 0.8 + height, z, 0.45);
}

function addPalletLoad(B, m, {x = 0, y = 0, z = 0, w = 16.4, d = 15.2, variant = 0, seed = 0, offsetX = 0, offsetZ = 0}) {
  const px = x + offsetX;
  const pz = z + offsetZ;
  const runnerH = 1.8;
  const deckH = 0.45;
  const runnerW = 2.2;
  const runnerOffset = w / 2 - runnerW / 2 - 0.6;
  for (const rx of [-runnerOffset, 0, runnerOffset]) {
    B.box(m.wood, runnerW, runnerH, d, px + rx, y + runnerH / 2, pz);
  }
  const boards = 5;
  const gap = 0.55;
  const boardD = (d - gap * (boards - 1)) / boards;
  for (let i = 0; i < boards; i++) {
    const bz = pz - d / 2 + boardD / 2 + i * (boardD + gap);
    B.box(m.wood, w, deckH, boardD, px, y + runnerH + deckH / 2, bz);
  }
  const baseY = y + runnerH + deckH;
  const gw = w - 2.0;
  const gd = d - 2.0;

  if (variant === 0) {
    const cw = gw;
    const cd = gd;
    const h1 = 4.6;
    const h2 = 2.85;
    const m1 = seed % 2 ? m.kraft : m.kraftLight;
    const m2 = seed % 2 ? m.kraftLight : m.kraft;
    const ox = ((seed % 3) - 1) * 0.4;
    const oz = (((seed >> 2) % 3) - 1) * 0.3;
    B.box(m1, cw, h1, cd, px, baseY + h1 / 2, pz);
    const y2 = baseY + h1;
    B.box(m2, cw * 0.76, h2, cd * 0.76, px + ox, y2 + h2 / 2, pz + oz);
    B.box(m2, 1.5, 0.08, cd + 0.06, px, y2 + 0.04, pz);
    B.box(m1, 1.35, 0.1, cd * 0.76 + 0.12, px + ox, y2 + h2 + 0.05, pz + oz);
    B.box(m1, 1.35, h2 + 0.04, 0.1, px + ox, y2 + h2 / 2, pz + oz + cd * 0.38 + 0.06);
    B.box(m.carton, 2.7, 1.9, 0.13, px + cw * 0.24, baseY + h1 * 0.58, pz + cd / 2 + 0.065);
    B.box(m2, 1.7, 0.2, 0.07, px + cw * 0.24, baseY + h1 * 0.58 + 0.4, pz + cd / 2 + 0.15);
    B.box(m2, 1.1, 0.2, 0.07, px + cw * 0.24, baseY + h1 * 0.58 - 0.15, pz + cd / 2 + 0.15);
    B.box(m1, 2.2, 1.3, 0.1, px + ox, y2 + h2 * 0.55, pz + oz + cd * 0.38 + 0.06);
    if (seed % 3 === 0) {
      for (const band of [-cw * 0.29, cw * 0.29]) {
        B.box(m.rubber, 0.3, h1 + 0.05, cd + 0.12, px + band, baseY + h1 / 2, pz);
      }
    }
  } else if (variant === 1) {
    const cw = gw * 0.92;
    const cd = gd * 0.92;
    const h1 = 3.85;
    const h2 = 3.45;
    B.box(m.tote, cw, h1, cd, px, baseY + h1 / 2, pz);
    B.box(m.steelLight, cw * 1.055, 0.5, cd * 1.055, px, baseY + h1 - 0.12, pz);
    B.box(m.steelDark, cw * 0.86, 0.28, cd * 0.86, px, baseY + 0.14, pz);
    B.box(m.iron, cw * 0.38, 0.95, 0.14, px, baseY + h1 * 0.68, pz + cd / 2 + 0.07);
    B.box(m.carton, 2.25, 1.5, 0.13, px + cw * 0.28, baseY + h1 * 0.42, pz + cd / 2 + 0.065);
    for (const lx of [-cw * 0.36, cw * 0.36]) {
      B.box(m.bright, 0.55, 1.05, 0.3, px + lx, baseY + h1 * 0.82, pz + cd / 2 + 0.08);
    }
    const ox = ((seed % 3) - 1) * 0.35;
    const oz = (((seed >> 2) % 3) - 1) * 0.25;
    const y2 = baseY + h1 + 0.13;
    B.box(m.tote, cw * 0.86, h2, cd * 0.86, px + ox, y2 + h2 / 2, pz + oz);
    B.box(m.steelLight, cw * 0.915, 0.46, cd * 0.915, px + ox, y2 + h2 - 0.1, pz + oz);
    B.box(m.iron, cw * 0.34, 0.85, 0.14, px + ox, y2 + h2 * 0.68, pz + oz + cd * 0.43 + 0.07);
    for (const lx of [-cw * 0.3, cw * 0.3]) {
      B.box(m.bright, 0.5, 0.95, 0.28, px + ox + lx, y2 + h2 * 0.82, pz + oz + cd * 0.43 + 0.08);
    }
  } else if (variant === 2) {
    const cgap = 0.45;
    const cw = (gw - cgap) / 2;
    const cd = (gd - cgap) / 2;
    const h1 = 3.35;
    const h2 = 2.85;
    const palette = [m.carton, m.kraft, m.kraftLight];
    for (let ix = 0; ix < 2; ix++) {
      for (let iz = 0; iz < 2; iz++) {
        const cx = px + (ix ? (cw + cgap) / 2 : -(cw + cgap) / 2);
        const cz = pz + (iz ? (cd + cgap) / 2 : -(cd + cgap) / 2);
        const m1 = palette[(ix + iz + seed) % 3];
        const m2 = palette[(ix + iz + seed + 1) % 3];
        B.box(m1, cw, h1, cd, cx, baseY + h1 / 2, cz);
        B.box(m2, cw * 0.92, h2, cd * 0.92, cx, baseY + h1 + h2 / 2, cz);
        B.box(m1, 1.0, 0.08, cd * 0.92 + 0.1, cx, baseY + h1 + h2 + 0.04, cz);
        B.box(m1, 1.0, h2 * 0.6, 0.1, cx, baseY + h1 + h2 * 0.7, cz + cd * 0.46 + 0.05);
        if (iz === 1) {
          B.box(m.carton, Math.min(2.3, cw * 0.55), 1.55, 0.12, cx + (ix ? -0.6 : 0.6), baseY + h1 * 0.52, cz + cd / 2 + 0.06);
          B.box(m.carton, Math.min(1.9, cw * 0.45), 1.2, 0.1, cx - (ix ? 0.7 : 0.6), baseY + h1 + h2 * 0.55, cz + cd * 0.46 + 0.06);
        }
      }
    }
  } else {
    const mgap = 0.5;
    const leftW = (gw - mgap) * 0.52;
    const rightW = (gw - mgap) * 0.48;
    const h1 = 4.25;
    const h2 = 2.55;
    const lx = px - (mgap / 2 + leftW / 2);
    const rx = px + (mgap / 2 + rightW / 2);
    B.box(m.tote, leftW, h1, gd * 0.9, lx, baseY + h1 / 2, pz);
    B.box(m.steelLight, leftW * 1.04, 0.45, gd * 0.9 * 1.04, lx, baseY + h1 - 0.12, pz);
    B.box(m.iron, leftW * 0.4, 0.85, 0.14, lx, baseY + h1 * 0.68, pz + gd * 0.45 + 0.07);
    const cm = seed % 2 ? m.kraft : m.kraftLight;
    B.box(cm, rightW, h1 * 0.9, gd * 0.82, rx, baseY + h1 * 0.45, pz);
    B.box(m.carton, Math.min(2.2, rightW * 0.55), 1.5, 0.12, rx, baseY + h1 * 0.5, pz + gd * 0.41 + 0.06);
    const topY = baseY + h1 + 0.11;
    B.box(m.carton, gw * 0.94, h2, gd * 0.9, px, topY + h2 / 2, pz);
    B.box(m.kraft, 1.35, 0.1, gd * 0.9 + 0.1, px, topY + h2 + 0.05, pz);
    B.box(m.kraft, 1.35, h2 * 0.58, 0.1, px, topY + h2 * 0.7, pz + gd * 0.45 + 0.06);
    B.box(m.rubber, gw * 0.94 + 0.12, 0.3, gd * 0.9 + 0.12, px, topY + 0.6, pz);
  }
}

// ---------------------------------------------------------------------------
// STC-01..04 stacker cranes. Fork local origin defaults to (0, 14, 0).
// ---------------------------------------------------------------------------

// The tracked load retains its wrapping and dimensions at every handoff.
function movingLoad(builder, materials) {
  addPalletLoad(builder, materials, {w: 18.4, d: 16, variant: 0, seed: 3});
  for (const x of [-4.5, 4.5]) builder.box(materials.steel, 1.2, .15, 11, x, 9.84, 0);
}

function fillSTC(B, F, E, L, m, accent) {
  // Rail wheels at local x=+/-8, z=+/-7.8.
  for (const sx of [-8, 8]) {
    for (const sz of [-7.8, 7.8]) {
      B.cyl(m.steelDark, 1.8, 1.7, sx, 4.02, sz, 16, 0, 0, Math.PI / 2);
      B.cyl(m.bright, 0.82, 1.95, sx, 4.02, sz, 12, 0, 0, Math.PI / 2);
      B.cyl(m.steelLight, 2.06, 0.32, sx, 4.02, sz - Math.sign(sz) * 0.82, 16, 0, 0, Math.PI / 2);
    }
  }

  // Travel chassis with layered skirt, top deck and bumpers.
  B.bevel(m.steelDark, 22.4, 3.8, 23.5, 0.7, 0, 6.1, 0);
  B.bevel(m.steel, 27.6, 5.4, 25.6, 1.0, 0, 9.55, 0);
  B.bevel(m.steelLight, 25.6, 0.9, 23.6, 0.35, 0, 12.7, 0);
  for (const s of [-1, 1]) {
    B.box(m.steelLight, 0.5, 0.9, 19.0, s * 13.92, 9.3, 0);
    B.box(accent, 0.28, 1.05, 13.0, s * 13.92, 10.75, 0);
    B.box(m.steelDark, 0.3, 2.0, 8.0, s * 13.84, 7.55, -1.8);
    B.box(m.iron, 0.18, 1.0, 5.2, s * 14.02, 7.55, -1.8);
    for (const z of [-9.6, -4.8, 0, 4.8, 9.6]) {
      addBolt(B, m.bright, s * 14.15, 6.3, z, 0.38, 0.26, 'x');
    }
  }
  hazardX(B, m.yellow, m.iron, -10.6, 10.6, 8.15, 13.1, 2.0, 0.8, 8);
  hazardX(B, m.yellow, m.iron, -10.6, 10.6, 8.15, -13.1, 2.0, 0.8, 8);
  for (const sx of [-10.4, 10.4]) {
    for (const sz of [-13.7, 13.7]) {
      B.box(m.steelDark, 2.6, 2.6, 1.0, sx, 7.2, sz - Math.sign(sz) * 0.5);
      B.cyl(m.rubber, 1.15, 1.2, sx, 7.2, sz, 12, Math.PI / 2, 0, 0);
    }
  }
  for (const s of [-1, 1]) {
    B.box(m.iron, 2.2, 1.6, 0.5, s * 11.2, 10.8, 12.82);
    B.box(accent, 1.5, 1.0, 0.32, s * 11.2, 10.8, 13.12);
    B.box(m.iron, 2.2, 1.6, 0.5, s * 11.2, 10.8, -12.82);
    B.box(accent, 1.5, 1.0, 0.32, s * 11.2, 10.8, -13.12);
  }

  // Mast feet, twin columns, guide rails and rear X-bracing.
  for (const sx of [-10.3, 10.3]) {
    B.bevel(m.steelDark, 6.0, 3.2, 6.0, 0.55, sx, 14.7, -4.9);
    for (const z of [-6.8, -3.0]) addBolt(B, m.bright, sx, 16.55, z, 0.45, 0.35);
    B.bevel(m.steel, 4.2, 82, 4.8, 0.5, sx, 57, -4.1);
    B.box(m.steelDark, 0.35, 72, 1.6, sx + Math.sign(sx) * 2.12, 57, -4.1);
    B.box(m.bright, 1.2, 82, 1.9, sx - Math.sign(sx) * 2.75, 57, -1.85);
  }
  for (const y of [24.5, 46.5, 68.5, 88.5]) {
    B.bevel(m.steelDark, 22.4, 2.6, 3.8, 0.4, 0, y, -4.6);
  }
  for (const [yl, yh] of [[26.2, 45.2], [47.8, 67.2], [69.8, 87.2]]) {
    B.beam(m.steelLight, -8.0, yl, -6.45, 8.0, yh, -6.45, 0.9, 0.6);
    B.beam(m.steelLight, 8.0, yl, -6.45, -8.0, yh, -6.45, 0.9, 0.6);
  }
  for (const sx of [-5.3, 5.3]) B.box(m.steelDark, 0.55, 82, 0.55, sx, 57, -1.6);
  B.cyl(m.steelLight, 1.25, 42, 0, 37.0, -2.0, 12);
  B.cyl(m.bright, 0.65, 39.5, 0, 77.5, -2.0, 12);
  B.cyl(m.steelDark, 1.65, 1.8, 0, 58.1, -2.0, 12);

  // Top header, sheaves, beacons, LED bar.
  B.bevel(m.steelDark, 29.4, 4.6, 8.2, 0.8, 0, 100.3, -3.5);
  B.box(m.steelLight, 30.2, 0.75, 8.8, 0, 102.98, -3.5);
  B.box(accent, 12.0, 0.95, 0.4, 0, 99.4, 0.75);
  for (const sx of [-12.4, 12.4]) addBolt(B, m.bright, sx, 99.4, 0.75, 0.42, 0.28, 'z');
  for (const sx of [-5.3, 5.3]) B.cyl(m.bright, 1.35, 0.7, sx, 97.4, -1.45, 12, 0, 0, Math.PI / 2);
  B.cyl(m.steelDark, 1.75, 0.8, 8.9, 103.72, -2.3, 16);
  B.cyl(accent, 1.25, 2.3, 8.9, 105.27, -2.3, 16);
  B.ball(accent, 1.25, 8.9, 106.42, -2.3, 0.55);
  B.cyl(m.steelDark, 1.05, 0.7, -8.9, 103.7, -2.3, 12);
  B.cyl(accent, 0.78, 1.9, -8.9, 104.95, -2.3, 12);
  B.ball(accent, 0.78, -8.9, 105.9, -2.3, 0.55);

  // Rear control cabinet with mounting skid, side-facing panel, fan and conduit.
  B.box(m.steelDark, 11.0, 1.1, 5.8, 0, 13.65, -9.4);
  B.bevel(m.steelLight, 10.4, 8.2, 5.2, 0.6, 0, 18.1, -9.4);
  B.bevel(m.steelDark, 11.0, 0.8, 5.8, 0.3, 0, 22.55, -9.4);
  B.box(m.iron, 0.35, 4.4, 3.5, 5.24, 18.4, -9.4);
  B.box(accent, 0.22, 0.7, 2.6, 5.46, 19.9, -9.4);
  B.box(m.bright, 0.25, 0.6, 0.6, 5.47, 17.4, -8.5);
  B.cyl(m.steelDark, 2.0, 0.6, 0, 23.05, -9.4, 12);
  B.cyl(m.rubber, 0.38, 5.4, 2.2, 20.8, -7.4, 8, Math.PI / 2, 0, 0);
  B.box(m.steelDark, 22.0, 0.6, 1.4, 0, 13.5, 11.4);

  // Upgrade: rear service ladder, hydraulic hoses and clamp blocks inside the
  // existing mast/header silhouette.
  for (const lx of [-1.6, 1.6]) B.box(m.steelDark, 0.5, 69.0, 0.5, lx, 57.8, -7.35);
  for (let y = 25.5; y <= 89.5; y += 5.7) B.box(m.steelLight, 3.7, 0.34, 0.38, 0, y, -7.35);
  for (const hx of [4.0, 4.7]) B.cyl(m.rubber, 0.22, 55.0, hx, 59.5, -7.18, 8);
  for (const hy of [36.0, 57.0, 78.0]) B.box(m.steelDark, 1.8, 1.1, 0.7, 4.35, hy, -7.18);

  // Fork carriage and load backrest stay on the carriage pivot. The tines
  // slide forward in the extension group and carry the pallet load at rest.
  F.bevel(m.steelDark, 22.6, 5.4, 1.8, 0.45, 0, 2.0, 0.5);
  for (const sx of [-7.55, 7.55]) {
    F.box(m.bright, 2.1, 4.8, 1.2, sx, 2.0, -0.95);
  }
  for (const sx of [-8.4, 8.4]) {
    F.box(m.steelDark, 4.0, 1.2, 3.0, sx, 3.2, 2.0);
    // Fixed support rail carries the tines through the full 11-unit stroke.
    F.box(m.steelDark, 3.8, 0.8, 10.6, sx, 3.1, 8.0);
    E.bevel(m.steelLight, 3.3, 1.4, 22.6, 0.35, sx, 4.2, 12.1);
    E.box(m.steelDark, 3.28, 0.75, 1.5, sx, 4.02, 23.75, 0.3, 0, 0);
  }
  F.box(m.steelDark, 20.6, 1.1, 1.3, 0, 1.1, 1.1);
  for (const sx of [-7.9, 7.9]) F.box(m.steelDark, 0.65, 8.8, 0.65, sx, 8.4, 1.55);
  for (const y of [6.7, 9.2, 11.7]) F.box(m.steelLight, 16.4, 0.42, 0.42, 0, y, 1.55);
  for (const sx of [-4.7, -2.35, 0, 2.35, 4.7]) F.box(m.steelDark, 0.34, 5.5, 0.34, sx, 9.25, 1.55);
  movingLoad(L, m);
}

// ---------------------------------------------------------------------------
// RGV-01..02 rail shuttles. Group origin is deck/base center; rails z=+/-8.
// ---------------------------------------------------------------------------

function fillRGV(B, L, m, accent, index) {
  for (const sx of [-10.5, 10.5]) {
    for (const sz of [-8, 8]) {
      B.cyl(m.steelDark, 1.9, 1.8, sx, 4.12, sz, 16, Math.PI / 2, 0, 0);
      B.cyl(m.bright, 0.85, 2.0, sx, 4.12, sz, 12, Math.PI / 2, 0, 0);
      B.cyl(m.steelLight, 2.1, 0.34, sx, 4.12, sz - Math.sign(sz) * 0.9, 16, Math.PI / 2, 0, 0);
    }
  }

  B.bevel(m.iron, 31.5, 3.0, 20.2, 0.6, 0, 6.4, 0);
  B.bevel(m.steelDark, 35.0, 5.4, 23.2, 1.0, 0, 9.55, 0);
  B.bevel(m.steel, 31.0, 2.7, 21.0, 0.55, 0, 13.6, 0);

  for (const s of [-1, 1]) {
    B.box(m.steel, 28.0, 2.0, 0.4, 0, 10.7, s * 11.72);
    B.box(accent, 15.5, 0.7, 0.3, 0, 11.75, s * 11.95);
    B.box(m.steel, 8.0, 1.8, 0.35, -7.5, 8.25, s * 11.72);
    B.box(m.steel, 8.0, 1.8, 0.35, 6.0, 8.25, s * 11.72);
    for (const x of [-11, -4, 2.5, 9.5]) addBolt(B, m.bright, x, 8.25, s * 11.95, 0.36, 0.25, 'z');
    for (let k = 0; k < 3; k++) B.box(m.iron, 4.6, 0.3, 0.2, -7.5, 7.55 + k * 0.5, s * 11.98);
    B.box(m.steelLight, 29.6, 0.35, 2.1, 0, 15.02, s * 9.45);
    B.box(m.steelDark, 26.0, 1.8, 1.1, 0, 16.0, s * 10.8);
    B.box(m.steelLight, 26.2, 0.45, 1.3, 0, 17.05, s * 10.8);
  }

  for (let k = 0; k < 9; k++) {
    B.cyl(m.bright, 0.95, 16.5, -11 + k * 2.75, 15.9, 0, 12, Math.PI / 2, 0, 0);
  }
  // Upgrade: roller bearing rails with bolt rows and a rear cable conduit.
  for (const sz of [-8.85, 8.85]) {
    B.box(m.steelDark, 25.8, 1.25, 1.05, 0, 15.95, sz);
    for (let bx = -11.5; bx <= 11.51; bx += 4.6) addBolt(B, m.bright, bx, 16.6, sz, 0.28, 0.22);
  }
  B.box(m.rubber, 21.0, 0.6, 0.6, 0, 14.45, -12.25);
  for (const cx of [-9.5, -3.2, 3.2, 9.5]) B.box(m.steelDark, 1.2, 1.1, 1.1, cx, 14.45, -12.15);

  for (const sx of [-13.5, 13.5]) {
    for (const sz of [-9.2, 9.2]) {
      B.box(m.steelDark, 1.4, 2.2, 1.4, sx, 16.05, sz);
      B.cyl(m.steelDark, 1.1, 0.4, sx, 17.35, sz, 12);
      B.cyl(accent, 0.72, 1.15, sx, 18.12, sz, 12);
      B.ball(accent, 0.72, sx, 18.7, sz, 0.55);
    }
  }

  hazardZ(B, m.yellow, m.iron, -9.0, 9.0, 7.9, 17.62, 2.0, 0.8, 8);
  hazardZ(B, m.yellow, m.iron, -9.0, 9.0, 7.9, -17.62, 2.0, 0.8, 8);
  for (const sx of [-17.6, 17.6]) {
    for (const sz of [-7.4, 7.4]) {
      B.box(m.steelDark, 0.8, 2.6, 2.6, sx - Math.sign(sx) * 0.35, 6.6, sz);
      B.cyl(m.rubber, 0.95, 0.85, sx, 6.6, sz, 12, 0, 0, Math.PI / 2);
    }
  }
  for (const sx of [-12.8, 12.8]) {
    for (const sz of [-7.0, 7.0]) addBolt(B, m.bright, sx, 14.98, sz, 0.5, 0.3);
  }

  // Drive: gearbox, finned motor, junction box and hazard guard.
  B.bevel(m.steelDark, 6.8, 5.8, 5.0, 0.55, -1.0, 9.0, 13.8);
  B.cyl(m.steelLight, 2.1, 8.0, 5.0, 9.0, 13.9, 16, 0, 0, Math.PI / 2);
  for (const x of [3.1, 5.0, 6.9]) B.cyl(m.steelDark, 2.3, 0.5, x, 9.0, 13.9, 16, 0, 0, Math.PI / 2);
  B.cyl(m.steelDark, 1.55, 0.9, 9.45, 9.0, 13.9, 12, 0, 0, Math.PI / 2);
  B.box(m.iron, 2.2, 1.3, 2.0, 5.0, 11.75, 13.9);
  B.beam(m.rubber, 4.3, 12.2, 14.6, -8.3, 10.8, 15.15, 0.5, 0.5);
  hazardX(B, m.yellow, m.iron, -4.2, 2.2, 8.0, 16.34, 1.0, 0.14, 5);
  for (const [bx, by] of [[-3.8, 7.0], [1.8, 7.0], [-3.8, 11.0], [1.8, 11.0]]) {
    addBolt(B, m.bright, bx, by, 16.42, 0.34, 0.22, 'z');
  }

  // Control box with mounting plate, HMI panel, status strip and e-stop.
  B.box(m.steelDark, 6.0, 6.0, 0.7, -11.2, 9.8, 11.85);
  B.bevel(m.steelLight, 6.2, 6.6, 3.2, 0.5, -11.2, 9.8, 13.6);
  B.box(m.iron, 4.8, 4.2, 0.25, -11.2, 9.6, 15.33);
  B.box(accent, 3.4, 0.55, 0.22, -11.2, 11.0, 15.55);
  B.box(m.bright, 0.85, 0.85, 0.4, -12.3, 8.4, 15.52);
  B.box(m.yellow, 1.6, 1.6, 0.5, -10.1, 8.4, 15.45);
  B.cyl(m.iron, 0.48, 0.55, -10.1, 8.4, 15.78, 12, Math.PI / 2, 0, 0);

  B.bevel(m.steelDark, 5.0, 4.2, 2.8, 0.5, 10.2, 8.3, -12.0);
  for (const z of [-4.0, 0, 4.0]) addBolt(B, m.bright, 10.2, 8.3, -13.45, 0.34, 0.22, 'z');

  if (index === 1) {
    B.box(m.yellow, 4.2, 0.5, 1.4, -11.2, 13.2, 11.9);
  }

  movingLoad(L, m);
}

// ---------------------------------------------------------------------------
// PLC-01..02 cabinets. Front faces +z; origin at plinth center on floor.
// ---------------------------------------------------------------------------

function fillPLC(B, m, accent, index) {
  B.bevel(m.steelDark, 37.0, 4.0, 27.0, 0.8, 0, 2.0, 0);
  hazardWrap(B, m, 0, 2.0, 0, 37.0, 27.0, 2.0, 8, 6, 0.24);
  for (const bx of [-15.5, 15.5]) {
    for (const bz of [-10.5, 10.5]) addBolt(B, m.bright, bx, 4.28, bz, 0.55, 0.5);
  }

  B.bevel(m.steelLight, 36.0, 42.4, 25.0, 1.2, 0, 25.2, 0);
  B.bevel(m.steelDark, 38.0, 2.6, 27.0, 0.7, 0, 47.7, 0);
  B.box(m.steelLight, 37.0, 0.7, 26.0, 0, 49.25, 0);

  B.box(m.rubber, 33.0, 37.4, 0.45, 0, 26.0, 12.55);
  B.bevel(m.steelLight, 31.8, 36.2, 1.0, 0.4, 0, 25.9, 12.95);
  B.box(m.steel, 28.0, 0.25, 0.18, 0, 19.3, 13.5);
  B.box(m.steel, 28.0, 0.25, 0.18, 0, 42.2, 13.5);

  for (const y of [11.2, 26.0, 40.8]) {
    B.box(m.steelDark, 1.3, 3.8, 1.1, -16.4, y, 13.35);
    B.cyl(m.bright, 0.28, 4.4, -17.1, y, 13.4, 8);
  }

  B.box(m.steelDark, 1.4, 6.4, 0.35, 14.85, 27.0, 13.62);
  B.box(m.bright, 0.78, 4.6, 1.15, 14.85, 27.0, 14.05);

  B.box(m.steelDark, 20.0, 8.2, 0.4, -5.0, 12.3, 13.6);
  for (let k = 0; k < 5; k++) {
    B.box(m.iron, 17.4, 0.68, 0.5, -5.0, 9.45 + k * 1.35, 13.84, 0, 0, 0.16);
  }

  B.bevel(m.steelDark, 18.4, 12.4, 1.2, 0.5, -4.0, 33.3, 13.6);
  B.box(m.iron, 15.6, 9.4, 0.35, -4.6, 33.5, 14.28);
  B.box(m.screen, 14.0, 7.8, 0.16, -4.6, 33.6, 14.48);
  B.box(accent, 4.8, 0.35, 0.08, -7.7, 36.0, 14.6);
  B.box(m.steelLight, 3.2, 0.22, 0.08, -8.5, 34.65, 14.6);
  B.box(m.steelLight, 3.8, 0.22, 0.08, -8.2, 33.3, 14.6);
  for (const y of [35.0, 33.5, 32.0]) {
    B.box(m.bright, 0.72, 0.75, 0.25, 4.15, y, 14.38);
  }
  B.box(accent, 0.72, 0.72, 0.25, 4.15, 30.25, 14.38);

  for (let k = 0; k < 4; k++) {
    const bx = -11.2 + k * 2.8;
    B.cyl(m.iron, 1.0, 0.38, bx, 24.4, 13.62, 12, Math.PI / 2, 0, 0);
    B.cyl(k === 3 ? m.yellow : m.bright, 0.66, 0.5, bx, 24.4, 13.9, 12, Math.PI / 2, 0, 0);
  }
  B.box(m.carton, 5.4, 1.0, 0.12, -7.0, 21.8, 13.52);

  B.box(m.steelDark, 6.6, 16.0, 0.35, 10.6, 32.5, 13.65);
  B.cyl(m.iron, 2.0, 0.65, 10.6, 37.2, 14.15, 16, Math.PI / 2, 0, 0);
  B.box(m.yellow, 1.3, 3.8, 0.8, 10.6, 37.2, 14.72, 0, 0, 0.35);
  for (const y of [32.7, 30.4, 28.1]) {
    B.cyl(m.iron, 1.05, 0.45, 10.6, y, 14.05, 12, Math.PI / 2, 0, 0);
    B.cyl(accent, 0.72, 0.5, 10.6, y, 14.48, 12, Math.PI / 2, 0, 0);
  }
  for (const x of [8.8, 10.6, 12.4]) B.box(m.steelLight, 1.25, 1.25, 0.55, x, 25.5, 14.05);
  B.box(m.steelDark, 1.9, 1.1, 0.6, 10.6, 33.9, 14.05);
  B.cyl(m.iron, 0.9, 0.5, 10.6, 21.5, 14.0, 12, Math.PI / 2, 0, 0);
  B.box(m.bright, 0.28, 0.9, 0.2, 10.6, 21.5, 14.32);

  B.box(accent, 24.0, 0.9, 0.5, -2.0, 45.25, 12.75);
  B.box(m.steelDark, 0.3, 8.8, 11.0, 18.08, 15.8, -4.5);
  for (let k = 0; k < 6; k++) {
    B.box(m.iron, 0.4, 0.55, 9.8, 18.24, 12.1 + k * 1.3, -4.5);
  }
  B.cyl(m.steelLight, 0.85, 40.4, 18.95, 26.0, 8.5, 12);
  for (const y of [12.0, 25.0, 39.0]) B.box(m.steelDark, 1.8, 1.0, 2.6, 18.55, y, 8.5);

  // Roof: vent hood, glands, beacons and upgrade cable raceway + lifting eyes.
  B.bevel(m.steelDark, 9.0, 1.8, 9.0, 0.5, -10.0, 50.5, -4.0);
  B.cyl(m.iron, 3.0, 0.7, -10.0, 51.75, -4.0, 16);
  for (let k = 0; k < 4; k++) B.box(m.steelLight, 5.6, 0.16, 0.35, -10.0, 52.15, -6.1 + k * 1.4);
  for (const gx of [0.0, 2.8]) B.cyl(m.bright, 0.9, 1.4, gx, 50.3, -5.0, 8);
  B.cyl(m.steelDark, 1.8, 0.9, 8.5, 50.05, 4.0, 16);
  B.cyl(accent, 1.2, 2.5, 8.5, 51.75, 4.0, 16);
  B.ball(accent, 1.2, 8.5, 53.0, 4.0, 0.55);
  B.cyl(m.steelDark, 1.1, 0.7, -3.5, 49.95, 5.2, 12);
  B.cyl(accent, 0.72, 1.5, -3.5, 51.05, 5.2, 12);
  B.ball(accent, 0.72, -3.5, 51.8, 5.2, 0.55);
  for (const ex of [-15.4, 15.4]) {
    for (const ez of [-9.0, 9.0]) {
      B.cyl(m.steelDark, 1.0, 0.55, ex, 49.75, ez, 12);
      B.cyl(m.bright, 0.42, 0.85, ex, 50.26, ez, 8);
    }
  }
  B.box(m.steelDark, 12.8, 0.7, 2.0, -8.5, 49.85, 9.0);
  for (const cz of [8.2, 9.0, 9.8]) B.cyl(m.rubber, 0.33, 11.8, -8.5, 50.35, cz, 8, 0, 0, Math.PI / 2);

  if (index === 1) {
    B.box(m.steelDark, 4.6, 2.6, 2.2, 9.5, 50.9, -5.2);
    B.box(accent, 3.0, 0.5, 0.25, 9.5, 51.1, -4.05);
  }
}

// ---------------------------------------------------------------------------
// GTR-01 transfer gantry. Origin at bridge center on floor. The four corner
// bollards are added as instances of the shared reusable asset mesh.
// ---------------------------------------------------------------------------

function fillGTR(B, m, accent) {
  for (const sx of [-62.5, 62.5]) {
    B.bevel(m.steelDark, 10.0, 3.4, 22.0, 0.8, sx, 1.7, 0);
    B.box(m.steelLight, 9.2, 0.6, 20.4, sx, 3.65, 0);
    hazardWrap(B, m, sx, 1.85, 0, 10.0, 22.0, 1.8, 4, 7, 0.2);
    for (const bx of [-3.3, 3.3]) {
      for (const bz of [-8.6, 8.6]) addBolt(B, m.bright, sx + bx, 4.22, bz, 0.45, 0.4);
    }
    for (const sz of [-4.7, 4.7]) {
      B.bevel(m.steel, 4.6, 34.2, 4.2, 0.45, sx, 21.1, sz);
      B.box(m.steelDark, 6.4, 2.4, 6.4, sx, 5.2, sz);
      B.box(m.bright, 5.0, 0.6, 4.6, sx, 38.5, sz);
      B.box(m.steelDark, 0.3, 25.0, 1.2, sx + Math.sign(sx) * 2.38, 21.5, sz);
    }
    for (const y of [15.5, 28.5]) {
      B.bevel(m.steelDark, 4.0, 2.4, 9.8, 0.4, sx, y, 0);
    }
    const braceX = sx + Math.sign(sx) * 2.45;
    B.beam(m.steelLight, braceX, 8.0, -3.9, braceX, 35.2, 3.9, 1.0, 0.7);
    B.beam(m.steelLight, braceX, 8.0, 3.9, braceX, 35.2, -3.9, 1.0, 0.7);
  }

  // Upgrade: service ladder on the right upright, inside the sill footprint.
  for (const lz of [-1.9, 1.9]) B.box(m.steelDark, 0.5, 36.5, 0.5, 65.15, 22.8, lz);
  for (let y = 6.3; y <= 39.5; y += 3.1) B.box(m.steelLight, 0.36, 0.36, 4.2, 65.15, y, 0);
  for (const hy of [10.0, 36.0]) {
    B.box(m.steelDark, 2.2, 0.55, 0.55, 64.3, hy, -1.9);
    B.box(m.steelDark, 2.2, 0.55, 0.55, 64.3, hy, 1.9);
  }

  B.bevel(m.steel, 145.0, 1.4, 11.0, 0.4, 0, 37.7, 0);
  B.box(m.steelDark, 143.4, 3.2, 2.6, 0, 40.0, 0);
  B.bevel(m.steel, 145.0, 1.5, 13.0, 0.45, 0, 42.35, 0);
  for (const x of [-58, -45, -32, 16, 29, 42, 55]) {
    B.box(m.steelDark, 1.0, 3.0, 3.6, x, 40.0, 0);
  }
  for (const sx of [-72.5, 72.5]) {
    B.bevel(m.steelDark, 1.8, 6.4, 13.6, 0.4, sx, 40.1, 0);
    B.box(accent, 0.25, 1.2, 8.0, sx + Math.sign(sx) * 1.03, 40.1, 0);
    for (const y of [38.6, 41.6]) {
      addBolt(B, m.bright, sx, y, 6.85, 0.42, 0.3, 'z');
      addBolt(B, m.bright, sx, y, -6.85, 0.42, 0.3, 'z');
    }
  }
  for (let x = -64; x <= 64; x += 16) {
    addBolt(B, m.bright, x, 42.35, 6.5, 0.36, 0.26, 'z');
  }
  B.box(m.bright, 142.0, 0.9, 2.4, 0, 43.55, 0);
  for (const sx of [-67.5, 67.5]) {
    B.box(m.yellow, 2.2, 2.4, 4.6, sx, 44.4, 0);
    B.box(m.iron, 0.7, 1.2, 3.0, sx - Math.sign(sx) * 1.0, 44.6, 0);
  }

  const tx = -6.0;
  for (const sz of [-5.2, 5.2]) {
    B.bevel(m.steelDark, 22.0, 2.8, 3.4, 0.4, tx, 44.5, sz);
    for (const dx of [-7.5, 7.5]) {
      B.cyl(m.bright, 1.35, 0.9, tx + dx, 44.65, sz + Math.sign(sz) * 2.15, 12, Math.PI / 2, 0, 0);
      B.cyl(m.steelDark, 0.55, 1.05, tx + dx, 44.65, sz + Math.sign(sz) * 2.2, 8, Math.PI / 2, 0, 0);
    }
  }
  B.bevel(m.steel, 25.0, 2.0, 13.0, 0.55, tx, 45.9, 0);
  B.box(m.steelLight, 21.0, 0.35, 10.0, tx, 47.07, 0);
  B.bevel(m.steelDark, 4.2, 4.0, 3.6, 0.45, tx + 7.8, 45.8, 6.6);
  B.cyl(m.steelLight, 1.75, 5.4, tx + 11.8, 45.8, 6.6, 14, 0, 0, Math.PI / 2);
  B.cyl(m.steelDark, 1.9, 0.35, tx + 11.2, 45.8, 6.6, 14, 0, 0, Math.PI / 2);
  B.box(m.iron, 5.0, 1.0, 4.0, tx - 8.5, 47.7, -2.8);
  for (let k = 0; k < 3; k++) B.box(m.steelDark, 3.6, 0.18, 0.35, tx - 8.5, 48.25, -4.0 + k * 1.2);
  B.cyl(m.steelDark, 1.3, 0.7, tx + 8.2, 47.6, 4.2, 12);
  B.cyl(accent, 0.95, 1.7, tx + 8.2, 48.8, 4.2, 12);
  B.ball(accent, 0.95, tx + 8.2, 49.65, 4.2, 0.55);

  for (let x = -59; x <= tx - 15; x += 3.0) {
    B.box(m.rubber, 2.5, 1.15, 2.2, x, 43.68, -4.8);
    B.box(m.steelDark, 0.7, 1.25, 2.0, x + 0.8, 43.68, -4.8);
  }
  B.box(m.steelDark, 3.2, 1.6, 2.6, -61.0, 43.68, -4.8);

  B.bevel(m.steelDark, 7.0, 11.0, 6.4, 0.6, tx, 31.5, 0);
  B.box(m.steelLight, 4.2, 8.0, 3.6, tx, 23.4, 0);
  for (const dx of [-2.3, 2.3]) B.box(m.bright, 1.1, 12.0, 1.0, tx + dx, 31.4, 3.25);
  for (const dx of [-2.0, 2.0]) B.cyl(m.rubber, 0.36, 16.0, tx + dx, 32.2, 3.75, 8);
  B.bevel(m.steel, 13.0, 3.2, 10.5, 0.7, tx, 20.8, 0);
  for (const dx of [-4.2, 4.2]) {
    for (const dz of [-2.8, 2.8]) {
      B.cyl(m.rubber, 1.15, 2.2, tx + dx, 18.1, dz, 12);
      B.cyl(m.bright, 0.52, 1.2, tx + dx, 19.5, dz, 8);
    }
  }
  for (const dx of [-6.8, 6.8]) B.box(m.steelDark, 1.4, 4.0, 2.2, tx + dx, 19.4, 0);

  B.bevel(m.steelLight, 27.0, 2.8, 18.0, 0.7, -8.0, 14.6, 0);
  B.bevel(m.steelDark, 23.5, 2.6, 15.0, 0.5, -8.0, 12.1, 0);
  for (const dx of [-8.2, 8.2]) {
    const lx = -8.0 + dx;
    B.bevel(m.steelDark, 4.6, 10.0, 8.6, 0.5, lx, 5.9, 0);
    B.box(m.steelDark, 7.2, 1.0, 11.0, lx, 0.5, 0);
    for (const bx of [-2.5, 2.5]) {
      for (const bz of [-4.2, 4.2]) addBolt(B, m.bright, lx + bx, 1.05, bz, 0.4, 0.32);
    }
  }
  for (const sz of [-5.4, 5.4]) B.box(m.steelDark, 22.5, 0.65, 1.8, -8.0, 16.25, sz);
  for (const bx of [-19.0, 3.0]) {
    for (const bz of [-6.3, 6.3]) B.cyl(m.bright, 0.55, 1.1, bx, 16.55, bz, 8);
  }
  for (const bx of [-15.5, -8.0, -0.5]) {
    B.box(m.rubber, 3.8, 0.4, 2.6, bx, 16.2, 0);
  }

  // Operator console with an upgraded tray and keyboard deck.
  B.box(m.steelDark, 6.5, 2.2, 4.5, -57.2, 31.8, 7.6);
  B.beam(m.steelDark, -62.3, 12.0, 5.2, -54.0, 28.6, 8.6, 1.1, 1.1);
  B.bevel(m.steelDark, 11.5, 8.4, 3.8, 0.6, -52.0, 32.6, 8.8);
  B.box(m.screen, 8.8, 5.0, 0.2, -52.0, 33.6, 10.78);
  for (const bx of [-55.0, -52.6, -50.2]) {
    B.cyl(m.bright, 0.62, 0.35, bx, 29.9, 10.86, 10, Math.PI / 2, 0, 0);
  }
  B.box(accent, 8.2, 0.55, 0.22, -52.0, 28.95, 10.78);
  B.beam(m.rubber, -57.2, 36.7, 9.2, -61.0, 37.7, 6.2, 0.55, 0.55);
  B.box(m.steelDark, 9.4, 0.45, 3.0, -52.0, 28.56, 11.9);
  B.box(m.iron, 7.0, 0.32, 1.75, -52.0, 28.95, 12.3);
}

// ---------------------------------------------------------------------------
// BAR-01 scanner arch. Origin at conveyor-line center; opening faces +/-x.
// ---------------------------------------------------------------------------

function fillScanner(B, m, accent) {
  for (const s of [-1, 1]) {
    const cz = s * 18.2;
    const czFoot = s * 18.9;
    B.bevel(m.steelDark, 16.0, 3.2, 7.6, 0.7, 0, 1.6, czFoot);
    B.box(m.steelLight, 14.2, 0.5, 7.0, 0, 3.45, czFoot);
    hazardWrap(B, m, 0, 1.75, czFoot, 16.0, 7.6, 1.7, 6, 3, 0.2);
    for (const bx of [-6.0, 6.0]) {
      for (const bz of [-2.35, 2.35]) addBolt(B, m.bright, bx, 3.85, czFoot + bz, 0.42, 0.35);
    }
    B.bevel(m.steelDark, 5.4, 43.2, 5.4, 0.7, 0, 25.3, cz);
    B.box(m.steel, 5.8, 1.6, 5.8, 0, 4.4, cz);
    B.box(m.steel, 4.0, 26.0, 0.45, 0, 25.0, cz + s * 2.82);
    B.box(m.steelLight, 1.6, 29.0, 0.4, 0, 27.0, cz - s * 2.65);
    for (const y of [15.5, 23.0, 30.5, 38.0]) {
      B.box(m.iron, 1.1, 3.2, 0.6, 0, y, cz - s * 2.55);
    }
    B.box(accent, 0.45, 9.0, 0.22, 1.35, 31.0, cz + s * 3.12);
    // Upgrade: inner light-curtain accent strip facing the arch opening.
    B.box(accent, 0.36, 12.0, 0.22, -1.35, 31.0, cz - s * 2.86);
    B.cyl(m.steelLight, 0.48, 41.3, 1.9, 24.35, cz + s * 3.18, 8);
    for (const y of [13.0, 27.0, 41.0]) {
      B.box(m.steelDark, 1.6, 0.8, 1.0, 1.9, y, cz + s * 3.18);
    }
  }

  B.bevel(m.steelDark, 11.8, 5.8, 43.0, 1.0, 0, 49.3, 0);
  B.bevel(m.steel, 11.2, 1.2, 41.6, 0.4, 0, 52.75, 0);
  for (const s of [-1, 1]) {
    B.box(m.steelLight, 12.2, 4.8, 1.2, 0, 49.3, s * 21.7);
    B.box(accent, 6.8, 0.95, 0.35, 0, 51.0, s * 22.45);
    for (const bx of [-4.2, 4.2]) addBolt(B, m.bright, bx, 49.3, s * 22.42, 0.35, 0.26, 'z');
  }

  B.box(m.steelDark, 7.2, 2.8, 0.5, -1.2, 48.4, 22.32);
  B.box(m.screen, 5.2, 1.8, 0.18, -1.2, 48.45, 22.62);
  B.box(m.bright, 0.85, 0.85, 0.35, 3.0, 49.0, 22.55);
  B.box(m.yellow, 0.8, 0.8, 0.35, 3.0, 48.0, 22.55);

  B.bevel(m.steelDark, 8.2, 2.8, 23.0, 0.55, 0, 45.4, 0);
  for (const s of [-1, 1]) {
    B.box(m.screen, 5.8, 0.5, 6.2, 0, 43.92, s * 7.0);
  }
  B.box(accent, 5.4, 0.32, 7.2, 0, 43.85, 0);

  B.box(m.steelDark, 6.8, 0.45, 12.0, 0, 53.55, -5.0);
  for (let k = 0; k < 4; k++) {
    B.box(m.iron, 6.0, 0.35, 0.55, 0, 53.9, -8.2 + k * 2.2);
  }
  for (const s of [-1, 1]) {
    const sz = s * 14.5;
    B.cyl(m.steelDark, 1.6, 0.8, 3.8, 53.72, sz, 16);
    B.cyl(accent, 1.1, 2.2, 3.8, 55.22, sz, 16);
    B.ball(accent, 1.1, 3.8, 56.32, sz, 0.55);
  }
}

// ---------------------------------------------------------------------------
// CNV-01..04 conveyors. Origin at conveyor center; belt/arrows along local X.
// Cargo rests in a group centered at x=0 so runtime can offset it along X.
// Corner beacons are reusable asset mesh instances placed by the node graph.
// ---------------------------------------------------------------------------

function fillConveyor(B, beltB, loadB, m, accent, def) {
  const L = def.length;
  const hl = L / 2;
  const legXs = [-hl + 7.0, 0, hl - 7.0];

  for (const lx of legXs) {
    for (const sz of [-12.35, 12.35]) {
      B.box(m.steelDark, 4.4, 0.7, 4.4, lx, 0.35, sz);
      for (const bx of [-1.4, 1.4]) {
        for (const bz of [-1.4, 1.4]) addBolt(B, m.bright, lx + bx, 0.85, sz + bz, 0.32, 0.3);
      }
      B.box(m.steel, 2.8, 12.2, 2.8, lx, 6.8, sz);
      B.box(m.steelDark, 3.5, 0.9, 3.5, lx, 1.25, sz);
      B.cyl(m.bright, 0.52, 1.8, lx, 13.7, sz, 10);
      B.cyl(m.steelDark, 0.9, 0.5, lx, 13.45, sz, 6);
    }
    B.box(m.steelDark, 2.0, 1.8, 24.2, lx, 4.3, 0);
    B.beam(m.steelLight, lx, 2.7, -11.2, lx, 11.6, 11.2, 0.7, 0.7);
    B.beam(m.steelLight, lx, 2.7, 11.2, lx, 11.6, -11.2, 0.7, 0.7);
  }

  for (const s of [-1, 1]) {
    B.bevel(m.steel, L, 5.8, 2.2, 0.5, 0, 14.4, s * 13.75);
    B.box(m.steelLight, L, 0.55, 2.5, 0, 17.3, s * 13.75);
    B.box(m.steelDark, L, 0.65, 2.5, 0, 11.5, s * 13.75);
    for (let k = 0; k < 7; k++) {
      const x = -hl + 8 + k * (L - 16) / 6;
      addBolt(B, m.bright, x, 15.25, s * 14.98, 0.42, 0.28, 'z');
    }
    B.box(m.steelDark, 8.0, 2.2, 0.28, -hl * 0.32, 13.5, s * 14.9);
    B.box(m.steelDark, 8.0, 2.2, 0.28, hl * 0.18, 13.5, s * 14.9);
    B.box(accent, 15.0, 0.5, 0.28, 0, 12.0, s * 14.92);
  }

  for (const sx of [-hl, hl]) {
    B.bevel(m.steelDark, 1.8, 7.0, 29.2, 0.45, sx, 14.35, 0);
    for (const bz of [-12.6, 12.6]) {
      addBolt(B, m.bright, sx + Math.sign(sx) * 0.95, 15.9, bz, 0.5, 0.3, 'x');
    }
    hazardZ(B, m.yellow, m.iron, -10.5, 10.5, 12.7, sx + Math.sign(sx) * 0.92, 1.5, 0.2, 8);
  }

  for (const sx of [-hl + 1.7, hl - 1.7]) {
    B.cyl(m.steelDark, 2.0, 24.8, sx, 16.9, 0, 16, Math.PI / 2, 0, 0);
    B.cyl(m.bright, 0.8, 30.4, sx, 16.9, 0, 10, Math.PI / 2, 0, 0);
  }
  const rollerCount = Math.max(14, Math.round((L - 8) / 3.6));
  const rollerStart = -hl + 4.75;
  const rollerStep = (L - 9.5) / (rollerCount - 1);
  for (let k = 0; k < rollerCount; k++) {
    const rx = rollerStart + k * rollerStep;
    B.cyl(k % 4 === 3 ? m.steelLight : m.bright, 1.42, 25.2, rx, 17.43, 0, 12, Math.PI / 2, 0, 0);
  }

  // Upgrade: raised load guide rails above the roller ends with mounting feet.
  for (const s of [-1, 1]) {
    B.box(m.steelLight, L - 15.0, 1.25, 0.5, 0, 19.55, s * 11.6);
    B.box(m.steelDark, L - 15.0, 0.42, 0.78, 0, 18.88, s * 11.66);
    for (let k = 0; k < 4; k++) {
      const gx = -hl + 10.5 + k * (L - 21.0) / 3;
      B.box(m.steelDark, 1.15, 1.45, 0.95, gx, 19.5, s * 11.95);
    }
  }
  // Upgrade: entry/discharge photoelectric sensor blocks with accent lenses.
  for (const sx of [-hl + 5.4, hl - 5.4]) {
    B.box(m.steelDark, 1.8, 2.0, 1.0, sx, 19.0, -14.45);
    B.box(m.steelLight, 0.8, 0.8, 0.3, sx, 19.35, -15.05);
    B.box(accent, 0.5, 0.5, 0.14, sx, 19.35, -15.22);
  }

  // Drive assembly front-right.
  const dx = hl - 18.0;
  B.bevel(m.steelDark, 8.4, 5.6, 5.2, 0.6, dx + 2.2, 11.2, 15.8);
  B.cyl(m.steelLight, 2.2, 9.0, dx - 5.6, 11.3, 16.2, 16, 0, 0, Math.PI / 2);
  for (let k = 0; k < 3; k++) {
    B.cyl(m.steelDark, 2.36, 0.42, dx - 8.0 + k * 2.0, 11.3, 16.2, 16, 0, 0, Math.PI / 2);
  }
  B.cyl(m.steelDark, 1.55, 0.9, dx - 10.5, 11.3, 16.2, 12, 0, 0, Math.PI / 2);
  B.box(m.iron, 2.4, 1.5, 2.0, dx - 6.2, 14.1, 16.2);
  B.box(m.steelDark, 8.7, 2.4, 2.8, hl - 7.25, 11.4, 15.3);
  B.cyl(m.bright, 0.6, 2.0, hl - 1.9, 11.4, 15.3, 10, 0, 0, Math.PI / 2);
  for (const [bx, by] of [[dx - 1.0, 9.4], [dx + 5.4, 9.4], [dx - 1.0, 13.0], [dx + 5.4, 13.0]]) {
    addBolt(B, m.bright, bx, by, 18.48, 0.36, 0.25, 'z');
  }
  hazardX(B, m.yellow, m.iron, dx - 1.2, dx + 5.6, 9.3, 18.48, 1.0, 0.18, 5);

  B.bevel(m.steelDark, 4.8, 3.4, 3.0, 0.45, -hl + 13.0, 12.8, -15.3);
  B.cyl(m.bright, 0.5, 2.6, -hl + 13.0, 14.9, -15.3, 10);
  const cx = -hl + 22.0;
  B.bevel(m.steelLight, 7.8, 5.6, 2.9, 0.5, cx, 11.9, 16.25);
  B.box(m.iron, 6.2, 3.8, 0.22, cx, 12.1, 17.76);
  B.box(accent, 4.6, 0.55, 0.22, cx - 0.2, 13.35, 17.94);
  B.box(m.bright, 0.85, 0.85, 0.4, cx - 1.6, 11.5, 17.95);
  B.box(m.yellow, 1.6, 1.6, 0.5, cx + 1.3, 11.4, 17.86);
  B.cyl(m.iron, 0.48, 0.5, cx + 1.3, 11.4, 18.2, 12, Math.PI / 2, 0, 0);
  B.box(m.rubber, 0.8, 9.1, 0.8, cx + 2.2, 4.55, 16.0);

  movingLoad(loadB, m);

  if (beltB) {
    for (const xc of [-3.8, 0, 3.8]) {
      beltB.flatBar(accent, xc + 2.0, 0, xc - 1.8, 5.0, 19.35, 1.25, 0.34);
      beltB.flatBar(accent, xc + 2.0, 0, xc - 1.8, -5.0, 19.35, 1.25, 0.34);
    }
  }
}

// ---------------------------------------------------------------------------
// Reusable asset meshes (shared glTF mesh definitions across nodes).
// ---------------------------------------------------------------------------

function makeBollardAsset() {
  const B = new Builder();
  addBollard(B, mats, 0, 0, 8.4, 1.15);
  return B.finish();
}

function makeConveyorBeaconAsset(side) {
  const B = new Builder();
  if (side === 'left') {
    B.cyl(mats.steelDark, 1.4, 0.85, 0, 18.0, 0, 16);
    B.cyl(ACCENT, 1.0, 2.0, 0, 19.42, 0, 16);
    B.ball(ACCENT, 1.0, 0, 20.42, 0, 0.55);
  } else {
    B.cyl(mats.steelDark, 1.1, 0.7, 0, 18.0, 0, 12);
    B.cyl(ACCENT, 0.8, 1.6, 0, 19.15, 0, 12);
    B.ball(ACCENT, 0.8, 0, 19.95, 0, 0.55);
  }
  return B.finish();
}

// ---------------------------------------------------------------------------
// Build node graph + mesh definitions.
// ---------------------------------------------------------------------------

const nodes = [];
const rootNodes = [];
const meshDefs = [];

function pushMeshDef(name, buckets, extras = null) {
  const def = {name, buckets};
  if (extras) def.extras = extras;
  meshDefs.push(def);
  return meshDefs.length - 1;
}

function addChildNode(parentChildren, node) {
  const index = nodes.length;
  nodes.push(node);
  parentChildren.push(index);
  return index;
}

function pushMeshNodes(parentChildren, parentName, builder) {
  for (const bucket of builder.finish()) {
    const nodeName = `${parentName}-${bucket.material}`;
    const meshIndex = pushMeshDef(`mesh-${nodeName}`, [bucket]);
    addChildNode(parentChildren, {name: nodeName, mesh: meshIndex});
  }
}

function addMachineRoot(machine) {
  const index = nodes.length;
  const {x, z} = MACHINE_SPECS.find(spec => spec.id === machine.name);
  machine.translation = [x, 0, z];
  nodes.push(machine);
  rootNodes.push(index);
}

// Shared reusable meshes: one bollard asset and two beacon sizes for conveyors.
const assetBollard = pushMeshDef('asset-bollard', makeBollardAsset(), {reusable: true, asset: 'bollard'});
const assetBeaconLeft = pushMeshDef('asset-conveyor-beacon-left', makeConveyorBeaconAsset('left'), {
  reusable: true,
  asset: 'conveyor-beacon-left',
});
const assetBeaconRight = pushMeshDef('asset-conveyor-beacon-right', makeConveyorBeaconAsset('right'), {
  reusable: true,
  asset: 'conveyor-beacon-right',
});

// STC-01..04
for (let i = 0; i < 4; i++) {
  const id = `STC-0${i + 1}`;
  const main = new Builder();
  const forkBuilder = new Builder();
  const extensionBuilder = new Builder();
  const loadBuilder = new Builder();
  fillSTC(main, forkBuilder, extensionBuilder, loadBuilder, mats, ACCENT);
  const children = [];
  pushMeshNodes(children, id, main);

  const loadChildren = [];
  pushMeshNodes(loadChildren, `${id}-load`, loadBuilder);
  const extensionChildren = [];
  pushMeshNodes(extensionChildren, `${id}-extension`, extensionBuilder);
  addChildNode(extensionChildren, {
    name: `${id}-load`,
    translation: [0, 4.9, 12.9],
    children: loadChildren,
    extras: {role: 'load', machine: id},
  });

  const forkChildren = [];
  pushMeshNodes(forkChildren, `${id}-fork`, forkBuilder);
  addChildNode(forkChildren, {
    name: `${id}-extension`,
    translation: [0, 0, 0],
    children: extensionChildren,
    extras: {role: 'extension', machine: id},
  });
  addChildNode(children, {
    name: `${id}-fork`,
    translation: [0, 14, 0],
    children: forkChildren,
    extras: {role: 'fork', machine: id},
  });
  addMachineRoot({
    name: id,
    children,
    extras: {role: 'machine', id, kind: 'stacker-crane', accentMaterial: ACCENT},
  });
}

// RGV-01..02
for (let i = 0; i < 2; i++) {
  const id = `RGV-0${i + 1}`;
  const B = new Builder();
  const loadBuilder = new Builder();
  fillRGV(B, loadBuilder, mats, ACCENT, i);
  const children = [];
  pushMeshNodes(children, id, B);
  const loadChildren = [];
  pushMeshNodes(loadChildren, `${id}-load`, loadBuilder);
  addChildNode(children, {
    name: `${id}-load`,
    translation: [0, 16.85, 0],
    children: loadChildren,
    extras: {role: 'load', machine: id},
  });
  addMachineRoot({
    name: id,
    children,
    extras: {role: 'machine', id, kind: 'rail-guided-vehicle', accentMaterial: ACCENT},
  });
}

// PLC-01..02
for (let i = 0; i < 2; i++) {
  const id = `PLC-0${i + 1}`;
  const B = new Builder();
  fillPLC(B, mats, ACCENT, i);
  const children = [];
  pushMeshNodes(children, id, B);
  addMachineRoot({
    name: id,
    children,
    extras: {role: 'machine', id, kind: 'plc-cabinet', accentMaterial: ACCENT},
  });
}

// GTR-01 (main structure + four instances of the shared bollard mesh)
{
  const id = 'GTR-01';
  const B = new Builder();
  fillGTR(B, mats, ACCENT);
  const children = [];
  pushMeshNodes(children, id, B);
  let bollardIndex = 0;
  for (const bx of [-70.0, 70.0]) {
    for (const bz of [-13.5, 13.5]) {
      bollardIndex++;
      addChildNode(children, {
        name: `${id}-bollard-${bollardIndex}`,
        mesh: assetBollard,
        translation: [bx, 0, bz],
        extras: {reusableAsset: 'bollard'},
      });
    }
  }
  addMachineRoot({
    name: id,
    children,
    extras: {role: 'machine', id, kind: 'transfer-gantry', accentMaterial: ACCENT},
  });
}

// CNV-01..04 (body, belt arrows, load group, two instances of shared beacons)
for (const def of MACHINE_SPECS.filter(spec => spec.belt)) {
  const id = def.id;
  const hl = def.length / 2;
  const main = new Builder();
  const beltBuilder = new Builder();
  const loadBuilder = new Builder();
  fillConveyor(main, beltBuilder, loadBuilder, mats, ACCENT, def);
  const children = [];
  pushMeshNodes(children, id, main);
  addChildNode(children, {
    name: `${id}-beacon-left`,
    mesh: assetBeaconLeft,
    translation: [-hl + 6.2, 0, 13.75],
    extras: {reusableAsset: 'conveyor-beacon-left'},
  });
  addChildNode(children, {
    name: `${id}-beacon-right`,
    mesh: assetBeaconRight,
    translation: [hl - 6.2, 0, -13.75],
    extras: {reusableAsset: 'conveyor-beacon-right'},
  });
  const beltChildren = [];
  pushMeshNodes(beltChildren, `${id}-belt`, beltBuilder);
  addChildNode(children, {
    name: `${id}-belt`,
    children: beltChildren,
    extras: {role: 'belt', machine: id},
  });
  const loadChildren = [];
  pushMeshNodes(loadChildren, `${id}-load`, loadBuilder);
  addChildNode(children, {
    name: `${id}-load`,
    translation: [0, 18.85, 0],
    children: loadChildren,
    extras: {role: 'load', machine: id},
  });
  addMachineRoot({
    name: id,
    children,
    extras: {role: 'machine', id, kind: 'roller-conveyor', accentMaterial: ACCENT},
  });
}

// BAR-01
{
  const id = 'BAR-01';
  const B = new Builder();
  fillScanner(B, mats, ACCENT);
  const children = [];
  pushMeshNodes(children, id, B);
  addMachineRoot({
    name: id,
    children,
    extras: {role: 'machine', id, kind: 'scanner-arch', accentMaterial: ACCENT},
  });
}

// ---------------------------------------------------------------------------
// GLB 2.0 writer (indexed meshes, embedded binary buffer, no extensions).
// ---------------------------------------------------------------------------

function linearColor(hex) {
  const srgb = [((hex >> 16) & 255) / 255, ((hex >> 8) & 255) / 255, (hex & 255) / 255];
  return srgb.map(v => (v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4)));
}

const materialIndex = new Map(MATERIAL_SPECS.map(([name], i) => [name, i]));
const materials = MATERIAL_SPECS.map(([name, def]) => {
  const mat = {
    name,
    pbrMetallicRoughness: {
      baseColorFactor: [...linearColor(def.color), 1],
      metallicFactor: def.metalness,
      roughnessFactor: def.roughness,
    },
    extras: {role: def.role || 'shared-environment-material'},
  };
  if (def.emissive !== undefined) {
    mat.emissiveFactor = linearColor(def.emissive).map(v => v * (def.emissiveIntensity ?? 1));
  }
  return mat;
});

const bufferViews = [];
const accessors = [];
const binChunks = [];
let binLength = 0;

function addBufferView(typedArray, target) {
  // Keep every view 4-byte aligned for glTF validity.
  while (binLength % 4 !== 0) {
    binChunks.push(Buffer.alloc(1));
    binLength++;
  }
  const bytes = Buffer.from(typedArray.buffer, typedArray.byteOffset, typedArray.byteLength);
  const byteOffset = binLength;
  binChunks.push(bytes);
  binLength += bytes.byteLength;
  bufferViews.push({
    buffer: 0,
    byteOffset,
    byteLength: bytes.byteLength,
    target,
  });
  return bufferViews.length - 1;
}

function addAccessor(type, componentType, typedArray, target, extra = {}) {
  const view = addBufferView(typedArray, target);
  accessors.push({
    bufferView: view,
    componentType,
    count: typedArray.length / (type === 'VEC3' ? 3 : type === 'VEC2' ? 2 : 1),
    type,
    ...extra,
  });
  return accessors.length - 1;
}

const gltfMeshes = meshDefs.map(def => {
  const primitives = def.buckets.map(bucket => {
    const material = materialIndex.get(bucket.material);
    if (material === undefined) throw new Error(`No material definition for ${bucket.material}`);
    const positions = bucket.positions;
    const min = [Infinity, Infinity, Infinity];
    const max = [-Infinity, -Infinity, -Infinity];
    for (let i = 0; i < positions.length; i += 3) {
      for (let k = 0; k < 3; k++) {
        const v = positions[i + k];
        if (v < min[k]) min[k] = v;
        if (v > max[k]) max[k] = v;
      }
    }
    const pos = addAccessor('VEC3', 5126, positions, 34962, {min, max});
    const nor = addAccessor('VEC3', 5126, bucket.normals, 34962);
    const uv = addAccessor('VEC2', 5126, bucket.uvs, 34962);
    const idx = addAccessor('SCALAR', 5125, bucket.indices, 34963);
    return {
      attributes: {POSITION: pos, NORMAL: nor, TEXCOORD_0: uv},
      indices: idx,
      material,
      mode: 4,
    };
  });
  const mesh = {name: def.name, primitives};
  if (def.extras) mesh.extras = def.extras;
  return mesh;
});

const binData = Buffer.concat(binChunks, binLength);
const gltf = {
  asset: {
    version: '2.0',
    generator: 'plc-monitor tools/export-machines.mjs',
    extras: {
      units: 'warehouse-units',
      upAxis: 'Y',
      machines: 14,
      accentMaterial: ACCENT,
      reusableAssets: ['bollard', 'conveyor-beacon-left', 'conveyor-beacon-right'],
    },
  },
  scene: 0,
  scenes: [{
    name: 'warehouse-machines',
    nodes: rootNodes,
  }],
  nodes,
  meshes: gltfMeshes,
  materials,
  accessors,
  bufferViews,
  buffers: [{byteLength: binData.length}],
};

// Pack JSON + BIN chunks with required 4-byte alignment/padding.
const jsonData = Buffer.from(JSON.stringify(gltf), 'utf8');
const jsonLength = (jsonData.length + 3) & ~3;
const jsonChunk = Buffer.alloc(jsonLength, 0x20);
jsonData.copy(jsonChunk);
const binPadding = (4 - (binData.length % 4)) % 4;
const binChunk = Buffer.concat([binData, Buffer.alloc(binPadding)], binData.length + binPadding);
const totalLength = 12 + 8 + jsonLength + 8 + binChunk.length;
const glb = Buffer.alloc(totalLength);
glb.writeUInt32LE(0x46546c67, 0); // 'glTF'
glb.writeUInt32LE(2, 4);
glb.writeUInt32LE(totalLength, 8);
glb.writeUInt32LE(jsonLength, 12);
glb.writeUInt32LE(0x4e4f534a, 16); // 'JSON'
jsonChunk.copy(glb, 20);
const binHeader = 20 + jsonLength;
glb.writeUInt32LE(binChunk.length, binHeader);
glb.writeUInt32LE(0x004e4942, binHeader + 4); // 'BIN\0'
binChunk.copy(glb, binHeader + 8);

const outputPath = resolve(process.argv[2] || 'bin/machines-base.glb');
mkdirSync(dirname(outputPath), {recursive: true});
writeFileSync(outputPath, glb);

let triangles = 0, vertices = 0;
for (const mesh of gltfMeshes) {
  for (const prim of mesh.primitives) {
    triangles += accessors[prim.indices].count / 3;
    vertices += accessors[prim.attributes.POSITION].count;
  }
}
console.log(
  `${outputPath}: GLB 2.0, ${rootNodes.length} machines, ${gltfMeshes.length} meshes, ` +
  `${gltf.materials.length} materials, ${vertices} vertices, ${triangles} triangles, ` +
  `${(glb.length / 1048576).toFixed(2)} MiB`,
);
