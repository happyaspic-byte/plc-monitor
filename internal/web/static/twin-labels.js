// Anchored DOM/SVG callout layer for the 3D twin. Labels stay horizontal in
// screen space while high-contrast leaders follow machinery anchors. Tags are
// native buttons with data-id so existing document click/focus delegation works.
import {knownStatus, statusLabel} from './format.js';
import {Vector3} from './three.min.js';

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
// Warehouse envelope (x, y, z) used only to locate the model's screen center.
const SCENE_BOUNDS = [
  [-210, 0, -194], [210, 0, -194], [-210, 0, 194], [210, 0, 194],
  [-210, 110, -194], [210, 110, -194], [-210, 110, 194], [210, 110, 194],
];

const clamp = (v, min, max) => v < min ? min : v > max ? max : v;
const round1 = v => Math.round(v * 10) / 10;
const rawText = v => v == null ? '' : String(v);

export function twinLabels(root) {
  const point = new Vector3();
  const corner = new Vector3();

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
      prefOffset: null, prefRing: 0, baseAngle: -Math.PI / 2,
    };
    entries.set(id, entry);
    return entry;
  }
  function removeEntry(entry) {
    entry.btn.remove();
    entry.g.remove();
    entries.delete(entry.id);
  }

  function update(devices, primary, linked, filter, all, paused) {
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
      const visible = showAll || isLinked || isMatch || !NEUTRAL.has(state);

      const detailCause = hasDetail ? rawText(status === 'fault' ? device.reason : device.lastReason) : '';
      const visibleCause = detailCause.trim();

      const name = rawText(device.name).trim();
      const currentReason = rawText(device.reason);
      let stateText = statusLabel(status);
      if (isPaused && !NEUTRAL.has(state)) stateText = `이전 ${stateText}`;
      const badgeText = NEUTRAL.has(state) ? '' : stateText;
      const retainedNote = retained ? `${statusLabel(device.lastStatus)} 해제 미확인` : '';
      let label = `${id}${name ? ` ${name}` : ''} · ${stateText}`;
      if (currentReason) label += ` · ${currentReason}`;
      if (retained) {
        const lastReason = rawText(device.lastReason);
        label += ` · ${retainedNote}`;
        if (lastReason && lastReason !== currentReason) label += ` · ${lastReason}`;
      }

      let priority = PRIORITY[state] ?? 10;
      if (isDim) priority -= 15;
      if (isMatch) priority += 5;
      if (isPrimary) priority += 100;
      if (isLinked) priority += 150;
      if (hasDetail) priority += 40;
      if (state === 'fault') priority += 12;
      entry.priority = priority;
      entry.critical = isPrimary || isLinked || hasDetail || (state === 'fault' && !isDim);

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

  function leaderPath(entry, anchorX, anchorY, width, height) {
    const left = entry.x;
    const top = entry.y;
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
    const stub = lastWidth < 520 ? 8 : lastWidth >= 1800 ? 14 : 11;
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
    const ax = round1(anchorX);
    const ay = round1(anchorY);
    const tx = round1(attachX);
    const ty = round1(attachY);
    const dist = Math.hypot(attachX - anchorX, attachY - anchorY);
    const elbowLength = Math.min(stub, Math.max(0, dist * 0.35));
    if (elbowLength < 0.75) return {d: `M${ax} ${ay}L${tx} ${ty}`, ax, ay};
    const ex = round1(attachX + normalX * elbowLength);
    const ey = round1(attachY + normalY * elbowLength);
    return {d: `M${ax} ${ay}L${ex} ${ey}L${tx} ${ty}`, ax, ay};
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
    const center = projectBounds(camera, wView, hView);

    const anchorPx = new Map();
    for (const [id, item] of assets) {
      const anchor = item?.anchor;
      if (!anchor) continue;
      const {x: nx, y: ny, z: nz} = point.setFromMatrixPosition(anchor.matrixWorld).project(camera);
      if (nz < -1 || nz > 1 || nx < -1 || nx > 1 || ny < -1 || ny > 1) continue;
      const sx = (nx + 1) * 0.5 * wView;
      const sy = (1 - ny) * 0.5 * hView;
      if (sx < 0 || sx > wView || sy < 0 || sy > hView) continue;
      anchorPx.set(id, {x: sx, y: sy});
    }
    const anchorList = [];
    for (const [id, pt] of anchorPx) anchorList.push({id, x: pt.x, y: pt.y});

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

    items.sort((a, b) => b.priority - a.priority || a.order - b.order);
    const criticalIds = new Set();
    // Avoid hiding other selected/fault anchors under a callout.
    for (const other of items) if (other.critical) criticalIds.add(other.id);

    const placed = [];
    for (const entry of items) {
      const ax = entry.ax;
      const ay = entry.ay;
      const w = Math.min(Math.max(entry.w, 24), Math.max(24, wView - padX * 2));
      const h = Math.min(Math.max(entry.h, 20), Math.max(20, hView - padY * 2));
      const maxLeft = Math.max(padX, wView - padX - w);
      const maxTop = Math.max(padY, hView - padY - h);
      let dx = ax - center.x;
      let dy = ay - center.y;
      const dl = Math.hypot(dx, dy);
      if (dl > 1) {
        dx /= dl; dy /= dl;
        entry.baseAngle = Math.atan2(dy, dx);
      } else {
        dx = Math.cos(entry.baseAngle);
        dy = Math.sin(entry.baseAngle);
      }
      const halfW = w * 0.5;
      const halfH = h * 0.5;
      // Portrait view has open space below the floor. Reserve that space for
      // the leading fault instead of covering the affected machine.
      if (entry.hasDetail && !placed.length && compact && hView >= wView && ay < maxTop - baseGap) {
        const left = clamp(ax - halfW, padX, maxLeft);
        const top = maxTop;
        const rect = {left, top, right:left + w, bottom:top + h, w, h};
        if (!anchorList.some(p => p.y > top - margin && p.x > left && p.x < rect.right)) {
          entry.placed = true;
          entry.rect = rect;
          placed.push(rect);
          continue;
        }
      }
      let bestFree = null;
      let bestAny = null;

      // Keep the cause card clear of the machine, not just its anchor point.
      const clearance = entry.hasDetail && !compact ? Math.max(baseGap, Math.min(wView, hView) * .09) : baseGap;
      for (let ring = 0; ring < 2; ring++) {
        const gap = ring === 0 ? clearance : clearance + baseGap;
        for (let oi = 0; oi < DIR_OFFSETS.length; oi++) {
          const offset = DIR_OFFSETS[oi];
          const angle = entry.baseAngle + offset * (Math.PI / 8);
          const ux = Math.cos(angle);
          const uy = Math.sin(angle);
          const half = Math.abs(ux) * halfW + Math.abs(uy) * halfH;
          const cx = ax + ux * (gap + half);
          const cy = ay + uy * (gap + half);
          const rawLeft = cx - halfW;
          const rawTop = cy - halfH;
          const left = clamp(rawLeft, padX, maxLeft);
          const top = clamp(rawTop, padY, maxTop);
          const right = left + w;
          const bottom = top + h;
          let score = (Math.abs(left - rawLeft) + Math.abs(top - rawTop)) * 0.9;
          const outwardDot = offset === 0 ? 1 : Math.cos(offset * Math.PI / 8);
          score += (1 - outwardDot) * 26;
          const dist = Math.hypot(left + halfW - ax, top + halfH - ay);
          score += dist * 0.08;
          if (entry.prefOffset !== null && entry.prefOffset !== offset) score += 1.0;
          if (entry.prefRing !== ring) score += 0.6;
          if (ax > left - 2 && ax < right + 2 && ay > top - 2 && ay < bottom + 2) score += 6000;
          let coverPenalty = 0;
          for (const p of anchorList) {
            if (p.x > left - 1 && p.x < right + 1 && p.y > top - 1 && p.y < bottom + 1) {
              coverPenalty += criticalIds.has(p.id) ? 3 : 1;
            }
          }
          score += coverPenalty * 650;
          let collides = false;
          let overlap = 0;
          for (const p of placed) {
            const ox = Math.min(right, p.right) - Math.max(left, p.left);
            const oy = Math.min(bottom, p.bottom) - Math.max(top, p.top);
            if (ox > -margin && oy > -margin) collides = true;
            if (ox > 0 && oy > 0) overlap += ox * oy;
          }
          if (collides) score += 1e8 + overlap * 8;
          const candidate = {
            left, top, right, bottom, score, collides,
            offset, ring, w, h,
          };
          if (!bestAny || score < bestAny.score) bestAny = candidate;
          if (!collides && (!bestFree || score < bestFree.score)) bestFree = candidate;
        }
      }
      const chosen = bestFree || (entry.critical ? bestAny : null);
      if (!chosen) continue;
      entry.placed = true;
      entry.rect = chosen;
      entry.prefOffset = chosen.offset;
      entry.prefRing = chosen.ring;
      placed.push(chosen);
    }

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
      const lead = leaderPath(entry, entry.ax, entry.ay, r.w, r.h);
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
    layer.remove();
    entries.clear();
  }

  return {update, project, dispose};
}
