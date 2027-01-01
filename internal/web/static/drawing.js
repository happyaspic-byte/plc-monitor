import {plan, slope} from './plan.js';

// Illustrative logical groups only. Never infer downstream faults from an edge.
const groups = [
  ['PLC-01', 'STC-01', 'STC-02', 'STC-03', 'STC-04', 'RGV-01', 'RGV-02'],
  ['PLC-02', 'CNV-01', 'CNV-02', 'CNV-03', 'CNV-04', 'BAR-01', 'GTR-01'],
];

// One silhouette per state, so status is never carried by color alone.
const STATUS_GLYPHS = `<g class="si si-normal"><path d="M -3.8 0.4 L -1.2 3 L 4 -3.2"/></g>
  <g class="si si-warning"><path d="M 0 -4.4 L 4.4 3.8 H -4.4 Z M 0 -1.1 V 1.8 M 0 3 V 3.1"/></g>
  <g class="si si-fault"><path d="M 0 -4.6 L 4.6 0 L 0 4.6 L -4.6 0 Z M 0 -1.8 V 1.8 M 0 3.1 V 3.2"/></g>
  <g class="si si-offline"><path d="M -4.2 0 a 4.2 4.2 0 1 0 8.4 0 a 4.2 4.2 0 1 0 -8.4 0 M -3 -3 L 3 3"/></g>
  <g class="si si-unknown"><path d="M -1.6 -4.2 H 1.6 L 4.4 0 L 1.6 4.2 H -1.6 L -4.4 0 Z M -1.8 0 H 1.8"/></g>
  <g class="si si-stale"><path d="M -4.2 0 a 4.2 4.2 0 1 0 8.4 0 a 4.2 4.2 0 1 0 -8.4 0 M 0 -2.5 V 0 L 1.9 1.2"/></g>`;

// Shared paint servers keep repeated rollers, rails and tote symbols cheap.
// The highlight runs across the rollers, not along their axles.
const materials = `<defs>
  <linearGradient id="slab" x2=".5" y2="1">
    <stop stop-color="var(--floor-back)"/><stop offset="1" stop-color="var(--floor-front)"/>
  </linearGradient>
  <linearGradient id="steel-face" x2=".3" y2="1">
    <stop stop-color="var(--metal-top)"/><stop offset=".36" stop-color="var(--metal)"/>
    <stop offset="1" stop-color="var(--metal-side)"/>
  </linearGradient>
  <linearGradient id="brushed" x2=".85" y2=".15">
    <stop stop-color="var(--metal)"/><stop offset=".37" stop-color="var(--metal-top)"/>
    <stop offset=".55" stop-color="#fff"/><stop offset="1" stop-color="var(--metal)"/>
  </linearGradient>
  <linearGradient id="roller-sheen" x1=".889" y1="0" x2="1" y2=".111">
    <stop stop-color="var(--metal-side)"/><stop offset=".36" stop-color="#f8fbff"/>
    <stop offset=".66" stop-color="var(--metal-top)"/><stop offset="1" stop-color="var(--metal)"/>
  </linearGradient>
  <linearGradient id="bay-recess" x2="0" y2="1">
    <stop stop-color="var(--frame-side)"/><stop offset="1" stop-color="var(--ink-blue)"/>
  </linearGradient>
  <filter id="ground-blur" x="-20%" y="-35%" width="140%" height="170%">
    <feGaussianBlur stdDeviation="9"/>
  </filter>
  <filter id="contact" x="-35%" y="-55%" width="170%" height="210%">
    <feGaussianBlur stdDeviation="2.4"/><feOffset dx="2" dy="2"/>
  </filter>
</defs>`;

export function pin(id, x, y, anchor) {
  // On small screens the expanded note is up to 328 × 108 model units.
  // Keep it in the viewBox without changing the leader's machine endpoint.
  const shiftX = Math.max(173,Math.min(727,x))-x;
  const shiftY = Math.max(60,Math.min(440,y))-y;
  const leader = anchor ? `<g class="leader" data-x="${anchor[0]-x}" data-y="${anchor[1]-y}">
    <line x2="${anchor[0]-x}" y2="${anchor[1]-y}"/><circle cx="${anchor[0]-x}" cy="${anchor[1]-y}" r="4"/></g>` : '';
  return `<g class="pin" data-id="${id}" role="button" tabindex="0" aria-label="${id}" aria-haspopup="dialog" transform="translate(${x} ${y})">
    <title></title>
    ${leader}
    <g class="tag">
      <rect class="pin-hit" x="-44" y="-20" width="88" height="40" rx="8"/>
      <rect class="pin-focus" x="-45" y="-15" width="90" height="30" rx="8"/>
      <path class="reticle" d="M-44 -8v-7h8m72 0h8v7m0 16v7h-8m-72 0h-8V8"/>
      <rect class="pin-body" x="-42" y="-11" width="84" height="22" rx="5.5"/>
      <g class="pin-icon" transform="translate(-25 0)" aria-hidden="true">${STATUS_GLYPHS}</g>
      <text class="pin-id" x="-14" y="4">${id}</text>
    </g>
    ${anchor ? `<g class="note-offset" transform="translate(${shiftX} ${shiftY})" aria-hidden="true">
      <foreignObject class="fault-note" x="-82" y="-27" width="164" height="54">
        <div xmlns="http://www.w3.org/1999/xhtml" class="fault-card">
          <b>${id}</b><span>장애</span><strong></strong>
        </div>
      </foreignObject>
    </g>` : ''}
  </g>`;
}

