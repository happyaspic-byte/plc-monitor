import {beltMoving, readPosition} from './drawing.js';
import {MACHINE_SPECS} from './machine-layout.js';

// Interpolate between adjacent, already-received samples. No prediction from
// speed, elapsed wall time, a route, or the device's operating mode.
function percent(raw) {
  if (typeof raw !== 'string' || !/^(?:0|[1-9]\d?|100) %$/.test(raw)) return null;
  return parseInt(raw, 10) / 100;
}

function current(device, snapshot) {
  const age = Date.parse(snapshot.at) - Date.parse(device.lastSuccess);
  return (snapshot.mode === 'file' || snapshot.mode === 'demo') && !snapshot.sourceError &&
    (device.status === 'normal' || device.status === 'warning') && age >= 0 &&
    age < snapshot.staleSeconds * 1000;
}

// Suppress conflicting claims until the previous carrier reports unloading.
// This affects both the route and the model, never the underlying observations.
function uniqueLoad(device, devices, snapshot) {
  const job = device.signals?.['작업 ID'];
  if (!job) return true;
  for (const other of devices.values()) {
    if (other !== device && other.signals?.['작업 ID'] === job &&
        other.signals['적재'] === '있음' && current(other, snapshot)) return false;
  }
  return true;
}

function loadOnDeck(spec, d, devices, snapshot, position) {
  if (d.signals?.['적재'] !== '있음' || !current(d, snapshot)) return false;
  const located = spec.belt ? percent(d.signals['화물 위치']) !== null : !!position;
  return located && uniqueLoad(d, devices, snapshot);
}

export function currentJob(devices, snapshot) {
  let latest;
  for (const d of devices.values()) {
    const s = d.signals;
    const id = s?.['작업 ID'];
    if (!id || !s['작업 경로']) continue;
    const spec = MACHINE_SPECS.find(item => item.id === d.id);
    if (!spec || !(spec.fork || spec.belt || d.id.startsWith('RGV-'))) continue;
    const p = spec.belt ? null : readPosition(spec.fork ? 'crane' : 'rgv',d,snapshot);
    if (!loadOnDeck(spec,d,devices,snapshot,p)) continue;
    const route = s['작업 경로'].split('>');
    const index = Number(s['작업 순번']) - 1;
    if (route.length > 32 || !/^[1-9]\d?$/.test(s['작업 순번']) ||
        route[index] !== d.id || !route.every(stop => devices.has(stop))) continue;
    const at = Date.parse(d.lastSuccess);
    if (!latest || at > latest.at) latest = {id, route, index, owner:d.id, at};
  }
  return latest;
}

function observation(spec, device, devices, snapshot) {
  const s = device.signals;
  const live = current(device, snapshot);
  const time = Date.parse(device.lastSuccess);
  const p = spec.belt ? null : readPosition(spec.fork ? 'crane' : 'rgv', device, snapshot);
  const cargo = percent(s?.['화물 위치']);
  const extension = percent(s?.['포크 인출']);
  const loaded = loadOnDeck(spec,device,devices,snapshot,p);
  return {
    time, live, p, loaded, job:s?.['작업 ID'],
    belt:spec.belt && live && beltMoving(device, snapshot),
    x:!spec.belt && !spec.fork && p ? spec.x + 130*p.ratio - 65 : spec.x,
    z:spec.fork && p ? 9 - 177*p.ratio : spec.z,
    lift:14 + (p?.height || 0),
    extension:spec.fork && p ? extension : null,
    deck:spec.belt && loaded ? (spec.length - 23)*(cargo - .5) : 0,
  };
}

const mix = (from, to, k) => k === 1 ? to : from + (to - from)*k;

// One render clock for all the pivots. A canceled transition ends at the
// last known sample, never at an unobserved in-between position.
export function motionTracks(assets) {
  const tracks = [];
  for (const spec of MACHINE_SPECS) {
    const item = assets.get(spec.id);
    if (item?.load) tracks.push({spec, item, duration:0});
  }
  let lastFrame, lastMode, lastArrival;
  let dirty = false;

  function apply(track, t) {
    const {item, from, to} = track;
    const eased = t*t*(3 - 2*t);
    const position = item.group.position;
    if (item.belt) {
      const x = mix(from.deck, to.deck, t);
      if (item.load.position.x !== x && to.loaded) dirty = true;
      item.load.position.x = x;
      item.belt.visible = track.arrow && t < 1;
      if (item.belt.visible) item.belt.position.x = -18 + 36*t;
    } else {
      const x = mix(from.x, to.x, eased), z = mix(from.z, to.z, eased);
      if (position.x !== x || position.z !== z) dirty = true;
      position.x = x;
      position.z = z;
      if (item.fork) {
        const lift = mix(from.lift, to.lift, eased);
        const stroke = 11 * mix(from.extension ?? 0, to.extension ?? 0, eased);
        if (item.fork.position.y !== lift || item.extension.position.z !== stroke) dirty = true;
        item.fork.position.y = lift;
        item.extension.position.z = stroke;
      }
    }
    if (item.load.visible !== to.loaded) dirty = true;
    item.load.visible = to.loaded;
  }

  function update(devices, snapshot, now, animate) {
    const frame = Date.parse(snapshot.at), priorFrame = lastFrame;
    const continuous = animate && snapshot.mode === lastMode && frame > priorFrame && frame-priorFrame < 3500 &&
      now - lastArrival < 3500;
    lastArrival = now;
    lastFrame = frame;
    lastMode = snapshot.mode;
    for (const track of tracks) {
      const {spec, item, to:prev} = track;
      const next = observation(spec, devices.get(spec.id), devices, snapshot);
      item.position = next.p;
      const delta = next.time - prev?.time;
      const age = frame - next.time;
      const fresh = continuous && prev?.live && next.live && delta > 0 && delta < 3500 &&
        delta < snapshot.staleSeconds*1000 && age < 2500 && next.time > priorFrame;
      const sameLoad = prev?.loaded && next.loaded && next.job && next.job === prev.job;
      // Missing telemetry, a different pallet or a stopped belt must not
      // replay old travel. The last demo step explicitly lands at the stop.
      const deckMoves = fresh && sameLoad && (next.belt || (snapshot.mode === 'demo' && prev.belt));
      track.arrow = !!(fresh && next.belt && !next.loaded);
      const canMove = spec.belt ? track.arrow || (deckMoves && prev.deck !== next.deck) :
        fresh && prev.p && next.p && (prev.x !== next.x || prev.z !== next.z || prev.lift !== next.lift ||
          (prev.extension !== null && next.extension !== null && prev.extension !== next.extension));
      track.from = canMove ? prev : next;
      if (canMove && spec.fork && (prev.extension === null || next.extension === null)) {
        track.from = {...prev, extension:next.extension};
      }
      track.to = next;
      track.start = now;
      track.duration = canMove ? Math.min(snapshot.mode === 'demo' ? 1650 : 600,
        delta * .85, snapshot.staleSeconds*1000-age) : 0;
      apply(track, track.duration ? 0 : 1);
    }
  }

  function settle() {
    for (const track of tracks) {
      if (track.duration) apply(track, 1);
      track.duration = 0;
    }
    lastFrame = undefined;
  }

  function tick(now) {
    let active = false;
    for (const track of tracks) {
      if (!track.duration) continue;
      const progress = Math.max(0, (now-track.start)/track.duration);
      apply(track, Math.min(progress, 1));
      if (progress >= 1) track.duration = 0;
      else active = true;
    }
    return active;
  }

  return {update, settle, tick, takeDirty() {
    const changed = dirty;
    dirty = false;
    return changed;
  }};
}
