import {icon} from './icons.js';
import {draw, colorPins} from './drawing.js';
import {labels, time} from './format.js';
import {content, alarms, listing, details} from './views.js';
import {summary} from './summary.js';
import {viewport} from './viewport.js';
import {trendStrip} from './trends.js';
import {incidentStrip} from './incidents.js';
import {siteEditor} from './site.js';
import {routeDisplay} from './job-route.js';
import {newFault} from './fault-focus.js';

const $ = id => document.getElementById(id);
for (const el of document.querySelectorAll('[data-icon]')) el.outerHTML = icon(el.dataset.icon);
for (const [code,label] of Object.entries(labels)) $('status').add(new Option(label,code));
const params = new URLSearchParams(location.search);
const demo = params.get('demo') === '1';
const suffix = demo ? '?demo=1' : '';
let snapshot, devices, selected, view, stream, retry, lastSeen;
let wall = false;
let linked, priorityID, twin;
let loadingModel;
const renderRoute = routeDisplay($('jobRoute'));
const reduceMotion = matchMedia('(prefers-reduced-motion: reduce)');
const motionButtons = [$('motionToggle'), $('faultToggle')];
function configureMotion() {
  $('stageHint').textContent = reduceMotion.matches ? '시스템의 동작 줄이기 설정이 켜져 있습니다.' : '드래그로 회전 · 휠로 확대';
  for (const button of motionButtons) {
    const enabled = !reduceMotion.matches && button.dataset.off !== 'true';
    button.disabled = reduceMotion.matches;
    button.setAttribute('aria-pressed', String(enabled));
    button.title = button.getAttribute('aria-label') + (reduceMotion.matches ? ' · 시스템 동작 줄이기 적용 중' : enabled ? ' 끄기' : ' 켜기');
  }
  twin?.setMotion(...motionButtons.map(b => b.getAttribute('aria-pressed') === 'true'));
}
for (const button of motionButtons) button.onclick = () => {
  button.dataset.off = button.dataset.off !== 'true';
  configureMotion();
};
reduceMotion.addEventListener('change', configureMotion);

function setTheme(theme) {
  const light = theme === 'light';
  document.documentElement.dataset.theme = theme;
  twin?.theme(!light);
  document.querySelector('meta[name=theme-color]').content = light ? '#f5f5f7' : '#101012';
  const btn = $('theme');
  btn.title = light ? '어두운 화면으로 전환' : '밝은 화면으로 전환';
  btn.setAttribute('aria-label',btn.title);
  btn.innerHTML = icon(light ? 'moon' : 'sun');
}
let initialTheme = 'light';
try { if (localStorage.getItem('plc-theme') === 'dark') initialTheme = 'dark'; } catch { /* optional preference */ }
setTheme(initialTheme);
$('theme').onclick = () => {
  const theme = document.documentElement.dataset.theme === 'light' ? 'dark' : 'light';
  setTheme(theme);
  try { localStorage.setItem('plc-theme',theme); } catch { /* private browser */ }
};

document.querySelector('.skip').onclick = event => {
  event.preventDefault();
  $('main').focus();
};

// Native buttons keep their tab order; a disclosure never traps focus.
const disclosures = document.querySelectorAll('.disclosure > button[aria-controls]');
function closeMenus(except) {
  for (const button of disclosures) {
    if (button !== except && panelOpen(button.id)) button.setAttribute('aria-expanded','false');
  }
}
for (const button of disclosures) {
  button.onclick = () => {
    closeMenus(button);
    button.setAttribute('aria-expanded', String(!panelOpen(button.id)));
    if (button.id === 'routeToggle' && panelOpen(button.id)) {
      $('jobSteps').querySelector('[aria-current]')?.scrollIntoView({block:'nearest'});
    }
  };
}
for (const type of ['pointerdown','focusin']) {
  document.addEventListener(type, event => closeMenus(event.target.closest('.disclosure')?.firstElementChild));
}
$('utilities').addEventListener('click', () => {
  if (!panelOpen('moreToggle')) return;
  closeMenus();
  $('moreToggle').focus({preventScroll:true});
});
matchMedia('(max-width: 760px)').addEventListener('change', () => closeMenus());

