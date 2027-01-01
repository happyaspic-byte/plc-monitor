export const labels = {normal:'정상', warning:'경고', fault:'장애', offline:'통신두절', unknown:'미수집', stale:'오래된 값'};
export const knownStatus = status => Object.hasOwn(labels, status) ? status : 'unknown';
export const statusLabel = status => Object.hasOwn(labels, status) ? labels[status] : String(status ?? '');
const escapeMap = {'&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;'};
export const esc = value => String(value ?? '').replace(/[&<>"']/g, ch => escapeMap[ch]);

const clock = {hour:'2-digit', minute:'2-digit', second:'2-digit', hourCycle:'h23'};
const clockFormat = new Intl.DateTimeFormat('ko-KR', clock);
const fullFormat = new Intl.DateTimeFormat('ko-KR', {...clock, year:'numeric', month:'2-digit', day:'2-digit'});

export function time(at, date=false) {
  if (at == null || at === '') return '—';
  const d = at instanceof Date ? at : new Date(at);
  if (Number.isNaN(d.getTime())) return '—';
  if (!date) return clockFormat.format(d);
  const parts = {};
  for (const part of fullFormat.formatToParts(d)) parts[part.type] = part.value;
  return `${parts.year}.${parts.month}.${parts.day} ${parts.hour}:${parts.minute}:${parts.second}`;
}
