// Model-space contour outlines for the warehouse twin. Outlines are built
// lazily from each asset's actual geometry (crane forks and tines outlined
// separately, cargo excluded), then drawn as thin unlit tubes with depth
// testing disabled so faults and selections remain readable through racks
// and machinery.
import * as THREE from './three.min.js';

const CORE_RADIUS = 0.34;
const HALO_RADIUS = 0.8;
const TUBE_SIDES = 6;
const MIN_TRIANGLE_EDGE = 2.0;
const MIN_RING_SPAN = 3.5;
const MIN_RING_AREA = 6.0;
const MAX_BAND_RINGS = 128;

const PALETTE = {
  light: {
    faultCore: 0xe91332, faultHalo: 0xff2444, faultHaloOpacity: 0.26,
    selectCore: 0x0a50e6, selectHalo: 0x1766ff, selectHaloOpacity: 0.28,
    pairHalo: 0x0f5cff, pairHaloOpacity: 0.55,
    matchCore: 0x2f6fd6, matchHalo: 0x3f7fff, matchHaloOpacity: 0.15,
  },
  dark: {
    faultCore: 0xff5872, faultHalo: 0xff3c5c, faultHaloOpacity: 0.3,
    selectCore: 0x6bbcff, selectHalo: 0x53a8ff, selectHaloOpacity: 0.3,
    pairHalo: 0x70c2ff, pairHaloOpacity: 0.58,
    matchCore: 0x67a6e6, matchHalo: 0x559df0, matchHaloOpacity: 0.17,
  },
};

const clamp = (v, lo, hi) => v < lo ? lo : v > hi ? hi : v;

function outlineMaterial() {
  return new THREE.MeshBasicMaterial({
    color: 0xffffff,
    transparent: true,
    opacity: 1,
    depthTest: false,
    depthWrite: false,
    toneMapped: false,
    fog: false,
    side: THREE.DoubleSide,
    blending: THREE.NormalBlending,
  });
}

function lineMaterial() {
  return new THREE.LineBasicMaterial({
    color: 0xffffff,
    transparent: true,
    opacity: 1,
    depthTest: false,
    depthWrite: false,
    toneMapped: false,
    fog: false,
  });
}

function applyPalette(materials, palette) {
  const set = (material, color, opacity) => {
    material.color.setHex(color);
    material.opacity = opacity;
  };
  set(materials.faultCore, palette.faultCore, 1);
  set(materials.faultHalo, palette.faultHalo, palette.faultHaloOpacity);
  set(materials.selectCore, palette.selectCore, 1);
  set(materials.selectHalo, palette.selectHalo, palette.selectHaloOpacity);
  set(materials.pairHalo, palette.pairHalo, palette.pairHaloOpacity);
  set(materials.matchCore, palette.matchCore, 0.82);
  set(materials.matchHalo, palette.matchHalo, palette.matchHaloOpacity);
  set(materials.faultLine, palette.faultCore, 1);
  set(materials.selectLine, palette.selectCore, 1);
  set(materials.matchLine, palette.matchCore, 0.88);
}

function convexHull(points) {
  if (points.length < 3) return null;
  points.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const cross = (o, a, b) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
  const lower = [];
  for (const p of points) {
    if (lower.length && p[0] === lower[lower.length - 1][0] && p[1] === lower[lower.length - 1][1]) continue;
    while (lower.length >= 2 && cross(lower[lower.length - 2], lower[lower.length - 1], p) <= 1e-6) lower.pop();
    lower.push(p);
  }
  const upper = [];
  for (let i = points.length - 1; i >= 0; i--) {
    const p = points[i];
    if (upper.length && p[0] === upper[upper.length - 1][0] && p[1] === upper[upper.length - 1][1]) continue;
    while (upper.length >= 2 && cross(upper[upper.length - 2], upper[upper.length - 1], p) <= 1e-6) upper.pop();
    upper.push(p);
  }
  lower.pop();
  upper.pop();
  const hull = lower.concat(upper);
  return hull.length >= 3 ? hull : null;
}