const site = siteEditor(() => devices, () => drawMap('floor'));
const map = viewport($('drawing'), $('zoomIn'), $('zoomOut'), $('zoomReset'), locate);
const deviceSelector = '[data-id], [data-machine], [data-locate]';
function assetID(el) {
  return el.dataset.id || el.dataset.machine || el.dataset.locate;
}

// Temporary hover/focus takes precedence over an alarm pinned with 위치 보기.
function locate(id) {
  linked = id || map.target;
  for (const el of document.querySelectorAll('.pin, .machine, .alarm, tbody .row-device, #trendStrip [data-id], #incidentStrip [data-id]')) {
    el.classList.toggle('is-linked',assetID(el) === linked);
  }
  const d = devices?.get(linked);
  const status = $('status').value;
  const topology = $('topology').getAttribute('aria-pressed') === 'true';
  const custom = site.active && !topology && !twin;
  const help = topology ? '예시 연결 관계' : custom ? '사용자 지정 고정 위치' : '';
  const zone = d && custom ? (site.placed(d.id) ? '고정 위치' : '도면 미배치') : d?.zone;
  const retained = d?.lastStatus === 'fault' && (d.status === 'offline' || d.status === 'stale');
  const paused = document.body.classList.contains('paused');
  twin?.highlight(linked,status,$('showIDs').getAttribute('aria-pressed') === 'true',paused,map.target);
  const observed = twin?.position(linked);
  const positionMissing = twin && d && !observed && (d.id.startsWith('RGV-') || d.id.startsWith('STC-'));
  const position = d && !twin && $('drawing').querySelector(`[data-machine="${CSS.escape(d.id)}"]`)?.dataset;
  const reading = observed?.text || position?.position;
  const at = reading ? ` · ${paused || (observed?.state || position?.posState) === 'previous' ? '이전 ' : ''}${reading}` : '';
  const note = (retained ? ' · 장애 해제 미확인' : '') + (positionMissing ? ' · 예시 위치' : at);
  const text = d ? `${d.id} · ${zone} · ${labels[d.status]}${note}` :
    status ? `${labels[status]} 설비 강조 중` : help;
  if ($('locator').textContent !== text) $('locator').textContent = text;
}
for (const type of ['pointerover','focusin','pointerout','focusout']) {
  $('main').addEventListener(type,event => {
    if (event.pointerType === 'touch' || $('drawing').classList.contains('panning')) return;
    const item = event.target.closest(deviceSelector);
    if (!item || item.contains(event.relatedTarget)) return;
    locate(type.endsWith('out') ? null : assetID(item));
  });
}
function highlightFilter() {
  const state = $('status').value;
  for (const m of $('summary').children) {
    m.setAttribute('aria-pressed',m.dataset.filter === (state || 'all'));
  }
  for (const el of $('drawing').querySelectorAll('.pin,.machine')) {
    el.classList.toggle('is-dim',!!state && el.dataset.state !== state);
    el.classList.toggle('is-match',el.dataset.state === state);
  }
  locate(linked);
}

const drawing = $('drawing');
const flatDescription = drawing.getAttribute('aria-label');
function viewNotice(message) {
  $('viewNotice').textContent = message;
  $('viewNotice').hidden = !message;
}

