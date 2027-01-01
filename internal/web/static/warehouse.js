// Procedural warehouse environment (slab, racks, pallet stacks, rails, floor
// markings) plus machine assets imported from machines.glb. Units and placement
// follow plan.js: SVG (x, y, z) -> world (x - 210, z, y - 194).
// Geometry only: no camera, lights, renderer, loader, input handlers, or motion.
import * as THREE from './three.min.js';

const FLOOR_W = 420;
const FLOOR_D = 388;
const LABEL_HEIGHTS = {stc: 107, rgv: 18, plc: 50, gtr: 46, cnv: 21, bar: 52};
const ACCENT_MATERIAL = 'machine-accent';
// Attenuate diffuse light in linear space. Opaque parts still occlude normally.
const DIM_LIGHT = 0.48;
// World placements stay in the runtime so machines.glb is a reusable local
// asset pack authored around each machine root origin.
const MACHINE_SPECS = [
  ...Array.from({length: 4}, (_, i) => ({
    id: `STC-0${i + 1}`,
    x: (62 + i * 76) - 210,
    z: (170 - i * 28) - 194,
    anchorY: LABEL_HEIGHTS.stc,
    fork: true,
  })),
  ...Array.from({length: 2}, (_, i) => ({
    id: `RGV-0${i + 1}`,
    x: (94 + i * 177) - 210,
    z: 251 - 194,
    anchorY: LABEL_HEIGHTS.rgv,
  })),
  ...Array.from({length: 2}, (_, i) => ({
    id: `PLC-0${i + 1}`,
    x: 390 - 210,
    z: (58 + i * 65) - 194,
    anchorY: LABEL_HEIGHTS.plc,
  })),
  {id: 'GTR-01', x: 211.5 - 210, z: 291 - 194, anchorY: LABEL_HEIGHTS.gtr},
  {id: 'CNV-01', x: 62 - 210, z: 335.5 - 194, anchorY: LABEL_HEIGHTS.cnv, belt: true},
  {id: 'CNV-02', x: 164 - 210, z: 335.5 - 194, anchorY: LABEL_HEIGHTS.cnv, belt: true},
  {id: 'CNV-03', x: 265 - 210, z: 335.5 - 194, anchorY: LABEL_HEIGHTS.cnv, belt: true},
  {id: 'CNV-04', x: 362.5 - 210, z: 335.5 - 194, anchorY: LABEL_HEIGHTS.cnv, belt: true},
  {id: 'BAR-01', x: 112.5 - 210, z: 336 - 194, anchorY: LABEL_HEIGHTS.bar},
];

// ---------------------------------------------------------------------------
// Batched geometry helpers. Everything is merged per material so each machine
// stays a handful of draw calls while still carrying hundreds of CAD details.
// ---------------------------------------------------------------------------

const UP = new THREE.Vector3(0, 1, 0);
const UNIT_BOX = new THREE.BoxGeometry(1, 1, 1).toNonIndexed();
const UNIT_SPHERE = new THREE.SphereGeometry(1, 16, 10).toNonIndexed();
const CYLINDERS = new Map();

function unitCylinder(segments) {
  let geometry = CYLINDERS.get(segments);
  if (!geometry) {
    geometry = new THREE.CylinderGeometry(1, 1, 1, segments, 1, false).toNonIndexed();
    CYLINDERS.set(segments, geometry);
  }
  return geometry;
}

const _v = new THREE.Vector3();
const _n = new THREE.Vector3();
const _normalMatrix = new THREE.Matrix3();
const _matrix = new THREE.Matrix4();
const _position = new THREE.Vector3();
const _scale = new THREE.Vector3();
const _quaternion = new THREE.Quaternion();
const _euler = new THREE.Euler();
const _a = new THREE.Vector3();
const _b = new THREE.Vector3();
const _mid = new THREE.Vector3();
const _dir = new THREE.Vector3();

class Builder {
  constructor() {
    this.buckets = new Map();
  }

  _bucket(material) {
    let bucket = this.buckets.get(material);
    if (!bucket) {
      bucket = {position: [], normal: [], uv: []};
      this.buckets.set(material, bucket);
    }
    return bucket;
  }

  addRaw(geometry, material, matrix) {
    const position = geometry.getAttribute('position');
    const normal = geometry.getAttribute('normal');
    const uv = geometry.getAttribute('uv');
    const index = geometry.getIndex();
    const bucket = this._bucket(material);
    _normalMatrix.getNormalMatrix(matrix);
    const count = index ? index.count : position.count;
    for (let i = 0; i < count; i++) {
      const vertex = index ? index.getX(i) : i;
      _v.fromBufferAttribute(position, vertex).applyMatrix4(matrix);
      bucket.position.push(_v.x, _v.y, _v.z);
      if (normal) {
        _n.fromBufferAttribute(normal, vertex).applyMatrix3(_normalMatrix).normalize();
        bucket.normal.push(_n.x, _n.y, _n.z);
      } else {
        bucket.normal.push(0, 1, 0);
      }
      if (uv) bucket.uv.push(uv.getX(vertex), uv.getY(vertex));
      else bucket.uv.push(0, 0);
    }
  }

  box(material, w, h, d, x, y, z, rx = 0, ry = 0, rz = 0) {
    _euler.set(rx, ry, rz);
    _quaternion.setFromEuler(_euler);
    _matrix.compose(_position.set(x, y, z), _quaternion, _scale.set(w, h, d));
    this.addRaw(UNIT_BOX, material, _matrix);
  }

  cyl(material, radius, height, x, y, z, segments = 12, rx = 0, ry = 0, rz = 0) {
    _euler.set(rx, ry, rz);
    _quaternion.setFromEuler(_euler);
    _matrix.compose(_position.set(x, y, z), _quaternion, _scale.set(radius, height, radius));
    this.addRaw(unitCylinder(segments), material, _matrix);
  }

  ball(material, radius, x, y, z, squash = 1) {
    _matrix.compose(_position.set(x, y, z), _quaternion.identity(), _scale.set(radius, radius * squash, radius));
    this.addRaw(UNIT_SPHERE, material, _matrix);
  }

  beam(material, ax, ay, az, bx, by, bz, width, depth) {
    _a.set(ax, ay, az);
    _b.set(bx, by, bz);
    _dir.subVectors(_b, _a);
    const length = _dir.length();
    if (length < 1e-4) return;
    _dir.multiplyScalar(1 / length);
    _quaternion.setFromUnitVectors(UP, _dir);
    _mid.addVectors(_a, _b).multiplyScalar(0.5);
    _matrix.compose(_mid, _quaternion, _scale.set(width, length, depth));
    this.addRaw(UNIT_BOX, material, _matrix);
  }


