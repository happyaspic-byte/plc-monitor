// Orthographic camera rig for the warehouse twin.
// Right-handed world, +Y up. SVG plan (x, y, z) maps to (x - 210, z, y - 194).
// Owns OrbitControls input on the canvas but never schedules animation frames:
// callers drive tick(now) and redraw through the supplied invalidate callback.
import * as THREE from './three.min.js';

const UP = new THREE.Vector3(0, 1, 0);
const HOME_TARGET = new THREE.Vector3(0, 45, 0);
const HOME_DISTANCE = 720;
const HOME_POLAR = 1.12; // 64 degrees from vertical: three-quarter cutaway
const HOME_AZIMUTH = 0.73; // from +Z towards +X, exposing the long rack faces
const MAX_POLAR = Math.PI * 0.44; // stays well above the horizon
const MIN_DIR_Y = Math.cos(MAX_POLAR);
const ORBIT_STEP = Math.PI / 4;

const SCENE = { minX: -210, maxX: 210, minY: 0, maxY: 110, minZ: -194, maxZ: 194 };
const PAD = 1.03;
const TOP_PAD = 1.05;
const FOCUS_HALF_W = 82;
const FOCUS_HALF_H = 66;
const MIN_ZOOM = 0.65;
const STEP_FACTOR = 1.25;
const DURATION = { home: 640, top: 620, focus: 560, step: 200, orbit: 360 };

const HOME_DIR = new THREE.Vector3(
  Math.sin(HOME_POLAR) * Math.sin(HOME_AZIMUTH),
  Math.cos(HOME_POLAR),
  Math.sin(HOME_POLAR) * Math.cos(HOME_AZIMUTH)
).normalize();

// Project the floor slab and tall storage envelopes together. Projecting one
// bounding box would let empty headroom above floor corners shrink the model.
const HOME_FIT = (() => {
  const zAxis = HOME_DIR;
  const xAxis = new THREE.Vector3().crossVectors(UP, zAxis).normalize();
  const yAxis = new THREE.Vector3().crossVectors(zAxis, xAxis);
  const boxes = [
    [SCENE.minX, SCENE.maxX, -6, 0, SCENE.minZ, SCENE.maxZ],
    [SCENE.minX, SCENE.maxX, 0, 96, SCENE.minZ, -187],
    [-199, 131, 0, 78, -184, 22],
    [-166, 98, 0, SCENE.maxY, -184, 24]
  ];
  let minU = Infinity, maxU = -Infinity, minV = Infinity, maxV = -Infinity;
  const p = new THREE.Vector3();
  for (const [x0, x1, y0, y1, z0, z1] of boxes) {
    for (const x of [x0, x1]) for (const y of [y0, y1]) for (const z of [z0, z1]) {
      p.set(x, y, z).sub(HOME_TARGET);
      const u = p.dot(xAxis), v = p.dot(yAxis);
      minU = Math.min(minU, u); maxU = Math.max(maxU, u);
      minV = Math.min(minV, v); maxV = Math.max(maxV, v);
    }
  }
  return {
    halfW: Math.max(-minU, maxU) * PAD,
    halfH: Math.max(-minV, maxV) * PAD
  };
})();

const TOP_HALF_W = ((SCENE.maxX - SCENE.minX) / 2) * TOP_PAD;
const TOP_HALF_H = ((SCENE.maxZ - SCENE.minZ) / 2) * TOP_PAD;

const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
const easeInOut = t => t < .5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;