function hullArea(hull) {
  let area = 0;
  for (let i = 0; i < hull.length; i++) {
    const a = hull[i];
    const b = hull[(i + 1) % hull.length];
    area += a[0] * b[1] - b[0] * a[1];
  }
  return Math.abs(area) * 0.5;
}

// Collect coarse triangles from an asset's render geometry in the local space
// of `target`, skipping tiny fasteners and hollow detail.
function collectTriangles(meshes, target) {
  target.updateWorldMatrix(true, true);
  const worldToLocal = new THREE.Matrix4().copy(target.matrixWorld).invert();
  const local = new THREE.Matrix4();
  const a = new THREE.Vector3();
  const b = new THREE.Vector3();
  const c = new THREE.Vector3();
  const triangles = [];
  let minX = Infinity, maxX = -Infinity;
  let minY = Infinity, maxY = -Infinity;
  let minZ = Infinity, maxZ = -Infinity;

  for (const mesh of meshes) {
    if (mesh.userData.twinOutline || !mesh.visible) continue;
    const geometry = mesh.geometry;
    if (!geometry || typeof geometry.getAttribute !== 'function') continue;
    const position = geometry.getAttribute('position');
    if (!position || position.itemSize < 3) continue;
    const index = typeof geometry.getIndex === 'function' ? geometry.getIndex() : null;
    const count = index ? index.count : position.count;
    if (count < 3) continue;
    local.multiplyMatrices(worldToLocal, mesh.matrixWorld);
    for (let i = 0; i + 2 < count; i += 3) {
      const ia = index ? index.getX(i) : i;
      const ib = index ? index.getX(i + 1) : i + 1;
      const ic = index ? index.getX(i + 2) : i + 2;
      a.fromBufferAttribute(position, ia).applyMatrix4(local);
      b.fromBufferAttribute(position, ib).applyMatrix4(local);
      c.fromBufferAttribute(position, ic).applyMatrix4(local);
      if (!Number.isFinite(a.x + a.y + a.z + b.x + b.y + b.z + c.x + c.y + c.z)) continue;
      const ab = (a.x - b.x) ** 2 + (a.y - b.y) ** 2 + (a.z - b.z) ** 2;
      const bc = (b.x - c.x) ** 2 + (b.y - c.y) ** 2 + (b.z - c.z) ** 2;
      const ca = (c.x - a.x) ** 2 + (c.y - a.y) ** 2 + (c.z - a.z) ** 2;
      if (Math.max(ab, bc, ca) < MIN_TRIANGLE_EDGE * MIN_TRIANGLE_EDGE) continue;
      const x0 = Math.min(a.x, b.x, c.x);
      const x1 = Math.max(a.x, b.x, c.x);
      const y0 = Math.min(a.y, b.y, c.y);
      const y1 = Math.max(a.y, b.y, c.y);
      const z0 = Math.min(a.z, b.z, c.z);
      const z1 = Math.max(a.z, b.z, c.z);
      triangles.push({
        ax: a.x, ay: a.y, az: a.z,
        bx: b.x, by: b.y, bz: b.z,
        cx: c.x, cy: c.y, cz: c.z,
        x0, x1, y0, y1, z0, z1,
      });
      if (x0 < minX) minX = x0;
      if (x1 > maxX) maxX = x1;
      if (y0 < minY) minY = y0;
      if (y1 > maxY) maxY = y1;
      if (z0 < minZ) minZ = z0;
      if (z1 > maxZ) maxZ = z1;
    }
  }
  if (!triangles.length) return null;
  return {triangles, minX, maxX, minY, maxY, minZ, maxZ};
}

