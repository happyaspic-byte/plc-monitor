import {esc, knownStatus, statusLabel, time} from './format.js';

const preferred = ['STC-02', 'CNV-03', 'RGV-01', 'PLC-01'];
const withUnit = (value,unit) => unit ? `${value} ${unit}` : String(value);
const alarmState = status => status === 'warning' || status === 'fault';

// The server supplies bounded, ordered numeric samples. Keep gaps at explicit
// discontinuities instead of interpolating through collection failures.
// Empty points are tolerated so a zero-sample trend cannot fabricate a value.
function seriesInfo({name, unit = '', points = []}) {
  const samples = Array.isArray(points) ? points : [];
  const segments = [];
  let min = Infinity, max = -Infinity;
  for (const point of samples) {
    if (!segments.length || point.breakBefore) segments.push([]);
    segments.at(-1).push({at:Date.parse(point.at), value:point.value});
    min = Math.min(min,point.value);
    max = Math.max(max,point.value);
  }
  const hasSamples = samples.length > 0;
  return {name, unit, points:samples, segments,
    min:hasSamples ? min : null, max:hasSamples ? max : null,
    flat:hasSamples && samples.length > 1 && min === max,
    breaks:Math.max(0, segments.length - 1),
    firstAt:hasSamples ? segments[0][0].at : null,
    lastAt:hasSamples ? segments.at(-1).at(-1).at : null,
    lastValue:hasSamples ? samples.at(-1).value : null};
}

function valueFraction(value, min, max) {
  if (max === min) return .5;
  const span = max - min;
  let fraction;
  if (Number.isFinite(span)) {
    fraction = (value - min) / span;
  } else {
    const halfMin = min / 2;
    const halfSpan = max / 2 - halfMin;
    fraction = Number.isFinite(halfSpan) && halfSpan > 0 ? (value / 2 - halfMin) / halfSpan : .5;
  }
  if (!Number.isFinite(fraction)) return .5;
  return Math.min(1, Math.max(0, fraction));
}

function coordinate(value) {
  const rounded = Math.round(value * 100) / 100;
  if (!Number.isFinite(rounded) || Object.is(rounded, -0)) return '0';
  return String(rounded);
}

function sparkline(series, variant) {
  if (!series.points.length) return '';
  const detail = variant === 'detail';
  const width = detail ? 320 : 180;
  const height = detail ? 64 : 30;
  const padX = detail ? 6 : 4;
  const padY = detail ? 7 : 4;
  const left = padX;
  const right = width - padX;
  const top = padY;
  const bottom = height - padY;
  const timeSpan = series.lastAt - series.firstAt;

  const xOf = point => {
    const ratio = timeSpan > 0 ? (point.at - series.firstAt) / timeSpan : .5;
    const safe = Number.isFinite(ratio) ? Math.min(1, Math.max(0, ratio)) : .5;
    return left + safe * (right - left);
  };
  const yOf = point => bottom - valueFraction(point.value, series.min, series.max) * (bottom - top);

  const mapped = series.segments.map(segment => segment.map(point => [
    coordinate(xOf(point)),
    coordinate(yOf(point)),
  ]));
  const parts = [];
  mapped.forEach((segment, index) => {
    if (!segment.length) return;
    const finalSegment = index === mapped.length - 1;
    if (segment.length === 1) {
      parts.push(`<path class="trend-spark-dot${finalSegment ? ' is-latest' : ''}" d="M${segment[0][0]} ${segment[0][1]}h0.01"/>`);
      return;
    }
    const path = segment.map(([x, y], i) => `${i ? 'L' : 'M'}${x} ${y}`).join('');
    parts.push(`<path class="trend-spark-line" d="${path}"/>`);
    if (finalSegment && detail) {
      const [x, y] = segment[segment.length - 1];
      parts.push(`<path class="trend-spark-dot is-latest" d="M${x} ${y}h0.01"/>`);
    }
  });

  const className = detail ? 'trend-spark trend-spark-detail' : 'trend-spark trend-spark-mini';
  return `<svg class="${className}" viewBox="0 0 ${width} ${height}" preserveAspectRatio="none" aria-hidden="true" focusable="false">${parts.join('')}</svg>`;
}

