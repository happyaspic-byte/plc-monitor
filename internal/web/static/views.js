import {icon} from './icons.js';
import {trendDetails} from './trends.js';
import {incidents} from './incidents.js';

import {labels, time, esc, knownStatus, statusLabel} from './format.js';

const problemOrder = ['fault', 'offline', 'warning', 'stale'];
const previous = d => d.status === 'stale' || d.status === 'offline';
function retained(d) {
  if (!(previous(d) && ['fault', 'warning'].includes(d.lastStatus))) return '';
  const note = d.lastReason ? ` · ${esc(d.lastReason)}` : '';
  return `<span class="retained" data-state="${esc(d.lastStatus)}">${esc(labels[d.lastStatus])} 해제 미확인${note}</span>`;
}
function badge(status) {
  const state = knownStatus(status);
  return `<span data-state="${esc(state)}" class="badge">${icon(state)}${esc(statusLabel(status))}</span>`;
}
function stamp(at, date=true) {
  if (!at) return '<span class="stamp-empty">—</span>';
  const d = new Date(at);
  if (Number.isNaN(d.getTime())) return '<span class="stamp-empty">—</span>';
  const title = date ? '' : ` title="${esc(time(d, true))}"`;
  return `<time datetime="${esc(d.toISOString())}"${title}>${esc(time(d, date))}</time>`;
}

// Equipment IDs repeat in the history table. Restore the focused event, not
// the first matching device, when a new snapshot replaces the table body.
export function content(el, markup) {
  if (el._rendered === markup) return;
  const active = document.activeElement;
  const key = el.contains(active) && active.dataset.focusKey;
  el.innerHTML = markup;
  el._rendered = markup;
  if (key) el.querySelector(`[data-focus-key="${CSS.escape(key)}"]`)?.focus({preventScroll:true});
}

function emptySignal() {
  return `<svg class="empty-signal" viewBox="0 0 168 76" aria-hidden="true" focusable="false" fill="none">
    <circle class="signal-ring" cx="84" cy="38" r="28"/>
    <path class="signal-trace" d="M42 40h24l8-15 12 28 9-19 6 6h31"/>
    <circle class="signal-dot" cx="132" cy="40" r="3"/>
  </svg>`;
}

export function alarms(snapshot) {
  const devices = snapshot.devices || [];
  const active = devices.filter(d => problemOrder.includes(d.status));
  const since = d => {
    const at = Date.parse(d.since);
    return Number.isNaN(at) ? 0 : at;
  };
  active.sort((a,b) => problemOrder.indexOf(a.status) - problemOrder.indexOf(b.status) || since(b) - since(a));
  const count = active.length;
  if (count > 0) {
    const html = active.map(d => {
      const id = esc(d.id);
      const state = esc(knownStatus(d.status));
      return `<div class="alarm-row" data-state="${state}">
      <button type="button" data-id="${id}" data-state="${state}" data-focus-key="alarm:${id}" class="alarm">
        <span class="alarm-info">${badge(d.status)}<strong class="alarm-id">${id}</strong>${stamp(d.since, false)}</span>
        <span class="cause">${esc(d.reason)}</span>
        ${retained(d)}
        <span class="where">${esc(d.zone)} · ${esc(d.name)}</span>
      </button>
      <button type="button" class="alarm-locate" data-locate="${id}" data-focus-key="locate:${id}" aria-label="${id} 위치 보기" title="위치 보기">${icon('target')}</button>
    </div>`;
    }).join('');
    return {count, html, active};
  }
  const unobserved = devices.filter(d => d.status === 'unknown').length;
  const none = unobserved === devices.length;
  const title = none ? '관측 데이터 대기 중' : '활성 알람 없음';
  const note = none
    ? '승인된 JSONL 관측 파일을 입력하면 설비 상태와 알람이 여기에 표시됩니다.'
    : unobserved
      ? `현재 감지된 이상이 없습니다. 미수집 설비 ${unobserved}대는 판정에서 제외됩니다.`
      : '현재 감지된 이상이 없습니다.';
  const guide = none ? `<button type="button" class="btn" data-guide data-focus-key="guide">${icon('file')}관측 파일 입력 안내</button>` : '';
  return {count, html:`<div class="empty">
    ${emptySignal()}
    <strong class="empty-title">${title}</strong>
    <p>${esc(note)}</p>
    ${guide}
  </div>`, active};
}