function buildRings(info) {
  const {triangles, minX, maxX, minY, maxY, minZ, maxZ} = info;
  const height = maxY - minY;
  const bands = clamp(Math.round(height / 12), 4, 9);
  const step = height / bands || 1;
  const cellSize = clamp(Math.max(maxX - minX, maxZ - minZ) / 24, 3.5, 8);
  const sampleStep = cellSize * 0.9;
  const bandRings = [];

  for (const tri of triangles) {
    const samples = [];
    const edges = [
      [tri.ax, tri.az, tri.bx, tri.bz],
      [tri.bx, tri.bz, tri.cx, tri.cz],
      [tri.cx, tri.cz, tri.ax, tri.az],
    ];
    let longest = 0, longestLen = -1;
    for (let e = 0; e < 3; e++) {
      const [x1, z1, x2, z2] = edges[e];
      const len = (x2 - x1) ** 2 + (z2 - z1) ** 2;
      if (len > longestLen) { longestLen = len; longest = e; }
    }
    for (let e = 0; e < 3; e++) {
      if (e === longest) continue;
      const [x1, z1, x2, z2] = edges[e];
      const dx = x2 - x1;
      const dz = z2 - z1;
      const len = Math.hypot(dx, dz);
      const n = Math.max(1, Math.ceil(len / sampleStep));
      for (let k = 0; k <= n; k++) {
        const t = k / n;
        samples.push(x1 + dx * t, z1 + dz * t);
      }
    }
    tri.samples = samples;
  }

  for (let band = 0; band < bands; band++) {
    const by0 = minY + band * step;
    const by1 = band === bands - 1 ? maxY : by0 + step;
    const cells = new Map();
    let currentY0 = by0;
    let currentY1 = by1;
    function addPoint(x, z) {
      const qx = Math.round(x * 2);
      const qz = Math.round(z * 2);
      const px = qx * 0.5;
      const pz = qz * 0.5;
      const ix = Math.floor(px / cellSize);
      const iz = Math.floor(pz / cellSize);
      const key = (ix + 512) * 1024 + (iz + 512);
      let cell = cells.get(key);
      if (!cell) {
        cell = {ix, iz, points: new Map(), y0: currentY0, y1: currentY1};
        cells.set(key, cell);
      }
      if (currentY0 < cell.y0) cell.y0 = currentY0;
      if (currentY1 > cell.y1) cell.y1 = currentY1;
      cell.points.set((qx + 2048) * 8192 + (qz + 2048), [px, pz]);
    }
    for (const tri of triangles) {
      if (tri.y1 < by0 || tri.y0 > by1) continue;
      currentY0 = Math.max(by0, tri.y0);
      currentY1 = Math.min(by1, tri.y1);
      if (currentY1 < currentY0) { currentY0 = by0; currentY1 = by1; }
      const s = tri.samples;
      for (let i = 0; i < s.length; i += 2) addPoint(s[i], s[i + 1]);
    }

    const compOf = new Map();
    const comps = [];
    for (const [key, cell] of cells) {
      if (compOf.has(key)) continue;
      const id = comps.length;
      const comp = {cells: [], points: new Map(), minX: Infinity, maxX: -Infinity, minZ: Infinity, maxZ: -Infinity, y0: Infinity, y1: -Infinity};
      compOf.set(key, id);
      const stack = [cell];
      while (stack.length) {
        const cur = stack.pop();
        comp.cells.push(cur);
        if (cur.y0 < comp.y0) comp.y0 = cur.y0;
        if (cur.y1 > comp.y1) comp.y1 = cur.y1;
        for (const [pk, pt] of cur.points) comp.points.set(pk, pt);
        for (let dx = -1; dx <= 1; dx++) {
          for (let dz = -1; dz <= 1; dz++) {
            if (!dx && !dz) continue;
            const nkey = (cur.ix + dx + 512) * 1024 + (cur.iz + dz + 512);
            if (!cells.has(nkey) || compOf.has(nkey)) continue;
            compOf.set(nkey, id);
            stack.push(cells.get(nkey));
          }
        }
      }
      comps.push(comp);
    }

    const rings = [];
    for (const comp of comps) {
      if (comp.points.size < 3) continue;
      const pts = Array.from(comp.points.values());
      for (const p of pts) {
        if (p[0] < comp.minX) comp.minX = p[0];
        if (p[0] > comp.maxX) comp.maxX = p[0];
        if (p[1] < comp.minZ) comp.minZ = p[1];
        if (p[1] > comp.maxZ) comp.maxZ = p[1];
      }
      const spanX = comp.maxX - comp.minX;
      const spanZ = comp.maxZ - comp.minZ;
      if (Math.hypot(spanX, spanZ) < MIN_RING_SPAN) continue;
      const hull = convexHull(pts);
      if (!hull || hullArea(hull) < MIN_RING_AREA) continue;
      let cy = clamp((comp.y0 + comp.y1) * 0.5, by0, by1);
      if (band === 0) {
        cy = clamp(comp.y0 + Math.min((comp.y1 - comp.y0) * 0.2, step * 0.15), by0, by1);
      } else if (band === bands - 1) {
        cy = clamp(comp.y1 - Math.min((comp.y1 - comp.y0) * 0.2, step * 0.15), by0, by1);
      }
      let sx = 0, sz = 0;
      for (const p of hull) { sx += p[0]; sz += p[1]; }
      rings.push({
        band,
        cx: sx / hull.length,
        cz: sz / hull.length,
        minX: comp.minX, maxX: comp.maxX,
        minZ: comp.minZ, maxZ: comp.maxZ,
        points: hull.map(([x, z]) => [x, cy, z]),
      });
      if (rings.length >= MAX_BAND_RINGS) break;
    }
    bandRings.push(rings);
  }
  return {bandRings, bands};
}

