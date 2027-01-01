import test from 'node:test';
import assert from 'node:assert/strict';
import {incidents, incidentStrip} from '../internal/web/static/incidents.js';

const iso = second => new Date(Date.UTC(2027, 0, 1, 0, 0, second)).toISOString();
const event = (id, second, from, to, reason = '') => ({id, at: iso(second), from, to, reason});
const newestFirst = (...events) => events.reverse();
const device = (overrides = {}) => ({
  id: 'STC-01',
  kind: '스태커 크레인',
  name: '스태커 크레인 01',
  zone: '보관 구역',
  status: 'normal',
  reason: '정상 동작',
  since: iso(0),
  lastAttempt: iso(0),
  lastSuccess: iso(0),
  lastStatus: 'normal',
  ...overrides,
});
const snapshot = (history, devices, at = 300, mode = 'file') => ({
  at: iso(at),
  mode,
  staleSeconds: 30,
  devices,
  history,
});
const cards = html => (html.match(/<li class="incident-card"/g) || []).length;

test('warning to fault stays one episode and closes only on explicit normal', () => {
  const d = device({status: 'normal', since: iso(30), lastSuccess: iso(30), lastStatus: 'normal'});
  const s = snapshot(newestFirst(
    event('STC-01', 10, 'normal', 'warning', '승강 모터 온도 상승'),
    event('STC-01', 20, 'warning', 'fault', '모터 과열'),
    event('STC-01', 30, 'fault', 'normal', '정상 확인'),
  ), [d], 60);
  const html = incidents(s, 'STC-01');
  assert.equal(cards(html), 1);
  assert.match(html, /경고 → 장애/);
  assert.match(html, /알람 발생/);
  assert.match(html, /승강 모터 온도 상승/);
  assert.match(html, /정상 확인/);
  assert.match(html, /지속 20초/);
  assert.doesNotMatch(html, /모터 과열.*발생 사유/);
});

test('unknown to normal is not recovery and normal status alone cannot close an episode', () => {
  const unknownNormal = snapshot(newestFirst(
    event('STC-01', 10, 'unknown', 'normal', '초기값'),
  ), [device({since: iso(10), lastSuccess: iso(10)})], 60);
  const empty = incidents(unknownNormal, 'STC-01');
  assert.match(empty, /is-empty/);
  assert.doesNotMatch(empty, /정상 확인/);
  assert.doesNotMatch(incidentStrip(unknownNormal), /정상 확인/);

  const missingNormal = snapshot(newestFirst(
    event('STC-01', 10, 'normal', 'warning', '경고'),
  ), [device({status: 'normal', since: iso(10), lastSuccess: iso(10), lastStatus: 'warning'})], 60);
  const unresolved = incidents(missingNormal, 'STC-01');
  assert.match(unresolved, /해제 미확인/);
  assert.match(unresolved, /종료를 확인할 정상 관측 이력이 없어/);
  assert.doesNotMatch(unresolved, /정상 확인/);
});

test('offline and stale stay separate from equipment issue and never imply recovery', () => {
  const history = newestFirst(
    event('STC-01', 10, 'normal', 'warning', '온도 상승'),
    event('STC-01', 20, 'warning', 'fault', '모터 과열'),
    event('STC-01', 30, 'fault', 'offline', '통신 실패'),
  );
  const offline = snapshot(history, [device({
    status: 'offline', since: iso(30), lastAttempt: iso(30), lastSuccess: iso(20),
    lastStatus: 'fault', lastReason: '모터 과열',
  })], 90);
  const html = incidents(offline, 'STC-01');
  assert.equal(cards(html), 2);
  assert.match(html, /data-kind="equipment"/);
  assert.match(html, /data-kind="collection"/);
  assert.match(html, /장애 · 해제 미확인/);
  assert.match(html, /통신두절/);
  assert.match(html, /경과 1분 20초 · 공백 포함/);
  assert.match(html, /경과 1분/);
  assert.match(html, /복구 아님/);
  assert.match(html, /수집 공백은 장애 지속 확인이 아닙니다/);
  assert.doesNotMatch(html, /정상 확인/);
  assert.match(incidentStrip(offline), /수집 손실/);
  assert.match(incidentStrip(offline), /설비 이상/);
  assert.match(incidentStrip(offline), /해제 미확인/);

  const stale = snapshot(newestFirst(
    event('STC-01', 10, 'normal', 'fault', '모터 과열'),
    event('STC-01', 30, 'fault', 'stale', '관측값 만료'),
  ), [device({
    status: 'stale', since: iso(30), lastAttempt: iso(10), lastSuccess: iso(10),
    lastStatus: 'fault', lastReason: '모터 과열',
  })], 60);
  const staleHtml = incidents(stale, 'STC-01');
  assert.match(staleHtml, /오래된 값/);
  assert.match(staleHtml, /장애 · 해제 미확인/);
  assert.doesNotMatch(staleHtml, /정상 확인/);
});