function transition(e) {
  return `<span class="transition"><span class="transition-from">${esc(statusLabel(e.from))}</span>${icon('right')}${badge(e.to)}</span>`;
}

export function listing(snapshot, devices, history, {query, kind, status}) {
  const term = (query || '').trim().toLowerCase();
  const match = (d, s) => Boolean(d) && (!kind || d.kind === kind) && (!status || s === status) &&
    (!term || `${d.id} ${d.kind} ${d.zone} ${d.name}`.toLowerCase().includes(term));
  const rows = history
    ? (snapshot.history || []).filter(e => match(devices.get(e.id), e.to))
    : snapshot.devices.filter(d => match(d, d.status));
  const headFor = cols => `<tr>${cols.map(([key,label]) => `<th scope="col" class="col-${key}">${label}</th>`).join('')}</tr>`;
  const head = history
    ? headFor([['time','변경 시각'], ['id','설비 ID'], ['name','설비명'], ['transition','상태 변경'], ['reason','원인']])
    : headFor([['id','설비 ID'], ['name','설비명'], ['zone','구역'], ['state','관제 상태'], ['time','마지막 수집 성공'], ['reason','상태 사유']]);
  const cell = (key, label, markup) => `<td class="col-${key}" data-label="${label}">${markup}</td>`;
  const name = (d, key) => `<button type="button" class="device-link" data-id="${esc(d.id)}" data-focus-key="${esc(key)}" aria-label="${esc(d.id)} 상세 보기">${esc(d.id)}${icon('right')}</button>`;
  const body = rows.map(row => {
    const d = devices.get(row.id);
    if (!d) return '';
    if (history) {
      const key = `history:${row.id}:${row.at ?? ''}:${row.from ?? ''}:${row.to ?? ''}`;
      return `<tr class="record row-history" data-id="${esc(d.id)}">
        ${cell('time', '변경 시각', stamp(row.at, true))}
        ${cell('id', '설비 ID', name(d, key))}
        ${cell('name', '설비명', esc(d.name))}
        ${cell('transition', '상태 변경', transition(row))}
        ${cell('reason', '원인', esc(row.reason))}
      </tr>`;
    }
    const key = `device:${d.id}`;
    return `<tr class="record row-device" data-id="${esc(d.id)}">
      ${cell('id', '설비 ID', name(d, key))}
      ${cell('name', '설비명', esc(d.name))}
      ${cell('zone', '구역', esc(d.zone))}
      ${cell('state', '관제 상태', badge(d.status))}
      ${cell('time', '마지막 수집 성공', stamp(d.lastSuccess, true))}
      ${cell('reason', '상태 사유', `<span class="table-reason">${esc(d.reason)}</span>${retained(d)}`)}
    </tr>`;
  }).join('');
  return {head, body, count: rows.length};
}

function eventItem(e) {
  return `<li class="event" data-state="${esc(knownStatus(e.to))}">
    <div class="event-head">${transition(e)}${stamp(e.at, true)}</div>
    <p class="event-reason">${esc(e.reason)}</p>
  </li>`;
}

