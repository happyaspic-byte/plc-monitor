// Anchored DOM/SVG callout layer for the 3D twin. Labels stay horizontal in
// screen space while high-contrast leaders follow machinery anchors. Tags are
// native buttons with data-id so existing document click/focus delegation works.
import {knownStatus, statusLabel} from './format.js';
import {Box3, Vector3} from './three.min.js';

const SVG_NS = 'http://www.w3.org/2000/svg';
// One glyph per state, matching drawing.js, so status never relies on color.
const GLYPHS = {
  normal: 'M -3.8 0.4 L -1.2 3 L 4 -3.2',
  warning: 'M 0 -4.4 L 4.4 3.8 H -4.4 Z M 0 -1.1 V 1.8 M 0 3 V 3.1',
  fault: 'M 0 -4.6 L 4.6 0 L 0 4.6 L -4.6 0 Z M 0 -1.8 V 1.8 M 0 3.1 V 3.2',
  offline: 'M -4.2 0 a 4.2 4.2 0 1 0 8.4 0 a 4.2 4.2 0 1 0 -8.4 0 M -3 -3 L 3 3',
  unknown: 'M -1.6 -4.2 H 1.6 L 4.4 0 L 1.6 4.2 H -1.6 L -4.4 0 Z M -1.8 0 H 1.8',
  stale: 'M -4.2 0 a 4.2 4.2 0 1 0 8.4 0 a 4.2 4.2 0 1 0 -8.4 0 M 0 -2.5 V 0 L 1.9 1.2',
};
const NEUTRAL = new Set(['normal', 'unknown']);
const PREVIOUS = new Set(['stale', 'offline']);
const RETAINED = new Set(['fault', 'warning']);
const PRIORITY = {fault: 100, offline: 80, warning: 70, stale: 60, normal: 10, unknown: 10};
// Screen-space offsets around the outward direction, ordered by preference.
const DIR_OFFSETS = [0, 1, -1, 2, -2, 3, -3, 4, -4, 5, -5, 6, -6, 7, -7, 8];
const DIR_COST = DIR_OFFSETS.map(offset => 1 - Math.cos(offset * Math.PI / 8));
// Row centres mirror warehouse.fillRacks. Decals share one merged mesh.
const RACK_CENTERS = [-186, -110, -34, 42, 118];
const RACK_ENVELOPE = {halfW: 12, top: 78, back: -181, front: 20};
// Warehouse envelope (x, y, z) used only to locate the model's screen center.
const SCENE_BOUNDS = [
  [-210, 0, -194], [210, 0, -194], [-210, 0, 194], [210, 0, 194],
  [-210, 110, -194], [210, 110, -194], [-210, 110, 194], [210, 110, 194],
];

const clamp = (v, min, max) => v < min ? min : v > max ? max : v;
const round1 = v => Math.round(v * 10) / 10;
const rawText = v => v == null ? '' : String(v);

function copyCandidate(dst, src) {
  dst.left = src.left; dst.top = src.top; dst.right = src.right; dst.bottom = src.bottom;
  dst.w = src.w; dst.h = src.h; dst.gap = src.gap; dst.offset = src.offset;
  dst.score = src.score; dst.labelHit = src.labelHit; dst.solidClear = src.solidClear;
  dst.leaderHits = src.leaderHits;
}

// Separating-axis test against a convex screen-space silhouette. Returns the
// penetration depth (>0) including the requested body margin.
function rectPolyDepth(left, top, right, bottom, poly, margin) {
  const l = left - margin, r = right + margin, t = top - margin, b = bottom + margin;
  if (r <= poly.left || l >= poly.right || b <= poly.top || t >= poly.bottom) return 0;
  let depth = Math.min(
    Math.min(r, poly.right) - Math.max(l, poly.left),
    Math.min(b, poly.bottom) - Math.max(t, poly.top)
  );
  if (depth <= 0) return 0;
  const cx = (l + r) * 0.5, cy = (t + b) * 0.5;
  const ex = (r - l) * 0.5, ey = (b - t) * 0.5;
  for (let i = 0; i < poly.an; i++) {
    const nx = poly.ax[i], ny = poly.ay[i];
    const center = cx * nx + cy * ny;
    const reach = ex * Math.abs(nx) + ey * Math.abs(ny);
    const overlap = Math.min(center + reach, poly.amax[i]) - Math.max(center - reach, poly.amin[i]);
    if (overlap <= 0) return 0;
    if (overlap < depth) depth = overlap;
  }
  return depth;
}