// Keep the SVG interactive during the lazy load. A later selection wins,
// including a custom plan chosen while the renderer is still loading.
async function drawMap(mode) {
  if (mode === 'twin' && twin) return map.home();
  loadingModel?.abort();
  loadingModel = null;
  const three = mode === 'twin';
  const topology = mode === 'topology';
  const custom = mode === 'floor' && site.active;
  viewNotice('');
  if (three) {
    loadingModel = new AbortController();
    const {signal} = loadingModel;
    function fallback(error) {
      if (signal.aborted) return;
      console.warn('3D 보기 중단',error);
      drawMap('floor');
      viewNotice('3D를 사용할 수 없어 기존 배치도를 표시합니다. 3D를 눌러 다시 시도하세요.');
    }
    try {
      viewNotice('3D 창고 준비 중…');
      const {mountTwin,loadMachines} = await import('./twin.js');
      if (signal.aborted) return;
      if (!window.WebGL2RenderingContext) return fallback('WebGL 2 미지원');
      const warehouseAssets = await loadMachines(signal);
      if (signal.aborted) return;
      const canvas = document.createElement('canvas');
      const gl = canvas.getContext('webgl2',{alpha:true,antialias:true});
      if (!gl) return fallback('WebGL 2 미지원');
      drawing.replaceChildren(canvas);
      twin = mountTwin(drawing,canvas,gl,warehouseAssets,{hover:locate,pick:id=>map.show(id),failed:fallback});
      twin.theme(document.documentElement.dataset.theme === 'dark');
      configureMotion();
      if (devices) updateTwin(false);
      viewNotice('');
    } catch (error) {
      return fallback(error);
    }
  } else {
    twin?.dispose();
    twin = null;
    if (custom) site.draw(drawing);
    else drawing.innerHTML = draw(topology);
    drawing.querySelector('.iso')?.classList.toggle('labels',$('showIDs').getAttribute('aria-pressed') === 'true');
    if (devices) colorPins(devices,labels,snapshot,devices,priorityID);
  }
  drawing.classList.toggle('is-3d',three);
  stageLayout();
  drawing.setAttribute('aria-label',three ? '3D 창고. 드래그로 회전, 더하기와 빼기로 배율 변경, 0으로 초기화' : flatDescription);
  for (const id of ['twin','floor','topology']) $(id).setAttribute('aria-pressed',id===mode);
  $('topView').hidden = !three;
  $('layout').querySelector('h2').textContent = three ? '3D 창고' : topology ? '제어 토폴로지' : custom ? '현장 배치도' : '창고 조감도';
  $('floor').querySelector('span').textContent = site.active ? '내 도면' : '조감도';
  $('showIDs').hidden = topology || custom;
  $('viewOptions').querySelector('h3').textContent = three ? '3D 보기 설정' : '보기 설정';
  overlayContext();
  map.setTwin(twin);
  highlightFilter();
}
function enlarge(on) {
  $('layout').classList.toggle('large',on);
  for (const el of document.querySelectorAll('header,.status-strip,#rail,#inventory,#trendStrip,#incidentStrip,footer,.skip')) el.inert = on;
  $('enlarge').focus({preventScroll:true});
  overlayContext();
  const btn = $('enlarge');
  btn.innerHTML = icon(on ? 'shrink' : 'expand');
  btn.title = on ? '확대 종료' : '배치도 확대';
  btn.setAttribute('aria-label', btn.title);
}
$('showIDs').onclick = () => {
  const active = $('showIDs').getAttribute('aria-pressed') !== 'true';
  $('showIDs').setAttribute('aria-pressed',active);
  drawing.querySelector('.iso')?.classList.toggle('labels',active);
  if (twin) locate(linked);
};
for (const id of ['twin','floor','topology']) $(id).onclick = () => drawMap(id);
$('topView').onclick = () => { map.home(); twin.top(); };
$('orbitLeft').onclick = () => twin.orbit(-1);
$('orbitRight').onclick = () => twin.orbit(1);
$('enlarge').onclick = () => enlarge(!$('layout').classList.contains('large'));
drawMap('floor');
if (!params.has('view') || params.get('view') === '3d') drawMap('twin');

