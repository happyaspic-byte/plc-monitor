// History is ordered newest first, including ties. Don't replay initial,
// retained or backfilled alarms when a feed starts or resumes.
export function newFault(previous, next) {
  if (!previous || !next || previous.mode !== next.mode || !['file','demo'].includes(next.mode) ||
      previous.sourceError || next.sourceError || !Array.isArray(next.history) ||
      !Array.isArray(previous.devices) || !Array.isArray(next.devices)) return null;
  const from = Date.parse(previous.at), to = Date.parse(next.at);
  if (!(to > from && to - from <= 5000)) return null;
  const seen = new Set();
  for (const event of next.history) {
    if (!event || seen.has(event.id)) continue;
    seen.add(event.id);
    if (event.to !== 'fault' || !['unknown','normal','warning','stale','offline'].includes(event.from)) continue;
    const at = Date.parse(event.at);
    if (!(at > from && at <= to)) continue;
    const prior = previous.devices.find(d => d?.id === event.id);
    if (!prior || prior.status === 'fault' || prior.lastStatus === 'fault') continue;
    const current = next.devices.find(d => d?.id === event.id);
    if (current?.status === 'fault' && Date.parse(current.since) === at) return event.id;
  }
  return null;
}