  bevel(material, w, h, d, radius, x, y, z, rx = 0, ry = 0, rz = 0, segments = 2) {
    const geometry = bevelBoxGeometry(w, h, d, radius, segments);
    _euler.set(rx, ry, rz);
    _quaternion.setFromEuler(_euler);
    _matrix.compose(_position.set(x, y, z), _quaternion, _scale.set(1, 1, 1));
    this.addRaw(geometry, material, _matrix);
    geometry.dispose();
  }

  finish(parent, {cast = true, receive = true} = {}) {
    const meshes = [];
    for (const [material, bucket] of this.buckets) {
      if (!bucket.position.length) continue;
      const geometry = new THREE.BufferGeometry();
      geometry.setAttribute('position', new THREE.Float32BufferAttribute(bucket.position, 3));
      geometry.setAttribute('normal', new THREE.Float32BufferAttribute(bucket.normal, 3));
      geometry.setAttribute('uv', new THREE.Float32BufferAttribute(bucket.uv, 2));
      geometry.computeBoundingBox();
      geometry.computeBoundingSphere();
      const mesh = new THREE.Mesh(geometry, material);
      mesh.name = `${parent.name || 'part'}:${material.name || 'material'}`;
      mesh.castShadow = cast;
      mesh.receiveShadow = receive;
      parent.add(mesh);
      meshes.push(mesh);
    }
    this.buckets.clear();
    return meshes;
  }
}

function roundedRectShape(w, h, radius) {
  const shape = new THREE.Shape();
  const x = -w / 2;
  const y = -h / 2;
  const r = Math.min(radius, w / 2, h / 2);
  shape.moveTo(x + r, y);
  shape.lineTo(x + w - r, y);
  shape.quadraticCurveTo(x + w, y, x + w, y + r);
  shape.lineTo(x + w, y + h - r);
  shape.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
  shape.lineTo(x + r, y + h);
  shape.quadraticCurveTo(x, y + h, x, y + h - r);
  shape.lineTo(x, y + r);
  shape.quadraticCurveTo(x, y, x + r, y);
  return shape;
}

function bevelBoxGeometry(w, h, d, radius, segments = 2) {
  const r = Math.min(radius, w * 0.24, h * 0.24, d * 0.24);
  const shape = roundedRectShape(w - 2 * r, h - 2 * r, Math.max(r * 0.45, 0.01));
  const depth = Math.max(d - 2 * r, 0.02);
  const geometry = new THREE.ExtrudeGeometry(shape, {
    depth,
    steps: 1,
    curveSegments: 2,
    bevelEnabled: true,
    bevelThickness: r,
    bevelSize: r,
    bevelSegments: segments,
  });
  geometry.translate(0, 0, -depth / 2);
  return geometry;
}

function addBolt(B, material, x, y, z, radius = 0.4, height = 0.35, axis = 'y') {
  if (axis === 'z') B.cyl(material, radius, height, x, y, z, 6, Math.PI / 2, 0, 0);
  else if (axis === 'x') B.cyl(material, radius, height, x, y, z, 6, 0, 0, Math.PI / 2);
  else B.cyl(material, radius, height, x, y, z, 6);
}