function gapBetween(a, b) {
  const dx = a.maxX < b.minX ? b.minX - a.maxX : b.maxX < a.minX ? a.minX - b.maxX : 0;
  const dz = a.maxZ < b.minZ ? b.minZ - a.maxZ : b.maxZ < a.minZ ? a.minZ - b.maxZ : 0;
  return Math.hypot(dx, dz);
}

function buildStruts(bandRings, cellSize) {
  const struts = [];
  const seen = new Set();
  const maxGap = Math.max(4, cellSize * 1.2);
  function nearestIndex(points, x, z) {
    let best = -1;
    let dist = Infinity;
    for (let i = 0; i < points.length; i++) {
      const p = points[i];
      const d = (p[0] - x) ** 2 + (p[2] - z) ** 2;
      if (d < dist) { dist = d; best = i; }
    }
    return {index: best, dist: Math.sqrt(dist)};
  }
  function addStrut(a, b) {
    const ka = `${a[0].toFixed(1)},${a[1].toFixed(1)},${a[2].toFixed(1)}`;
    const kb = `${b[0].toFixed(1)},${b[1].toFixed(1)},${b[2].toFixed(1)}`;
    const key = ka < kb ? `${ka}|${kb}` : `${kb}|${ka}`;
    if (seen.has(key)) return;
    seen.add(key);
    struts.push([a, b]);
  }
  for (let band = 1; band < bandRings.length; band++) {
    const lower = bandRings[band - 1];
    const upper = bandRings[band];
    if (!lower.length || !upper.length) continue;
    const pairs = new Set();
    const match = (fromList, toList, fromUpper) => {
      for (let i = 0; i < fromList.length; i++) {
        const source = fromList[i];
        let best = -1;
        let bestScore = Infinity;
        for (let j = 0; j < toList.length; j++) {
          const target = toList[j];
          const gap = gapBetween(source, target);
          if (gap > maxGap) continue;
          const score = gap * 4 + Math.hypot(source.cx - target.cx, source.cz - target.cz) * 0.12;
          if (score < bestScore) { bestScore = score; best = j; }
        }
        if (best < 0) continue;
        const pairKey = fromUpper ? `${best}:${i}` : `${i}:${best}`;
        pairs.add(pairKey);
      }
    };
    match(upper, lower, true);
    match(lower, upper, false);
    for (const pairKey of pairs) {
      const [lowerIdx, upperIdx] = pairKey.split(':').map(Number);
      const lo = lower[lowerIdx];
      const up = upper[upperIdx];
      if (!lo || !up) continue;
      const maxLink = Math.max(18, cellSize * 3);
      for (const p of up.points) {
        const near = nearestIndex(lo.points, p[0], p[2]);
        if (near.index < 0 || near.dist > maxLink || near.dist < 0.35) continue;
        addStrut(p, lo.points[near.index]);
      }
      for (const p of lo.points) {
        const near = nearestIndex(up.points, p[0], p[2]);
        if (near.index < 0 || near.dist > maxLink || near.dist < 0.35) continue;
        addStrut(p, up.points[near.index]);
      }
    }
  }
  return struts;
}

