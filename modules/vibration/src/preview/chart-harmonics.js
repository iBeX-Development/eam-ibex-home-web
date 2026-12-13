export const MAX_SHAFT_MARKERS = 1200
export const DEFAULT_BEARING_HARMONIC_LIMIT = 5
export const bearingHarmonicLimits = [1, 2, 3, 4, 5, 10]
export const bearingFamilies = ['FTF', 'BPFO', 'BPFI', 'BSF']
export const bearingFamily = name => name === 'BDF' ? 'BSF' : name
const tolerance = value => Number.EPSILON * 16 * Math.max(1, Math.abs(value))
export const shaftName = order => order + '×'

export function shaftMarkers(rpm, bounds, limit = 10, rpmUncertainty = null) {
  if (!(rpm > 0) || !Number.isFinite(rpm)) return []
  const base = rpm / 60
  const highest = Math.min(limit === 'all' ? Infinity : limit, Math.floor((bounds.high + tolerance(bounds.high)) / base))
  const first = Math.max(1, Math.ceil((bounds.low - tolerance(bounds.low)) / base))
  if (!Number.isSafeInteger(highest) || highest < first) return []
  return Array.from({ length: Math.min(MAX_SHAFT_MARKERS, highest - first + 1) }, (_, index) => {
    const order = first + index
    return { name: shaftName(order), hz: order * base, rpm, order, kind: 'shaft',
      rpmHz: rpmUncertainty == null ? null : order * rpmUncertainty / 60, referenceHz: 0 }
  })
}

export function bearingMarkers(markers, bounds, limit = DEFAULT_BEARING_HARMONIC_LIMIT, families = bearingFamilies) {
  const expanded = []
  const included = hz => hz >= bounds.low - tolerance(bounds.low) && hz <= bounds.high + tolerance(bounds.high)
  const ball = markers.find(marker => marker.name === 'BSF')
  const defect = markers.find(marker => marker.name === 'BDF')
  const sameBall = ball && defect && Math.abs(defect.hz - 2 * ball.hz) <= 0.01
  for (const ref of markers) {
    const family = bearingFamily(ref.name)
    if (bearingFamilies.includes(family) && !families.includes(family)) continue
    if (included(ref.hz)) expanded.push({ ...ref, family, order: 1,
      ...(ref === defect && sameBall ? { alias: '2× BSF' } : {}) })
    if (!bearingFamilies.includes(family)) continue
    for (let order = 2; order <= limit; order++) {
      const hz = ref.hz * order
      if (!included(hz)) continue
      if (sameBall && ref === ball && order % 2 === 0 && included(defect.hz * (order / 2))) continue
      expanded.push({ ...ref, family, order, name: order + '× ' + ref.name, hz,
        ...(sameBall && ref === defect ? { alias: 2 * order + '× BSF' } : {}),
        uncertaintyHz: ref.uncertaintyHz == null ? null : ref.uncertaintyHz * order })
    }
  }
  return expanded
}

export function labelPositions(markers, low, high, width, lanes = 3) {
  if (!(high > low) || !(width > 0)) return []
  const endings = Array(lanes).fill(-Infinity)
  return [...markers].sort((a, b) => a.hz - b.hz || (a.kind === 'shaft' ? -1 : 1))
    .flatMap(marker => {
      const x = (marker.hz - low) * width / (high - low)
      const half = (marker.name.length * 6.5 + 12) / 2
      const lane = endings.findIndex(end => end <= x - half)
      if (lane < 0) return []
      endings[lane] = x + half
      return [{ marker, lane }]
    })
}