// Layered pallet loads: pallets are individual runners + boards, goods vary
// between kraft cartons, neutral cartons and stackable blue totes.
function addPalletLoad(B, mats, {x = 0, y = 0, z = 0, w = 16.4, d = 15.2, variant = 0, seed = 0, offsetX = 0, offsetZ = 0}) {
  const px = x + offsetX;
  const pz = z + offsetZ;
  const runnerH = 1.8;
  const deckH = 0.45;
  const runnerW = 2.2;
  const runnerOffset = w / 2 - runnerW / 2 - 0.6;
  for (const rx of [-runnerOffset, 0, runnerOffset]) {
    B.box(mats.wood, runnerW, runnerH, d, px + rx, y + runnerH / 2, pz);
  }
  const boards = 5;
  const gap = 0.55;
  const boardD = (d - gap * (boards - 1)) / boards;
  for (let i = 0; i < boards; i++) {
    const bz = pz - d / 2 + boardD / 2 + i * (boardD + gap);
    B.box(mats.wood, w, deckH, boardD, px, y + runnerH + deckH / 2, bz);
  }
  const baseY = y + runnerH + deckH;
  const gw = w - 2.0;
  const gd = d - 2.0;

  if (variant === 0) {
    // Two-tier kraft carton with tape, label and optional PET straps.
    const cw = gw;
    const cd = gd;
    const h1 = 4.6;
    const h2 = 2.85;
    const m1 = seed % 2 ? mats.kraft : mats.kraftLight;
    const m2 = seed % 2 ? mats.kraftLight : mats.kraft;
    const ox = ((seed % 3) - 1) * 0.4;
    const oz = (((seed >> 2) % 3) - 1) * 0.3;
    B.box(m1, cw, h1, cd, px, baseY + h1 / 2, pz);
    const y2 = baseY + h1;
    B.box(m2, cw * 0.76, h2, cd * 0.76, px + ox, y2 + h2 / 2, pz + oz);
    B.box(m2, 1.5, 0.08, cd + 0.06, px, y2 + 0.04, pz);
    B.box(m1, 1.35, 0.1, cd * 0.76 + 0.12, px + ox, y2 + h2 + 0.05, pz + oz);
    B.box(m1, 1.35, h2 + 0.04, 0.1, px + ox, y2 + h2 / 2, pz + oz + cd * 0.38 + 0.06);
    B.box(mats.carton, 2.7, 1.9, 0.13, px + cw * 0.24, baseY + h1 * 0.58, pz + cd / 2 + 0.065);
    B.box(m2, 1.7, 0.2, 0.07, px + cw * 0.24, baseY + h1 * 0.58 + 0.4, pz + cd / 2 + 0.15);
    B.box(m2, 1.1, 0.2, 0.07, px + cw * 0.24, baseY + h1 * 0.58 - 0.15, pz + cd / 2 + 0.15);
    B.box(m1, 2.2, 1.3, 0.1, px + ox, y2 + h2 * 0.55, pz + oz + cd * 0.38 + 0.06);
    if (seed % 3 === 0) {
      for (const band of [-cw * 0.29, cw * 0.29]) {
        B.box(mats.rubber, 0.3, h1 + 0.05, cd + 0.12, px + band, baseY + h1 / 2, pz);
      }
    }
  } else if (variant === 1) {
    // Stacked blue totes with steel rims, latch clips and hand-hold slots.
    const cw = gw * 0.92;
    const cd = gd * 0.92;
    const h1 = 3.85;
    const h2 = 3.45;
    B.box(mats.tote, cw, h1, cd, px, baseY + h1 / 2, pz);
    B.box(mats.steelLight, cw * 1.055, 0.5, cd * 1.055, px, baseY + h1 - 0.12, pz);
    B.box(mats.steelDark, cw * 0.86, 0.28, cd * 0.86, px, baseY + 0.14, pz);
    B.box(mats.iron, cw * 0.38, 0.95, 0.14, px, baseY + h1 * 0.68, pz + cd / 2 + 0.07);
    B.box(mats.carton, 2.25, 1.5, 0.13, px + cw * 0.28, baseY + h1 * 0.42, pz + cd / 2 + 0.065);
    for (const lx of [-cw * 0.36, cw * 0.36]) {
      B.box(mats.bright, 0.55, 1.05, 0.3, px + lx, baseY + h1 * 0.82, pz + cd / 2 + 0.08);
    }
    const ox = ((seed % 3) - 1) * 0.35;
    const oz = (((seed >> 2) % 3) - 1) * 0.25;
    const y2 = baseY + h1 + 0.13;
    B.box(mats.tote, cw * 0.86, h2, cd * 0.86, px + ox, y2 + h2 / 2, pz + oz);
    B.box(mats.steelLight, cw * 0.915, 0.46, cd * 0.915, px + ox, y2 + h2 - 0.1, pz + oz);
    B.box(mats.iron, cw * 0.34, 0.85, 0.14, px + ox, y2 + h2 * 0.68, pz + oz + cd * 0.43 + 0.07);
    for (const lx of [-cw * 0.3, cw * 0.3]) {
      B.box(mats.bright, 0.5, 0.95, 0.28, px + ox + lx, y2 + h2 * 0.82, pz + oz + cd * 0.43 + 0.08);
    }
  } else if (variant === 2) {
    // 2 x 2 x 2 mixed neutral / kraft carton grid with tapes and labels.
    const cgap = 0.45;
    const cw = (gw - cgap) / 2;
    const cd = (gd - cgap) / 2;
    const h1 = 3.35;
    const h2 = 2.85;
    const palette = [mats.carton, mats.kraft, mats.kraftLight];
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
          B.box(mats.carton, Math.min(2.3, cw * 0.55), 1.55, 0.12, cx + (ix ? -0.6 : 0.6), baseY + h1 * 0.52, cz + cd / 2 + 0.06);
          B.box(mats.carton, Math.min(1.9, cw * 0.45), 1.2, 0.1, cx - (ix ? 0.7 : 0.6), baseY + h1 + h2 * 0.55, cz + cd * 0.46 + 0.06);
        }
      }
    }
  } else {
    // Mixed pallet: tote + upright carton under a flat top carton with strap.
    const mgap = 0.5;
    const leftW = (gw - mgap) * 0.52;
    const rightW = (gw - mgap) * 0.48;
    const h1 = 4.25;
    const h2 = 2.55;
    const lx = px - (mgap / 2 + leftW / 2);
    const rx = px + (mgap / 2 + rightW / 2);
    B.box(mats.tote, leftW, h1, gd * 0.9, lx, baseY + h1 / 2, pz);
    B.box(mats.steelLight, leftW * 1.04, 0.45, gd * 0.9 * 1.04, lx, baseY + h1 - 0.12, pz);
    B.box(mats.iron, leftW * 0.4, 0.85, 0.14, lx, baseY + h1 * 0.68, pz + gd * 0.45 + 0.07);
    const cm = seed % 2 ? mats.kraft : mats.kraftLight;
    B.box(cm, rightW, h1 * 0.9, gd * 0.82, rx, baseY + h1 * 0.45, pz);
    B.box(mats.carton, Math.min(2.2, rightW * 0.55), 1.5, 0.12, rx, baseY + h1 * 0.5, pz + gd * 0.41 + 0.06);
    const topY = baseY + h1 + 0.11;
    B.box(mats.carton, gw * 0.94, h2, gd * 0.9, px, topY + h2 / 2, pz);
    B.box(mats.kraft, 1.35, 0.1, gd * 0.9 + 0.1, px, topY + h2 + 0.05, pz);
    B.box(mats.kraft, 1.35, h2 * 0.58, 0.1, px, topY + h2 * 0.7, pz + gd * 0.45 + 0.06);
    B.box(mats.rubber, gw * 0.94 + 0.12, 0.3, gd * 0.9 + 0.12, px, topY + 0.6, pz);
  }
}

// ---------------------------------------------------------------------------
// Static environment: foundation, five rack rows, cranes/RGV rail beds, stacks.
// ---------------------------------------------------------------------------

function fillFoundation(B, mats) {
  // Beveled concrete slab, top at y=0, exact 420 x 388 plan edges.
  B.bevel(mats.slab, FLOOR_W, 8, FLOOR_D, 1.3, 0, -4, 0, 0, 0, 0, 2);
  // Recessed dark kick plinth under the slab for a grounded, shadowed base.
  B.box(mats.underlay, 414, 2.6, 382, 0, -8.9, 0);
}