function addTube(out, points, closed, radius, sides) {
  const n = points.length;
  if (n < (closed ? 3 : 2)) return;
  const rings = [];
  for (let i = 0; i < n; i++) {
    let tx, ty, tz;
    if (closed) {
      const a = points[(i + n - 1) % n];
      const b = points[(i + 1) % n];
      tx = b[0] - a[0]; ty = b[1] - a[1]; tz = b[2] - a[2];
    } else if (i === 0) {
      tx = points[1][0] - points[0][0];
      ty = points[1][1] - points[0][1];
      tz = points[1][2] - points[0][2];
    } else if (i === n - 1) {
      tx = points[n - 1][0] - points[n - 2][0];
      ty = points[n - 1][1] - points[n - 2][1];
      tz = points[n - 1][2] - points[n - 2][2];
    } else {
      tx = points[i + 1][0] - points[i - 1][0];
      ty = points[i + 1][1] - points[i - 1][1];
      tz = points[i + 1][2] - points[i - 1][2];
    }
    const tl = Math.hypot(tx, ty, tz);
    if (tl < 1e-7) {
      if (rings.length) { rings.push(rings[rings.length - 1]); continue; }
      return;
    }
    tx /= tl; ty /= tl; tz /= tl;
    let rx = 0, ry = 1, rz = 0;
    if (Math.abs(ty) > 0.85) { rx = 1; ry = 0; rz = 0; }
    let nx = ty * rz - tz * ry;
    let ny = tz * rx - tx * rz;
    let nz = tx * ry - ty * rx;
    const nl = Math.hypot(nx, ny, nz) || 1;
    nx /= nl; ny /= nl; nz /= nl;
    const bx = ty * nz - tz * ny;
    const by = tz * nx - tx * nz;
    const bz = tx * ny - ty * nx;
    const ring = [];
    for (let s = 0; s < sides; s++) {
      const ang = (s / sides) * Math.PI * 2;
      const c = Math.cos(ang) * radius;
      const sn = Math.sin(ang) * radius;
      ring.push([
        points[i][0] + nx * c + bx * sn,
        points[i][1] + ny * c + by * sn,
        points[i][2] + nz * c + bz * sn,
      ]);
    }
    rings.push(ring);
  }
  const segs = closed ? rings.length : rings.length - 1;
  for (let i = 0; i < segs; i++) {
    const r0 = rings[i];
    const r1 = rings[(i + 1) % rings.length];
    for (let s = 0; s < sides; s++) {
      const s2 = (s + 1) % sides;
      const a = r0[s], b = r0[s2], c = r1[s], d = r1[s2];
      out.push(a[0], a[1], a[2], b[0], b[1], b[2], c[0], c[1], c[2]);
      out.push(b[0], b[1], b[2], d[0], d[1], d[2], c[0], c[1], c[2]);
    }
  }
  if (!closed && rings.length >= 2) {
    const first = rings[0];
    const last = rings[rings.length - 1];
    const p0 = points[0];
    const pn = points[n - 1];
    for (let s = 0; s < sides; s++) {
      const s2 = (s + 1) % sides;
      out.push(p0[0], p0[1], p0[2], first[s2][0], first[s2][1], first[s2][2], first[s][0], first[s][1], first[s][2]);
      out.push(pn[0], pn[1], pn[2], last[s][0], last[s][1], last[s][2], last[s2][0], last[s2][1], last[s2][2]);
    }
  }
}

