// Procedural warehouse environment (slab, racks, pallet stacks, rails, floor
// markings) plus Blender equipment, guards and hall walls from machines.glb.
// Floor plan (x, y, z) -> world (x - 210, z, y - 194).
// Geometry only: no camera, lights, renderer, loader, input handlers, or motion.
import * as THREE from './three.min.js';
import {MACHINE_SPECS} from './machine-layout.js';
import {addPalletLoad} from './pallet-loads.js';
import {floorContacts, paintFloor} from './warehouse-floor.js';

const FLOOR_W = 420;
const FLOOR_D = 388;
const ACCENT_MATERIAL = 'machine-accent';
// Attenuate diffuse light in linear space. Opaque parts still occlude normally.
const DIM_LIGHT = 0.48;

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


// ---------------------------------------------------------------------------
// Static environment: foundation, five rack rows, cranes/RGV rail beds, stacks.
// ---------------------------------------------------------------------------

function fillFoundation(B, mats) {
  // Expose a thin cut through the floor instead of a raised display plinth.
  B.bevel(mats.slab, FLOOR_W, 4, FLOOR_D, 0.45, 0, -2.08, 0, 0, 0, 0, 1);
  B.box(mats.underlay, 418, 1.1, 386, 0, -4.6, 0);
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
    floor: 0x868f90,
    materials: {
      slab: 0x78848a,
      underlay: 0x3c4852,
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
    floor: standard('floor-concrete', THEMES.light.floor, 0.44, 0.035),
    slab: standard('foundation-slab', THEMES.light.materials.slab, 0.82, 0.08),
    underlay: standard('foundation-shadow', THEMES.light.materials.underlay, 0.9, 0.02),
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

// Keep geometry order identical for the offline occlusion bake and WebGL.
export function buildEnvironment(mats = createMaterials()) {
  const builder = new Builder();
  fillFoundation(builder, mats);
  fillRacks(builder, mats);
  fillTracks(builder, mats);
  fillFloorStacks(builder, mats);
  const group = new THREE.Group();
  group.name = 'static-environment';
  builder.finish(group);
  return group;
}

function shadeRacks(group, values) {
  if (!values) return;
  const meshes = group.children.filter(m => !m.material.name.startsWith('foundation-'));
  if (meshes.reduce((sum,m) => sum + m.geometry.attributes.position.count, 0) !== values.length) {
    console.warn('창고 구조가 변경되어 랙 음영을 생략합니다. make rack-light 실행 필요');
    return;
  }
  let offset = 0;
  for (const {geometry, material} of meshes) {
    const count = geometry.attributes.position.count;
    const rgb = new Uint8Array(count * 3);
    for (let i = 0; i < rgb.length; i += 3) rgb[i] = rgb[i+1] = rgb[i+2] = values[offset++];
    geometry.setAttribute('color', new THREE.BufferAttribute(rgb, 3, true));
    material.vertexColors = true;
  }
}

// Material data is linear. Only the painted floor atlas is in sRGB.
function tile(image, repeatX = 1, repeatY = 1) {
  const texture = new THREE.Texture(image);
  texture.wrapS = texture.wrapT = THREE.RepeatWrapping;
  texture.repeat.set(repeatX, repeatY);
  texture.anisotropy = 4;
  texture.needsUpdate = true;
  return texture;
}

export function warehouse(scene, machines, finishes = {}) {
  if (!machines || !machines.isGroup) {
    throw new TypeError('warehouse(scene, machines): machines must be a parsed THREE.Group scene');
  }
  const mats = createMaterials();
  // One shared height/roughness tile; the authored paint, metalness, decals
  // and indicator materials remain independent of the fine surface finish.
  const steel = finishes.steel ? tile(finishes.steel) : null;
  function finishSteel(material) {
    if (!steel || material.normalMap || material.bumpMap || material.roughnessMap) return;
    material.bumpMap = material.roughnessMap = steel;
    material.bumpScale = .025;
  }
  for (const part of [mats.steel, mats.steelDark, mats.steelLight, mats.bright]) finishSteel(part);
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
      if (finishes.normal) {
        mats.floor.normalMap = tile(finishes.normal, 4, 4);
        mats.floor.normalScale.setScalar(.6);
      }
      if (finishes.roughness) mats.floor.roughnessMap = tile(finishes.roughness, 4, 4);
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

  const environmentGroup = buildEnvironment(mats);
  shadeRacks(environmentGroup, finishes.occlusion);
  root.add(environmentGroup);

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

  const imported = [];
  for (const spec of MACHINE_SPECS) {
    const group = machines.getObjectByName(spec.id);
    if (!group) throw new Error(`machines.glb is missing machine root "${spec.id}"`);
    const fork = spec.fork ? group.getObjectByName(`${spec.id}-fork`) : null;
    if (spec.fork && !fork) throw new Error(`machines.glb is missing fork group "${spec.id}-fork"`);
    const extension = fork ? fork.getObjectByName(`${spec.id}-extension`) : null;
    if (fork && (!extension || extension.parent !== fork)) {
      throw new Error(`machines.glb is missing extension group "${spec.id}-extension" under fork`);
    }
    const belt = spec.belt ? group.getObjectByName(`${spec.id}-belt`) : null;
    if (spec.belt && !belt) throw new Error(`machines.glb is missing belt group "${spec.id}-belt"`);
    const cargoAsset = Boolean(spec.fork || spec.belt || spec.id.startsWith('RGV-'));
    const load = cargoAsset ? group.getObjectByName(`${spec.id}-load`) : null;
    if (cargoAsset && !load) throw new Error(`machines.glb is missing load group "${spec.id}-load"`);
    if (load && load.parent !== (spec.fork ? extension : group)) {
      throw new Error(`load group "${spec.id}-load" has wrong parent`);
    }
    imported.push({spec, group, fork, extension, belt, load});
  }

  // Imported materials keep their authored PBR data, vertex colors and
  // texture references. Machines only get local copies so dimming stays
  // isolated; shared textures stay live until scene disposal.
  function localMaterial(material, accent, local) {
    if (material?.name === ACCENT_MATERIAL) return accent;
    if (!local.has(material)) {
      const copy = material.clone();
      if (copy.name === 'painted-blue-steel' || copy.name === 'machined-steel') finishSteel(copy);
      local.set(material, copy);
    }
    return local.get(material);
  }

  for (const {spec, group, fork, extension, belt, load} of imported) {
    const {id} = spec;
    const accent = makeAccent(id);
    const materials = new Map();
    group.traverse(node => {
      if (!node.isMesh || !node.material) return;
      node.material = Array.isArray(node.material)
        ? node.material.map(material => localMaterial(material, accent, materials))
        : localMaterial(node.material, accent, materials);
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
    if (load) {
      load.visible = false;
      entry.load = load;
    }
    if (fork) entry.fork = fork;
    if (extension) entry.extension = extension;
    if (belt) entry.belt = belt;
    assets.set(id, entry);
  }

  function addStructure(name) {
    const part = machines.children.find(node => node.name === name);
    if (!part) return;
    part.traverse(node => {
      if (!node.isMesh) return;
      node.castShadow = true;
      node.receiveShadow = true;
    });
    part.userData.warehouseStatic = true;
    root.add(part);
    return part;
  }
  addStructure('safety-guards');
  const rear = addStructure('hall-rear');
  const west = addStructure('hall-west');
  const contacts = floorContacts(FLOOR_W, FLOOR_D, assets, rear, west);
  mats.floor.aoMap = contacts.texture;
  contacts.update();

  // With an orthographic camera every ray has this direction, even when
  // panned. A small tolerance keeps both cut edges stable in plan view.
  function cutaway(direction) {
    let changed = false;
    const showRear = direction.z <= 0.01;
    const showWest = direction.x <= 0.01;
    if (rear && rear.visible !== showRear) {
      rear.visible = showRear;
      changed = true;
    }
    if (west && west.visible !== showWest) {
      west.visible = showWest;
      changed = true;
    }
    if (changed) contacts.update();
    return changed;
  }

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
      paintFloor(floorTexture.image, dark, FLOOR_W, FLOOR_D, finishes.grain);
      floorTexture.needsUpdate = true;
    }
    for (const [key, material] of Object.entries(mats)) applyPalette(material, key, palette);
    currentDark = dark;
  }

  function shade(entry) {
    for (const [base, local] of entry.materials) {
      local.color.copy(base.color);
      if (entry.dimmed) local.color.multiplyScalar(DIM_LIGHT);
    }
  }

  function setDim(id, dimmed) {
    const entry = assets.get(id);
    if (entry.dimmed === dimmed) return;
    entry.dimmed = dimmed;
    shade(entry);
  }

  theme(false);
  return {assets, theme, setDim, cutaway, updateContacts: contacts.update};
}