test('collection resume by warning is not normal resolution; explicit normal resolves with gap noted', () => {
  const resumed = snapshot(newestFirst(
    event('STC-01', 10, 'normal', 'fault', '모터 과열'),
    event('STC-01', 20, 'fault', 'offline', '통신 실패'),
    event('STC-01', 30, 'offline', 'warning', '온도 상승'),
  ), [device({
    status: 'warning', since: iso(30), lastSuccess: iso(30), lastStatus: 'warning', lastReason: '온도 상승',
  })], 60);
  const resumedHtml = incidents(resumed, 'STC-01');
  assert.match(resumedHtml, /수집 재개/);
  assert.match(resumedHtml, /경고 관측으로 수집이 재개되었습니다\. 설비 정상 판정은 아닙니다/);
  assert.match(resumedHtml, /경과 50초 · 공백 포함/);
  assert.doesNotMatch(resumedHtml, /정상 확인/);

  const resolved = snapshot(newestFirst(
    event('STC-01', 10, 'normal', 'fault', '모터 과열'),
    event('STC-01', 20, 'fault', 'offline', '통신 실패'),
    event('STC-01', 30, 'offline', 'warning', '온도 상승'),
    event('STC-01', 40, 'warning', 'normal', '정상 확인'),
  ), [device({status: 'normal', since: iso(40), lastSuccess: iso(40), lastStatus: 'normal'})], 60);
  const resolvedHtml = incidents(resolved, 'STC-01');
  assert.match(resolvedHtml, /정상 확인/);
  assert.match(resolvedHtml, /경과 30초 · 공백 포함/);
  assert.doesNotMatch(resolvedHtml, /지속 30초/);
  assert.match(resolvedHtml, /기간에 수집 공백이 포함되며/);
});

test('truncated history marks prior state time unknown while missing history may use since', () => {
  const truncated = snapshot(newestFirst(
    event('STC-01', 20, 'warning', 'fault', '모터 과열'),
  ), [device({
    status: 'fault', since: iso(20), lastSuccess: iso(20), lastStatus: 'fault', lastReason: '모터 과열',
  })], 80);
  const truncatedHtml = incidents(truncated, 'STC-01');
  assert.match(truncatedHtml, /시각 미상 · 이력 잘림/);
  assert.match(truncatedHtml, /경과 미상/);
  assert.match(truncatedHtml, /최근 200건 이력만 남아 이전 상태 시각이 잘렸습니다/);
  assert.match(truncatedHtml, /경고 → 장애/);

  const sinceOnly = snapshot([], [device({
    status: 'fault', since: iso(10), lastSuccess: iso(10), lastStatus: 'fault', lastReason: '모터 과열',
  })], 70);
  const sinceHtml = incidents(sinceOnly, 'STC-01');
  assert.match(sinceHtml, /경과 1분/);
  assert.match(sinceHtml, /알람 발생/);
  assert.doesNotMatch(sinceHtml, /이력 잘림/);
});

test('same-time transitions produce zero duration without dropping the episode', () => {
  const s = snapshot(newestFirst(
    event('STC-01', 10, 'normal', 'warning', '경고'),
    event('STC-01', 10, 'warning', 'fault', '장애'),
    event('STC-01', 10, 'fault', 'normal', '정상'),
  ), [device({status: 'normal', since: iso(10), lastSuccess: iso(10), lastStatus: 'normal'})], 50);
  const html = incidents(s, 'STC-01');
  assert.equal(cards(html), 1);
  assert.match(html, /경고 → 장애/);
  assert.match(html, /지속 0초/);
  assert.match(html, /정상 확인/);
});