function cardMarkup(device, id, series, sourceError) {
  const status = knownStatus(device.status);
  const isPrevious = status === 'stale' || status === 'offline';
  let kind = 'current';
  let kindLabel = '최근 값';
  let timeLabel = '최근 표본';
  if (isPrevious) {
    kind = 'previous';
    kindLabel = '이전 값';
    timeLabel = '이전 표본';
  } else if (sourceError) {
    kind = 'source-error';
    kindLabel = '마지막 값';
    timeLabel = '마지막 표본';
  } else if (!['normal', 'warning', 'fault'].includes(status)) {
    kind = 'observed';
    kindLabel = '관측 값';
  }

  const rawName = device.name == null ? '' : String(device.name);
  const name = rawName.trim() ? rawName : id;
  const unitMarkup = series.unit ? `<span class="trend-card-unit">${esc(series.unit)}</span>` : '';
  const count = series.points.length;
  const iso = series.points.at(-1).at;
  const shortTime = time(series.lastAt);
  const fullTime = time(series.lastAt, true);
  const firstTime = time(series.firstAt, true);
  // Adjacent readings often fall within one minute. Show seconds rather than
  // a misleading HH:MM–HH:MM range. The full interval is in the tooltip.
  const seconds = (series.lastAt - series.firstAt) / 1000;
  const span = seconds < 1 ? '1초 미만' : seconds < 60 ? `${Math.floor(seconds)}초` :
    seconds < 3600 ? `${Math.floor(seconds/60)}분` : `${Math.floor(seconds/3600)}시간`;
  const context = count === 1 ? shortTime : series.breaks ? '수집 공백' : `${span} 구간`;
  const rangeLabel = count > 1 ? `수집 구간 ${firstTime}~${fullTime}` : '단일 표본';
  const label = `${name} ${id}, ${series.name} ${withUnit(series.lastValue, series.unit)}, ${kindLabel}, 설비 상태 ${statusLabel(status)}. ${timeLabel} ${fullTime}, ${rangeLabel}, 표본 ${count}개`;
  const className = `trend-card${isPrevious ? ' is-previous' : ''}${sourceError ? ' is-source-error' : ''}`;
  const stateTag = !isPrevious && alarmState(status)
    ? `<span class="trend-card-state" data-state="${esc(status)}" title="설비 상태 ${esc(statusLabel(status))}">${esc(statusLabel(status))}</span>`
    : '';
  const note = kind === 'current' ? '' : `<span class="trend-card-foot"><span class="trend-card-kind">${esc(kindLabel)}</span><span class="trend-card-time"><time datetime="${esc(iso)}" title="${esc(fullTime)}">${esc(shortTime)}</time></span></span>`;

  return `<button type="button" class="${className}" data-id="${esc(id)}" data-focus-key="${esc(`trend:${id}`)}" data-state="${esc(status)}" data-currency="${esc(kind)}" aria-label="${esc(label)}" title="${esc(label)}">
    <span class="trend-card-copy">
      <span class="trend-card-head"><span class="trend-card-metric">${esc(series.name)}</span><span class="trend-card-id">${esc(id)}</span></span>
      <span class="trend-card-main"><b class="trend-card-value">${esc(series.lastValue)}</b>${unitMarkup}${stateTag}</span>
      ${note}
    </span>
    <span class="trend-card-chart">
      ${sparkline(series, 'mini')}
      <span class="trend-card-context" aria-hidden="true">
        <span class="trend-card-samples">표본 ${count}개</span>
        <span class="trend-card-window">${esc(context)}</span>
      </span>
    </span>
  </button>`;
}

export function trendStrip(snapshot) {
  const hasSamples = trend => Array.isArray(trend?.points) && trend.points.length > 0;
  const candidates = snapshot.devices.filter(d => d.trends?.some(hasSamples));
  if (!candidates.length) return '';
  const order = d => preferred.includes(d.id) ? preferred.indexOf(d.id) : preferred.length;
  const cards = candidates.sort((a,b) => order(a)-order(b)).slice(0,4).map(device =>
    cardMarkup(device,device.id,seriesInfo(device.trends.find(hasSamples)),!!snapshot.sourceError));
  return `<div class="trend-grid" role="group" aria-label="주요 설비 추이">${cards.join('')}</div>`;
}

