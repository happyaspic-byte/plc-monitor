import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import * as THREE from '../internal/web/static/three.min.js';
import {warehouse} from '../internal/web/static/warehouse.js';
import {twinCamera} from '../internal/web/static/twin-camera.js';

async function loadModels() {
  const path = process.env.PLC_MODEL_FILE || new URL('../internal/web/static/machines.glb', import.meta.url);
  const glb = await readFile(path);
  const data = glb.buffer.slice(glb.byteOffset, glb.byteOffset + glb.byteLength);
  return (await new THREE.GLTFLoader().parseAsync(data, '')).scene;
}

const scene = new THREE.Scene();
warehouse(scene, await loadModels());
scene.updateMatrixWorld(true);
const scenePoints = [];
scene.traverseVisible(node => {
  if (!node.isMesh) return;
  const position = node.geometry?.getAttribute('position');
  if (!position) return;
  const point = new THREE.Vector3();
  for (let i = 0; i < position.count; i++) {
    point.fromBufferAttribute(position, i).applyMatrix4(node.matrixWorld);
    scenePoints.push(point.x, point.y, point.z);
  }
});

function useReducedMotion(matches) {
  globalThis.matchMedia = () => ({
    matches,
    addEventListener() {},
    removeEventListener() {}
  });
}

function mount(width, height, {reduced = true} = {}) {
  useReducedMotion(reduced);
  const root = {addEventListener() {}, removeEventListener() {}};
  const canvas = {
    clientWidth: width,
    clientHeight: height,
    width,
    height,
    style: {},
    addEventListener() {},
    removeEventListener() {},
    getRootNode() { return root; }
  };
  const camera = new THREE.OrthographicCamera(-1, 1, 1, -1, .1, 5000);
  const rig = twinCamera(camera, canvas, () => {});
  return {camera, rig};
}

function projectBounds(camera) {
  camera.updateMatrixWorld(true);
  const point = new THREE.Vector3();
  let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
  for (let i = 0; i < scenePoints.length; i += 3) {
    point.set(scenePoints[i], scenePoints[i + 1], scenePoints[i + 2]).project(camera);
    if (point.x < minX) minX = point.x;
    if (point.x > maxX) maxX = point.x;
    if (point.y < minY) minY = point.y;
    if (point.y > maxY) maxY = point.y;
  }
  return {
    minX, maxX, minY, maxY,
    width: maxX - minX,
    height: maxY - minY,
    centerX: (minX + maxX) / 2,
    centerY: (minY + maxY) / 2
  };
}

function assertFramed(bounds, label, centers = true) {
  assert.ok(bounds.minX > -0.995 && bounds.maxX < 0.995, `${label}: clipped horizontally`);
  assert.ok(bounds.minY > -0.995 && bounds.maxY < 0.995, `${label}: clipped vertically`);
  if (centers) {
    assert.ok(Math.abs(bounds.centerX) < .03, `${label}: off center horizontally`);
    assert.ok(Math.abs(bounds.centerY) < .03, `${label}: off center vertically`);
  }
}

test('adaptive home framing fits actual geometry from wide wall to portrait', () => {
  const {camera, rig} = mount(1440, 740);
  const wall = projectBounds(camera);
  assertFramed(wall, 'wall');
  assert.ok(wall.height > 1.88, `wall should fill height (${wall.height.toFixed(3)})`);
  const wallElevation = -camera.getWorldDirection(new THREE.Vector3()).y;

  rig.resize(1066, 740); // alarm rail opened: drawing narrows
  const panel = projectBounds(camera);
  assertFramed(panel, 'panel');
  assert.ok(panel.width > 1.88 && panel.height > 1.88,
    `narrow panel should fill both axes (${panel.width.toFixed(3)}x${panel.height.toFixed(3)})`);
  const panelElevation = -camera.getWorldDirection(new THREE.Vector3()).y;
  assert.ok(panelElevation > wallElevation + .1, 'narrow panel tilts toward more floor depth');

  rig.resize(420, 520); // portrait panel
  const portrait = projectBounds(camera);
  assertFramed(portrait, 'portrait');
  assert.ok(portrait.width > 1.88, `portrait should fill width (${portrait.width.toFixed(3)})`);
  assert.ok(portrait.height > 1.3, `portrait should use more than half its height (${portrait.height.toFixed(3)})`);
  assert.ok(portrait.height < portrait.width, 'portrait must not crop the floor or walls');
  const portraitElevation = -camera.getWorldDirection(new THREE.Vector3()).y;
  assert.ok(portraitElevation > panelElevation + .1, 'portrait views steeper into the hall');

  rig.resize(1440, 740);
  const restored = projectBounds(camera);
  assertFramed(restored, 'restored wall');
  assert.ok(Math.abs(restored.centerX - wall.centerX) < .02);
  assert.ok(Math.abs(restored.centerY - wall.centerY) < .02);
  assert.ok(Math.abs(-camera.getWorldDirection(new THREE.Vector3()).y - wallElevation) < .001);
});