export function twinCamera(camera, canvas, invalidate) {
  const motionQuery = matchMedia('(prefers-reduced-motion: reduce)');

  camera.up.copy(UP);
  camera.zoom = 1;

  const controls = new THREE.OrbitControls(camera, canvas);
  controls.enableDamping = false;
  controls.enableRotate = true;
  controls.enableZoom = true;
  controls.enablePan = true;
  controls.screenSpacePanning = false; // keep panning on the warehouse floor plane
  controls.zoomToCursor = true;
  controls.rotateSpeed = .65;
  controls.panSpeed = .8;
  controls.zoomSpeed = 1;
  controls.minPolarAngle = 0; // exact top view allowed; update() clamps phi safely
  controls.maxPolarAngle = MAX_POLAR;
  controls.minZoom = MIN_ZOOM;
  controls.maxZoom = 8;

  let width = 0;
  let height = 0;
  let baseHalfW = 1;
  let baseHalfH = 1;
  let maxZoom = 8;
  let mode = 'home'; // 'home' | 'top' | 'focus' keep a responsive zoom; 'free' keeps user zoom
  let transition = null;
  let syncing = false;
  let disposed = false;
  let ready = false;
  const scratch = new THREE.Vector3();

  const topZoomGoal = () => clamp(
    Math.min(baseHalfW / TOP_HALF_W, baseHalfH / TOP_HALF_H),
    MIN_ZOOM, maxZoom
  );
  const focusZoomGoal = () => clamp(
    Math.min(baseHalfH / FOCUS_HALF_H, baseHalfW / FOCUS_HALF_W),
    MIN_ZOOM, maxZoom
  );

  function applyFit() {
    const aspect = width / height;
    baseHalfH = Math.max(HOME_FIT.halfH, HOME_FIT.halfW / aspect);
    baseHalfW = baseHalfH * aspect;
    maxZoom = Math.max(8, baseHalfH / 46, baseHalfW / 64);
    camera.left = -baseHalfW;
    camera.right = baseHalfW;
    camera.top = baseHalfH;
    camera.bottom = -baseHalfH;
    controls.minZoom = MIN_ZOOM;
    controls.maxZoom = maxZoom;
  }

  function capture() {
    return {
      position: camera.position.clone(),
      target: controls.target.clone(),
      zoom: camera.zoom
    };
  }

  function boundedState(state) {
    const target = state.target.clone();
    const position = state.position.clone();
    const x = clamp(target.x, SCENE.minX, SCENE.maxX);
    const y = clamp(target.y, SCENE.minY, SCENE.maxY);
    const z = clamp(target.z, SCENE.minZ, SCENE.maxZ);
    position.x += x - target.x;
    position.y += y - target.y;
    position.z += z - target.z;
    target.set(x, y, z);
    return {
      position,
      target,
      zoom: clamp(state.zoom, MIN_ZOOM, maxZoom)
    };
  }

  function homeState() {
    return {
      position: HOME_TARGET.clone().addScaledVector(HOME_DIR, HOME_DISTANCE),
      target: HOME_TARGET.clone(),
      zoom: 1
    };
  }

  function topState() {
    return {
      position: HOME_TARGET.clone().addScaledVector(UP, HOME_DISTANCE),
      target: HOME_TARGET.clone(),
      zoom: topZoomGoal()
    };
  }

  function constrainTarget() {
    const t = controls.target;
    const x = clamp(t.x, SCENE.minX, SCENE.maxX);
    const y = clamp(t.y, SCENE.minY, SCENE.maxY);
    const z = clamp(t.z, SCENE.minZ, SCENE.maxZ);
    if (x === t.x && y === t.y && z === t.z) return;
    scratch.set(x - t.x, y - t.y, z - t.z);
    t.set(x, y, z);
    camera.position.add(scratch);
  }

  function syncView() {
    camera.lookAt(controls.target);
    camera.updateProjectionMatrix();
    syncing = true;
    controls.update();
    syncing = false;
  }

  function applyState(state) {
    const s = boundedState(state);
    camera.position.copy(s.position);
    controls.target.copy(s.target);
    camera.zoom = s.zoom;
    syncView();
  }

  function startTransition(state, duration) {
    if (disposed) return;
    if (motionQuery.matches || duration <= 0) {
      transition = null;
      applyState(state);
    } else {
      transition = { from: capture(), to: boundedState(state), start: null, duration };
    }
    invalidate();
  }

  function resize(w, h) {
    if (disposed) return;
    const nw = Math.max(1, Number(w) || 1);
    const nh = Math.max(1, Number(h) || 1);
    if (nw === width && nh === height) return;
    width = nw;
    height = nh;
    applyFit();
    const goal = mode === 'home' ? 1
      : mode === 'top' ? topZoomGoal()
      : mode === 'focus' ? focusZoomGoal()
      : null;
    if (transition) {
      transition.to.zoom = clamp(goal === null ? transition.to.zoom : goal, MIN_ZOOM, maxZoom);
    } else {
      camera.zoom = clamp(goal === null ? camera.zoom : goal, MIN_ZOOM, maxZoom);
    }
    camera.updateProjectionMatrix();
    if (ready) invalidate();
  }

  function home() {
    if (disposed) return;
    mode = 'home';
    startTransition(homeState(), DURATION.home);
  }

  function top() {
    if (disposed) return;
    mode = 'top';
    startTransition(topState(), DURATION.top);
  }

  function orbit(direction) {
    if (disposed) return;
    const d = Number(direction);
    if (!Number.isFinite(d) || d === 0) return;
    const base = transition ? transition.to : capture();
    const position = base.position.clone().sub(base.target)
      .applyAxisAngle(UP, Math.sign(d) * ORBIT_STEP)
      .add(base.target);
    startTransition({ position, target: base.target, zoom: base.zoom }, DURATION.orbit);
  }

  function focus(point) {
    if (disposed || !point) return;
    const x = Number(point.x), y = Number(point.y), z = Number(point.z);
    if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(z)) return;
    const target = new THREE.Vector3(
      clamp(x, SCENE.minX, SCENE.maxX),
      clamp(y, SCENE.minY, SCENE.maxY),
      clamp(z, SCENE.minZ, SCENE.maxZ)
    );
    // Preserve the viewer's azimuth, keeping it above the horizon.
    scratch.copy(camera.position).sub(controls.target);
    if (scratch.lengthSq() < 1e-8) scratch.copy(HOME_DIR);
    scratch.normalize();
    if (scratch.y < MIN_DIR_Y) {
      scratch.y = MIN_DIR_Y;
      scratch.normalize();
    }
    const position = target.clone().addScaledVector(scratch, HOME_DISTANCE);
    mode = 'focus';
    startTransition({ position, target, zoom: focusZoomGoal() }, DURATION.focus);
  }

  function step(direction) {
    if (disposed) return;
    const d = Number(direction);
    if (!Number.isFinite(d) || d === 0) return;
    const base = transition ? transition.to : capture();
    const factor = d > 0 ? STEP_FACTOR : 1 / STEP_FACTOR;
    const zoom = clamp(base.zoom * factor, MIN_ZOOM, maxZoom);
    mode = 'free';
    startTransition({ position: base.position, target: base.target, zoom }, DURATION.step);
  }

  function tick(now = performance.now()) {
    if (disposed) return false;
    if (transition) {
      const tr = transition;
      const stamp = Number.isFinite(now) ? now : performance.now();
      if (tr.start === null) tr.start = stamp;
      const t = tr.duration > 0 ? clamp((stamp - tr.start) / tr.duration, 0, 1) : 1;
      if (t >= 1) {
        const to = tr.to;
        transition = null;
        applyState(to);
        return false;
      }
      const k = easeInOut(t);
      camera.position.lerpVectors(tr.from.position, tr.to.position, k);
      controls.target.lerpVectors(tr.from.target, tr.to.target, k);
      camera.zoom = clamp(
        tr.from.zoom * Math.pow(tr.to.zoom / tr.from.zoom, k),
        MIN_ZOOM, maxZoom
      );
      syncView();
      constrainTarget();
      return true;
    }
    constrainTarget();
    const z = clamp(camera.zoom, MIN_ZOOM, maxZoom);
    if (z !== camera.zoom) {
      camera.zoom = z;
      camera.updateProjectionMatrix();
    }
    return false;
  }

  function dispose() {
    if (disposed) return;
    disposed = true;
    transition = null;
    controls.removeEventListener('start', onStart);
    controls.removeEventListener('change', onChange);
    motionQuery.removeEventListener('change', onMotion);
    controls.dispose();
  }

  function onStart() {
    // Pointer, touch or wheel input takes over immediately from any transition.
    mode = 'free';
    transition = null;
  }

  function onChange() {
    if (!syncing) invalidate();
  }

  function onMotion() {
    if (!motionQuery.matches || !transition) return;
    const to = transition.to;
    transition = null;
    applyState(to);
    invalidate();
  }

  resize(canvas.clientWidth || canvas.width || 1, canvas.clientHeight || canvas.height || 1);
  applyState(homeState());
  controls.addEventListener('start', onStart);
  controls.addEventListener('change', onChange);
  motionQuery.addEventListener('change', onMotion);
  ready = true;

  return { resize, home, top, orbit, focus, step, tick, dispose };
}
