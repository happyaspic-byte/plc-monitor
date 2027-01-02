// Orthographic camera rig for the warehouse twin.
// Right-handed world, +Y up. SVG plan (x, y, z) maps to (x - 210, z, y - 194).
// Owns OrbitControls input on the canvas but never schedules animation frames:
// callers drive tick(now) and redraw through the supplied invalidate callback.
import * as THREE from './three.min.js';

const UP = new THREE.Vector3(0, 1, 0);
const HOME_TARGET = new THREE.Vector3(0, 45, 0);
const HOME_DISTANCE = 720;
const HOME_AZIMUTH = 0.73; // from +Z towards +X, exposing the long rack faces
const HOME_POLAR_MIN = 0.70; // steeper fit for narrow views and portrait panels
const HOME_POLAR_MAX = 1.18; // wide screens keep the three-quarter cutaway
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
const POLAR_STEPS = 18;

// Component envelopes from warehouse.js: foundation slab, hall walls, racks,
// stacker crane travel, PLC cabinets, front machinery and floor stacks.
// Separate volumes keep the fit tighter than one box around the whole hall.
const HOME_ENVELOPES = [
  [SCENE.minX, SCENE.maxX, -5.2, 0.1, SCENE.minZ, SCENE.maxZ],
  [SCENE.minX, SCENE.maxX, 0, 95.6, -194, -187],
  [SCENE.minX, -203, 0, 84, -186, 110],
  [-198, 130, 0, 78, -181, 19],
  [-164, 96, 0, 108, -184, 34],
  [160, 201, 0, 54, -150, -55],
  [-200, 199, 0, 57, 81, 165],
  [155, 206, 0, 20, -22, 22],
  [-200, 145, 0, 20, 43, 75]
];
const ENVELOPE_CORNERS = [];
for (const [x0, x1, y0, y1, z0, z1] of HOME_ENVELOPES) {
  for (const x of [x0, x1]) for (const y of [y0, y1]) for (const z of [z0, z1]) {
    ENVELOPE_CORNERS.push([x, y, z]);
  }
}

// Project the whole cutaway envelope for a candidate polar angle and center
// the resulting view on the projected bounds instead of a symmetric radius.
function homeView(polar) {
  const direction = new THREE.Vector3(
    Math.sin(polar) * Math.sin(HOME_AZIMUTH),
    Math.cos(polar),
    Math.sin(polar) * Math.cos(HOME_AZIMUTH)
  ).normalize();
  const right = new THREE.Vector3().crossVectors(UP, direction).normalize();
  const up = new THREE.Vector3().crossVectors(direction, right);
  let minU = Infinity, maxU = -Infinity, minV = Infinity, maxV = -Infinity;
  const p = new THREE.Vector3();
  for (const [x, y, z] of ENVELOPE_CORNERS) {
    p.set(x, y, z);
    const u = p.dot(right), v = p.dot(up);
    if (u < minU) minU = u;
    if (u > maxU) maxU = u;
    if (v < minV) minV = v;
    if (v > maxV) maxV = v;
  }
  const target = HOME_TARGET.clone();
  target.addScaledVector(right, (minU + maxU) / 2 - target.dot(right));
  target.addScaledVector(up, (minV + maxV) / 2 - target.dot(up));
  const width = maxU - minU;
  const height = maxV - minV;
  return {
    direction,
    target,
    halfW: width / 2,
    halfH: height / 2,
    aspect: width / height
  };
}

// Match the envelope's projected aspect to the viewport by tilting between
// the wide cutaway and a steeper portrait view. Both limits keep the hall in
// the same three-quarter azimuth so rack faces and cutaway walls stay legible.
function solveHomePolar(aspect) {
  if (homeView(HOME_POLAR_MIN).aspect >= aspect) return HOME_POLAR_MIN;
  if (homeView(HOME_POLAR_MAX).aspect <= aspect) return HOME_POLAR_MAX;
  let lo = HOME_POLAR_MIN, hi = HOME_POLAR_MAX;
  for (let i = 0; i < POLAR_STEPS; i++) {
    const mid = (lo + hi) / 2;
    if (homeView(mid).aspect < aspect) lo = mid;
    else hi = mid;
  }
  return (lo + hi) / 2;
}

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
  let homeFit = homeView(HOME_POLAR_MAX);
  let mode = 'home'; // 'home' | 'top' | 'focus' keep a responsive framing; 'free' keeps user pose
  let transition = null;
  let visitTimer, visiting;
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
    homeFit = homeView(solveHomePolar(aspect));
    const halfW = homeFit.halfW * PAD;
    const halfH = homeFit.halfH * PAD;
    baseHalfH = Math.max(halfH, halfW / aspect);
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
      position: homeFit.target.clone().addScaledVector(homeFit.direction, HOME_DISTANCE),
      target: homeFit.target.clone(),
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

  function cancelVisit() {
    if (!visiting) return;
    clearTimeout(visitTimer);
    visiting = null;
  }

  function startTransition(state, duration) {
    if (disposed) return;
    cancelVisit();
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
    if (mode === 'home') {
      // Home keeps the whole cutaway framed as the panel aspect changes.
      if (transition) {
        transition.to = boundedState(homeState());
      } else if (ready) {
        applyState(homeState());
      }
    } else {
      const goal = mode === 'top' ? topZoomGoal()
        : mode === 'focus' ? focusZoomGoal()
        : null;
      if (transition) {
        transition.to.zoom = clamp(goal === null ? transition.to.zoom : goal, MIN_ZOOM, maxZoom);
      } else {
        camera.zoom = clamp(goal === null ? camera.zoom : goal, MIN_ZOOM, maxZoom);
      }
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
    mode = 'free';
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
    if (scratch.lengthSq() < 1e-8) scratch.copy(homeFit.direction);
    scratch.normalize();
    if (scratch.y < MIN_DIR_Y) {
      scratch.y = MIN_DIR_Y;
      scratch.normalize();
    }
    const position = target.clone().addScaledVector(scratch, HOME_DISTANCE);
    mode = 'focus';
    startTransition({ position, target, zoom: focusZoomGoal() }, DURATION.focus);
  }

  // Automatic visits never capture keyboard focus, replace an operator's
  // chosen view, or pull the camera back after manual input.
  function visit(point, id) {
    if (disposed || motionQuery.matches || mode !== 'home' || transition || !point || !id) return;
    focus(point);
    visiting = id;
    visitTimer = setTimeout(endVisit, 5000);
  }

  function endVisit() {
    if (visiting) home();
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
    cancelVisit();
    transition = null;
    controls.removeEventListener('start', onStart);
    controls.removeEventListener('change', onChange);
    motionQuery.removeEventListener('change', onMotion);
    controls.dispose();
  }

  function onStart() {
    // Pointer, touch or wheel input takes over immediately from any transition.
    cancelVisit();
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

  return { resize, home, top, orbit, focus, visit, endVisit, get visiting() { return visiting; }, step, tick, dispose };
}