function seriesMarkup(series, isPrevious) {
  const hasSamples = series.points.length > 0;
  const unitMarkup = hasSamples && series.unit ? `<small>${esc(series.unit)}</small>` : '';
  const range = hasSamples
    ? `최소 ${withUnit(series.min, series.unit)} · 최대 ${withUnit(series.max, series.unit)}`
    : '—';
  const notes = [];
  if (!hasSamples) notes.push('수집된 표본 없음');
  else if (series.points.length === 1) notes.push('단일 표본');
  else if (series.flat) notes.push('값 변동 없음');
  if (hasSamples && series.breaks > 0) notes.push(`구간 ${series.segments.length}개 · 끊김 ${series.breaks}곳`);
  const firstMarkup = hasSamples
    ? `<time datetime="${esc(series.points[0].at)}">${time(series.firstAt,true)}</time>`
    : '—';
  const lastMarkup = hasSamples
    ? `<time datetime="${esc(series.points.at(-1).at)}">${time(series.lastAt,true)}</time>`
    : '—';
  const kindLabel = !hasSamples ? '표본 없음' : isPrevious ? '이전 값' : '최근 값';
  const valueMarkup = hasSamples ? `${esc(series.lastValue)}${unitMarkup}` : '—';

  return `<article class="trend-series" data-series="${esc(series.name)}">
    <div class="trend-series-head">
      <div class="trend-series-title"><h4>${esc(series.name)}</h4></div>
      <div class="trend-series-latest"><span class="trend-series-kind">${esc(kindLabel)}</span><span class="trend-series-value">${valueMarkup}</span></div>
    </div>
    ${sparkline(series, 'detail')}
    <dl class="trend-series-facts">
      <div><dt>범위</dt><dd>${esc(range)}</dd></div>
      <div><dt>표본</dt><dd>${series.points.length}개</dd></div>
      <div><dt>첫 표본</dt><dd>${firstMarkup}</dd></div>
      <div><dt>마지막 표본</dt><dd>${lastMarkup}</dd></div>
    </dl>
    ${notes.length ? `<p class="trend-series-note">${esc(notes.join(' · '))}</p>` : ''}
  </article>`;
}

export function trendDetails(device) {
  if (!device.trends?.length) return '';
  const series = device.trends.map(seriesInfo);

  const status = knownStatus(device.status);
  const isPrevious = status === 'stale' || status === 'offline';
  const lastStatus = knownStatus(device.lastStatus);
  const previousStateKnown = isPrevious && ['normal', 'warning', 'fault'].includes(lastStatus);
  const previousState = previousStateKnown ? lastStatus : status;

  const note = isPrevious ? `<p class="trend-section-note">마지막 성공 수집(${time(device.lastSuccess,true)}) 기준 이전 값입니다.</p>` : '';
  const heading = isPrevious ? '이전 신호 추이' : '신호 추이';
  const previousTagLabel = alarmState(previousState) ? `${statusLabel(previousState)} · 이전 값` : '이전 값';
  const previousTitle = previousStateKnown ? `마지막 성공 수집 당시 상태: ${statusLabel(previousState)}` : '마지막 성공 수집 기준 이전 값';
  const tag = isPrevious
    ? `<span class="trend-previous-tag" data-state="${esc(previousState)}" title="${esc(previousTitle)}">${esc(previousTagLabel)}</span>`
    : alarmState(status)
      ? `<span class="trend-state-tag" data-state="${esc(status)}" title="설비 상태: ${esc(statusLabel(status))}">${esc(statusLabel(status))} 상태</span>`
      : '';
  const sectionClass = `detail-section trend-details${isPrevious ? ' is-previous' : ''}`;
  const listClass = `trend-series-list${isPrevious ? ' is-previous' : ''}`;

  return `<section class="${sectionClass}" aria-labelledby="detail-trends-title" data-state="${esc(status)}">
    <div class="trend-section-head">
      <h3 id="detail-trends-title" class="trend-section-title">${heading}</h3>
      ${tag}
    </div>
    ${note}
    <div class="${listClass}" data-state="${esc(previousState)}">${series.map(item => seriesMarkup(item, isPrevious)).join('')}</div>
  </section>`;
}