function tree() {
  const leafXs = [120, 252, 384, 516, 648, 780];
  const defs = `<defs>
    <pattern id="topo-grid" width="20" height="20" patternUnits="userSpaceOnUse">
      <path class="grid-minor" d="M 20 0 H 0 V 20"/>
    </pattern>
    <pattern id="topo-grid-major" width="100" height="100" patternUnits="userSpaceOnUse">
      <path class="grid-major" d="M 100 0 H 0 V 100"/>
      <circle class="grid-node" cx="100" cy="0" r="1"/>
      <circle class="grid-node" cx="0" cy="100" r="1"/>
    </pattern>
    <clipPath id="topo-clip"><rect x="6" y="6" width="888" height="408" rx="10"/></clipPath>
  </defs>`;
  const background = `<g class="bp-backdrop" aria-hidden="true">
    <rect class="bp-bg" x="0" y="0" width="900" height="420"/>
    <g clip-path="url(#topo-clip)">
      <rect class="bp-grid" x="6" y="6" width="888" height="408" fill="url(#topo-grid)"/>
      <rect class="bp-grid-major" x="6" y="6" width="888" height="408" fill="url(#topo-grid-major)"/>
    </g>
    <rect class="bp-frame" x="6" y="6" width="888" height="408" rx="10"/>
    <rect class="bp-frame-inner" x="11" y="11" width="878" height="398" rx="7"/>
  </g>`;

  const panels = groups.map(([plc, ...members], row) => {
    const y = 18 + row * 200;
    const centerY = y + 68;
    const busY = y + 102;
    const leafY = y + 154;
    const headD = `M 24 ${y + 28} V ${y + 8} Q 24 ${y} 32 ${y} H 868 Q 876 ${y} 876 ${y + 8} V ${y + 28} Z`;
    const branches = leafXs.map((x) => `<line class="topo-edge" x1="${x}" y1="${busY}" x2="${x}" y2="${leafY - 11}"/>
      <circle class="topo-junction" cx="${x}" cy="${busY}" r="2.3"/>`).join('\n');
    return `<g class="topo-group">
      <g aria-hidden="true">
        <rect class="zone-shell" x="24" y="${y}" width="852" height="184" rx="8"/>
        <path class="zone-head" d="${headD}"/>
        <path class="zone-rule" d="M 24 ${y + 28} H 876"/>
        <text class="zone-index" x="36" y="${y + 18}">${String(row + 1).padStart(2, '0')}</text>
        <path class="zone-tick" d="M 58 ${y + 9} V ${y + 19}"/>
        <text class="zone-name" x="66" y="${y + 18.5}">제어 그룹 ${row + 1}</text>
        <text class="zone-meta" x="864" y="${y + 18}" text-anchor="end">하위 설비 ${members.length}대</text>
        <line class="topo-edge topo-trunk" x1="450" y1="${centerY + 11}" x2="450" y2="${busY}"/>
        <line class="topo-edge topo-bus" x1="${leafXs[0]}" y1="${busY}" x2="${leafXs[leafXs.length - 1]}" y2="${busY}"/>
        ${branches}
        <circle class="topo-junction" cx="450" cy="${busY}" r="2.7"/>
      </g>
      ${pin(plc, 450, centerY)}
      ${members.map((id, i) => pin(id, leafXs[i], leafY)).join('')}
    </g>`;
  }).join('');

  return `${defs}${background}${panels}`;
}

export function draw(topology) {
  const label = topology ? '예시 제어 그룹' : '자동창고 입체 조감도 · 예시';
  return `<svg class="map ${topology ? 'tree' : 'iso'}" viewBox="0 0 900 ${topology ? 420 : 500}" role="group" aria-label="${label}">${topology ? tree() : materials+plan(pin)}</svg>`;
}

// Observed positions only: exact normalized formats, never inferred from mode.
const POSITION_SPECS = {
  crane: {
    field: '위치',
    minValue: 1,
    maxValue: 30,
    parse(raw) {
      if (typeof raw !== 'string') return null;
      const match = /^(0[1-9]|[12]\d|30) 베이 · ([1-9]\d?)단$/.exec(raw);
      return match ? {value:Number(match[1]), level:Number(match[2]), text:raw} : null;
    },
  },
  rgv: {
    field: '레일 위치',
    minValue: 0,
    maxValue: 84,
    parse(raw) {
      if (typeof raw !== 'string') return null;
      const match = /^(0|[1-9]\d?) m$/.exec(raw);
      const value = match ? Number(match[1]) : NaN;
      return value >= 0 && value <= 84 ? {value, text: raw} : null;
    },
  },
};

