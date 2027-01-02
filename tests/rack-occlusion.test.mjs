import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from '../internal/web/static/three.min.js';
import {bakeOcclusion} from '../tools/bake-racks.mjs';
import {readFileSync} from 'node:fs';
import {buildEnvironment} from '../internal/web/static/warehouse.js';

// A changed bay count or cargo seed must not put shadows on empty shelves.
test('embedded rack shading matches the current fixed loads and shelf positions', () => {
  const baked = readFileSync(new URL('../internal/web/static/rack-occlusion.bin', import.meta.url));
  const expected = bakeOcclusion(buildEnvironment().children);
  assert.ok(baked.equals(expected), 'regenerate occlusion with make rack-light');
});

function box(name, w, h, d, x, y, z, color) {
  const mesh = new THREE.Mesh(
    new THREE.BoxGeometry(w, h, d).toNonIndexed(),
    new THREE.MeshStandardMaterial({name, color, roughness: 0.7, metalness: 0.2}),
  );
  mesh.position.set(x, y, z);
  return mesh;
}

function topFaceValues(mesh, samples) {
  const position = mesh.geometry.getAttribute('position');
  const normal = mesh.geometry.getAttribute('normal');
  const values = [];
  for (let i = 0; i < position.count; i++) {
    if (normal.getY(i) > 0.99) values.push(samples[i] / 255);
  }
  return values;
}

function mean(values) {
  return values.reduce((sum, value) => sum + value, 0) / values.length;
}

test('overhead rack shades cargo but exposed surfaces stay bright', () => {
  const lower = box('neutral-carton', 8, 4, 8, 0, 2, 0, 0xcc8866);
  const upper = box('painted-blue-steel', 18, 2, 18, 0, 7, 0, 0x336699);
  const foundation = box('foundation-slab', 60, 1, 60, 0, -0.6, 0, 0x777777);
  const ao = bakeOcclusion([lower, upper, foundation]);
  const n = lower.geometry.attributes.position.count;
  assert.equal(ao.length, n + upper.geometry.attributes.position.count);
  const lowerTop = topFaceValues(lower, ao);
  const upperTop = topFaceValues(upper, ao.subarray(n));
  assert.ok(lowerTop.length > 0 && upperTop.length > 0);
  assert.ok(mean(lowerTop) < mean(upperTop) - 0.1, 'overhead steel shades cargo below');
  assert.ok(Math.min(...lowerTop) < 0.85, 'contact shading varies across the cargo top');
  assert.ok(Math.max(...upperTop) > 0.95, 'unobstructed tops stay bright');
  assert.ok(ao.every(v => v >= 120), 'shadows retain color detail');
});