export function details(d, snapshot) {
  const events = (snapshot?.history || []).filter(e => e.id === d.id);
  const signals = Object.entries(d.signals || {});
  const isPrevious = previous(d);
  const hasPrevious = Boolean(isPrevious && d.lastSuccess);
  const state = knownStatus(d.status);
  const previousState = knownStatus(d.lastStatus);
  const notice = isPrevious ? `<div class="detail-notice" data-state="${esc(state)}">
    ${icon(state)}
    <div>
      <strong>현재 상태 미확인 · ${esc(labels[d.status] || d.status)}</strong>
      <p>${d.status === 'offline' ? '통신두절로 새 관측값을 받지 못했습니다.' : '마지막 성공 수집 이후 값이 오래되었습니다.'} 현재 설비 상태를 확인할 수 없으며, 수집 실패는 설비 정지를 뜻하지 않습니다.${hasPrevious ? ` 아래 신호는 ${stamp(d.lastSuccess, true)} 기준 이전 값입니다.` : ''}</p>
    </div>
  </div>` : '';
  const previousBlock = hasPrevious ? `<div class="previous-observed" data-state="${esc(previousState)}">
      ${d.lastStatus ? badge(d.lastStatus) : ''}
      ${d.lastReason ? `<span class="previous-reason">${esc(d.lastReason)}</span>` : ''}
    </div>
    <p class="section-note">마지막 성공 수집(${stamp(d.lastSuccess, true)}) 당시 값이며 현재 상태가 아닙니다.</p>` : '';
  const previousTag = hasPrevious ? `<span class="previous-tag" data-state="${esc(previousState)}">이전 값</span>` : '';
  const signalsHtml = signals.length
    ? `<dl class="telemetry-grid${hasPrevious ? ' is-previous' : ''}"${hasPrevious ? ` data-state="${esc(previousState)}"` : ''}>${signals.map(([key,value]) => `<div class="telemetry-item"><dt>${esc(key)}</dt><dd>${esc(value)}</dd></div>`).join('')}</dl>`
    : `<p class="section-empty">${hasPrevious ? '마지막 성공 수집에 기록된 신호가 없습니다.' : '수집된 신호가 없습니다.'}</p>`;
  const meta = events.length > 10 ? `최근 10건 · 전체 ${events.length}건` : `${events.length}건`;
  const timeline = events.length
    ? `<ol class="timeline">${events.slice(0, 10).map(eventItem).join('')}</ol>`
    : '<p class="section-empty">상태 변경 이력이 없습니다.</p>';
  return `<div class="detail-body" data-state="${esc(state)}">
    <div class="detail-identity">
      <div class="detail-name">${badge(d.status)}<b>${esc(d.name)}</b></div>
      <p class="detail-where"><span class="detail-id">${esc(d.id)}</span>${d.kind ? `<span class="dot-sep" aria-hidden="true">·</span><span>${esc(d.kind)}</span>` : ''}<span class="dot-sep" aria-hidden="true">·</span><span>${esc(d.zone)}</span></p>
    </div>
    <div class="reason" data-state="${esc(state)}">
      <span class="reason-label">현재 상태 사유</span>
      <p class="reason-text">${esc(d.reason)}</p>
      ${retained(d)}
    </div>
    ${notice}
    <dl class="detail-times">
      <div><dt>마지막 수집 시도</dt><dd>${stamp(d.lastAttempt, true)}</dd></div>
      <div><dt>마지막 수집 성공</dt><dd>${stamp(d.lastSuccess, true)}</dd></div>
      <div><dt>현재 상태 시작</dt><dd>${stamp(d.since, true)}</dd></div>
    </dl>
    <section class="detail-section" aria-labelledby="detail-signals-title">
      <div class="section-head">
        <h3 id="detail-signals-title">${hasPrevious ? '이전 관측 신호' : '관측 신호'}</h3>
        ${previousTag}
      </div>
      ${previousBlock}
      ${signalsHtml}
    </section>
    ${trendDetails(d)}
    ${incidents(snapshot, d.id)}
    <section class="detail-section" aria-labelledby="detail-timeline-title">
      <div class="section-head">
        <h3 id="detail-timeline-title">상태 타임라인</h3>
        ${events.length ? `<span class="section-meta">${meta}</span>` : ''}
      </div>
      ${timeline}
    </section>
  </div>`;
}