function panelOpen(id) {
  return $(id).getAttribute('aria-expanded') === 'true';
}
function stageLayout() {
  const stage = !!twin && !!snapshot && view === 'overview';
  if (stage !== document.body.classList.contains('stage')) {
    document.body.classList.toggle('stage',stage);
    wakeControls();
  }
  $('rail').hidden = stage && !panelOpen('alarmsToggle');
  $('motionBar').hidden = !stage || snapshot.mode === 'idle';
  if (!stage) {
    $('jobRoute').hidden = true;
    $('routeToggle').setAttribute('aria-expanded', 'false');
  }
  if (stage) {
    const empty = !snapshot.devices.some(d=>d.trends?.length) && !(wall && snapshot.history.length);
    const toggle = $('telemetryToggle');
    toggle.disabled = empty;
    toggle.title = empty ? '수집된 수치 신호가 없습니다' : '설비 신호 추이';
    if (empty) toggle.setAttribute('aria-expanded',false);
  }
  if (snapshot) renderStrips();
}
function togglePanel(id) {
  const open = !panelOpen(id);
  const narrow = matchMedia('(max-width:980px)').matches;
  if (open && narrow) {
    $(id === 'alarmsToggle' ? 'telemetryToggle' : 'alarmsToggle').setAttribute('aria-expanded',false);
  }
  $(id).setAttribute('aria-expanded',open);
  stageLayout();
  if (open && narrow) {
    const target = id === 'alarmsToggle' ? $('rail') : $('trendStrip').hidden ? $('incidentStrip') : $('trendStrip');
    target.scrollIntoView({block:'nearest'});
  }
}
$('alarmsToggle').onclick = () => togglePanel('alarmsToggle');
$('telemetryToggle').onclick = () => togglePanel('telemetryToggle');
$('railClose').onclick = () => { togglePanel('alarmsToggle'); $('alarmsToggle').focus(); };

function filters() {
  if (!snapshot || view === 'overview') return;
  const history = view === 'history';
  const filter = {query:$('query').value.trim(), kind:$('kind').value, status:$('status').value};
  const {head,body,count} = listing(snapshot,devices,history,filter);
  $('resultCount').textContent = history ? `${count}건 · 최근 200건 기준` : `${count}대`;
  content(document.querySelector('thead'),head);
  content(document.querySelector('tbody'),body);
  const empty = document.querySelector('.no-match');
  empty.hidden = count !== 0;
  empty.textContent = history && !snapshot.history.length ? '상태 변경 이력이 없습니다.' : '조건에 맞는 결과가 없습니다.';
}
function resetFilters(status='') {
  $('query').value = '';
  $('kind').value = '';
  $('status').value = status;
  if (map.target) map.home();
  highlightFilter();
  filters();
}
$('query').oninput = $('kind').onchange = filters;
$('status').onchange = () => {
  if (map.target) map.home();
  highlightFilter();
  filters();
};
$('reset').onclick = () => resetFilters();

function page() {
  closeMenus();
  const target = location.hash.slice(1);
  view = wall ? 'overview' : ['history','devices'].includes(target) ? target : 'overview';
  for (const link of document.querySelectorAll('nav a')) {
    if (link.hash === '#' + view) link.setAttribute('aria-current','page');
    else link.removeAttribute('aria-current');
  }
  $('overview').hidden = !snapshot || view !== 'overview';
  if (view !== 'overview') twin?.settle();
  stageLayout();
  if (twin && snapshot && view === 'overview') renderRoute(devices, snapshot, document.body.classList.contains('paused'));
  $('inventory').hidden = !snapshot || view === 'overview';
  $('summary').hidden = !snapshot || view === 'history';
  const title = {overview:'자동창고',devices:'설비 목록',history:'알람 이력'}[view];
  document.querySelector('h1').textContent = title;
  document.title = `${title} · PLC Monitor`;
  $('listTitle').innerHTML = view === 'history' ? `${icon('history')}상태 변경 이력` : `${icon('list')}설비 현황`;
  filters();
}
window.addEventListener('hashchange', () => {
  for (const dialog of document.querySelectorAll('dialog[open]')) dialog.close();
  if ($('layout').classList.contains('large')) enlarge(false);
  resetFilters();
  page();
  window.scrollTo(0,0);
});

function renderStrips() {
  const trends = $('trendStrip');
  const timeline = $('incidentStrip');
  const hidden = twin && view === 'overview' && !panelOpen('telemetryToggle');
  if (hidden) {
    trends.hidden = timeline.hidden = true;
    return;
  }
  const series = snapshot && view === 'overview' ? trendStrip(snapshot) : '';
  trends.hidden = !series;
  if (series) {
    // The scroll container lives inside the replaced markup on narrow screens.
    const left = trends.firstElementChild?.scrollLeft;
    content(trends,series);
    if (left) trends.firstElementChild.scrollLeft = left;
  }
  timeline.hidden = !snapshot || !(wall || view === 'history') || !snapshot.history.length;
  if (!timeline.hidden) {
    const left = timeline.querySelector('.incident-strip-list')?.scrollLeft;
    content(timeline,incidentStrip(snapshot));
    if (left) timeline.querySelector('.incident-strip-list')?.scrollTo(left,0);
  }
}