function segmentHitsRect(x1, y1, x2, y2, rect, pad) {
  const left = rect.left - pad, right = rect.right + pad;
  const top = rect.top - pad, bottom = rect.bottom + pad;
  const dx = x2 - x1, dy = y2 - y1;
  let t0 = 0, t1 = 1;
  const edge = (p, q) => {
    if (p === 0) return q >= 0;
    const r = q / p;
    if (p < 0) { if (r > t1) return false; if (r > t0) t0 = r; }
    else { if (r < t0) return false; if (r < t1) t1 = r; }
    return true;
  };
  return edge(-dx, x1 - left) && edge(dx, right - x1) &&
    edge(-dy, y1 - top) && edge(dy, bottom - y1);
}

function leaderGeometry(left, top, width, height, anchorX, anchorY, stub) {
  const right = left + width;
  const bottom = top + height;
  if (anchorX > left - 1 && anchorX < right + 1 && anchorY > top - 1 && anchorY < bottom + 1) return null;
  const outLeft = left - anchorX;
  const outRight = anchorX - right;
  const outTop = top - anchorY;
  const outBottom = anchorY - bottom;
  const maxH = Math.max(outLeft, outRight);
  const maxV = Math.max(outTop, outBottom);
  const insetX = Math.min(6, Math.max(2, width * 0.18));
  const insetY = Math.min(5, Math.max(2, height * 0.22));
  let attachX, attachY, normalX, normalY;
  if (maxH >= maxV && maxH > 0) {
    if (outLeft >= outRight) {
      attachX = left;
      attachY = clamp(anchorY, top + insetY, bottom - insetY);
      normalX = -1; normalY = 0;
    } else {
      attachX = right;
      attachY = clamp(anchorY, top + insetY, bottom - insetY);
      normalX = 1; normalY = 0;
    }
  } else if (maxV > 0) {
    if (outTop >= outBottom) {
      attachX = clamp(anchorX, left + insetX, right - insetX);
      attachY = top;
      normalX = 0; normalY = -1;
    } else {
      attachX = clamp(anchorX, left + insetX, right - insetX);
      attachY = bottom;
      normalX = 0; normalY = 1;
    }
  } else {
    return null;
  }
  const ax = round1(anchorX), ay = round1(anchorY);
  const tx = round1(attachX), ty = round1(attachY);
  const dist = Math.hypot(attachX - anchorX, attachY - anchorY);
  const elbowLength = Math.min(stub, Math.max(0, dist * 0.35));
  if (elbowLength < 0.75) return {d: `M${ax} ${ay}L${tx} ${ty}`, ax, ay, tx, ty, bent: false};
  const ex = round1(attachX + normalX * elbowLength);
  const ey = round1(attachY + normalY * elbowLength);
  return {d: `M${ax} ${ay}L${ex} ${ey}L${tx} ${ty}`, ax, ay, ex, ey, tx, ty, bent: true};
}