function fillRacks(B, mats) {
  const ROWS = 5;
  const BAYS = 10;
  const LEVELS = 5;
  const PITCH = 20;
  const LEVEL_H = 14.5;
  const X_START = -198;
  const ROW_PITCH = 76;
  const ROW_W = 24;
  const Z0 = -181;
  const LENGTH = 200;
  const CX_OFFSET = 12;
  const shelfY = (level) => 4.8 + level * LEVEL_H;

  for (let row = 0; row < ROWS; row++) {
    const x0 = X_START + row * ROW_PITCH;
    const x1 = x0 + ROW_W;
    const cx = x0 + CX_OFFSET;
    const xL = x0 + 1.9;
    const xR = x1 - 1.9;
    const zc = Z0 + LENGTH / 2;

    // Low skid runners and transverse ties (no monolithic rack block).
    for (const ex of [x0 + 2.0, x1 - 2.0]) {
      B.box(mats.steelDark, 3.2, 2.0, LENGTH, ex, 1.0, zc);
    }
    for (let bay = 0; bay <= BAYS; bay++) {
      const zb = Z0 + bay * PITCH;
      B.box(mats.steelDark, 17.8, 1.5, 2.4, cx, 1.4, zb);

      for (const [edge, side] of [[xL, -1], [xR, 1]]) {
        B.box(mats.steel, 2.4, 74.0, 2.6, edge, 40.0, zb);
        B.box(mats.steelDark, 0.32, 63.0, 0.85, edge + side * 1.21, 40.0, zb);
        B.box(mats.bright, 2.9, 0.75, 3.1, edge, 77.35, zb);
        B.box(mats.steelDark, 4.4, 0.7, 4.6, edge, 3.35, zb);
        for (const bz of [-1.4, 1.4]) {
          addBolt(B, mats.bright, edge + side * 1.5, 3.85, zb + bz, 0.34, 0.28);
        }
        for (let level = 0; level < LEVELS; level++) {
          B.box(mats.steelLight, 0.42, 2.2, 2.6, edge + side * 1.34, shelfY(level) - 0.95, zb);
        }
      }
    }

    // Blue horizontal load beams and open slatted shelf decks per level.
    for (let level = 0; level < LEVELS; level++) {
      const ys = shelfY(level);
      B.box(mats.steel, 2.3, 1.9, LENGTH, xL, ys - 0.95, zc);
      B.box(mats.steel, 2.3, 1.9, LENGTH, xR, ys - 0.95, zc);
      for (let bay = 0; bay < BAYS; bay++) {
        const bayZ = Z0 + bay * PITCH + PITCH / 2;
        for (let slat = 0; slat < 4; slat++) {
          B.box(mats.steelLight, 18.6, 0.32, 1.05, cx, ys - 0.16, bayZ + (slat - 1.5) * 3.7);
        }
      }
    }

    // Top perimeter beams and transverse ties keep the top open.
    for (const ex of [xL, xR]) {
      B.box(mats.steel, 2.4, 1.8, LENGTH, ex, 76.9, zc);
    }
    for (let bay = 0; bay <= BAYS; bay++) {
      B.box(mats.steelDark, 19.2, 1.3, 2.4, cx, 76.9, Z0 + bay * PITCH);
    }

    // X-braced upright frames at both ends and mid-row.
    for (const bay of [0, 5, 10]) {
      const zb = Z0 + bay * PITCH;
      for (const [yl, yh] of [[8.0, 36.5], [39.5, 68.0]]) {
        B.beam(mats.steelDark, x0 + 3.2, yl, zb, x1 - 3.2, yh, zb, 1.0, 0.7);
        B.beam(mats.steelDark, x1 - 3.2, yl, zb, x0 + 3.2, yh, zb, 1.0, 0.7);
      }
    }

    // Front end cap with dark ID plate; number decal is added separately.
    B.box(mats.steelDark, ROW_W, 17.0, 1.4, cx, 66.5, 20.0);
    B.box(mats.steelLight, ROW_W + 0.8, 0.9, 1.7, cx, 75.2, 20.0);
    B.box(mats.steel, ROW_W + 0.4, 0.8, 1.6, cx, 58.2, 20.0);
    for (const bx of [x0 + 2.2, x1 - 2.2]) {
      for (const by of [60.5, 72.5]) addBolt(B, mats.bright, bx, by, 20.75, 0.38, 0.28, 'z');
    }

    // Yellow floor protectors at the aisle end of each rack row.
    for (const bx of [x0 + 1.5, x1 - 1.5]) {
      B.box(mats.steelDark, 3.8, 0.8, 3.8, bx, 0.4, 23.2);
      B.box(mats.yellow, 2.5, 8.4, 2.5, bx, 5.0, 23.2);
      B.box(mats.iron, 2.58, 1.1, 2.58, bx, 5.5, 23.2);
      B.box(mats.iron, 2.58, 1.1, 2.58, bx, 7.9, 23.2);
      B.ball(mats.yellow, 1.25, bx, 9.2, 23.2, 0.45);
    }

    // Decorative pallet loads (deterministic, not a live capacity readout).
    for (let level = 0; level < LEVELS; level++) {
      for (let bay = 0; bay < BAYS; bay++) {
        const seed = (row * 17 + level * 11 + bay * 7 + level * bay) % 13;
        if (seed < 3) continue;
        const variant = (seed + row * 2 + level + bay) % 4;
        const jx = (((seed * 5 + row + bay) % 5) - 2) * 0.22;
        const jz = (((seed * 3 + level + bay * 2) % 5) - 2) * 0.22;
        addPalletLoad(B, mats, {
          x: cx,
          z: Z0 + bay * PITCH + PITCH / 2,
          y: shelfY(level),
          w: 16.2,
          d: 15.2,
          variant,
          seed: seed + row * 4 + level,
          offsetX: jx,
          offsetZ: jz,
        });
      }
    }
  }
}

function fillTracks(B, mats) {
  // Stacker-crane rails: local x offsets +/-8, length 200 (z -181..19).
  for (let i = 0; i < 4; i++) {
    const cx = -148 + i * 76;
    const zc = -81;
    const len = 200;
    for (let k = 0; k < 9; k++) {
      const tz = -172 + k * 23;
      B.box(mats.iron, 24.0, 0.7, 3.4, cx, 0.35, tz);
      for (const sx of [-8, 8]) B.box(mats.bright, 3.8, 0.4, 4.4, cx + sx, 0.82, tz);
    }
    for (const sx of [-8, 8]) {
      B.box(mats.steelLight, 2.0, 2.0, len, cx + sx, 1.0, zc);
      B.box(mats.bright, 1.0, 0.2, len - 1.2, cx + sx, 2.1, zc);
      for (const ez of [-len / 2 - 0.7, len / 2 + 0.7]) {
        const stopZ = zc + ez;
        B.box(mats.steelDark, 3.2, 2.5, 2.2, cx + sx, 2.3, stopZ);
        B.box(mats.yellow, 2.3, 1.5, 0.55, cx + sx, 3.0, stopZ - Math.sign(ez) * 1.38);
      }
    }
    // Side cable trough cover with yellow inspection markers.
    B.box(mats.steelDark, 2.4, 0.28, 188.0, cx + 12.5, 0.14, zc);
    for (const z of [-150, -90, -30, 5]) B.box(mats.yellow, 2.5, 0.08, 4.0, cx + 12.5, 0.32, z);
  }

  // RGV rails: two rails at world z = 57 +/- 8, each 166 long.
  for (let i = 0; i < 2; i++) {
    const cx = -116 + 177 * i;
    const zc = 57;
    const len = 166;
    for (let k = 0; k < 9; k++) {
      const tx = cx - 75 + k * 18.75;
      B.box(mats.iron, 3.4, 0.7, 24.0, tx, 0.35, zc);
      for (const sz of [-8, 8]) B.box(mats.bright, 4.4, 0.4, 3.8, tx, 0.82, zc + sz);
    }
    for (const sz of [-8, 8]) {
      B.box(mats.steelLight, len, 2.0, 2.0, cx, 1.0, zc + sz);
      B.box(mats.bright, len - 1.2, 0.2, 1.0, cx, 2.1, zc + sz);
      for (const ex of [-len / 2 - 0.7, len / 2 + 0.7]) {
        const stopX = cx + ex;
        B.box(mats.steelDark, 2.2, 2.5, 3.2, stopX, 2.3, zc + sz);
        B.box(mats.yellow, 0.55, 1.5, 2.3, stopX - Math.sign(ex) * 1.38, 3.0, zc + sz);
      }
    }
    B.box(mats.steelDark, 158.0, 0.28, 2.4, cx, 0.14, zc);
    for (const dx of [-60, -20, 20, 60]) B.box(mats.yellow, 4.0, 0.08, 2.5, cx + dx, 0.32, zc);
  }
}

