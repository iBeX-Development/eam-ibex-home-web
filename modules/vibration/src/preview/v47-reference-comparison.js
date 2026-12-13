import { shaftMarkers } from './chart-harmonics.js'

const epsilon = (...values) => Number.EPSILON * 16 * Math.max(1, ...values.map(Math.abs))

function coverage(low, high, supportLow, supportHigh, gaps) {
  if (supportLow > supportHigh) return 'outside'
  const eps = epsilon(low, high, supportLow, supportHigh)
  if (high < supportLow - eps || low > supportHigh + eps) return 'outside'
  if (low < supportLow - eps || high > supportHigh + eps ||
      gaps.some(([left, right]) => low < right - eps && high > left + eps)) return 'partial'
  return 'full'
}

export function interpretation(item, bounds, refs, uncertainty, options = {}) {
  const { x, y, fs, count } = item.spectrum
  const spacings = x.slice(1).map((hz, i) => hz - x[i])
  const ordered = [...spacings].sort((a, b) => a - b)
  const grid = fs && count ? fs / count : ordered[Math.floor(ordered.length / 2)]
  const gaps = spacings.flatMap((step, i) => step > grid * 1.5 ? [[x[i], x[i + 1]]] : [])
  const valid = coverage(bounds.low, bounds.high, x[0], x.at(-1), gaps)
  const local = x.flatMap((hz, i) => hz >= bounds.low - epsilon(hz, bounds.low) &&
    hz <= bounds.high + epsilon(hz, bounds.high) && i > 0 && i < x.length - 1 &&
    spacings[i - 1] <= grid * 1.5 && spacings[i] <= grid * 1.5 &&
    y[i] > y[i - 1] && y[i] > y[i + 1] ? [{ hz, amplitude: y[i], bin: i, id: 'bin-' + i }] : [])
  const peaks = [...local].sort((a, b) => b.amplitude - a.amplitude || a.bin - b.bin).slice(0, 12)
  const markerBounds = { low: Math.max(bounds.low, x[0]), high: Math.min(bounds.high, x.at(-1)) }
  const markers = options.shaft === false ? [] : shaftMarkers(
    item.rpm, markerBounds, options.shaftLimit ?? 10, uncertainty.rpm
  ).map(marker => ({ ...marker, source: item.rpm_source }))
  for (const ref of refs) markers.push({ ...ref, kind: 'bearing',
    rpmHz: options.catalogBased && uncertainty.rpm != null ? ref.hz * uncertainty.rpm / item.rpm : 0,
    referenceHz: ref.uncertaintyHz })
  // Both shipped FFT profiles use a rectangular window with no zero padding.
  // Leave imported spectra unverified unless their coordinate error is declared.
  const resolution = fs && count ? fs / count : null
  const coordinateHz = uncertainty.binHz ?? (resolution == null ? null : grid / 2)
  const matches = markers.map((marker, i) => {
    const components = { coordinateHz, rpmHz: marker.rpmHz, referenceHz: marker.referenceHz }
    const verified = Object.values(components).every(value => value != null)
    const tolerance = (coordinateHz ?? grid / 2) + (marker.rpmHz ?? 0) + (marker.referenceHz ?? 0)
    const low = marker.hz - tolerance, high = marker.hz + tolerance
    const covered = coverage(low, high, Math.max(bounds.low, x[1]), Math.min(bounds.high, x.at(-2)), gaps)
    const peak = covered === 'outside' ? null : local.filter(peak =>
      Math.abs(peak.hz - marker.hz) <= tolerance + epsilon(peak.hz, marker.hz))
      .sort((a, b) => {
        const delta = Math.abs(a.hz - marker.hz) - Math.abs(b.hz - marker.hz)
        return Math.abs(delta) > epsilon(a.hz, b.hz, marker.hz) ? delta : b.amplitude - a.amplitude || a.bin - b.bin
      })[0] || null
    const status = covered === 'outside' ? 'outside' :
      covered === 'partial' ? (peak ? 'partial_match' : 'partial') :
      !verified ? 'unverified_tolerance' : peak ? 'matched' : 'no_match'
    return { ...marker, id: 'reference-' + (i + 1), tolerance, components, verified, coverage: covered, peak, status }
  })
  const grouped = matches.filter(m => m.coverage !== 'outside')
  const seen = new Set()
  for (const match of grouped) {
    if (seen.has(match)) continue
    const group = [match]
    seen.add(match)
    for (const member of group) {
      for (const next of grouped) {
        if (seen.has(next)) continue
        const sharedBin = member.peak && next.peak && member.peak.bin === next.peak.bin
        if (sharedBin || (resolution != null && Math.abs(member.hz - next.hz) < resolution)) {
          seen.add(next)
          group.push(next)
        }
      }
    }
    const id = 'group-' + match.id
    for (const member of group) {
      member.evidenceId = group.some(m => m.peak) ? id : null
      if (group.length > 1) { member.ambiguityGroup = id; member.status = 'ambiguous' }
    }
  }
  return { measurement: { id: item.id, name: item.name, unit: item.unit }, profile: item.spectrum.profile,
    profileVersion: item.spectrum.profileVersion || null, ruleVersion: 'reference-comparison/v3',
    sourceSha256: item.sha256, rpm: item.rpm, rpmSource: item.rpm_source, bounds, coverage: valid,
    support: { low: x[0], high: x.at(-1), gaps }, peaks, matches, grid, resolution, unit: item.unit,
    evidenceCount: new Set(matches.map(m => m.evidenceId).filter(Boolean)).size,
    status: item.is_demo ? 'synthetic' : 'insufficient_evidence',
    message: item.is_demo ? 'Зохиомол дохионы сургалтын жишээ.' : 'Лавлах ба оргилын тулгалт. Баталгаатай каталог, хэмжилтийн нөхцөл болон инженерийн нотолгоо шаардлагатай.',
    level: 'Хэмжээний босго үнэлээгүй' }
}