function fullscreenLabel() {
  const btn = $('fullscreen');
  const full = !!document.fullscreenElement;
  btn.title = full ? '전체 화면 종료' : '전체 화면';
  btn.setAttribute('aria-label',btn.title);
  btn.innerHTML = icon(full ? 'shrink' : 'expand');
  btn.hidden = !document.fullscreenEnabled || !(wall || full);
}
document.addEventListener('fullscreenchange',fullscreenLabel);
$('fullscreen').onclick = async () => {
  try {
    if (document.fullscreenElement) await document.exitFullscreen();
    else await document.documentElement.requestFullscreen();
  } catch {
    $('fullscreen').title = '브라우저에서 전체 화면을 허용하세요';
  }
};

// Reuse the wall clock: live samples and camera frames are not user activity.
const wallIdleMs = 5000;
let lastInput;
function wakeControls() {
  lastInput = performance.now();
  if (document.body.classList.contains('controls-idle')) document.body.classList.remove('controls-idle');
}
for (const type of ['pointermove','pointerdown','wheel','keydown','focusin']) {
  document.addEventListener(type, () => {
    if (wall) wakeControls();
  }, {capture:true, passive:true});
}
function setWall(on) {
  wall = on;
  wakeControls();
  document.body.classList.toggle('wall',wall);
  fullscreenLabel();
  if (wall) resetFilters();
  $('wall').setAttribute('aria-pressed',wall);
  $('wall').title = wall ? '관제실 종료' : '관제실 모드';
  $('wall').setAttribute('aria-label',$('wall').title);
  $('wall').innerHTML = `${icon('monitor')}<span>${wall ? '관제실 종료' : '관제실 모드'}</span>`;
  if (wall) params.set('wall','1'); else params.delete('wall');
  window.history.replaceState(null,'',location.pathname + (params.size ? '?' + params : '') + location.hash);
  page();
  window.scrollTo(0,0);
}
$('wall').onclick = () => setWall(!wall);
setWall(params.get('wall') === '1');

function updateDetail() {
  const device = devices.get(selected);
  if (!device) return;
  $('detailTitle').textContent = selected + (snapshot.mode === 'demo' ? ' · 데모' : '');
  content($('detailContent'),details(device,snapshot));
}
$('detail').onclose = () => { selected = null; };
for (const dialog of document.querySelectorAll('dialog')) {
  dialog.addEventListener('click',event => {
    if (event.target !== dialog) return;
    const rect = dialog.getBoundingClientRect();
    if (event.clientX < rect.left || event.clientX > rect.right || event.clientY < rect.top || event.clientY > rect.bottom) dialog.close();
  });
}
document.addEventListener('click', event => {
  const el = event.target.closest(`${deviceSelector},[data-close],[data-filter],[data-guide],#help`);
  if (!el) return;
  if (el.hasAttribute('data-close')) { el.closest('dialog').close(); return; }
  if (el.id === 'help' || el.hasAttribute('data-guide')) { $('guide').showModal(); return; }
  if (el.dataset.filter) {
    const state = el.dataset.filter;
    resetFilters(state === 'all' || state === $('status').value ? '' : state);
    if (view === 'devices') $('inventory').scrollIntoView({block:'nearest'});
    return;
  }
  const id = assetID(el);
  if (!devices?.has(id)) return;
  if (el.dataset.locate) {
    if ($('jobSteps').contains(el)) {
      closeMenus();
      $('routeToggle').focus({preventScroll:true});
    }
    if ($('status').value && $('status').value !== devices.get(id).status) {
      $('status').value = '';
      highlightFilter();
      filters();
    }
    if (twin && panelOpen('alarmsToggle') && matchMedia('(max-width:980px)').matches) togglePanel('alarmsToggle');
    map.show(id);
    return;
  }
  selected = id;
  updateDetail();
  $('detail').showModal();
  $('detail').scrollTop = 0;
  $('detailContent').scrollTop = 0;
});
document.addEventListener('keydown', event => {
  if (event.target.matches('.pin') && ['Enter',' '].includes(event.key)) {
    event.preventDefault();
    event.target.dispatchEvent(new MouseEvent('click',{bubbles:true}));
  }
  if (event.key !== 'Escape' || document.querySelector('dialog[open]')) return;
  for (const button of disclosures) {
    if (!panelOpen(button.id)) continue;
    closeMenus();
    button.focus({preventScroll:true});
    return;
  }
  if ($('layout').classList.contains('large')) enlarge(false);
  else if (map.target) map.home();
  else if (twin && view === 'overview' && panelOpen('alarmsToggle')) $('railClose').click();
  else if (twin && view === 'overview' && panelOpen('telemetryToggle')) togglePanel('telemetryToggle');
  else if (wall) setWall(false);
});