function buildGeometry(meshes, target) {
  const info = collectTriangles(meshes, target);
  if (!info) return null;
  const {bandRings} = buildRings(info);
  const totalRings = bandRings.reduce((sum, list) => sum + list.length, 0);
  if (!totalRings) return null;
  const cellSize = clamp(Math.max(info.maxX - info.minX, info.maxZ - info.minZ) / 24, 3.5, 8);
  const struts = buildStruts(bandRings, cellSize);
  const core = [];
  const halo = [];
  const lines = [];
  const addLoopLine = points => {
    for (let i = 0; i < points.length; i++) {
      const a = points[i];
      const b = points[(i + 1) % points.length];
      lines.push(a[0], a[1], a[2], b[0], b[1], b[2]);
    }
  };
  for (const rings of bandRings) {
    for (const ring of rings) {
      addTube(core, ring.points, true, CORE_RADIUS, TUBE_SIDES);
      addTube(halo, ring.points, true, HALO_RADIUS, TUBE_SIDES);
      addLoopLine(ring.points);
    }
  }
  for (const [a, b] of struts) {
    addTube(core, [a, b], false, CORE_RADIUS, TUBE_SIDES);
    addTube(halo, [a, b], false, HALO_RADIUS, TUBE_SIDES);
    lines.push(a[0], a[1], a[2], b[0], b[1], b[2]);
  }
  if (!core.length) return null;
  const coreGeometry = new THREE.BufferGeometry();
  coreGeometry.setAttribute('position', new THREE.Float32BufferAttribute(core, 3));
  coreGeometry.computeBoundingSphere();
  const haloGeometry = new THREE.BufferGeometry();
  haloGeometry.setAttribute('position', new THREE.Float32BufferAttribute(halo, 3));
  haloGeometry.computeBoundingSphere();
  const lineGeometry = new THREE.BufferGeometry();
  lineGeometry.setAttribute('position', new THREE.Float32BufferAttribute(lines, 3));
  lineGeometry.computeBoundingSphere();
  return {coreGeometry, haloGeometry, lineGeometry, rings: totalRings, struts: struts.length};
}