// Place callouts in screen space. Each direction walks outward from the anchor
// to the first slot clear of machine/rack silhouettes and placed tags; a short
// binary refinement lands just beyond the silhouette without pixel stepping.
export function layoutTags(entries, obstacles, obstacleCount, view) {
  const {width: W, height: H, padX, padY, margin, baseGap, compact, stub, center} = view;
  const placed = [];
  const cur = {}, refined = {}, bestClear = {}, bestFree = {}, bestAny = {};
  const floorBounds = new Float64Array(DIR_OFFSETS.length + 1);
  const bodyMargin = compact ? 2 : 4;
  const step = Math.max(12, Math.round(Math.min(W, H) * 0.04));
  const maxGap = Math.min(520, Math.max(W, H) * 0.55 + baseGap);

  entries.sort((a, b) => b.priority - a.priority || a.order - b.order);

  function evaluateRect(entry, left, top, rawLeft, rawTop, offset, gap, cost, ax, ay, w, h) {
    const right = left + w, bottom = top + h;
    cur.left = left; cur.top = top; cur.right = right; cur.bottom = bottom;
    cur.w = w; cur.h = h; cur.gap = gap; cur.offset = offset;
    let score = (Math.abs(left - rawLeft) + Math.abs(top - rawTop)) * 0.9;
    score += cost * 26 + Math.min(gap, 600) * 0.16;
    if (entry.prefOffset != null) {
      if (entry.prefOffset !== offset) score += 10;
      else if (entry.prefGap > 0) score += Math.min(24, Math.abs(gap - entry.prefGap) * 0.06);
    }
    let labelHit = false, overlap = 0;
    for (let i = 0; i < placed.length; i++) {
      const p = placed[i];
      const ox = Math.min(right, p.right) - Math.max(left, p.left);
      const oy = Math.min(bottom, p.bottom) - Math.max(top, p.top);
      if (ox > -margin && oy > -margin) labelHit = true;
      if (ox > 0 && oy > 0) overlap += ox * oy;
    }
    if (labelHit) score += 1e8 + overlap * 8;
    let obstacleHit = false;
    for (let i = 0; i < obstacleCount; i++) {
      const depth = rectPolyDepth(left, top, right, bottom, obstacles[i], bodyMargin);
      if (depth > 0) {
        obstacleHit = true;
        score += 1200 + depth * 160;
      }
    }
    let anchorHits = 0;
    for (let i = 0; i < entries.length; i++) {
      const a = entries[i];
      if (a.ax > left - 2 && a.ax < right + 2 && a.ay > top - 2 && a.ay < bottom + 2) {
        anchorHits++;
        score += a.critical ? 6000 : 1200;
      }
    }
    let leaderHits = 0;
    if (!labelHit && !obstacleHit) {
      const lead = leaderGeometry(left, top, w, h, ax, ay, stub);
      if (lead) {
        for (let i = 0; i < placed.length; i++) {
          const p = placed[i];
          const hit = lead.bent
            ? segmentHitsRect(lead.ax, lead.ay, lead.ex, lead.ey, p, 2) ||
              segmentHitsRect(lead.ex, lead.ey, lead.tx, lead.ty, p, 2)
            : segmentHitsRect(lead.ax, lead.ay, lead.tx, lead.ty, p, 2);
          if (hit) leaderHits++;
        }
      }
    }
    if (leaderHits) score += leaderHits * 1600;
    cur.score = score;
    cur.labelHit = labelHit;
    cur.leaderHits = leaderHits;
    cur.solidClear = !labelHit && !obstacleHit && anchorHits === 0;
    return cur;
  }

  function evaluate(entry, offset, ux, uy, half, gap, halfW, halfH, w, h, ax, ay, maxLeft, maxTop, cost) {
    const cx = ax + ux * (gap + half), cy = ay + uy * (gap + half);
    const rawLeft = cx - halfW, rawTop = cy - halfH;
    const left = clamp(rawLeft, padX, maxLeft), top = clamp(rawTop, padY, maxTop);
    return evaluateRect(entry, left, top, rawLeft, rawTop, offset, gap, cost, ax, ay, w, h);
  }

  for (const entry of entries) {
    entry.placed = false;
    const w = Math.min(Math.max(entry.w, 24), Math.max(24, W - padX * 2));
    const h = Math.min(Math.max(entry.h, 20), Math.max(20, H - padY * 2));
    const maxLeft = Math.max(padX, W - padX - w);
    const maxTop = Math.max(padY, H - padY - h);
    const ax = entry.ax, ay = entry.ay;
    let dx = ax - center.x, dy = ay - center.y;
    const dl = Math.hypot(dx, dy);
    if (dl > 1) {
      dx /= dl; dy /= dl;
      entry.baseAngle = Math.atan2(dy, dx);
    } else {
      dx = Math.cos(entry.baseAngle);
      dy = Math.sin(entry.baseAngle);
    }
    const halfW = w * 0.5, halfH = h * 0.5;

    // Portrait view has open space below the floor. Reserve it for the leading
    // fault when that slot clears assets and other anchors.
    if (entry.hasDetail && !placed.length && compact && H >= W && ay < maxTop - baseGap) {
      const rawLeft = ax - halfW;
      const left = clamp(rawLeft, padX, maxLeft);
      const top = maxTop;
      evaluateRect(entry, left, top, rawLeft, top, 0, Math.hypot(left + halfW - ax, top + halfH - ay), 0, ax, ay, w, h);
      if (cur.solidClear && cur.leaderHits === 0) {
        entry.placed = true;
        const rect = entry.rect || (entry.rect = {left: 0, top: 0, right: 0, bottom: 0, w: 0, h: 0});
        rect.left = cur.left; rect.top = cur.top; rect.right = cur.right; rect.bottom = cur.bottom;
        rect.w = cur.w; rect.h = cur.h;
        placed.push(rect);
        continue;
      }
    }

    const clearance = entry.hasDetail && !compact ? Math.max(baseGap, Math.min(W, H) * 0.06) : baseGap;
    floorBounds[DIR_OFFSETS.length] = Infinity;
    for (let oi = DIR_OFFSETS.length - 1; oi >= 0; oi--) {
      const offset = DIR_OFFSETS[oi];
      let lower = DIR_COST[oi] * 26 + clearance * 0.16;
      if (entry.prefOffset != null && entry.prefOffset !== offset) lower += 10;
      floorBounds[oi] = Math.min(lower, floorBounds[oi + 1]);
    }
    let hasClear = false, hasFree = false, hasAny = false;
    for (let oi = 0; oi < DIR_OFFSETS.length; oi++) {
      if (hasClear && bestClear.score <= floorBounds[oi]) break;
      const offset = DIR_OFFSETS[oi];
      const angle = entry.baseAngle + offset * (Math.PI / 8);
      const ux = Math.cos(angle), uy = Math.sin(angle);
      const half = Math.abs(ux) * halfW + Math.abs(uy) * halfH;
      let gap = clearance;
      let prevGap = gap, prevLeft = NaN, prevTop = NaN;
      for (let iter = 0; iter < 32; iter++) {
        evaluate(entry, offset, ux, uy, half, gap, halfW, halfH, w, h, ax, ay, maxLeft, maxTop, DIR_COST[oi]);
        if (!hasAny || cur.score < bestAny.score) { copyCandidate(bestAny, cur); hasAny = true; }
        if (!cur.labelHit && (!hasFree || cur.score < bestFree.score)) {
          copyCandidate(bestFree, cur); hasFree = true;
        }
        if (cur.solidClear) {
          copyCandidate(refined, cur);
          if (iter > 0) {
            let lo = prevGap, hi = gap;
            for (let b = 0; b < 5; b++) {
              const mid = (lo + hi) * 0.5;
              evaluate(entry, offset, ux, uy, half, mid, halfW, halfH, w, h, ax, ay, maxLeft, maxTop, DIR_COST[oi]);
              if (!hasAny || cur.score < bestAny.score) { copyCandidate(bestAny, cur); hasAny = true; }
              if (!cur.labelHit && (!hasFree || cur.score < bestFree.score)) {
                copyCandidate(bestFree, cur); hasFree = true;
              }
              if (cur.solidClear) { hi = mid; copyCandidate(refined, cur); }
              else lo = mid;
            }
          }
          if (refined.leaderHits === 0 && (!hasClear || refined.score < bestClear.score)) {
            copyCandidate(bestClear, refined); hasClear = true;
          }
          break;
        }
        if (iter > 0 && cur.left === prevLeft && cur.top === prevTop) break;
        prevGap = gap; prevLeft = cur.left; prevTop = cur.top;
        gap += step;
        if (gap > maxGap) break;
      }
    }

    const chosen = hasClear ? bestClear
      : entry.critical ? (hasFree ? bestFree : hasAny ? bestAny : null)
      : (hasFree ? bestFree : null);
    if (!chosen) continue;
    entry.placed = true;
    const rect = entry.rect || (entry.rect = {left: 0, top: 0, right: 0, bottom: 0, w: 0, h: 0});
    rect.left = chosen.left; rect.top = chosen.top; rect.right = chosen.right; rect.bottom = chosen.bottom;
    rect.w = chosen.w; rect.h = chosen.h;
    entry.prefOffset = chosen.offset;
    entry.prefGap = chosen.gap;
    placed.push(rect);
  }
}

