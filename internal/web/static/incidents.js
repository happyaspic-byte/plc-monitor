// Alarm episode durations and mini timelines. Kept independent of views.js so
// the detail drawer and incident strip can share the same projection.

import {labels, knownStatus as known, esc, time as formatTime} from './format.js';
const equipment = new Set(['warning', 'fault']);
const collection = new Set(['offline', 'stale']);
const problemOrder = ['fault', 'offline', 'warning', 'stale'];

function parseTime(value) {
  if (value == null || value === '') return null;
  const ms = typeof value === 'number' ? value : Date.parse(value);
  if (!Number.isFinite(ms) || Number.isNaN(new Date(ms).getTime())) return null;
  return ms;
}

function stamp(ms, withDate) {
  if (ms == null) return '<span class="incident-unknown">—</span>';
  const date = new Date(ms);
  if (Number.isNaN(date.getTime())) return '<span class="incident-unknown">—</span>';
  const iso = date.toISOString();
  const title = withDate ? '' : ` title="${esc(formatTime(ms, true))}"`;
  return `<time datetime="${esc(iso)}"${title}>${esc(formatTime(ms, withDate))}</time>`;
}

function durationText(ms) {
  if (ms <= 0) return '0초';
  if (ms < 1000) return '1초 미만';
  const total = Math.floor(ms / 1000);
  const days = Math.floor(total / 86400);
  const hours = Math.floor((total % 86400) / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const seconds = total % 60;
  if (days) return `${days}일${hours ? ` ${hours}시간` : ''}`;
  if (hours) return `${hours}시간${minutes ? ` ${minutes}분` : ''}`;
  if (minutes) return `${minutes}분${seconds ? ` ${seconds}초` : ''}`;
  return `${seconds}초`;
}

function historyIndex(snapshot) {
  const map = new Map();
  const history = Array.isArray(snapshot?.history) ? snapshot.history : [];
  for (const event of history) {
    if (!event || event.id == null) continue;
    const key = String(event.id);
    const list = map.get(key);
    if (list) list.push(event);
    else map.set(key, [event]);
  }
  return map;
}

function stateRank(kind, status) {
  if (kind === 'equipment') return status === 'fault' ? 2 : status === 'warning' ? 1 : 0;
  return status === 'offline' ? 2 : status === 'stale' ? 1 : 0;
}

function makeEpisode(device, kind, status, at, reason, startKnown, seq, truncated = false) {
  const start = startKnown ? at : null;
  return {
    seq,
    id: String(device?.id ?? ''),
    name: String(device?.name ?? device?.id ?? ''),
    kind,
    status,
    worst: status,
    states: [status],
    start,
    startKnown: Boolean(startKnown && at != null),
    startReason: startKnown ? reason : '',
    reason,
    lastObservedAt: startKnown ? at : null,
    gaps: [],
    openGap: null,
    end: null,
    endStatus: null,
    endReason: '',
    active: true,
    uncertain: false,
    closureMissing: false,
    truncated: Boolean(truncated),
  };
}

function setState(episode, status, at, reason) {
  if (episode.states[episode.states.length - 1] !== status) episode.states.push(status);
  episode.status = status;
  if (stateRank(episode.kind, status) > stateRank(episode.kind, episode.worst)) episode.worst = status;
  if (reason) episode.reason = reason;
  if (at != null) episode.lastObservedAt = at;
}

function openGap(episode, start, status) {
  if (episode.openGap) {
    if (!episode.openGap.status) episode.openGap.status = status;
  } else {
    episode.openGap = {start: start ?? null, status: status || 'offline'};
  }
  episode.uncertain = true;
}

function closeGap(episode, at) {
  if (!episode.openGap) return;
  const gap = episode.openGap;
  let end = at;
  if (gap.start != null && end != null && end < gap.start) end = gap.start;
  episode.gaps.push({start: gap.start, end});
  episode.openGap = null;
}

function finishEpisode(episode, at, endStatus, reason) {
  closeGap(episode, at);
  episode.active = false;
  episode.end = at;
  episode.endStatus = endStatus;
  episode.endReason = reason || '';
  episode.uncertain = false;
  episode.closureMissing = false;
}

function deviceEpisodes(device, byID, nowMs) {
  if (!device || device.id == null) return [];
  const episodes = [];
  const add = episode => {
    episode.seq = episodes.length;
    episodes.push(episode);
    return episode;
  };
  const events = byID.get(String(device.id)) || [];
  let equip = null;
  let collect = null;

  // History is newest first, with later same-time insertions closer to index 0.
  // Walking backwards gives insertion order and avoids timestamp-key collisions.
  for (let index = events.length - 1; index >= 0; index--) {
    const raw = events[index];
    if (!raw) continue;
    const at = parseTime(raw.at);
    if (at == null) continue;
    const from = known(raw.from);
    const to = raw.to;
    if (known(to) === 'unknown') continue;
    const reason = raw.reason == null ? '' : String(raw.reason);

    // The oldest retained event can start mid-incident when 200 events cut the
    // history. Keep that episode's start explicitly unknown instead of using
    // the event time or a later state's since value.
    if (equipment.has(from) && !equip) {
      equip = add(makeEpisode(device, 'equipment', from, null, '', false, episodes.length, true));
    }
    if (collection.has(from) && !collect) {
      collect = add(makeEpisode(device, 'collection', from, null, '', false, episodes.length, true));
    }

    if (to === 'normal') {
      if (from === 'unknown') continue; // Unknown→normal is not a recovery.
      if (collect) {
        finishEpisode(collect, at, 'normal', reason);
        collect = null;
      }
      if (equip) {
        finishEpisode(equip, at, 'normal', reason);
        equip = null;
      }
      continue;
    }

    if (equipment.has(to)) {
      // A successful warning/fault observation ends collection loss, but it is
      // not a normal resolution for the equipment episode.
      if (collect) {
        finishEpisode(collect, at, to, reason);
        collect = null;
      }
      if (!equip) {
        equip = add(makeEpisode(device, 'equipment', to, at, reason, true, episodes.length));
      } else {
        closeGap(equip, at);
        setState(equip, to, at, reason);
        equip.uncertain = false;
      }
      continue;
    }

    if (collection.has(to)) {
      if (!collect) {
        collect = add(makeEpisode(device, 'collection', to, at, reason, true, episodes.length));
      } else {
        setState(collect, to, at, reason);
      }
      // Collection loss never resolves an equipment incident. It only opens an
      // uncertain gap inside the still-open equipment episode.
      if (equip) openGap(equip, at, to);
    }
  }

  const status = known(device.status);
  const since = parseTime(device.since);
  const lastSuccess = parseTime(device.lastSuccess);
  const lastStatus = known(device.lastStatus);

  if (collection.has(status)) {
    if (!collect) {
      collect = add(makeEpisode(device, 'collection', status, since, device.reason ? String(device.reason) : '', since != null, episodes.length));
    } else if (collect.status !== status) {
      setState(collect, status, null, '');
    }

    // Retained lastStatus after truncation still records an unresolved
    // equipment observation, but its onset time is unknown.
    if (!equip && equipment.has(lastStatus)) {
      equip = add(makeEpisode(device, 'equipment', lastStatus, null, device.lastReason ? String(device.lastReason) : '', false, episodes.length, true));
      equip.lastObservedAt = lastSuccess;
    }
    if (equip) {
      equip.active = true;
      equip.uncertain = true;
      if (!equip.openGap) {
        const gapStart = collect.startKnown ? collect.start : (since ?? lastSuccess ?? null);
        openGap(equip, gapStart, status);
      } else {
        equip.openGap.status = status;
      }
      if (lastSuccess != null && equipment.has(lastStatus)) {
        equip.lastObservedAt = lastSuccess;
        if (device.lastReason) equip.reason = String(device.lastReason);
      }
    }
  } else if (equipment.has(status)) {
    if (collect) {
      const resumedAt = lastSuccess ?? since ?? nowMs;
      if (resumedAt != null) {
        finishEpisode(collect, resumedAt, status, device.reason ? String(device.reason) : '');
        collect = null;
      }
    }
    if (!equip) {
      equip = add(makeEpisode(device, 'equipment', status, since, device.reason ? String(device.reason) : '', since != null, episodes.length));
    } else {
      equip.active = true;
      if (equip.status !== status) setState(equip, status, since ?? lastSuccess, device.reason ? String(device.reason) : '');
      else if (device.reason) equip.reason = String(device.reason);
      if (equip.openGap) closeGap(equip, since ?? lastSuccess ?? nowMs);
      equip.uncertain = false;
      if (lastSuccess != null) equip.lastObservedAt = lastSuccess;
    }
  } else {
    // Current normal/unknown without an explicit normal event must not close an
    // open episode. Keep it unresolved rather than implying recovery.
    for (const episode of [equip, collect]) {
      if (!episode) continue;
      episode.active = true;
      episode.closureMissing = true;
    }
  }

  return episodes;
}

function compareEpisodes(a, b) {
  if (a.active !== b.active) return a.active ? -1 : 1;
  if (a.active) {
    const priority = problemOrder.indexOf(a.status) - problemOrder.indexOf(b.status);
    if (priority) return priority;
    const aStart = a.start ?? -Infinity;
    const bStart = b.start ?? -Infinity;
    if (aStart !== bStart) return bStart - aStart;
  } else {
    const aEnd = a.end ?? -Infinity;
    const bEnd = b.end ?? -Infinity;
    if (aEnd !== bEnd) return bEnd - aEnd;
    const aStart = a.start ?? -Infinity;
    const bStart = b.start ?? -Infinity;
    if (aStart !== bStart) return bStart - aStart;
  }
  return 0;
}

function toneState(episode) {
  return episode.active ? episode.status : episode.worst;
}

function statePath(episode) {
  return episode.states.map(status => labels[status] || status).join(' → ');
}

function episodeBadge(episode) {
  if (episode.active) {
    const label = labels[episode.status] || episode.status;
    if (episode.kind === 'equipment' && (episode.uncertain || episode.openGap || episode.closureMissing)) {
      return {state: episode.status, text: `${label} · 해제 미확인`};
    }
    if (episode.kind === 'collection' && episode.closureMissing) {
      return {state: episode.status, text: `${label} · 종료 미확인`};
    }
    return {state: episode.status, text: label};
  }
  return {state: 'normal', text: episode.endStatus === 'normal' ? '정상 확인' : '수집 재개'};
}

function kindLabel(kind) {
  return kind === 'collection' ? '수집 손실' : '설비 이상';
}

function episodeDuration(episode, nowMs) {
  if (!episode.startKnown || episode.start == null) return episode.active ? '경과 미상' : '기간 미상';
  const end = episode.active ? nowMs : episode.end;
  if (end == null) return episode.active ? '경과 미상' : '기간 미상';
  const elapsed = Math.max(0, end - episode.start);
  const gap = episode.gaps.length > 0 || Boolean(episode.openGap) ? ' · 공백 포함' : '';
  return `${episode.active || gap ? '경과' : '지속'} ${durationText(elapsed)}${gap}`;
}

function endLabel(episode, withDate) {
  if (episode.active) return '현재';
  if (episode.endStatus === 'normal') return '정상 확인';
  const observed = labels[episode.endStatus] || episode.endStatus;
  return withDate ? `수집 재개 · ${observed} 관측` : '수집 재개';
}

function episodeCaveats(episode) {
  const notes = [];
  const gap = episode.gaps.length > 0 || Boolean(episode.openGap);
  if (episode.closureMissing) {
    notes.push('종료를 확인할 정상 관측 이력이 없어 해제 시각을 확정할 수 없습니다.');
  } else if (episode.active && episode.kind === 'equipment' && (episode.uncertain || episode.openGap)) {
    const loss = labels[episode.openGap?.status] || '수집 손실';
    notes.push(`${loss} 이후 설비 상태 미확인 · 해제 미확인(복구 아님). 수집 공백은 장애 지속 확인이 아닙니다.`);
  } else if (episode.active && episode.kind === 'equipment') {
    notes.push('정상 관측이 확인되기 전까지 해제 미확인입니다.');
  } else if (episode.active && episode.kind === 'collection') {
    notes.push(episode.status === 'offline'
      ? '통신두절은 설비 상태가 아니며 설비 해제를 뜻하지 않습니다.'
      : '오래된 값은 마지막 성공값이며 현재 설비 상태가 아닙니다.');
  } else if (episode.kind === 'collection' && episode.endStatus !== 'normal') {
    notes.push(`${labels[episode.endStatus] || '비정상'} 관측으로 수집이 재개되었습니다. 설비 정상 판정은 아닙니다.`);
  }
  if (gap && !(episode.active && episode.kind === 'equipment' && (episode.uncertain || episode.openGap))) {
    notes.push('기간에 수집 공백이 포함되며, 공백은 장애 지속 확인이 아닙니다.');
  }
  if (!episode.startKnown) {
    notes.push(episode.truncated
      ? '최근 200건 이력만 남아 이전 상태 시각이 잘렸습니다.'
      : '이전 상태 시각을 확인할 수 없습니다.');
  }
  return notes;
}

function timelineSVG(episode, nowMs, tone) {
  const rail = '<rect class="incident-rail" x="0" y="0" width="100" height="8" rx="4"/>';
  const start = episode.start;
  const end = episode.active ? nowMs : episode.end;
  if (!episode.startKnown || start == null || end == null || !Number.isFinite(start) || !Number.isFinite(end)) {
    return `<svg class="incident-bar is-unknown" viewBox="0 0 100 8" preserveAspectRatio="none" aria-hidden="true" focusable="false">${rail}</svg>`;
  }
  const finish = Math.max(start, end);
  const span = finish - start;
  const pct = time => span <= 0 ? 0 : Math.min(100, Math.max(0, ((time - start) / span) * 100));
  const num = value => Math.max(0, Math.min(100, value)).toFixed(2);
  const segment = (x, width, className, state = '') => {
    if (!(width > 0)) return '';
    const clampedWidth = Math.min(100, Math.max(width, 0.9));
    const clampedX = Math.max(0, Math.min(100 - clampedWidth, x));
    const stateAttr = state ? ` data-state="${esc(state)}"` : '';
    return `<rect class="${className}"${stateAttr} x="${num(clampedX)}" y="0" width="${num(clampedWidth)}" height="8" rx="2"/>`;
  };

  if (span <= 0) {
    return `<svg class="incident-bar is-instant" viewBox="0 0 100 8" preserveAspectRatio="none" aria-hidden="true" focusable="false">${rail}${segment(0, 2, 'incident-fill', tone)}</svg>`;
  }

  const gaps = episode.gaps.slice();
  if (episode.openGap) gaps.push({start: episode.openGap.start, end: null});
  gaps.sort((a, b) => (a.start ?? start) - (b.start ?? start));
  let cursor = 0;
  let body = '';
  for (const gap of gaps) {
    const gapStart = gap.start == null ? start : Math.min(finish, Math.max(start, gap.start));
    const rawEnd = gap.end == null ? finish : gap.end;
    const gapEnd = Math.max(gapStart, Math.min(finish, Math.max(start, rawEnd)));
    const from = pct(gapStart);
    const to = pct(gapEnd);
    if (to <= cursor) continue;
    if (from > cursor) body += segment(cursor, from - cursor, 'incident-fill', tone);
    if (to > from) {
      const width = Math.min(100, Math.max(to - from, 0.9));
      const x = Math.max(0, Math.min(100 - width, from));
      body += `<rect class="incident-gap" x="${num(x)}" y="0" width="${num(width)}" height="8" rx="2"/>`;
    }
    cursor = Math.max(cursor, to);
  }
  if (cursor < 100) body += segment(cursor, 100 - cursor, 'incident-fill', tone);
  if (!body) body = segment(0, 100, 'incident-fill', tone);
  return `<svg class="incident-bar" viewBox="0 0 100 8" preserveAspectRatio="none" aria-hidden="true" focusable="false">${rail}${body}</svg>`;
}

function axisTime(episode, nowMs) {
  if (episode.active) return nowMs != null ? stamp(nowMs, false) : '<span class="incident-unknown">—</span>';
  return episode.end != null ? stamp(episode.end, false) : '<span class="incident-unknown">—</span>';
}

function startFact(episode) {
  if (episode.startKnown && episode.start != null) {
    return `<span class="incident-fact"><span class="incident-label">알람 발생</span>${stamp(episode.start, true)}</span>`;
  }
  const note = episode.truncated ? '시각 미상 · 이력 잘림' : '시각 미상';
  return `<span class="incident-fact"><span class="incident-label">알람 발생</span><span class="incident-unknown">${note}</span></span>`;
}

function endFact(episode, nowMs) {
  if (episode.active) {
    const last = episode.uncertain && episode.lastObservedAt != null
      ? `<span class="incident-fact"><span class="incident-label">마지막 관측</span>${stamp(episode.lastObservedAt, true)}</span>`
      : '';
    const current = nowMs != null
      ? `<span class="incident-fact"><span class="incident-label">현재</span>${stamp(nowMs, true)}</span>`
      : '<span class="incident-fact"><span class="incident-label">현재</span><span class="incident-unknown">시각 미상</span></span>';
    return last + current;
  }
  if (episode.end == null) {
    return '<span class="incident-fact"><span class="incident-label">종료</span><span class="incident-unknown">시각 미상</span></span>';
  }
  return `<span class="incident-fact"><span class="incident-label">${esc(endLabel(episode, true))}</span>${stamp(episode.end, true)}</span>`;
}

function reasonFact(episode) {
  const reason = episode.startKnown && episode.startReason ? episode.startReason : episode.reason;
  if (!reason) return '';
  const label = episode.startKnown && episode.startReason ? '발생 사유' : '최근 사유';
  return `<span class="incident-fact incident-reason-fact"><span class="incident-label">${label}</span><span class="incident-reason">${esc(reason)}</span></span>`;
}

function detailCard(episode, nowMs) {
  const tone = toneState(episode);
  const badge = episodeBadge(episode);
  const path = episode.states.length > 1 ? statePath(episode) : '';
  const caveats = episodeCaveats(episode);
  const startAxis = episode.startKnown && episode.start != null
    ? `<span class="incident-axis-time"><span class="incident-axis-tag">알람</span>${stamp(episode.start, false)}</span>`
    : `<span class="incident-axis-time"><span class="incident-axis-tag">알람</span><span class="incident-unknown">시각 미상</span></span>`;
  const endTag = episode.active ? '현재' : episode.endStatus === 'normal' ? '정상' : '재개';
  const endAxis = `<span class="incident-axis-time"><span class="incident-axis-tag">${endTag}</span>${axisTime(episode, nowMs)}</span>`;
  return `<li class="incident-card" data-state="${esc(tone)}" data-kind="${esc(episode.kind)}" data-active="${episode.active}">
    <div class="incident-card-head">
      <span class="incident-kind">${kindLabel(episode.kind)}</span>
      <span class="incident-id" translate="no">${esc(episode.id)}</span>
      <span class="incident-badge" data-state="${esc(badge.state)}">${esc(badge.text)}</span>
      ${path ? `<span class="incident-path">${esc(path)}</span>` : ''}
      <span class="incident-duration">${esc(episodeDuration(episode, nowMs))}</span>
    </div>
    <div class="incident-facts">
      ${startFact(episode)}${endFact(episode, nowMs)}${reasonFact(episode)}
    </div>
    <div class="incident-timeline-row">
      ${startAxis}
      ${timelineSVG(episode, nowMs, tone)}
      ${endAxis}
    </div>
    ${caveats.length ? `<p class="incident-caveat">${esc(caveats.join(' '))}</p>` : ''}
  </li>`;
}

function focusKey(episode) {
  return `incident:${episode.id}:${episode.kind}:${episode.start ?? 'unknown'}:${episode.end ?? 'active'}:${episode.seq}`;
}

function stripSummary(episode, nowMs) {
  const badge = episodeBadge(episode);
  const start = episode.startKnown && episode.start != null
    ? `알람 발생 ${formatTime(episode.start, true)}`
    : `알람 발생 시각 미상${episode.truncated ? ' 이력 잘림' : ''}`;
  const finish = episode.active
    ? `현재 ${formatTime(nowMs, true)}`
    : `${endLabel(episode, true)} ${formatTime(episode.end, true)}`;
  return [
    episode.id,
    episode.name && episode.name !== episode.id ? episode.name : '',
    kindLabel(episode.kind),
    badge.text,
    episodeDuration(episode, nowMs),
    start,
    finish,
    ...episodeCaveats(episode),
  ].filter(Boolean).join(' · ');
}

function stripChip(episode, nowMs) {
  const tone = toneState(episode);
  const badge = episodeBadge(episode);
  const summary = stripSummary(episode, nowMs);
  const key = focusKey(episode);
  const start = episode.startKnown && episode.start != null
    ? stamp(episode.start, false)
    : '<span class="incident-unknown">시각 미상</span>';
  const finish = axisTime(episode, nowMs);
  const endTag = episode.active ? '현재' : episode.endStatus === 'normal' ? '정상' : '재개';
  return `<button type="button" class="incident-chip" data-id="${esc(episode.id)}" data-state="${esc(tone)}" data-kind="${esc(episode.kind)}" data-active="${episode.active}" data-focus-key="${esc(key)}" aria-label="${esc(summary)}" title="${esc(summary)}">
    <span class="incident-chip-head">
      <span class="incident-kind">${kindLabel(episode.kind)}</span>
      <b class="incident-id" translate="no">${esc(episode.id)}</b>
      <span class="incident-badge" data-state="${esc(badge.state)}">${esc(badge.text)}</span>
      <span class="incident-duration">${esc(episodeDuration(episode, nowMs))}</span>
    </span>
    <span class="incident-chip-axis">
      <span class="incident-chip-time"><span class="incident-axis-tag">알람</span>${start}</span>
      ${timelineSVG(episode, nowMs, tone)}
      <span class="incident-chip-time"><span class="incident-axis-tag">${endTag}</span>${finish}</span>
    </span>
  </button>`;
}

function detailEmpty(message) {
  return `<section class="incident-detail is-empty" aria-label="발생과 복구">
    <div class="incident-detail-head">
      <h3 class="incident-detail-title">발생과 복구</h3>
    </div>
    <p class="incident-empty">${esc(message)}</p>
  </section>`;
}

function stripEmpty(idle, noHistory) {
  const message = idle ? '관측 대기 중' : noHistory ? '최근 상태 변경 이력 없음' : '알람 이력이 없습니다.';
  return `<div class="incident-strip-view is-empty" data-empty="true">
    <p class="incident-strip-empty">${esc(message)}</p>
  </div>`;
}

function isIdleSnapshot(snapshot) {
  if (!snapshot) return true;
  if (snapshot.mode === 'idle') return true;
  const devices = Array.isArray(snapshot.devices) ? snapshot.devices : [];
  const history = Array.isArray(snapshot.history) ? snapshot.history : [];
  return devices.length > 0 && history.length === 0 && devices.every(device => known(device?.status) === 'unknown');
}

export function incidents(snapshot, deviceID) {
  const nowMs = parseTime(snapshot?.at);
  const devices = Array.isArray(snapshot?.devices) ? snapshot.devices : [];
  const device = devices.find(item => item && String(item.id) === String(deviceID));
  const history = Array.isArray(snapshot?.history) ? snapshot.history : [];
  if (!device) return detailEmpty('설비 정보를 찾을 수 없습니다.');

  const episodes = deviceEpisodes(device, historyIndex(snapshot), nowMs);
  const shown = episodes.slice().sort(compareEpisodes).slice(0, 6);
  if (!shown.length) {
    const idle = isIdleSnapshot(snapshot) || (history.length === 0 && known(device.status) === 'unknown');
    return detailEmpty(idle
      ? '관측 데이터 대기 중'
      : '최근 상태 변경 이력에 알람이 없습니다.');
  }

  const meta = episodes.length > shown.length
    ? `${episodes.length}건 중 ${shown.length}건 표시`
    : `${episodes.length}건`;
  return `<section class="incident-detail" aria-label="발생과 복구">
    <div class="incident-detail-head">
      <h3 class="incident-detail-title">발생과 복구</h3>
      <span class="incident-meta">${esc(meta)}</span>
    </div>
    <ol class="incident-list">
      ${shown.map(episode => detailCard(episode, nowMs)).join('')}
    </ol>
    <p class="incident-footnote">해제 표시는 정상 관측이 있을 때만 확인합니다. 수집 손실은 설비 이상과 별도로 표시합니다.</p>
  </section>`;
}

export function incidentStrip(snapshot) {
  const nowMs = parseTime(snapshot?.at);
  const devices = Array.isArray(snapshot?.devices) ? snapshot.devices : [];
  const history = Array.isArray(snapshot?.history) ? snapshot.history : [];
  const byID = historyIndex(snapshot);
  const episodes = [];
  let order = 0;
  for (const device of devices) {
    if (!device || device.id == null) continue;
    for (const episode of deviceEpisodes(device, byID, nowMs)) {
      episode.order = order++;
      episodes.push(episode);
    }
  }
  if (!episodes.length) return stripEmpty(isIdleSnapshot(snapshot), history.length === 0);

  const sorted = episodes.slice().sort((a, b) => compareEpisodes(a, b) || a.order - b.order);
  const shown = sorted.slice(0, 4);
  const note = `최근 이력 ${episodes.length}건 중 ${shown.length}건`;
  return `<div class="incident-strip-view" data-empty="false">
    <div class="incident-strip-head">
      <strong class="incident-strip-title">발생과 복구</strong>
      <span class="incident-strip-note">${esc(note)}</span>
    </div>
    <div class="incident-strip-list">
      ${shown.map(episode => stripChip(episode, nowMs)).join('')}
    </div>
  </div>`;
}