function fillFloorStacks(B, mats) {
  const stacks = [
    {x: 174, z: -11, variant: 0, seed: 2},
    {x: 195.5, z: -11, variant: 1, seed: 5},
    {x: 174, z: 10, variant: 2, seed: 3},
    {x: 195.5, z: 10, variant: 3, seed: 4},
  ];
  for (const s of stacks) {
    addPalletLoad(B, mats, {x: s.x, y: 0, z: s.z, w: 19.0, d: 18.5, variant: s.variant, seed: s.seed});
  }
}

// ---------------------------------------------------------------------------
// Materials, floor canvas, rack number decals and theme handling.
// ---------------------------------------------------------------------------

const THEMES = {
  light: {
    floor: 0xdbe3ec,
    materials: {
      slab: 0x384b60,
      underlay: 0x0c1622,
      steel: 0x4d7396,
      steelDark: 0x2d4a65,
      steelLight: 0x9eb3c6,
      bright: 0xd4e0ea,
      iron: 0x273746,
      rubber: 0x1a222b,
      wood: 0x987956,
      kraft: 0xbc8d58,
      kraftLight: 0xd3ad7a,
      carton: 0xd8d5ca,
      tote: 0x688ba9,
      yellow: 0xd7a52d,
      screen: 0x17334a,
    },
    screenEmissive: 0x0a2235,
    screenIntensity: 0.35,
  },
  dark: {
    floor: 0x28394e,
    materials: {
      slab: 0x27394c,
      underlay: 0x060c14,
      steel: 0x6586a9,
      steelDark: 0x394f67,
      steelLight: 0x9ebcd4,
      bright: 0xb8c9d9,
      iron: 0x1d2a37,
      rubber: 0x11171f,
      wood: 0x80684b,
      kraft: 0xa27a50,
      kraftLight: 0xb99568,
      carton: 0xbdbab0,
      tote: 0x587792,
      yellow: 0xc0932e,
      screen: 0x0d2234,
    },
    screenEmissive: 0x05111c,
    screenIntensity: 0.6,
  },
};

function standard(name, color, roughness, metalness, extra = {}) {
  return new THREE.MeshStandardMaterial({name, color, roughness, metalness, ...extra});
}

function createMaterials() {
  return {
    floor: standard('floor-concrete', 0xdbe3ec, 0.86, 0.04),
    slab: standard('foundation-slab', 0x384b60, 0.82, 0.08),
    underlay: standard('foundation-shadow', 0x0c1622, 0.9, 0.02),
    steel: standard('painted-blue-steel', 0x4d7396, 0.42, 0.48),
    steelDark: standard('deep-blue-steel', 0x2d4a65, 0.46, 0.5),
    steelLight: standard('galvanized-steel', 0x9eb3c6, 0.36, 0.64),
    bright: standard('machined-steel', 0xd4e0ea, 0.28, 0.76),
    iron: standard('cast-iron', 0x273746, 0.6, 0.58),
    rubber: standard('rubber', 0x1a222b, 0.88, 0.04),
    wood: standard('pallet-wood', 0x987956, 0.84, 0.02),
    kraft: standard('kraft-carton', 0xbc8d58, 0.82, 0.02),
    kraftLight: standard('light-kraft', 0xd3ad7a, 0.84, 0.02),
    carton: standard('neutral-carton', 0xd8d5ca, 0.8, 0.03),
    tote: standard('blue-tote', 0x688ba9, 0.55, 0.08),
    yellow: standard('safety-yellow', 0xd7a52d, 0.5, 0.16),
    screen: standard('hmi-glass', 0x17334a, 0.16, 0.35, {emissive: 0x0a2235, emissiveIntensity: 0.35}),
    label: standard('rack-number-decal', 0xffffff, 0.55, 0.08),
  };
}

function makeAccent(id) {
  const accent = new THREE.MeshStandardMaterial({
    name: `${id}-accent`,
    color: 0x4b96ed,
    emissive: 0x1b5fae,
    emissiveIntensity: 0.65,
    roughness: 0.3,
    metalness: 0.3,
  });
  accent.userData.accentFor = id;
  return accent;
}

function seededRandom(seed) {
  let state = seed >>> 0;
  return () => {
    state = (state * 1664525 + 1013904223) >>> 0;
    return state / 4294967296;
  };
}