export function twinLabels(root) {
  const point = new Vector3();
  const corner = new Vector3();
  const box = new Box3();
  const projX = new Float64Array(8), projY = new Float64Array(8);
  const hullOrder = [0, 1, 2, 3, 4, 5, 6, 7];
  const hullChain = new Int32Array(18);
  const obstacles = [];
  let obstacleCount = 0;

  const layer = document.createElement('div');
  layer.className = 'twin-labels';
  const leaderSvg = document.createElementNS(SVG_NS, 'svg');
  leaderSvg.setAttribute('class', 'twin-leaders');
  leaderSvg.setAttribute('aria-hidden', 'true');
  leaderSvg.setAttribute('focusable', 'false');
  leaderSvg.setAttribute('width', '100%');
  leaderSvg.setAttribute('height', '100%');
  layer.append(leaderSvg);
  root.append(layer);

  const entries = new Map();
  let order = 0;
  let dirty = true;
  let disposed = false;
  let lastWidth = 0;
  let lastHeight = 0;

  function showLeader(entry, on) {
    if (entry.leaderOn === on) return;
    entry.leaderOn = on;
    entry.g.classList.toggle('is-hidden', !on);
  }
  function setOffscreen(entry, off) {
    if (entry.offscreen === off) return;
    entry.offscreen = off;
    entry.btn.classList.toggle('is-offscreen', off);
  }
  function createEntry(id) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'twin-tag is-offscreen';
    btn.dataset.id = id;
    btn.setAttribute('aria-haspopup', 'dialog');
    btn.hidden = true;

    const line = document.createElement('span');
    line.className = 'twin-line';
    const svg = document.createElementNS(SVG_NS, 'svg');
    svg.setAttribute('class', 'twin-glyph');
    svg.setAttribute('viewBox', '-6 -6 12 12');
    svg.setAttribute('aria-hidden', 'true');
    svg.setAttribute('focusable', 'false');
    const glyph = document.createElementNS(SVG_NS, 'path');
    svg.append(glyph);
    const idEl = document.createElement('span');
    idEl.className = 'twin-tag-id';
    idEl.textContent = id;
    const stateEl = document.createElement('span');
    stateEl.className = 'twin-tag-state';
    line.append(svg, idEl, stateEl);

    const noteEl = document.createElement('span');
    noteEl.className = 'twin-tag-note';
    noteEl.hidden = true;

    const detail = document.createElement('span');
    detail.className = 'twin-detail';
    detail.hidden = true;
    const detailCause = document.createElement('span');
    detailCause.className = 'twin-detail-cause';
    detail.append(detailCause);
    btn.append(line, noteEl, detail);
    layer.append(btn);

    const g = document.createElementNS(SVG_NS, 'g');
    g.setAttribute('class', 'twin-leader is-hidden');
    const casing = document.createElementNS(SVG_NS, 'path');
    casing.setAttribute('class', 'twin-leader-casing');
    const path = document.createElementNS(SVG_NS, 'path');
    path.setAttribute('class', 'twin-leader-path');
    const dot = document.createElementNS(SVG_NS, 'circle');
    dot.setAttribute('class', 'twin-leader-dot');
    dot.setAttribute('r', '3.4');
    dot.setAttribute('cx', '0');
    dot.setAttribute('cy', '0');
    g.append(casing, path, dot);
    leaderSvg.append(g);

    const entry = {
      id, btn, g, casing, path, dot, glyph, stateEl, noteEl, detail, detailCause,
      order: order++,
      state: '', visible: false, hasDetail: false, showDetail: false, offscreen: true, leaderOn: false,
      label: null, stateText: '', noteText: '', detailCauseText: null,
      priority: 0, critical: false,
      w: 0, h: 0, x: -1, y: -1, d: null, casingD: null, cx: null, cy: null,
      placed: false, ax: 0, ay: 0, rect: null,
      prefOffset: null, prefGap: 0, baseAngle: -Math.PI / 2,
    };
    entries.set(id, entry);
    return entry;
  }
  function removeEntry(entry) {
    entry.btn.remove();
    entry.g.remove();
    entries.delete(entry.id);
  }

  function update(devices, primary, linked, filter, all, paused, jobOwner) {
    if (disposed) return;
    const filterOn = typeof filter === 'string' && filter !== '';
    const showAll = Boolean(all);
    const primaryId = primary ?? null;
    const linkedId = linked ?? null;
    const active = devices.get(linkedId);
    const linkedFault = active && (active.status === 'fault' || (PREVIOUS.has(active.status) && active.lastStatus === 'fault'));
    const isPaused = Boolean(paused);
    let sizeChanged = false;
    const seen = new Set();

    for (const [id, device] of devices) {
      if (!device) continue;
      seen.add(id);
      const entry = entries.get(id) || createEntry(id);
      const status = rawText(device.status);
      const state = knownStatus(status);
      const isPrevious = PREVIOUS.has(status);
      const retained = isPrevious && RETAINED.has(device.lastStatus);
      const isPrimary = id === primaryId;
      const isLinked = id === linkedId;
      const isMatch = filterOn && status === filter;
      const isDim = filterOn && status !== filter && !isLinked;
      const faultLike = status === 'fault' || (isPrevious && device.lastStatus === 'fault');
      const hasDetail = faultLike && (isLinked || (!linkedFault && isPrimary && !isDim));
      const tracking = id === jobOwner && !isDim;
      const visible = tracking || showAll || isLinked || isMatch || !NEUTRAL.has(state);

      const detailCause = hasDetail ? rawText(status === 'fault' ? device.reason : device.lastReason) : '';
      const visibleCause = detailCause.trim();

      const name = rawText(device.name).trim();
      const currentReason = rawText(device.reason);
      let stateText = statusLabel(status);
      if (isPaused && !NEUTRAL.has(state)) stateText = `이전 ${stateText}`;
      const badgeText = tracking && state === 'normal' ? '적재' : NEUTRAL.has(state) ? '' : stateText;
      const retainedNote = retained ? `${statusLabel(device.lastStatus)} 해제 미확인` : '';
      let label = `${id}${name ? ` ${name}` : ''} · ${stateText}`;
      if (tracking) label += ' · 작업 화물 적재';
      if (currentReason) label += ` · ${currentReason}`;
      if (retained) {
        const lastReason = rawText(device.lastReason);
        label += ` · ${retainedNote}`;
        if (lastReason && lastReason !== currentReason) label += ` · ${lastReason}`;
      }

      let priority = PRIORITY[state] ?? 10;
      if (isDim) priority -= 15;
      if (tracking) priority += 25;
      entry.tracking = tracking;
      entry.btn.classList.toggle('is-carrier',tracking);
      entry.g.classList.toggle('is-carrier',tracking);
      if (isMatch) priority += 5;
      if (isPrimary) priority += 100;
      if (isLinked) priority += 150;
      if (hasDetail) priority += 40;
      if (state === 'fault') priority += 12;
      entry.priority = priority;
      entry.critical = isPrimary || isLinked || tracking || hasDetail || (state === 'fault' && !isDim);

      if (entry.state !== state) {
        entry.state = state;
        entry.btn.dataset.state = state;
        entry.g.dataset.state = state;
        entry.glyph.setAttribute('d', GLYPHS[state] || GLYPHS.unknown);
      }
      entry.btn.classList.toggle('is-primary', isPrimary);
      entry.btn.classList.toggle('is-linked', isLinked);
      entry.btn.classList.toggle('is-match', isMatch);
      entry.btn.classList.toggle('is-dim', isDim);
      entry.g.classList.toggle('is-linked', isLinked);
      entry.g.classList.toggle('is-primary', isPrimary);
      entry.g.classList.toggle('is-dim', isDim);

      if (entry.visible !== visible) {
        entry.visible = visible;
        entry.btn.hidden = !visible;
        if (!visible) showLeader(entry, false);
        sizeChanged = true;
      }
      if (entry.stateText !== badgeText) {
        entry.stateText = badgeText;
        entry.stateEl.textContent = badgeText;
        if (visible) sizeChanged = true;
      }
      if (entry.noteText !== retainedNote) {
        entry.noteText = retainedNote;
        entry.noteEl.textContent = retainedNote;
        entry.noteEl.hidden = !retainedNote;
        if (visible) sizeChanged = true;
      }
      if (entry.hasDetail !== hasDetail) {
        entry.hasDetail = hasDetail;
        entry.btn.classList.toggle('has-detail', hasDetail);
        sizeChanged = true;
      }
      if (entry.detailCauseText !== visibleCause) {
        entry.detailCauseText = visibleCause;
        entry.detailCause.textContent = visibleCause;
        entry.detailCause.title = visibleCause;
        if (hasDetail) sizeChanged = true;
      }
      const showDetail = visibleCause !== '';
      if (entry.showDetail !== showDetail) {
        entry.showDetail = showDetail;
        entry.detail.hidden = !showDetail;
        if (hasDetail) sizeChanged = true;
      }
      if (entry.label !== label) {
        entry.label = label;
        entry.btn.setAttribute('aria-label', label);
        entry.btn.title = label;
      }
    }

    for (const [id, entry] of entries) {
      if (!seen.has(id)) removeEntry(entry);
    }
    if (sizeChanged) dirty = true;
  }

  // A late local font swap changes the measured widths even if the canvas
  // has not been resized. Recompute before the next frame is projected.
  const fontsChanged = () => { dirty = true; };
  document.fonts?.addEventListener('loadingdone', fontsChanged);
  function measureEntries() {
    let retry = false;
    for (const entry of entries.values()) {
      if (!entry.visible || entry.btn.hidden) {
        entry.w = 0;
        entry.h = 0;
        continue;
      }
      const w = entry.btn.offsetWidth;
      const h = entry.btn.offsetHeight;
      if (w > 0 && h > 0) {
        entry.w = w;
        entry.h = h;
      } else {
        retry = true;
        if (!entry.w || !entry.h) {
          const stateWidth = entry.stateText ? entry.stateText.length * 12 + 6 : 0;
          entry.w = entry.hasDetail ? 200 : Math.min(260, 76 + stateWidth);
          entry.h = entry.hasDetail ? 62 : entry.noteText ? 42 : 27;
        }
      }
    }
    return retry;
  }

  function projectBounds(camera, width, height) {
    let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
    for (const [x, y, z] of SCENE_BOUNDS) {
      const p = corner.set(x, y, z).project(camera);
      const sx = (p.x + 1) * 0.5 * width;
      const sy = (1 - p.y) * 0.5 * height;
      if (sx < minX) minX = sx;
      if (sx > maxX) maxX = sx;
      if (sy < minY) minY = sy;
      if (sy > maxY) maxY = sy;
    }
    if (!Number.isFinite(minX + maxX + minY + maxY)) return {x: width * 0.5, y: height * 0.5};
    return {x: (minX + maxX) * 0.5, y: (minY + maxY) * 0.5};
  }

  function getObstacle(index) {
    let obs = obstacles[index];
    if (!obs) {
      obs = {
        n: 0, x: new Float64Array(8), y: new Float64Array(8),
        ax: new Float64Array(8), ay: new Float64Array(8),
        amin: new Float64Array(8), amax: new Float64Array(8), an: 0,
        left: 0, top: 0, right: 0, bottom: 0,
      };
      obstacles[index] = obs;
    }
    return obs;
  }

  function crossHull(a, b, c) {
    return (projX[b] - projX[a]) * (projY[c] - projY[a]) -
      (projY[b] - projY[a]) * (projX[c] - projX[a]);
  }

  function addScreenBox(camera, minX, minY, minZ, maxX, maxY, maxZ, width, height) {
    let p = 0, minSx = Infinity, maxSx = -Infinity, minSy = Infinity, maxSy = -Infinity;
    for (let ix = 0; ix < 2; ix++) {
      const x = ix ? maxX : minX;
      for (let iy = 0; iy < 2; iy++) {
        const y = iy ? maxY : minY;
        for (let iz = 0; iz < 2; iz++) {
          const z = iz ? maxZ : minZ;
          point.set(x, y, z).project(camera);
          if (!Number.isFinite(point.x + point.y + point.z)) return;
          const sx = (point.x + 1) * 0.5 * width;
          const sy = (1 - point.y) * 0.5 * height;
          projX[p] = sx; projY[p] = sy; p++;
          if (sx < minSx) minSx = sx;
          if (sx > maxSx) maxSx = sx;
          if (sy < minSy) minSy = sy;
          if (sy > maxSy) maxSy = sy;
        }
      }
    }
    if (maxSx < -8 || minSx > width + 8 || maxSy < -8 || minSy > height + 8) return;
    hullOrder.sort((a, b) => projX[a] - projX[b] || projY[a] - projY[b]);
    let k = 0;
    for (let i = 0; i < 8; i++) {
      const idx = hullOrder[i];
      while (k >= 2 && crossHull(hullChain[k - 2], hullChain[k - 1], idx) <= 0) k--;
      hullChain[k++] = idx;
    }
    const lower = k + 1;
    for (let i = 6; i >= 0; i--) {
      const idx = hullOrder[i];
      while (k >= lower && crossHull(hullChain[k - 2], hullChain[k - 1], idx) <= 0) k--;
      hullChain[k++] = idx;
    }
    if (k > 1) k--;
    if (k < 3) return;
    const obs = getObstacle(obstacleCount);
    obs.n = k;
    obs.an = 0;
    obs.left = minSx; obs.top = minSy; obs.right = maxSx; obs.bottom = maxSy;
    for (let i = 0; i < k; i++) {
      const idx = hullChain[i];
      obs.x[i] = projX[idx];
      obs.y[i] = projY[idx];
    }
    for (let i = 0; i < k; i++) {
      const j = (i + 1) % k;
      const dx = obs.x[j] - obs.x[i], dy = obs.y[j] - obs.y[i];
      const length = Math.hypot(dx, dy);
      if (length < 1e-4) continue;
      const nx = -dy / length, ny = dx / length;
      obs.ax[obs.an] = nx;
      obs.ay[obs.an] = ny;
      let min = Infinity, max = -Infinity;
      for (let j = 0; j < k; j++) {
        const d = obs.x[j] * nx + obs.y[j] * ny;
        if (d < min) min = d;
        if (d > max) max = d;
      }
      obs.amin[obs.an] = min;
      obs.amax[obs.an] = max;
      obs.an++;
    }
    if (obs.an > 0) obstacleCount++;
  }

  function buildObstacles(camera, assets, width, height) {
    obstacleCount = 0;
    const {halfW, back, top, front} = RACK_ENVELOPE;
    for (const cx of RACK_CENTERS) {
      addScreenBox(camera, cx - halfW, 0, back, cx + halfW, top, front, width, height);
    }
    if (assets) for (const item of assets.values()) {
      const group = item?.group;
      if (!group || !group.visible) continue;
      box.setFromObject(group);
      if (box.isEmpty()) continue;
      addScreenBox(camera, box.min.x, box.min.y, box.min.z, box.max.x, box.max.y, box.max.z, width, height);
    }
    return obstacleCount;
  }

  function project(camera, assets, width, height) {
    if (disposed) return;
    const wView = Number(width);
    const hView = Number(height);
    if (!(wView > 0) || !(hView > 0)) return;

    if (dirty || wView !== lastWidth || hView !== lastHeight) {
      dirty = measureEntries();
      lastWidth = wView;
      lastHeight = hView;
    }

    const compact = wView < 700;
    const padX = compact ? 12 : 10;
    const padY = 9;
    const margin = wView < 520 ? 3 : 6;
    const baseGap = wView < 520 ? 12 : wView >= 1800 ? 24 : 18;
    const stub = wView < 520 ? 8 : wView >= 1800 ? 14 : 11;
    const center = projectBounds(camera, wView, hView);

    const anchorPx = new Map();
    for (const [id, item] of assets) {
      const cargo = entries.get(id)?.tracking && item.load?.visible;
      const anchor = cargo ? item.load : item?.anchor;
      if (!anchor) continue;
      point.setFromMatrixPosition(anchor.matrixWorld);
      if (cargo) point.y += 10;
      const {x: nx, y: ny, z: nz} = point.project(camera);
      if (nz < -1 || nz > 1 || nx < -1 || nx > 1 || ny < -1 || ny > 1) continue;
      const sx = (nx + 1) * 0.5 * wView;
      const sy = (1 - ny) * 0.5 * hView;
      if (sx < 0 || sx > wView || sy < 0 || sy > hView) continue;
      anchorPx.set(id, {x: sx, y: sy});
    }
    const items = [];
    for (const entry of entries.values()) {
      entry.placed = false;
      if (!entry.visible || entry.btn.hidden) continue;
      const pt = anchorPx.get(entry.id);
      if (!pt) continue;
      entry.ax = pt.x;
      entry.ay = pt.y;
      items.push(entry);
    }

    const count = items.length ? buildObstacles(camera, assets, wView, hView) : 0;
    layoutTags(items, obstacles, count, {
      width: wView, height: hView, padX, padY, margin, baseGap, compact, stub, center,
    });

    for (const entry of entries.values()) {
      if (!entry.placed) {
        setOffscreen(entry, true);
        showLeader(entry, false);
        continue;
      }
      setOffscreen(entry, false);
      const r = entry.rect;
      const x = Math.round(r.left);
      const y = Math.round(r.top);
      if (entry.x !== x || entry.y !== y) {
        entry.x = x;
        entry.y = y;
        entry.btn.style.transform = `translate(${x}px,${y}px)`;
      }
      const lead = leaderGeometry(entry.x, entry.y, r.w, r.h, entry.ax, entry.ay, stub);
      if (!lead) {
        showLeader(entry, false);
        continue;
      }
      if (entry.d !== lead.d) {
        entry.d = lead.d;
        entry.path.setAttribute('d', lead.d);
        entry.casing.setAttribute('d', lead.d);
      }
      if (entry.cx !== lead.ax || entry.cy !== lead.ay) {
        entry.cx = lead.ax;
        entry.cy = lead.ay;
        entry.dot.setAttribute('cx', lead.ax);
        entry.dot.setAttribute('cy', lead.ay);
      }
      showLeader(entry, true);
    }
  }

  function dispose() {
    if (disposed) return;
    disposed = true;
    document.fonts?.removeEventListener('loadingdone', fontsChanged);
    layer.remove();
    entries.clear();
  }

  return {update, project, dispose};
}
