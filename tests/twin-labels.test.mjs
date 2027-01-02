import test from 'node:test';
import assert from 'node:assert/strict';
import {layoutTags} from '../internal/web/static/twin-labels.js';

function obstacle(points) {
  let left = Infinity, top = Infinity, right = -Infinity, bottom = -Infinity;
  const n = points.length;
  const x = new Float64Array(n), y = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    const [px, py] = points[i];
    x[i] = px; y[i] = py;
    if (px < left) left = px;
    if (px > right) right = px;
    if (py < top) top = py;
    if (py > bottom) bottom = py;
  }
  const ax = [], ay = [], amin = [], amax = [];
  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n;
    const dx = x[j] - x[i], dy = y[j] - y[i];
    const length = Math.hypot(dx, dy);
    if (length < 1e-4) continue;
    const nx = -dy / length, ny = dx / length;
    let min = Infinity, max = -Infinity;
    for (let k = 0; k < n; k++) {
      const d = x[k] * nx + y[k] * ny;
      if (d < min) min = d;
      if (d > max) max = d;
    }
    ax.push(nx); ay.push(ny); amin.push(min); amax.push(max);
  }
  return {
    n, x, y, left, top, right, bottom,
    ax: Float64Array.from(ax), ay: Float64Array.from(ay),
    amin: Float64Array.from(amin), amax: Float64Array.from(amax), an: ax.length,
  };
}

function boxObstacle(left, top, right, bottom) {
  return obstacle([[left, top], [right, top], [right, bottom], [left, bottom]]);
}

function tag(id, x, y, options = {}) {
  return {
    id, ax: x, ay: y,
    w: options.w ?? 80, h: options.h ?? 24,
    priority: options.priority ?? 10, order: options.order ?? 0,
    critical: options.critical ?? true,
    hasDetail: options.hasDetail ?? false,
    prefOffset: null, prefGap: 0, baseAngle: -Math.PI / 2,
    placed: false, rect: null,
  };
}

function viewport(width = 500, height = 300) {
  return {
    width, height, padX: 10, padY: 9, margin: 6, baseGap: 12,
    compact: false, stub: 8, center: {x: width / 2, y: height / 2},
  };
}

function inViewport(rect, width, height) {
  return rect.left >= 10 && rect.top >= 9 && rect.right <= width - 10 && rect.bottom <= height - 9;
}

test('callouts move just beyond a silhouette instead of covering its anchor', () => {
  const shell = boxObstacle(180, 110, 320, 210);
  const item = tag('PLC-02', 250, 150, {w: 90, h: 26});
  layoutTags([item], [shell], 1, viewport());
  assert.equal(item.placed, true);
  const r = item.rect;
  assert.ok(inViewport(r, 500, 300));
  // Outward (up) slot should clear the cabinet by the 4px body margin.
  assert.ok(r.bottom >= 104 && r.bottom <= 106.01, `bottom=${r.bottom}`);
});

test('callouts never overlap placed tags or leave the viewport', () => {
  const first = tag('STC-01', 150, 100, {priority: 20, order: 0});
  const second = tag('STC-02', 150, 100, {priority: 10, order: 1});
  layoutTags([first, second], [], 0, viewport(300, 200));
  for (const item of [first, second]) {
    assert.equal(item.placed, true);
    assert.ok(inViewport(item.rect, 300, 200));
  }
  const a = first.rect, b = second.rect;
  const xGap = Math.min(a.right, b.right) - Math.max(a.left, b.left);
  const yGap = Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top);
  assert.ok(xGap <= -6 + 1e-6 || yGap <= -6 + 1e-6, 'labels keep their spacing margin');
});

test('critical callouts still land inside the viewport when zoom fills it', () => {
  const shell = boxObstacle(0, 0, 200, 140);
  const item = tag('STC-04', 100, 70, {w: 90, h: 26, critical: true});
  layoutTags([item], [shell], 1, viewport(200, 140));
  assert.equal(item.placed, true);
  assert.ok(inViewport(item.rect, 200, 140));
});

test('non-critical callouts stay hidden when no label-free slot remains', () => {
  const first = tag('RGV-01', 50, 21, {critical: false, order: 0});
  const second = tag('RGV-02', 50, 21, {critical: false, order: 1});
  layoutTags([first, second], [], 0, viewport(100, 42));
  assert.equal(first.placed, true);
  assert.equal(second.placed, false);
});

test('preferred side stays stable for small anchor movement', () => {
  const view = viewport();
  const item = tag('STC-03', 250, 150);
  layoutTags([item], [], 0, view);
  assert.equal(item.placed, true);
  const firstLeft = item.rect.left;
  const offset = item.prefOffset;
  item.ax = 251;
  layoutTags([item], [], 0, view);
  assert.equal(item.prefOffset, offset);
  assert.ok(Math.abs(item.rect.left - (firstLeft + 1)) < 1e-6);
});

test('edge anchors are clamped inside the callout padding', () => {
  const item = tag('PLC-01', 15, 12, {w: 100});
  layoutTags([item], [], 0, viewport(300, 180));
  assert.equal(item.placed, true);
  assert.ok(inViewport(item.rect, 300, 180));
});