function paintFloor(canvas, dark) {
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  const W = canvas.width;
  const H = canvas.height;
  const C = dark ? {
    top: '#1d2b3c', mid: '#24364a', bottom: '#2c4056',
    tileLight: 0.035, tileDark: 0.07,
    mottleLight: 'rgba(160,190,220,0.022)', mottleDark: 'rgba(0,0,0,0.06)',
    seam: 'rgba(8,14,23,0.58)', seamLight: 'rgba(145,177,210,0.08)',
    lane: 'rgba(105,146,190,0.075)', laneEdge: 'rgba(142,174,208,0.30)',
    paint: 'rgba(168,192,217,0.72)', safety: '#c49734', hazardDark: '#101923',
    text: 'rgba(183,205,228,0.80)', textMuted: 'rgba(154,180,207,0.56)',
    contact: 'rgba(0,0,0,0.16)',
  } : {
    top: '#ccd7e3', mid: '#dce4ec', bottom: '#eef2f6',
    tileLight: 0.10, tileDark: 0.06,
    mottleLight: 'rgba(255,255,255,0.045)', mottleDark: 'rgba(54,74,98,0.035)',
    seam: 'rgba(70,91,116,0.22)', seamLight: 'rgba(255,255,255,0.35)',
    lane: 'rgba(79,113,148,0.075)', laneEdge: 'rgba(71,97,127,0.38)',
    paint: 'rgba(248,251,254,0.92)', safety: '#d3a034', hazardDark: '#263646',
    text: 'rgba(41,61,84,0.86)', textMuted: 'rgba(55,78,104,0.65)',
    contact: 'rgba(31,50,73,0.055)',
  };

  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.clearRect(0, 0, W, H);
  ctx.setTransform(W / FLOOR_W, 0, 0, H / FLOOR_D, 0, 0);
  ctx.lineJoin = 'miter';

  const base = ctx.createLinearGradient(0, 0, 70, FLOOR_D);
  base.addColorStop(0, C.top);
  base.addColorStop(0.55, C.mid);
  base.addColorStop(1, C.bottom);
  ctx.fillStyle = base;
  ctx.fillRect(0, 0, FLOOR_W, FLOOR_D);

  const random = seededRandom(0x51a7c0de);
  // Tonal variation per concrete bay.
  for (let gy = 0; gy < 9; gy++) {
    for (let gx = 0; gx < 10; gx++) {
      const v = random();
      ctx.fillStyle = v > 0.5
        ? `rgba(255,255,255,${(v - 0.5) * C.tileLight})`
        : `rgba(0,0,0,${(0.5 - v) * C.tileDark})`;
      ctx.fillRect(gx * 42, gy * 43.1, 42, 43.1);
    }
  }
  // Soft concrete mottling and fine aggregate speckle.
  for (let i = 0; i < 520; i++) {
    const x = random() * FLOOR_W;
    const y = random() * FLOOR_D;
    const rx = 1.5 + random() * 13;
    ctx.fillStyle = random() > 0.5 ? C.mottleLight : C.mottleDark;
    ctx.beginPath();
    ctx.ellipse(x, y, rx, rx * (0.3 + random() * 0.4), random() * Math.PI, 0, Math.PI * 2);
    ctx.fill();
  }
  for (let i = 0; i < 1300; i++) {
    ctx.fillStyle = random() > 0.5 ? C.mottleLight : C.mottleDark;
    ctx.fillRect(random() * FLOOR_W, random() * FLOOR_D, 0.22 + random() * 0.5, 0.22 + random() * 0.5);
  }

  // Expansion joints every 42 x 43.1 units with a fine highlight edge.
  for (let i = 1; i < 10; i++) {
    const x = i * 42;
    ctx.strokeStyle = C.seam;
    ctx.lineWidth = 0.3;
    ctx.beginPath();
    ctx.moveTo(x, 0);
    ctx.lineTo(x, FLOOR_D);
    ctx.stroke();
    ctx.strokeStyle = C.seamLight;
    ctx.lineWidth = 0.16;
    ctx.beginPath();
    ctx.moveTo(x + 0.22, 0);
    ctx.lineTo(x + 0.22, FLOOR_D);
    ctx.stroke();
  }
  for (let j = 1; j < 9; j++) {
    const y = j * 43.1;
    ctx.strokeStyle = C.seam;
    ctx.lineWidth = 0.3;
    ctx.beginPath();
    ctx.moveTo(0, y);
    ctx.lineTo(FLOOR_W, y);
    ctx.stroke();
    ctx.strokeStyle = C.seamLight;
    ctx.lineWidth = 0.16;
    ctx.beginPath();
    ctx.moveTo(0, y + 0.22);
    ctx.lineTo(FLOOR_W, y + 0.22);
    ctx.stroke();
  }

  const rounded = (x, y, w, h, r) => {
    const rr = Math.min(r, w / 2, h / 2);
    ctx.beginPath();
    ctx.moveTo(x + rr, y);
    ctx.lineTo(x + w - rr, y);
    ctx.quadraticCurveTo(x + w, y, x + w, y + rr);
    ctx.lineTo(x + w, y + h - rr);
    ctx.quadraticCurveTo(x + w, y + h, x + w - rr, y + h);
    ctx.lineTo(x + rr, y + h);
    ctx.quadraticCurveTo(x, y + h, x, y + h - rr);
    ctx.lineTo(x, y + rr);
    ctx.quadraticCurveTo(x, y, x + rr, y);
    ctx.closePath();
  };
  // Painterly contact shadows under racks and fixed equipment.
  const contact = (x, y, w, h, layers = [[3.2, 0.65], [1.6, 1]]) => {
    for (const [grow, weight] of layers) {
      ctx.save();
      ctx.globalAlpha = weight;
      ctx.fillStyle = C.contact;
      rounded(x - grow, y - grow, w + grow * 2, h + grow * 2, 4 + grow);
      ctx.fill();
      ctx.restore();
    }
  };
  for (let i = 0; i < 5; i++) contact(12 + i * 76, 13, 24, 202);
  for (const [x, y, w, h] of [[367, 40, 45, 36], [367, 105, 45, 36], [135, 278, 152, 27]]) {
    contact(x, y, w, h);
  }
  contact(7, 238, 347, 28, [[2, 1]]);
  contact(6, 316, 407, 43, [[2, 1]]);

  // Subtle painted transfer lanes.
  ctx.fillStyle = C.lane;
  ctx.fillRect(4, 229, 349, 46);
  ctx.fillRect(4, 310, 412, 52);
  ctx.save();
  ctx.strokeStyle = C.laneEdge;
  ctx.lineWidth = 0.42;
  ctx.setLineDash([4.6, 3.4]);
  ctx.strokeRect(6.6, 231.6, 343.8, 40.8);
  ctx.strokeRect(6.6, 312.6, 406.8, 46.8);
  ctx.restore();

  // Perimeter walkway line.
  ctx.strokeStyle = C.paint;
  ctx.lineWidth = 0.5;
  ctx.strokeRect(5.6, 5.6, 408.8, 376.8);

  // Dashed safety lines from plan.js: conveyor lane front and right divider.
  ctx.save();
  ctx.strokeStyle = C.safety;
  ctx.lineWidth = 0.95;
  ctx.setLineDash([5.8, 3.5]);
  ctx.beginPath();
  ctx.moveTo(12, 366);
  ctx.lineTo(401, 366);
  ctx.stroke();
  ctx.beginPath();
  ctx.moveTo(357, 12);
  ctx.lineTo(357, 216);
  ctx.stroke();
  ctx.restore();

  // Striped hazard clippings on the floor.
  const hazard = (x, y, w, h, stripe = 3.0) => {
    ctx.save();
    ctx.beginPath();
    ctx.rect(x, y, w, h);
    ctx.clip();
    ctx.fillStyle = C.safety;
    ctx.fillRect(x, y, w, h);
    ctx.strokeStyle = C.hazardDark;
    ctx.lineWidth = 1.35;
    ctx.beginPath();
    for (let d = x - h - stripe; d < x + w + h + stripe; d += stripe) {
      ctx.moveTo(d, y + h);
      ctx.lineTo(d + h, y);
    }
    ctx.stroke();
    ctx.restore();
  };
  const hazardFrame = (x, y, w, h, band = 2.1) => {
    hazard(x - band, y - band, w + band * 2, band);
    hazard(x - band, y + h, w + band * 2, band);
    hazard(x - band, y, band, h);
    hazard(x + w, y, band, h);
  };
  // Rack-end floor hazard strips in front of each row.
  for (let i = 0; i < 5; i++) hazard(11 + i * 76, 215.5, 26, 2.9);
  // PLC keep-clear zones.
  hazardFrame(372, 45, 36, 26, 2.1);
  hazardFrame(372, 110, 36, 26, 2.1);
  // Scanner and transfer gantry keep-clear frames.
  hazardFrame(103, 313, 19, 46, 1.4);
  hazardFrame(138, 279, 145, 23, 1.4);

  // Flow arrows along the conveyor lane front.
  const arrow = (cx, cy) => {
    ctx.fillStyle = C.safety;
    ctx.beginPath();
    ctx.moveTo(cx - 6.0, cy - 0.9);
    ctx.lineTo(cx + 1.4, cy - 0.9);
    ctx.lineTo(cx + 1.4, cy - 3.1);
    ctx.lineTo(cx + 6.2, cy);
    ctx.lineTo(cx + 1.4, cy + 3.1);
    ctx.lineTo(cx + 1.4, cy + 0.9);
    ctx.lineTo(cx - 6.0, cy + 0.9);
    ctx.closePath();
    ctx.fill();
  };
  for (let i = 0; i < 4; i++) arrow(83 + i * 81, 371.0);

  // Painted aisle and row numbering along the front of the rack field.
  ctx.textAlign = 'center';
  ctx.textBaseline = 'alphabetic';
  ctx.fillStyle = C.text;
  ctx.font = '700 7.2px "Arial Narrow", "Helvetica Neue", Arial, sans-serif';
  for (let i = 0; i < 5; i++) {
    ctx.fillText(`R${String(i + 1).padStart(2, '0')}`, 24 + i * 76, 225.7);
  }
  ctx.font = '800 10.4px "Arial Narrow", "Helvetica Neue", Arial, sans-serif';
  for (let i = 0; i < 4; i++) {
    ctx.fillText(`A${i + 1}`, 62 + i * 76, 226.2);
  }
  // Lane legends.
  ctx.fillStyle = C.textMuted;
  ctx.font = '700 4.4px "Arial Narrow", "Helvetica Neue", Arial, sans-serif';
  ctx.fillText('RGV TRANSFER', 178.5, 236.6);
  ctx.font = '700 5.0px "Arial Narrow", "Helvetica Neue", Arial, sans-serif';
  ctx.fillText('CONVEYOR LINE  01 - 04', 212.0, 307.9);

  // Small L-shaped corner ticks around the central operating zone.
  ctx.strokeStyle = C.paint;
  ctx.lineWidth = 0.7;
  const tick = 4.2;
  for (const [x, y, sx, sy] of [[134, 276, 1, 1], [287, 276, -1, 1], [134, 306, 1, -1], [287, 306, -1, -1]]) {
    ctx.beginPath();
    ctx.moveTo(x + sx * tick, y);
    ctx.lineTo(x, y);
    ctx.lineTo(x, y + sy * tick);
    ctx.stroke();
  }
  ctx.setTransform(1, 0, 0, 1, 0, 0);
}