// Expanded map and modal cover the normal mode and connection banners.
function overlayContext() {
  const expanded = $('layout').classList.contains('large');
  const isSite = site.active && $('floor').getAttribute('aria-pressed') === 'true';
  const label = (isSite ? '고정 위치' : '예시') + (snapshot?.mode === 'demo' && expanded ? ' · 데모' : '');
  document.body.classList.toggle('paused',!$('linkWarning').hidden || !!snapshot?.sourceError);
  const tag = $('layout').querySelector('.subtle');
  if (tag.textContent !== label) tag.textContent = label;
  const warning = !$('linkWarning').hidden ? '관제 서버 연결 끊김 · 이전 화면 표시 중' :
    snapshot?.sourceError ? '관측 파일 오류 · 마지막 수집값 표시 중' : '';
  for (const el of document.querySelectorAll('.overlay-alert')) {
    el.hidden = !warning || (el.parentElement === $('layout') && !expanded);
    if (el.textContent !== warning) el.textContent = warning;
  }
}
function sourceInfo(s) {
  $('mode').textContent = {idle:'입력 없음', demo:'데모 · 가상 데이터', file:'관측 파일 · 읽기 전용'}[s.mode];
  $('mode').dataset.mode = s.mode;
  document.body.dataset.mode = s.mode;
  $('threshold').textContent = `${s.staleSeconds}초`;
  if (s.mode === 'idle') {
    $('sourceActions').innerHTML = `<button class="btn" data-guide>${icon('file')}입력 안내</button>
      <a class="btn primary" href="?demo=1">${icon('play')}데모 보기</a>`;
  } else if (demo && s.mode === 'demo') {
    $('sourceActions').innerHTML = `<a class="btn" href="/">${icon('close')}데모 종료</a>`;
  } else {
    $('sourceActions').innerHTML = '';
  }
}
function showAlarms(s, unobserved) {
  const {count, html, active} = alarms(s);
  const priority = active[0];
  priorityID = priority?.id;
  const countText = String(count);
  if ($('stageCount').textContent !== countText) $('stageCount').textContent = countText;
  $('stageCount').dataset.state = priority?.status || 'unknown';
  const badge = $('alarmCount');
  if (badge.textContent !== String(count)) badge.textContent = count;
  const jump = $('jump');
  jump.hidden = !priority;
  if (priority && (jump.dataset.locate !== priority.id || jump.dataset.state !== priority.status)) {
    badge.dataset.state = jump.dataset.state = priority.status;
    jump.dataset.locate = priority.id;
    jump.querySelector('span').textContent = `${priority.id} 위치`;
    jump.title = `${labels[priority.status]} 위치 보기 · ${priority.id}`;
    jump.setAttribute('aria-label',jump.title);
  } else if (!priority) {
    delete badge.dataset.state;
    delete jump.dataset.locate;
  }
  const note = $('excluded');
  note.hidden = !count || !unobserved;
  const text = `미수집 ${unobserved}대는 알람 집계에서 제외`;
  if (!note.hidden && note.textContent !== text) note.textContent = text;
  content($('alarms'),html);
}
function updateTwin(visible, fault) {
  const stopped = document.body.classList.contains('paused');
  const job = renderRoute(devices, snapshot, stopped);
  twin.update(devices, snapshot, priorityID, visible && !stopped, job, fault);
}
function render(s) {
  const first = !snapshot;
  const visible = view === 'overview' && !document.hidden && $('connection').className === 'on';
  const fault = twin && visible && !document.querySelector('dialog[open]') ? newFault(snapshot, s) : null;
  const sourceChanged = first || s.sourceError !== snapshot.sourceError;
  if (first || s.mode !== snapshot.mode || s.staleSeconds !== snapshot.staleSeconds) sourceInfo(s);
  snapshot = s;
  const previous = devices;
  devices = new Map(s.devices.map(d => [d.id,d]));
  if (first) {
    $('loading').hidden = true;
    for (const kind of new Set(s.devices.map(d => d.kind))) $('kind').add(new Option(kind,kind));
    page();
  }
  $('lastUpdate').textContent = s.mode === 'idle' ? '' : `갱신 ${time(s.at)}`;
  if (sourceChanged) {
    $('inputWarning').hidden = !s.sourceError;
    $('inputWarning').textContent = s.sourceError ? `관측 파일 오류 · ${s.sourceError} · 마지막 수집값 기준으로 표시 중` : '';
    overlayContext();
  }
  const unobserved = summary(s.devices);
  showAlarms(s,unobserved);
  if (twin) updateTwin(visible, fault);
  else colorPins(devices,labels,s,view === 'overview' ? previous : devices,priorityID);
  if (!first) {
    stageLayout();
    filters();
  }
  if (first || $('status').value) highlightFilter();
  else if (linked || (twin && sourceChanged)) locate(linked);
  if (selected) updateDetail();
}