test('active elapsed follows snapshot.at and strip keeps four prioritized episodes with stable keys', () => {
  const active = device({
    id: 'STC-01', status: 'fault', since: iso(10), lastSuccess: iso(10), lastStatus: 'fault', lastReason: '장애',
  });
  const history = newestFirst(event('STC-01', 10, 'normal', 'fault', '장애'));
  const at60 = incidents(snapshot(history, [active], 60), 'STC-01');
  const at70 = incidents(snapshot(history, [active], 70), 'STC-01');
  assert.match(at60, /경과 50초/);
  assert.match(at70, /경과 1분/);

  const devices = [
    device({id: 'D-1', name: 'D-1', status: 'fault', since: iso(1), lastSuccess: iso(1), lastStatus: 'fault', lastReason: '장애'}),
    device({id: 'D-2', name: 'D-2', status: 'offline', since: iso(2), lastSuccess: null, lastStatus: '', lastReason: '통신 실패'}),
    device({id: 'D-3', name: 'D-3', status: 'warning', since: iso(3), lastSuccess: iso(3), lastStatus: 'warning', lastReason: '경고'}),
    device({id: 'D-4', name: 'D-4', status: 'stale', since: iso(4), lastSuccess: null, lastStatus: '', lastReason: '관측값 만료'}),
    device({id: 'D-5', name: 'D-5', status: 'normal', since: iso(6), lastSuccess: iso(6), lastStatus: 'normal'}),
  ];
  const fleetHistory = newestFirst(
    event('D-1', 1, 'normal', 'fault', '장애'),
    event('D-2', 2, 'normal', 'offline', '통신 실패'),
    event('D-3', 3, 'normal', 'warning', '경고'),
    event('D-4', 4, 'normal', 'stale', '관측값 만료'),
    event('D-5', 5, 'normal', 'warning', '경고'),
    event('D-5', 6, 'warning', 'normal', '정상'),
  );
  const fleet = snapshot(fleetHistory, devices, 100);
  const strip = incidentStrip(fleet);
  assert.equal((strip.match(/<button /g) || []).length, 4);
  assert.deepEqual([...strip.matchAll(/data-id="([^"]+)"/g)].map(match => match[1]), ['D-1', 'D-2', 'D-3', 'D-4']);
  assert.equal((strip.match(/data-focus-key=/g) || []).length, 4);
  assert.equal(incidentStrip(fleet), strip);
  assert.doesNotMatch(strip, /D-5/);
});

test('HTML escapes device and reason data and empty states stay truthful', () => {
  const id = 'A"><img src=x onerror=alert(1)>';
  const d = device({
    id, name: '<script>alert(1)</script>', status: 'fault', since: iso(10), lastSuccess: iso(10),
    lastStatus: 'fault', lastReason: '<b>reason</b>',
  });
  const s = snapshot(newestFirst(
    event(id, 10, 'normal', 'fault', '</span><script>alert(2)</script>'),
  ), [d], 40);
  const html = incidents(s, id) + incidentStrip(s);
  assert.doesNotMatch(html, /<script>/i);
  assert.doesNotMatch(html, /<img/i);
  assert.doesNotMatch(html, /<b>reason<\/b>/);
  assert.match(html, /&lt;script&gt;alert\(1\)&lt;\/script&gt;/);
  assert.match(html, /&lt;\/span&gt;&lt;script&gt;alert\(2\)&lt;\/script&gt;/);
  assert.match(html, /data-id="A&quot;&gt;&lt;img src=x onerror=alert\(1\)&gt;"/);

  const idle = snapshot([], [device({status: 'unknown', reason: '관측 정보 없음', since: null, lastSuccess: null, lastStatus: ''})], 40, 'idle');
  assert.match(incidentStrip(idle), /관측 대기 중/);
  assert.match(incidents(idle, 'STC-01'), /관측 데이터 대기 중/);
  assert.doesNotMatch(incidentStrip(idle) + incidents(idle, 'STC-01'), /정상 확인|복구 완료/);

  const noHistory = snapshot([], [device()], 40);
  assert.match(incidentStrip(noHistory), /최근 상태 변경 이력 없음/);
  assert.doesNotMatch(incidentStrip(noHistory), /정상 확인/);
});