function makeRackLabelAtlas() {
  if (typeof document === 'undefined') return null;
  const canvas = document.createElement('canvas');
  canvas.width = 640;
  canvas.height = 128;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;
  for (let i = 0; i < 5; i++) {
    const x = i * 128;
    const grad = ctx.createLinearGradient(x, 0, x + 128, 128);
    grad.addColorStop(0, '#263e58');
    grad.addColorStop(1, '#17283b');
    ctx.fillStyle = grad;
    ctx.fillRect(x, 0, 128, 128);
    ctx.strokeStyle = 'rgba(213,229,245,0.55)';
    ctx.lineWidth = 3;
    ctx.strokeRect(x + 7, 7, 114, 114);
    // small registration ticks at the bottom of each plate
    ctx.fillStyle = 'rgba(213,229,245,0.42)';
    ctx.fillRect(x + 20, 108, 88, 2);
    ctx.fillStyle = '#e6eef7';
    ctx.font = '700 78px "Arial Narrow", "Helvetica Neue", Arial, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(String(i + 1).padStart(2, '0'), x + 64, 63);
  }
  const texture = new THREE.CanvasTexture(canvas);
  texture.name = 'rack-number-atlas';
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = 4;
  return texture;
}

// ---------------------------------------------------------------------------
// Public API.
// ---------------------------------------------------------------------------