function observationCurrent(device, snapshot) {
  if (!['normal', 'warning', 'fault'].includes(device.status)) return false;
  if (!snapshot) return true;
  if (snapshot.sourceError) return false;
  if (device.lastSuccess && snapshot.at) {
    const age = Date.parse(snapshot.at) - Date.parse(device.lastSuccess);
    if (!Number.isFinite(age) || age < 0) return false;
    const staleSeconds = Number(snapshot.staleSeconds);
    if (staleSeconds > 0 && age >= staleSeconds * 1000) return false;
  }
  return true;
}

// Both projections consume the same normalized observation. Returning null
// distinguishes a missing position from a valid reading at the rail origin.
export function readPosition(kind, device, snapshot) {
  const spec = POSITION_SPECS[kind];
  const parsed = spec.parse(device.signals?.[spec.field]);
  if (!parsed) return null;
  return {
    text:parsed.text,
    state:observationCurrent(device,snapshot) ? 'current' : 'previous',
    ratio:(parsed.value-spec.minValue)/(spec.maxValue-spec.minValue),
    height:parsed.level <= 5 ? (parsed.level-1)*14.5 : 0,
  };
}

function observePosition(machine, device, snapshot, pin) {
  const {posKind, posStart, posEnd} = machine.dataset;
  const parsed = readPosition(posKind,device,snapshot);
  const state = parsed?.state || 'none';
  const text = parsed?.text || '';
  if (state === machine.dataset.posState && text === machine.dataset.position) return;
  machine.dataset.posState = state;
  machine.dataset.position = text;
  // Missing signal: return to the illustrative position, not the last observation.
  const offset = parsed ? Number(posStart) + parsed.ratio*(posEnd-posStart) : 0;
  const dx = posKind === 'crane' ? -offset : offset;
  const dy = offset * slope;
  machine.setAttribute('transform', `translate(${dx} ${dy})`);
  const fork = machine.querySelector('.fork');
  if (fork) fork.setAttribute('transform', `translate(0 ${-(parsed?.height || 0)})`);
  const leader = pin.querySelector('.leader');
  const x = Number(leader.dataset.x) + dx;
  const y = Number(leader.dataset.y) + dy;
  leader.querySelector('line').setAttribute('x2', x);
  leader.querySelector('line').setAttribute('y2', y);
  leader.querySelector('circle').setAttribute('cx', x);
  leader.querySelector('circle').setAttribute('cy', y);
}

// One indication per fresh, explicitly normalized conveyor-speed reading.
// Switching views or receiving the same sample again must not replay it.
export function beltMoving(device,snapshot) {
  const speed = device.signals?.['이송 속도'];
  const age = Date.parse(snapshot.at) - Date.parse(device.lastSuccess);
  return (device.status === 'normal' || device.status === 'warning') && observationCurrent(device,snapshot) &&
    age >= 0 && age < 2500 && /^\d+(?:\.\d+)?\s?m\/s$/.test(speed) && parseFloat(speed) > 0;
}
function observeBelt(machine, device, snapshot) {
  if (beltMoving(device,snapshot) && !matchMedia('(prefers-reduced-motion: reduce)').matches) {
    machine.classList.add('in-motion');
    machine.onanimationend = () => machine.classList.remove('in-motion');
  } else {
    machine.classList.remove('in-motion');
  }
}

export function colorPins(devices, labels, snapshot, previous, priority) {
  const machines = new Map();
  for (const machine of document.querySelectorAll('.machine')) machines.set(machine.dataset.machine, machine);
  for (const pin of document.querySelectorAll('.pin')) {
    const device = devices.get(pin.dataset.id);
    if (!device) continue;
    const machine = machines.get(device.id);
    if (machine) {
      if (machine.dataset.state !== device.status) machine.dataset.state = device.status;
      const fault = device.status === 'fault';
      pin.classList.toggle('primary-fault',fault && device.id === priority);
      if (fault || pin.dataset.state === 'fault') {
        // Reasons are file input, never markup. The full text also stays in the
        // accessible name, native title, alarm list and equipment detail.
        const reason = pin.querySelector('.fault-card strong');
        const text = fault ? device.reason : '';
        if (reason.textContent !== text) reason.textContent = text;
      }
      if (machine.dataset.posKind) observePosition(machine,device,snapshot,pin);
      const old = previous?.get(device.id);
      if (snapshot && device.kind === '컨베이어' &&
        (snapshot.sourceError || device.status !== old?.status || device.lastSuccess !== old?.lastSuccess)) {
        observeBelt(machine,device,snapshot);
      }
    }
    const title = `${device.id} ${device.name} · ${labels[device.status]} · ${device.reason}`;
    if (pin.dataset.state !== device.status) pin.dataset.state = device.status;
    if (pin.getAttribute('aria-label') !== title) pin.setAttribute('aria-label', title);
    const nativeTitle = pin.querySelector('title');
    if (nativeTitle && nativeTitle.textContent !== title) nativeTitle.textContent = title;
  }
}
