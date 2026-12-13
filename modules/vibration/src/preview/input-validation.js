export function timestamp(raw, defaultZone = '+08:00') {
  if (typeof raw !== 'string') return NaN;
  const parts = /^(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{2}):(\d{2})(?::(\d{2})(\.\d+)?)?)?(Z|[+-]\d{2}:\d{2})?$/i.exec(raw.trim());
  if (!parts) return NaN;
  const [, year, month, day, hours = '00', minutes = '00', seconds = '00', fraction = '', zone = defaultZone] = parts;
  const utc = new Date(0);
  utc.setUTCFullYear(+year, +month - 1, +day);
  if (utc.getUTCMonth() !== +month - 1 || utc.getUTCDate() !== +day ||
      +hours > 23 || +minutes > 59 || +seconds > 59 || !/^(?:Z|[+-]\d{2}:\d{2})$/i.test(zone)) return NaN;
  return Date.parse(year + '-' + month + '-' + day + 'T' + hours + ':' + minutes + ':' + seconds + fraction + zone);
}

export function canonicalJson(value) {
  return JSON.stringify(value, (_, entry) => entry && typeof entry === 'object' && !Array.isArray(entry)
    ? Object.fromEntries(Object.keys(entry).sort().map(key => [key, entry[key]]))
    : entry);
}

export function sameFingerprint(saved, value) {
  try {
    return canonicalJson(JSON.parse(saved)) === canonicalJson(value);
  } catch {
    return false;
  }
}