export function warehouse(scene, machines) {
  if (!machines || !machines.isGroup) {
    throw new TypeError('warehouse(scene, machines): machines must be a parsed THREE.Group scene');
  }
  const mats = createMaterials();
  const root = new THREE.Group();
  root.name = 'warehouse';

  // Floor canvas texture: concrete, joints, markings, hazard strips and text.
  let floorTexture = null;
  if (typeof document !== 'undefined') {
    const canvas = document.createElement('canvas');
    canvas.width = 2048;
    canvas.height = 1892;
    if (canvas.getContext('2d')) {
      floorTexture = new THREE.CanvasTexture(canvas);
      floorTexture.name = 'floor-surface';
      floorTexture.colorSpace = THREE.SRGBColorSpace;
      floorTexture.wrapS = THREE.ClampToEdgeWrapping;
      floorTexture.wrapT = THREE.ClampToEdgeWrapping;
      floorTexture.minFilter = THREE.LinearMipmapLinearFilter;
      floorTexture.magFilter = THREE.LinearFilter;
      floorTexture.anisotropy = 8;
      mats.floor.map = floorTexture;
      mats.floor.needsUpdate = true;
    }
  }

  // Floor plane at y=0.012 over the slab; exact 420 x 388 edges.
  const floorGeometry = new THREE.PlaneGeometry(FLOOR_W, FLOOR_D);
  floorGeometry.rotateX(-Math.PI / 2);
  const floorMesh = new THREE.Mesh(floorGeometry, mats.floor);
  floorMesh.name = 'floor';
  floorMesh.position.y = 0.012;
  floorMesh.receiveShadow = true;
  floorMesh.castShadow = false;
  root.add(floorMesh);

  // Static environment merged per material.
  const environment = new Builder();
  fillFoundation(environment, mats);
  fillRacks(environment, mats);
  fillTracks(environment, mats);
  fillFloorStacks(environment, mats);
  const environmentGroup = new THREE.Group();
  environmentGroup.name = 'static-environment';
  root.add(environmentGroup);
  environment.finish(environmentGroup, {cast: true, receive: true});

  // Rack number decals, merged into one mesh with the atlas map.
  const labelAtlas = makeRackLabelAtlas();
  if (labelAtlas) {
    mats.label.map = labelAtlas;
    mats.label.needsUpdate = true;
    const labelGroup = new THREE.Group();
    labelGroup.name = 'rack-number-labels';
    root.add(labelGroup);
    const labels = new Builder();
    for (let i = 0; i < 5; i++) {
      const geometry = new THREE.PlaneGeometry(15, 9);
      const uv = geometry.getAttribute('uv');
      for (let k = 0; k < uv.count; k++) uv.setX(k, (i + uv.getX(k)) / 5);
      _matrix.makeTranslation(-186 + i * 76, 66.4, 20.77);
      labels.addRaw(geometry, mats.label, _matrix);
      geometry.dispose();
    }
    labels.finish(labelGroup, {cast: false, receive: false});
  }

  const assets = new Map();
  const sharedMaterials = new Map(Object.values(mats).map(m => [m.name, m]));

  // Gather every loader-owned material/texture before rebinding so they can
  // be disposed once primitives point at the shared environment materials.
  const loadedMaterials = new Set();
  const loadedTextures = new Set();
  machines.traverse(node => {
    if (!node.isMesh || !node.material) return;
    for (const material of Array.isArray(node.material) ? node.material : [node.material]) {
      if (!material || loadedMaterials.has(material)) continue;
      loadedMaterials.add(material);
      for (const value of Object.values(material)) {
        if (value && value.isTexture) loadedTextures.add(value);
      }
    }
  });

  const imported = [];
  for (const spec of MACHINE_SPECS) {
    const group = machines.getObjectByName(spec.id);
    if (!group) throw new Error(`machines.glb is missing machine root "${spec.id}"`);
    const fork = spec.fork ? group.getObjectByName(`${spec.id}-fork`) : null;
    if (spec.fork && !fork) throw new Error(`machines.glb is missing fork group "${spec.id}-fork"`);
    const belt = spec.belt ? group.getObjectByName(`${spec.id}-belt`) : null;
    if (spec.belt && !belt) throw new Error(`machines.glb is missing belt group "${spec.id}-belt"`);
    imported.push({spec, group, fork, belt});
  }

  // Equipment gets its own material copies so one machine can dim without
  // touching the static environment or neighboring machines.
  function remapMaterial(material, id, accent, local) {
    const name = material?.name;
    if (name === ACCENT_MATERIAL) return accent;
    const shared = sharedMaterials.get(name);
    if (!shared) throw new Error(`machines.glb material "${name || '(unnamed)'}" on ${id} has no shared environment material`);
    if (!local.has(shared)) local.set(shared, shared.clone());
    return local.get(shared);
  }

  for (const {spec, group, fork, belt} of imported) {
    const {id} = spec;
    const accent = makeAccent(id);
    const materials = new Map();
    group.traverse(node => {
      if (!node.isMesh || !node.material) return;
      node.material = Array.isArray(node.material)
        ? node.material.map(material => remapMaterial(material, id, accent, materials))
        : remapMaterial(node.material, id, accent, materials);
      node.castShadow = true;
      node.receiveShadow = true;
    });
    if (belt) {
      belt.traverse(node => {
        if (!node.isMesh) return;
        node.castShadow = false;
        node.receiveShadow = false;
      });
      belt.visible = false;
    }

    root.add(group);
    group.name = id;
    group.userData.id = id;
    group.position.set(spec.x, 0, spec.z);
    const anchor = new THREE.Object3D();
    anchor.name = `${id}-anchor`;
    anchor.position.set(0, spec.anchorY, 0);
    group.add(anchor);
    const entry = {group, anchor, accent, materials, dimmed: false};
    if (fork) entry.fork = fork;
    if (belt) entry.belt = belt;
    assets.set(id, entry);
  }

  // Parsed materials are replaced above; drop their loader-owned resources.
  for (const texture of loadedTextures) texture.dispose();
  for (const material of loadedMaterials) material.dispose();

  scene.add(root);

  function applyPalette(material, key, palette) {
    if (key === 'floor') {
      material.color.setHex(material.map ? 0xffffff : palette.floor);
      return;
    }
    if (palette.materials[key] !== undefined) material.color.setHex(palette.materials[key]);
    if (key === 'screen') {
      material.emissive.setHex(palette.screenEmissive);
      material.emissiveIntensity = palette.screenIntensity;
    }
  }

  let currentDark = null;
  function theme(dark) {
    dark = Boolean(dark);
    const palette = dark ? THEMES.dark : THEMES.light;
    if (floorTexture && currentDark !== dark) {
      paintFloor(floorTexture.image, dark);
      floorTexture.needsUpdate = true;
    }
    for (const [key, material] of Object.entries(mats)) applyPalette(material, key, palette);
    for (const entry of assets.values()) shade(entry);
    currentDark = dark;
  }

  function shade(entry) {
    for (const [base, local] of entry.materials) {
      local.color.copy(base.color);
      if (entry.dimmed) local.color.multiplyScalar(DIM_LIGHT);
      local.emissive.copy(base.emissive);
      local.emissiveIntensity = base.emissiveIntensity;
    }
  }

  function setDim(id, dimmed) {
    const entry = assets.get(id);
    if (entry.dimmed === dimmed) return;
    entry.dimmed = dimmed;
    shade(entry);
  }

  theme(false);
  return {assets, theme, setDim};
}