// Browser ↔ dashboard health is separate from equipment and collection status.
function connected() {
  lastSeen = Date.now();
  if ($('connection').className !== 'on') {
    $('linkWarning').hidden = true;
    $('connection').textContent = '서버 연결됨';
    $('connection').className = 'on';
    overlayContext();
    if (linked || twin) locate(linked);
    if (twin && snapshot) updateTwin(false);
  }
}
function reconnect() {
  stream?.close();
  $('connection').className = 'off';
  if ($('connection').textContent !== '서버 연결 끊김') $('connection').textContent = '서버 연결 끊김';
  $('linkWarning').hidden = false;
  if (twin) {
    renderRoute(devices, snapshot, true);
    twin.settle();
  }
  for (const el of document.querySelectorAll('.in-motion')) el.classList.remove('in-motion');
  overlayContext();
  if (linked || twin) locate(linked);
  clearTimeout(retry);
  retry = setTimeout(connect,3000);
}
function connect() {
  lastSeen = Date.now();
  stream = new EventSource('/api/events' + suffix);
  stream.addEventListener('state', event => {
    const next = JSON.parse(event.data);
    // The first SSE frame may be identical to the initial HTTP snapshot.
    if (snapshot?.at !== next.at || snapshot?.mode !== next.mode) render(next);
    connected();
  });
  stream.addEventListener('ping',connected);
  stream.onerror = reconnect;
}
function clock() {
  $('clock').textContent = time(new Date());
  if (wall && twin && performance.now() - lastInput >= wallIdleMs &&
      !document.body.classList.contains('controls-idle') && !document.activeElement?.matches(':focus-visible') &&
      !document.querySelector('dialog[open],.disclosure > [aria-expanded=true]')) {
    document.body.classList.add('controls-idle');
  }
  if (stream && stream.readyState !== EventSource.CLOSED && Date.now() - lastSeen > 25000) reconnect();
}
clock();
setInterval(clock,1000);
async function start() {
  try {
    const res = await fetch('/api/state' + suffix, {signal:AbortSignal.timeout(8000)});
    if (res.status === 400 && demo) {
      // A file-backed process never serves the demo feed.
      location.replace('/');
      return;
    }
    if (res.ok) render(await res.json());
  } catch (error) {
    if (!(error instanceof TypeError || error.name === 'TimeoutError')) throw error;
    reconnect();
    return;
  }
  connect();
}
start();