test('orbit, focus, top, home reset and panel resize preserve camera behavior', () => {
  const {camera, rig} = mount(1066, 740);
  const homePosition = camera.position.clone();
  const homeDirection = camera.getWorldDirection(new THREE.Vector3());
  assert.equal(rig.tick(0), false, 'reduced motion applies home immediately');

  const target = {x: 80, y: 20, z: -100};
  rig.focus(target);
  assert.equal(rig.tick(0), false, 'reduced motion applies focus immediately');
  const focusDirection = camera.getWorldDirection(new THREE.Vector3());
  assert.ok(Math.abs(focusDirection.y - homeDirection.y) < 1e-6, 'focus keeps elevation');
  const toTarget = new THREE.Vector3(target.x, target.y, target.z).sub(camera.position).normalize();
  assert.ok(focusDirection.dot(toTarget) > .999999, 'focus centers its target');

  rig.home();
  assert.equal(rig.tick(0), false);
  assert.ok(camera.position.distanceTo(homePosition) < 1e-4, 'home restores position');
  assert.ok(camera.getWorldDirection(new THREE.Vector3()).dot(homeDirection) > .999999, 'home restores angle');

  rig.orbit(1);
  assert.equal(rig.tick(0), false, 'reduced motion applies orbit immediately');
  const orbitDirection = camera.getWorldDirection(new THREE.Vector3());
  const beforeAzimuth = Math.atan2(homeDirection.x, homeDirection.z);
  const afterAzimuth = Math.atan2(orbitDirection.x, orbitDirection.z);
  let azimuthDelta = afterAzimuth - beforeAzimuth;
  while (azimuthDelta > Math.PI) azimuthDelta -= Math.PI * 2;
  while (azimuthDelta < -Math.PI) azimuthDelta += Math.PI * 2;
  assert.ok(Math.abs(Math.abs(azimuthDelta) - Math.PI / 4) < 1e-6, 'orbit advances one 45 degree step');
  assert.ok(Math.abs(orbitDirection.y - homeDirection.y) < 1e-6, 'orbit keeps elevation');

  rig.resize(800, 640);
  assert.ok(camera.getWorldDirection(new THREE.Vector3()).dot(orbitDirection) > .999999,
    'resize keeps a user-orbited pose');

  rig.home();
  rig.tick(0);
  rig.top();
  assert.equal(rig.tick(0), false, 'reduced motion applies top immediately');
  assert.ok(camera.getWorldDirection(new THREE.Vector3()).y < -.9999, 'top points straight down');
  const top = projectBounds(camera);
  assertFramed(top, 'top', false);

  rig.resize(420, 520);
  assert.ok(camera.getWorldDirection(new THREE.Vector3()).y < -.9999, 'resize keeps top orientation');
  assertFramed(projectBounds(camera), 'portrait top', false);

  rig.home();
  rig.tick(0);
  assert.ok(-camera.getWorldDirection(new THREE.Vector3()).y > -homeDirection.y + .15,
    'home after portrait resize uses the narrower framing');
});

test('resizing during a home transition retargets the pending fit', () => {
  const {camera, rig} = mount(1440, 740, {reduced: false});
  rig.top();
  assert.equal(rig.tick(0), true);
  rig.home();
  assert.equal(rig.tick(100), true);
  rig.resize(1066, 740);
  assert.equal(rig.tick(2000), false);
  const bounds = projectBounds(camera);
  assertFramed(bounds, 'retargeted home');
  assert.ok(bounds.width > 1.88 && bounds.height > 1.88,
    `retargeted transition fills the narrower panel (${bounds.width.toFixed(3)}x${bounds.height.toFixed(3)})`);
});

test('fault visits ease in, return, and yield to manual or reduced-motion views', t => {
  t.mock.timers.enable({apis:['setTimeout']});
  const target = {x:-60,y:15,z:90};
  const {camera,rig} = mount(1366,670,{reduced:false});
  rig.visit(target, 'CNV-02');
  assert.equal(rig.visiting,'CNV-02');
  rig.tick(0);
  rig.tick(280);
  const mid = camera.zoom;
  rig.tick(560);
  assert.ok(mid > 1 && camera.zoom > mid);
  t.mock.timers.tick(5000);
  rig.tick(5000);
  rig.tick(5700);
  assert.equal(camera.zoom,1);
  rig.visit(target,'CNV-02');
  rig.step(1);
  assert.ok(!rig.visiting);
  rig.tick(6000);
  rig.tick(6400);
  const manual = camera.zoom;
  t.mock.timers.tick(6000);
  rig.visit(target,'STC-02');
  assert.equal(rig.tick(13000),false);
  assert.equal(camera.zoom,manual);
  rig.dispose();
  const reduced = mount(1366,670);
  reduced.rig.visit(target,'CNV-02');
  assert.equal(reduced.camera.zoom,1);
  assert.ok(!reduced.rig.visiting);
  reduced.rig.dispose();
});
