import { auditEntry, list, write } from './store.js';

const lifetime = 30 * 86_400_000;
const expired = (createdAt, before) => Number.isFinite(Date.parse(createdAt)) && Date.parse(createdAt) < before;
const references = record => [record.sourceSha256, record.originalSource?.sha256, record.speedSource?.sha256, record.sourceArchive?.sha256,
  ...(record.attachments ?? []).map(item => item.sha256)];

export async function temporaryStorage(apply = false, currentTime = Date.now()) {
  const [sources, batches, records, revisions, imports, pending, experiments, exports, jobs, bearings, standards, calibrations] = await Promise.all(
    ['sources', 'batches', 'records', 'revisions', 'imports', 'pendingImports', 'experiments', 'exports', 'jobs', 'bearings', 'standards', 'calibrations'].map(list)
  );
  const before = currentTime - lifetime;
  const claimedBatches = new Set([
    ...records.map(row => row.importBatchId), ...revisions.map(row => row.record?.importBatchId),
    ...pending.map(row => row.manifest?.importBatchId), ...experiments.map(row => row.lock?.importBatch?.id),
  ]);
  const abandoned = batches.filter(batch => expired(batch.createdAt, before) && !claimedBatches.has(batch.id)
    && !batch.rows?.some(row => row.record?.id || row.status === 'working'));
  const removed = new Set(abandoned.map(batch => batch.id));
  const used = new Set([
    ...records.flatMap(references), ...revisions.flatMap(row => row.record ? references(row.record) : []),
    ...pending.flatMap(row => [row.speedSha256, ...references(row.manifest ?? {})]),
    ...imports.filter(row => row.status !== 'REJECTED').map(row => row.sourceSha256),
    ...batches.filter(batch => !removed.has(batch.id)).flatMap(batch => [...(batch.rows ?? []), ...(batch.archives ?? [])].map(row => row.sha256)),
    ...bearings.map(row => row.sha256), ...standards.map(row => row.attachment?.sha256), ...calibrations.map(row => row.certificate?.sha256),
  ]);
  const temporarySources = sources.filter(row => expired(row.createdAt, before) && !used.has(row.id));
  const exportTimes = new Map(jobs.filter(job => job.type === 'EXPORT').map(job => [job.resultId, job.createdAt]));
  const temporaryExports = exports.filter(row => expired(row.createdAt ?? exportTimes.get(row.id), before));
  const exportIds = new Set(temporaryExports.map(row => row.id));
  const deleteRows = (store, rows) => rows.map(({ id }) => [store, { id }, 'delete']);
  if (apply) {
    const entries = [...deleteRows('batches', abandoned), ...deleteRows('sources', temporarySources),
      ...deleteRows('exports', temporaryExports), ...deleteRows('jobs', jobs.filter(job => job.type === 'EXPORT' && exportIds.has(job.resultId)))];
    if (entries.length) await write([...entries, auditEntry('storage.clean', 'browser-storage')]);
  }
  return { count: abandoned.length + temporarySources.length + temporaryExports.length,
    bytes: [...temporarySources, ...temporaryExports].reduce((size, row) => size + (row.blob?.size ?? 0), 0), applied: apply };
}