export function twinOutline(scene, assets) {
  const materials = {
    faultCore: outlineMaterial(),
    faultHalo: outlineMaterial(),
    selectCore: outlineMaterial(),
    selectHalo: outlineMaterial(),
    pairHalo: outlineMaterial(),
    matchCore: outlineMaterial(),
    matchHalo: outlineMaterial(),
    faultLine: lineMaterial(),
    selectLine: lineMaterial(),
    matchLine: lineMaterial(),
  };
  let dark = null;
  let disposed = false;
  const built = [];
  const units = new Map();

  function setTheme(night) {
    const next = Boolean(night);
    if (next === dark) return;
    dark = next;
    applyPalette(materials, dark ? PALETTE.dark : PALETTE.light);
  }
  setTheme(false);

  function collectPart(item, part) {
    const meshes = [];
    if (!part) return meshes;
    const skip = new Set();
    if (item.belt) skip.add(item.belt);
    if (item.load) skip.add(item.load);
    if (part === item.group) {
      if (item.fork) skip.add(item.fork);
      if (item.extension) skip.add(item.extension);
    } else if (part === item.fork) {
      if (item.extension) skip.add(item.extension);
    }
    const walk = node => {
      if (skip.has(node)) return;
      if (node.isMesh && !node.userData.twinOutline) meshes.push(node);
      const children = node.children;
      for (let i = 0; i < children.length; i++) walk(children[i]);
    };
    walk(part);
    return meshes;
  }

  function createUnit(item, part, name) {
    const meshes = collectPart(item, part);
    if (!meshes.length) return null;
    const data = buildGeometry(meshes, part);
    if (!data) return null;
    const group = new THREE.Group();
    group.name = `${name}-outline`;
    group.visible = false;
    const halo = new THREE.Mesh(data.haloGeometry, materials.faultHalo);
    const core = new THREE.Mesh(data.coreGeometry, materials.faultCore);
    const line = new THREE.LineSegments(data.lineGeometry, materials.faultLine);
    for (const overlay of [halo, core, line]) {
      overlay.userData.twinOutline = true;
      overlay.raycast = () => {};
      overlay.castShadow = false;
      overlay.receiveShadow = false;
      overlay.frustumCulled = false;
    }
    halo.renderOrder = 41;
    core.renderOrder = 42;
    line.renderOrder = 43;
    halo.name = `${name}-outline-halo`;
    core.name = `${name}-outline-core`;
    line.name = `${name}-outline-line`;
    group.add(halo, core, line);
    part.add(group);
    const unit = {group, halo, core, line, geometries: [data.haloGeometry, data.coreGeometry, data.lineGeometry]};
    built.push(unit);
    return unit;
  }

  function ensureUnits(id, item) {
    let unit = units.get(id);
    if (!unit) {
      unit = {};
      units.set(id, unit);
    }
    if (unit.main === undefined) unit.main = createUnit(item, item.group, id) || null;
    if (item.fork && unit.fork === undefined) {
      unit.fork = createUnit(item, item.fork, `${id}-fork`) || null;
    }
    if (item.extension && unit.extension === undefined) {
      unit.extension = createUnit(item, item.extension, `${id}-extension`) || null;
    }
    return unit;
  }

  function setUnit(unit, coreMaterial, haloMaterial, lineMaterial, visible) {
    if (!unit) return;
    unit.group.visible = visible;
    if (!visible) return;
    if (unit.core.material !== coreMaterial) unit.core.material = coreMaterial;
    if (unit.halo.material !== haloMaterial) unit.halo.material = haloMaterial;
    if (unit.line.material !== lineMaterial) unit.line.material = lineMaterial;
  }

  function hideAsset(id) {
    const unit = units.get(id);
    if (!unit) return;
    setUnit(unit.main, null, null, null, false);
    setUnit(unit.fork, null, null, null, false);
    setUnit(unit.extension, null, null, null, false);
  }

  function update(devices, linked, filter, paused, night) {
    if (disposed) return;
    setTheme(night);
    if (!devices || typeof devices.get !== 'function') return;
    const linkedId = linked ?? null;
    const filterOn = typeof filter === 'string' && filter !== '';
    const stopped = Boolean(paused);
    for (const [id, item] of assets) {
      if (!item || !item.group) continue;
      const device = devices.get(id);
      if (!device) {
        hideAsset(id);
        continue;
      }
      const status = device.status == null ? '' : String(device.status);
      // Historical faults remain in the annotation, not the live outline.
      const fault = !stopped && status === 'fault';
      const selected = id === linkedId;
      const matched = filterOn && status === filter;
      if (!fault && !selected && !matched) {
        hideAsset(id);
        continue;
      }
      let coreMaterial = materials.matchCore;
      let haloMaterial = materials.matchHalo;
      let lineMaterial = materials.matchLine;
      if (fault && selected) {
        coreMaterial = materials.faultCore;
        haloMaterial = materials.pairHalo;
        lineMaterial = materials.faultLine;
      } else if (fault) {
        coreMaterial = materials.faultCore;
        haloMaterial = materials.faultHalo;
        lineMaterial = materials.faultLine;
      } else if (selected) {
        coreMaterial = materials.selectCore;
        haloMaterial = materials.selectHalo;
        lineMaterial = materials.selectLine;
      }
      const unit = ensureUnits(id, item);
      const main = unit.main || null;
      const fork = unit.fork || null;
      const extension = unit.extension || null;
      if (!main && !fork && !extension) {
        setUnit(unit.main, null, null, null, false);
        setUnit(unit.fork, null, null, null, false);
        setUnit(unit.extension, null, null, null, false);
        continue;
      }
      setUnit(main, coreMaterial, haloMaterial, lineMaterial, Boolean(main));
      setUnit(fork, coreMaterial, haloMaterial, lineMaterial, Boolean(fork));
      setUnit(extension, coreMaterial, haloMaterial, lineMaterial, Boolean(extension));
    }
  }

  function dispose() {
    if (disposed) return;
    disposed = true;
    for (const unit of built) {
      unit.group.removeFromParent();
      for (const geometry of unit.geometries) geometry.dispose();
    }
    built.length = 0;
    units.clear();
    for (const material of Object.values(materials)) material.dispose();
  }

  return {update, dispose};
}
