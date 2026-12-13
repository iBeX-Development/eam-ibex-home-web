import fingerprints from './source-fingerprints.json' with { type: 'json' };
import catalog from '../research-catalog.json' with { type: 'json' };

export const OTTAWA_ARCHIVE_BYTES = 480_270_272;

export function identifySource(digest) {
  return Object.hasOwn(fingerprints, digest) ? fingerprints[digest] : null;
}

const pinned = Object.entries(fingerprints);
const validationHashes = dataset => pinned.filter(([, source]) =>
  source.dataset === dataset && source.partition === 'validation').map(([hash]) => hash);
const cwruValidation = validationHashes('CWRU');
const cwruCohort = pinned.filter(([, source]) => source.dataset === 'CWRU' && source.partition).map(([hash]) => hash);
const ottawaValidation = validationHashes('Ottawa');
const exactHashes = (expected, incoming) => expected.length > 0 && incoming.size === expected.length
  && expected.every(hash => incoming.has(hash));

export function acceptsMatBenchmarkCount(count) {
  return [ottawaValidation.length, cwruValidation.length, cwruCohort.length].includes(count);
}

export function isMatBenchmarkCohort(digests) {
  const actual = new Set(digests);
  return [ottawaValidation, cwruValidation, cwruCohort].some(expected => exactHashes(expected, actual));
}

export function selectSource(digests, release) {
  const unique = [...new Set(digests)].sort();
  const matched = unique.map(digest => ({ digest, source: identifySource(digest) }));
  const datasets = [...new Set(matched.flatMap(item => item.source ? [item.source.dataset] : []))];
  const dataset = datasets.length === 1 ? catalog.datasets.find(item => item.source === datasets[0]) : null;
  const shared = { fingerprints: unique, datasets, dataset: dataset?.source ?? null, version: dataset?.pinned_version ?? null };
  const blocked = reason => ({ ...shared, eligible: [], reason, releaseId: null });
  if (!datasets.length) return blocked('NO_MATCH');
  if (!dataset || matched.some(item => !item.source)) return blocked('MIXED_SOURCES');
  if (!release || release.dataset !== dataset.source) return blocked('RELEASE_PENDING');
  const archive = unique.length === 1 && unique[0] === release.archiveSha256 && matched[0].source.role === 'archive';
  const sourceCohort = release.sourceFiles?.map(file => file.sourceSha256);
  const complete = sourceCohort?.length === unique.length && sourceCohort.every(hash => unique.includes(hash));
  const validation = release.splits.validation.map(item => item.sourceSha256);
  const exact = validation.length === unique.length && validation.every(hash => unique.includes(hash));
  if (!archive && !exact && !complete) return blocked('COHORT_INCOMPLETE');
  const eligible = Object.keys(release.models).filter(id => {
    const model = release.models[id];
    if (model.runtime === 'ensemble') return model.config.bases.every(base => !!release.models[base]);
    return model.input == null || !!release.validationInputs[model.input];
  }).sort();
  return {
    ...shared, version: release.version, eligible, reason: archive ? 'VERIFIED_ARCHIVE' : complete ? 'VERIFIED_COHORT' : 'VERIFIED_VALIDATION',
    releaseId: release.id, splitSha256: release.splitSha256,
  };
}

export function selectedSources(rows) {
  return rows.filter(row => row.sha256 && (['benchmark', 'dataset'].includes(row.status)
    ? row.benchmarkInclude !== false : row.include && row.mapping && row.mapping.kind !== 'rpm'
    && !['attachment', 'error', 'provenance', 'unsupported'].includes(row.status)));
}
