// When trains call at each stop, as [first, last, first, last, ...] in minutes after midnight, for weekdays, Saturdays and Sundays.
// Trains after midnight belong to the evening before, so times run past 1440. A pause of over 45 minutes starts a new pair.
export function serviceHours(stopCounts, { services, profiles, trips }) {
  const days = [3, 6, 0], calls = stopCounts.map((n) => days.map(() => Array.from({ length: n }, () => [])));
  for (const [prof, service, start] of trips) {
    const [pattern, first, ...legs] = profiles[prof];
    days.forEach((dow, k) => { if (!services[service][dow]) return; let t = start / 2; calls[pattern][k][first].push(t); legs.forEach((l, j) => { t += l / 2; calls[pattern][k][first + j + 1].push(t); }); });
  }
  return calls.map((kinds) => kinds.map((stops) => stops.map((list) => {
    const out = [];
    for (const t of list.sort((a, b) => a - b)) { if (!out.length || t - out.at(-1) > 45) out.push(Math.ceil(t), Math.floor(t)); else out[out.length - 1] = Math.floor(t); }
    return out;
  })));
}
